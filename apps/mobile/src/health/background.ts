/**
 * The health sync while the app is closed (ADR-0030). A run asks, in this order, whether it was
 * chosen, whether the phone lets it read, whether somebody is logged in and whether the health-data
 * consent is current; only then does it read anything. Whatever fails ends it quietly: no cursor
 * moves, so the next run or the opened app starts from the same place. Nothing is logged.
 */
import type { TokenStore } from "@buddy/api-client";
import { AppState } from "react-native";

import type { CreateApi } from "../lib/session";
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
}

export async function syncInBackground(
  createApi: CreateApi,
  { source = phoneHealthSource(), state = asyncStorageState, tokens = phoneTokenStore() }: Phone = {},
): Promise<void> {
  if (!source || AppState.currentState === "active") return; // the open app syncs by itself
  let ended: Promise<void> | undefined;
  const api = createApi(tokens, () => {
    ended = forgetConnection(state, source).catch(() => undefined);
  });
  // Asked again before each request: after a logout nothing may go to the next account.
  const ifStillOn =
    <A extends unknown[], R>(send: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (!(await sync.backgroundChosen())) throw new Error("Background sync was switched off.");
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
  await sync.syncQuietly(async () => {
    if (!(await sync.backgroundChosen())) {
      await stopWaking(source); // a wake-up left over
      return false;
    }
    if (!(await source.canReadInBackground())) return false;
    if (!(await tokens.get())) {
      await forgetConnection(state, source);
      return false;
    }
    // Also renews the access token first of all, while the phone has just given the app its time.
    const { consents } = await api.getConsents();
    if (consents.some((c) => c.purpose === "health_data" && c.granted && c.current)) return true;
    await sync.endBackground();
    return false;
  });
  await ended;
}

/** Called once while the app's code loads, with or without a screen. */
export function setUpBackgroundSync(createApi: CreateApi): void {
  onWake(() => syncInBackground(createApi));
  void resumeBackground().catch(() => undefined);
}
