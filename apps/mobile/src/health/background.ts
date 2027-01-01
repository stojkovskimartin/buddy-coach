/**
 * The health sync while the app is closed (ADR-0030). A run asks, in this order, whether it was
 * chosen, whether the phone lets it read, whether somebody is logged in and whether the health-data
 * consent is current; only then does it read anything. Whatever fails ends it quietly: no cursor
 * moves, so the next run or the opened app starts from the same place. Nothing is logged.
 */
import type { TokenStore } from "@buddy/api-client";
import { AppState } from "react-native";

import type { CreateApi } from "../lib/session";
import { forgetReminders } from "../lib/reminders";
import { phoneTokenStore } from "../lib/tokenStore";
import {
  HealthSync,
  asyncStorageState,
  forgetConnection,
  phoneHealthSource,
  resumeBackground,
  type SyncState,
} from "./sync";
import type { HealthSource } from "./types";
import { onWake, stopWaking } from "./waking";

interface Phone {
  source?: HealthSource | null;
  state?: SyncState;
  tokens?: TokenStore;
  timeoutMs?: number;
}

export async function syncInBackground(
  createApi: CreateApi,
  { source = phoneHealthSource(), state = asyncStorageState, tokens = phoneTokenStore(), timeoutMs }: Phone = {},
): Promise<void> {
  if (!source || AppState.currentState === "active") return; // the open app syncs by itself
  let ended: Promise<void> | undefined;
  const controller = new AbortController();
  const bgFetch: typeof fetch = (input, init) => {
    const caller = init?.signal;
    if (!caller) return globalThis.fetch(input, { ...init, signal: controller.signal });
    const merged = new AbortController();
    const forward = () => merged.abort();
    if (controller.signal.aborted || caller.aborted) merged.abort();
    else {
      controller.signal.addEventListener("abort", forward, { once: true });
      caller.addEventListener("abort", forward, { once: true });
    }
    return globalThis.fetch(input, { ...init, signal: merged.signal }).finally(() => {
      controller.signal.removeEventListener("abort", forward);
      caller.removeEventListener("abort", forward);
    });
  };
  const api = createApi(
    tokens,
    () => {
      ended = Promise.allSettled([forgetConnection(state, source), forgetReminders()]).then(() => undefined);
    },
    bgFetch,
  );
  const stillAllowed = async () => !controller.signal.aborted && (await sync.backgroundChosen());
  // Asked again before each request: after a logout nothing may go to the next account.
  const ifStillOn =
    <A extends unknown[], R>(send: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (!(await stillAllowed())) throw new Error("Background sync was switched off.");
      return send(...args);
    };
  const sync: HealthSync = new HealthSync(
    source,
    {
      importWorkouts: ifStillOn((workouts) => api.importWorkouts(workouts)),
      importWeights: ifStillOn((weights) => api.importWeights(weights)),
      importNights: ifStillOn((from, nights) => api.importNights(from, nights)),
      deleteNights: (from) => api.deleteNights(from),
    },
    state,
  );
  await sync.syncQuietly(
    async () => {
      if (!(await stillAllowed())) {
        if (!controller.signal.aborted) await stopWaking(source); // a wake-up left over
        return false;
      }
      if (!(await source.canReadInBackground())) return false;
      if (!(await tokens.get())) {
        await forgetConnection(state, source);
        await forgetReminders();
        return false;
      }
      // Also renews the access token first of all, while the phone has just given the app its time.
      const { consents } = await api.getConsents();
      if (!consents.some((c) => c.purpose === "health_data" && c.granted && c.current)) {
        if (!controller.signal.aborted) {
          await sync.endBackground();
          await forgetReminders(); // ADR-0036
        }
        return false;
      }
      return stillAllowed();
    },
    { stillAllowed, timeoutMs, onTimeout: () => controller.abort() },
  );
  await ended;
}

/** Called once while the app's code loads, with or without a screen. */
export function setUpBackgroundSync(createApi: CreateApi): void {
  onWake(() => syncInBackground(createApi));
  void resumeBackground().catch(() => undefined);
}
