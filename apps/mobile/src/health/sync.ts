/**
 * Phone health store → POST /workouts/import, POST /body/weights/import (smart scales) and, when
 * chosen, POST /recovery/import (sleep, HRV, resting heart rate). Runs on "Sync now", when the app
 * becomes active and, when chosen, while it is closed (background.ts); one sync at a time; the
 * store's cursor is saved only after the server accepted every batch, so a failed sync is simply
 * repeated. Nights have no cursor: the last days are sent again each time. Nothing read is ever
 * stored on the phone: only the cursors, the connected flag, the choices (sleep and recovery,
 * background sync), and the last sync time.
 */
import type {
  ImportedWeight,
  ImportedWorkout,
  ImportResult,
  RecoveryImportResult,
  RecoveryNight,
  WeightImportResult,
} from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { appleHealthSource } from "./appleHealth";
import { healthConnectSource } from "./healthConnect";
import { chunk, prepareWorkout } from "./prepare";
import { READ_DAYS, toNights } from "./recovery";
import type { HealthPlatform, HealthSource } from "./types";
import { startWaking, stopWaking } from "./waking";

/** Health Connect cannot read further back than 30 days before access was granted. */
export const FIRST_SYNC_DAYS = 30;

export interface SyncApi {
  importWorkouts(workouts: ImportedWorkout[]): Promise<ImportResult>;
  importWeights(weights: ImportedWeight[]): Promise<WeightImportResult>;
  importNights(source: HealthPlatform, nights: RecoveryNight[]): Promise<RecoveryImportResult>;
  /** Deletes what this phone's store brought. */
  deleteNights(source: HealthPlatform): Promise<void>;
}

export interface SyncState {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface SyncOutcome {
  created: number;
  updated: number;
  /** Incomplete data in the phone's store (not sent), or rejected by the server. */
  skipped: number;
  /** Sent but skipped by the server: the athlete deleted them earlier (e.g. on the web). */
  deleted: number;
  /** New weights from a smart scale. */
  weights: number;
  /** Days with new or changed sleep and recovery values. */
  nights: number;
  /** Sleep and recovery could not be read or sent; the rest was. */
  nightsFailed: boolean;
  syncedAt: string;
}

type Kept = "cursor" | "weight_cursor" | "connected" | "recovery" | "background" | "last_sync";

const key = (platform: HealthPlatform, name: Kept) => `buddy-coach.health.${platform}.${name}`;

export const asyncStorageState: SyncState = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};

/** Ends the sync while the app is closed (switched off, the consent withdrawn). */
export async function endBackground(
  state: SyncState = asyncStorageState,
  source: HealthSource | null = phoneHealthSource(),
): Promise<void> {
  if (!source || (await state.get(key(source.platform, "background"))) === null) return;
  await state.remove(key(source.platform, "background")); // first: a wake-up left over then does nothing
  await stopWaking(source);
}

/** Wakes the closed app for what is chosen now, if anything. Also needed on each start of the app. */
export async function resumeBackground(
  state: SyncState = asyncStorageState,
  source: HealthSource | null = phoneHealthSource(),
): Promise<void> {
  if (!source || (await state.get(key(source.platform, "background"))) !== "true") return;
  await startWaking(source, (await state.get(key(source.platform, "recovery"))) === "true");
}

/** The connection and the choices (sleep and recovery, background sync) are one person's: they end
 * with their session, so the next account on this phone never gets their data. The cursors stay:
 * without them weights deleted in the app would come back when the same person connects again. */
export async function forgetConnection(
  state: SyncState = asyncStorageState,
  source: HealthSource | null = phoneHealthSource(),
): Promise<void> {
  await Promise.all(
    (["apple_health", "health_connect"] as const).flatMap((platform) => [
      state.remove(key(platform, "connected")),
      state.remove(key(platform, "recovery")),
    ]),
  );
  await endBackground(state, source);
}

/** The store of this phone, or null on other platforms. */
export function phoneHealthSource(os: string = Platform.OS): HealthSource | null {
  if (os === "ios") return appleHealthSource();
  if (os === "android") return healthConnectSource();
  return null;
}

/** What the screen's sync and the background's must know of each other. */
interface Turn {
  running: Promise<SyncOutcome> | null;
  /** A run while the app is closed; never fails, null when it did not sync. */
  quiet: Promise<SyncOutcome | null> | null;
  endingRecovery: boolean;
}

/** One turn per phone (in tests: per state), however many `HealthSync` there are. */
const turns = new WeakMap<SyncState, Turn>();

function turnOf(state: SyncState): Turn {
  const turn = turns.get(state) ?? { running: null, quiet: null, endingRecovery: false };
  turns.set(state, turn);
  return turn;
}

export class HealthSync {
  private readonly turn: Turn;
  /** Days of sleep and recovery the newest sync changed, also when the rest of it failed. */
  nightsChanged = 0;

  constructor(
    readonly source: HealthSource,
    private readonly api: SyncApi,
    private readonly state: SyncState = asyncStorageState,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.turn = turnOf(state);
  }

  async isConnected(): Promise<boolean> {
    return (await this.state.get(key(this.source.platform, "connected"))) === "true";
  }

  async lastSync(): Promise<string | null> {
    return this.state.get(key(this.source.platform, "last_sync"));
  }

  /** Asks for access; on success the first sync runs right away. */
  async connect(): Promise<boolean> {
    const granted = await this.source.connect();
    if (granted) await this.state.set(key(this.source.platform, "connected"), "true");
    return granted;
  }

  /** Whether sleep and recovery were chosen; off until then. */
  async recoveryChosen(): Promise<boolean> {
    return (await this.state.get(key(this.source.platform, "recovery"))) === "true";
  }

  /** Asks for access to sleep, HRV and resting heart rate; false (and still off) when none of it
   * was allowed. */
  async chooseRecovery(): Promise<boolean> {
    // Not after a logout while the system was asking.
    const chosen = (await this.source.connectRecovery()) && (await this.isConnected());
    if (chosen) await this.state.set(key(this.source.platform, "recovery"), "true");
    // Coming back from the system's question may have started a sync without it: let it end, so
    // the next one is new.
    await this.settled();
    if (chosen) await this.wakeForChoices();
    return chosen;
  }

  /** Stops reading sleep and recovery and deletes what was sent. When that fails it stays chosen,
   * so it can be switched off again. */
  async endRecovery(): Promise<void> {
    this.turn.endingRecovery = true; // nothing may arrive after the deletion
    try {
      await this.settled();
      await this.api.deleteNights(this.source.platform);
      await this.state.remove(key(this.source.platform, "recovery"));
    } finally {
      this.turn.endingRecovery = false;
    }
    await this.wakeForChoices();
  }

  /** The choice of sleep stands even if this fails: each run asks for it, and each start of the app
   * tries again. */
  private async wakeForChoices(): Promise<void> {
    await resumeBackground(this.state, this.source).catch(() => undefined);
  }

  /** Whether the closed app syncs too; off until chosen. */
  async backgroundChosen(): Promise<boolean> {
    return (await this.state.get(key(this.source.platform, "background"))) === "true";
  }

  /** Asks for access where the phone wants to be asked; false (and still off) when refused. */
  async chooseBackground(): Promise<boolean> {
    // Not after a logout while the system was asking.
    const chosen = (await this.source.allowBackground()) && (await this.isConnected());
    if (!chosen) return false;
    await this.state.set(key(this.source.platform, "background"), "true");
    try {
      await resumeBackground(this.state, this.source);
    } catch (error) {
      await this.endBackground().catch(() => undefined);
      throw error;
    }
    return true;
  }

  async endBackground(): Promise<void> {
    await endBackground(this.state, this.source);
  }

  private async settled(): Promise<void> {
    while (this.turn.running || this.turn.quiet) {
      await Promise.all([this.turn.running?.catch(() => undefined), this.turn.quiet]);
    }
  }

  /** Stops syncing here. Access itself is withdrawn in the phone's health settings. */
  async disconnect(): Promise<void> {
    if (await this.recoveryChosen()) await this.endRecovery();
    await this.endBackground();
    await this.settled(); // a running sync must not write after this
    const platform = this.source.platform;
    await Promise.all([
      this.state.remove(key(platform, "connected")),
      this.state.remove(key(platform, "cursor")),
      this.state.remove(key(platform, "weight_cursor")),
      this.state.remove(key(platform, "last_sync")),
    ]);
  }

  /** One sync at a time: a second call while one runs gets the same result. A background run that
   * ended without one is followed by a sync of its own, so its failure is never shown. */
  sync(): Promise<SyncOutcome> {
    const { turn } = this;
    if (turn.quiet) return turn.quiet.then((outcome) => outcome ?? this.sync());
    turn.running ??= this.run().finally(() => {
      turn.running = null;
    });
    return turn.running;
  }

  /** The sync while the app is closed, if `ready` says so and none is running. Never fails. */
  async syncQuietly(
    ready: () => Promise<boolean>,
    options?: { stillAllowed?: () => Promise<boolean>; timeoutMs?: number; onTimeout?: () => void },
  ): Promise<void> {
    const { turn } = this;
    if (turn.running || turn.quiet) return;
    const timeoutMs = options?.timeoutMs ?? 20_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = (async () => ((await ready()) ? this.run(options?.stillAllowed) : null))().catch(() => null);
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        options?.onTimeout?.();
        resolve(null);
      }, timeoutMs);
    });
    turn.quiet = Promise.race([work, timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
      turn.quiet = null;
    });
    await turn.quiet;
  }

  private async run(stillAllowed?: () => Promise<boolean>): Promise<SyncOutcome> {
    const ensureAllowed = async () => {
      if (stillAllowed && !(await stillAllowed())) throw new SyncCancelledError();
    };
    const platform = this.source.platform;
    const now = this.now();
    // First, for the morning check-in; its failure never stops workouts and weights.
    await ensureAllowed();
    this.nightsChanged = 0;
    let nightsFailed = false;
    try {
      this.nightsChanged = await this.sendNights(now, stillAllowed);
    } catch (error) {
      if (error instanceof SyncCancelledError) throw error;
      nightsFailed = true;
    }
    await ensureAllowed();
    const cursor = await this.state.get(key(platform, "cursor"));
    const since = new Date(now.getTime() - FIRST_SYNC_DAYS * 86_400_000);
    const { workouts, nextCursor } = await this.source.readSince(cursor, since);

    const ready = workouts
      .map((w) => prepareWorkout(w, platform, now))
      .filter((w): w is ImportedWorkout => w !== null);
    let created = 0;
    let updated = 0;
    let deleted = 0;
    let rejected = 0;
    for (const batch of chunk(ready)) {
      await ensureAllowed();
      const result = await this.api.importWorkouts(batch);
      created += result.created;
      updated += result.updated;
      deleted += result.skipped ?? 0; // an older server does not send it
      rejected += result.rejected?.length ?? 0;
    }
    await ensureAllowed();
    if (nextCursor) await this.state.set(key(platform, "cursor"), nextCursor);

    await ensureAllowed();
    const weightCursor = await this.state.get(key(platform, "weight_cursor"));
    const scale = await this.source.readWeightsSince(weightCursor, since);
    let weights = 0;
    // The server skips implausible readings (another person on the scale); the rest is sent as is.
    for (const batch of chunk(scale.weights.map((w) => ({ ...w, source: platform })))) {
      await ensureAllowed();
      weights += (await this.api.importWeights(batch)).created;
    }
    await ensureAllowed();
    if (scale.nextCursor) await this.state.set(key(platform, "weight_cursor"), scale.nextCursor);

    await ensureAllowed();
    const syncedAt = this.now().toISOString();
    await this.state.set(key(platform, "last_sync"), syncedAt);
    return { created, updated, skipped: workouts.length - ready.length + rejected, deleted, weights, nights: this.nightsChanged, nightsFailed, syncedAt };
  }

  /** Sends the last days' nights when chosen; returns how many days changed. */
  private async sendNights(now: Date, stillAllowed?: () => Promise<boolean>): Promise<number> {
    const ensureAllowed = async () => {
      if (stillAllowed && !(await stillAllowed())) throw new SyncCancelledError();
    };
    const wanted = async () => !this.turn.endingRecovery && (await this.recoveryChosen());
    if (!(await wanted())) return 0;
    await ensureAllowed();
    const { platform } = this.source;
    const since = new Date(now.getTime() - READ_DAYS * 86_400_000);
    const nights = toNights(await this.source.readRecoverySince(since), platform, now);
    await ensureAllowed();
    // Switched off or logged out while reading: not sent.
    if (nights.length === 0 || !(await wanted())) return 0;
    const { created, updated } = await this.api.importNights(platform, nights);
    return created + updated;
  }
}

class SyncCancelledError extends Error {}
