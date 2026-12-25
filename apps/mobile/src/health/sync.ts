/**
 * Phone health store → POST /workouts/import, POST /body/weights/import (smart scales) and, when
 * chosen, POST /recovery/import (sleep, HRV, resting heart rate). Runs in the foreground (on
 * "Sync now" and when the app becomes active); one sync at a time; the store's cursor is saved only
 * after the server accepted every batch, so a failed sync is simply repeated. Nights have no
 * cursor: the last days are sent again each time. Nothing read is ever stored on the phone: only
 * the cursors, the connected flag, the choice of sleep and recovery, and the last sync time.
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
  /** Not sent: incomplete data in the phone's store. */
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

const key = (platform: HealthPlatform, name: "cursor" | "weight_cursor" | "connected" | "recovery" | "last_sync") =>
  `buddy-coach.health.${platform}.${name}`;

export const asyncStorageState: SyncState = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};

/** The connection and the choice of sleep and recovery are one person's: they end with their
 * session, so the next account on this phone never gets their data. The cursors stay: without them
 * weights deleted in the app would come back when the same person connects again. */
export async function forgetConnection(state: SyncState = asyncStorageState): Promise<void> {
  await Promise.all(
    (["apple_health", "health_connect"] as const).flatMap((platform) => [
      state.remove(key(platform, "connected")),
      state.remove(key(platform, "recovery")),
    ]),
  );
}

/** The store of this phone, or null on other platforms. */
export function phoneHealthSource(os: string = Platform.OS): HealthSource | null {
  if (os === "ios") return appleHealthSource();
  if (os === "android") return healthConnectSource();
  return null;
}

export class HealthSync {
  private running: Promise<SyncOutcome> | null = null;
  private endingRecovery = false;
  /** Days of sleep and recovery the newest sync changed, also when the rest of it failed. */
  nightsChanged = 0;

  constructor(
    readonly source: HealthSource,
    private readonly api: SyncApi,
    private readonly state: SyncState = asyncStorageState,
    private readonly now: () => Date = () => new Date(),
  ) {}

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
    await this.running?.catch(() => undefined);
    return chosen;
  }

  /** Stops reading sleep and recovery and deletes what was sent. When that fails it stays chosen,
   * so it can be switched off again. */
  async endRecovery(): Promise<void> {
    this.endingRecovery = true; // nothing may arrive after the deletion
    try {
      await this.running?.catch(() => undefined);
      await this.api.deleteNights(this.source.platform);
      await this.state.remove(key(this.source.platform, "recovery"));
    } finally {
      this.endingRecovery = false;
    }
  }

  /** Stops syncing here. Access itself is withdrawn in the phone's health settings. */
  async disconnect(): Promise<void> {
    if (await this.recoveryChosen()) await this.endRecovery();
    await this.running?.catch(() => undefined); // a running sync must not write after this
    const platform = this.source.platform;
    await Promise.all([
      this.state.remove(key(platform, "connected")),
      this.state.remove(key(platform, "cursor")),
      this.state.remove(key(platform, "weight_cursor")),
      this.state.remove(key(platform, "last_sync")),
    ]);
  }

  /** One sync at a time: a second call while one runs gets the same result. */
  sync(): Promise<SyncOutcome> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<SyncOutcome> {
    const platform = this.source.platform;
    const now = this.now();
    // First, for the morning check-in; its failure never stops workouts and weights.
    this.nightsChanged = 0;
    let nightsFailed = false;
    try {
      this.nightsChanged = await this.sendNights(now);
    } catch {
      nightsFailed = true;
    }
    const cursor = await this.state.get(key(platform, "cursor"));
    const since = new Date(now.getTime() - FIRST_SYNC_DAYS * 86_400_000);
    const { workouts, nextCursor } = await this.source.readSince(cursor, since);

    const ready = workouts
      .map((w) => prepareWorkout(w, platform, now))
      .filter((w): w is ImportedWorkout => w !== null);
    let created = 0;
    let updated = 0;
    let deleted = 0;
    for (const batch of chunk(ready)) {
      const result = await this.api.importWorkouts(batch);
      created += result.created;
      updated += result.updated;
      deleted += result.skipped ?? 0; // an older server does not send it
    }
    if (nextCursor) await this.state.set(key(platform, "cursor"), nextCursor);

    const weightCursor = await this.state.get(key(platform, "weight_cursor"));
    const scale = await this.source.readWeightsSince(weightCursor, since);
    let weights = 0;
    // The server skips implausible readings (another person on the scale); the rest is sent as is.
    for (const batch of chunk(scale.weights.map((w) => ({ ...w, source: platform })))) {
      weights += (await this.api.importWeights(batch)).created;
    }
    if (scale.nextCursor) await this.state.set(key(platform, "weight_cursor"), scale.nextCursor);

    const syncedAt = this.now().toISOString();
    await this.state.set(key(platform, "last_sync"), syncedAt);
    return { created, updated, skipped: workouts.length - ready.length, deleted, weights, nights: this.nightsChanged, nightsFailed, syncedAt };
  }

  /** Sends the last days' nights when chosen; returns how many days changed. */
  private async sendNights(now: Date): Promise<number> {
    const wanted = async () => !this.endingRecovery && (await this.recoveryChosen());
    if (!(await wanted())) return 0;
    const { platform } = this.source;
    const since = new Date(now.getTime() - READ_DAYS * 86_400_000);
    const nights = toNights(await this.source.readRecoverySince(since), platform, now);
    // Switched off or logged out while reading: not sent.
    if (nights.length === 0 || !(await wanted())) return 0;
    const { created, updated } = await this.api.importNights(platform, nights);
    return created + updated;
  }
}
