import { BuddyClient, memoryTokenStore, type TokenPair, type TokenStore } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { AppState } from "react-native";

import { setUpBackgroundSync, syncInBackground } from "../src/health/background";
import { HealthSync, forgetConnection, resumeBackground, type SyncState } from "../src/health/sync";
import type { HealthSource, ReadResult } from "../src/health/types";
import { REMINDERS_KEY } from "../src/lib/reminders";
import { consents, fakeApi } from "../test/fakeApi";

const NAME = (name: string) => `buddy-coach.health.health_connect.${name}`;
const ON = { [NAME("connected")]: "true", [NAME("background")]: "true" };
const TOKENS = { access_token: "a", refresh_token: "r", token_type: "bearer", expires_in: 900 } as TokenPair;
const WORKOUT = { external_id: "1", activity: "running" as const, started_at: "2026-11-18T07:00:00.000Z", duration_min: 40 };

function phone(initial: Record<string, string> = ON, overrides: Parameters<typeof fakeApi>[0] = {}) {
  const data = new Map(Object.entries(initial));
  const state: SyncState = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
  const source = {
    platform: "health_connect",
    availability: async () => "available",
    connect: jest.fn(async () => true),
    readSince: jest.fn(async (): Promise<ReadResult> => ({ workouts: [WORKOUT], nextCursor: "next" })),
    readWeightsSince: jest.fn(async () => ({ weights: [], nextCursor: null })),
    needsWeightAccess: jest.fn(async () => false),
    connectRecovery: jest.fn(async () => true),
    readRecoverySince: jest.fn(async () => ({
      asleep: [{ app: "w", start: Date.now() - 9 * 3_600_000, end: Date.now() - 3_600_000 }],
      hrv: [],
      resting: [],
    })),
    allowBackground: jest.fn(async (): Promise<boolean> => true),
    canReadInBackground: jest.fn(async (): Promise<boolean> => true),
    watch: jest.fn(async () => undefined),
    unwatch: jest.fn(async () => undefined),
  } satisfies HealthSource;
  const api = fakeApi({
    importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }),
    importNights: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0 }),
    ...overrides,
  });
  const tokens: TokenStore = memoryTokenStore(TOKENS);
  let expire: () => void = () => undefined;
  const run = () =>
    syncInBackground(
      (_, onSessionExpired) => {
        expire = onSessionExpired;
        return api;
      },
      { source, state, tokens },
    );
  const nothingRead = () => {
    expect(source.readSince).not.toHaveBeenCalled();
    expect(source.readWeightsSince).not.toHaveBeenCalled();
    expect(source.readRecoverySince).not.toHaveBeenCalled();
    expect(api.importWorkouts).not.toHaveBeenCalled();
  };
  return { data, state, source, api, tokens, run, nothingRead, expire: () => expire() };
}

const withoutHealthConsent = (change: { granted?: boolean; current?: boolean }) => {
  const all = consents();
  return { ...all, consents: all.consents.map((c) => (c.purpose === "health_data" ? { ...c, ...change } : c)) };
};

beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = "background";
});

describe("syncInBackground", () => {
  it("sends what is new and moves the cursor, like the open app", async () => {
    const { api, data, run, source } = phone();
    await run();
    expect(api.importWorkouts).toHaveBeenCalledWith([expect.objectContaining({ external_id: "1", source: "health_connect" })]);
    expect(data.get(NAME("cursor"))).toBe("next");
    expect(source.readRecoverySince).not.toHaveBeenCalled(); // sleep was not chosen
  });

  it("sends sleep and recovery only when chosen", async () => {
    const { api, run } = phone({ ...ON, [NAME("recovery")]: "true" });
    await run();
    expect(api.importNights).toHaveBeenCalledWith("health_connect", [expect.objectContaining({ sleep_min: 480 })]);
  });

  it("leaves the open app alone", async () => {
    AppState.currentState = "active";
    const { api, nothingRead, run } = phone();
    await run();
    nothingRead();
    expect(api.getConsents).not.toHaveBeenCalled();
  });

  it("does nothing and stops waking when it was not chosen", async () => {
    const { api, nothingRead, run, source } = phone({ [NAME("connected")]: "true" });
    await run();
    nothingRead();
    expect(api.getConsents).not.toHaveBeenCalled();
    expect(source.unwatch).toHaveBeenCalled();
    expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalled();
  });

  it("ends quietly while the phone is locked, and works the next time", async () => {
    const { api, data, nothingRead, run, source } = phone();
    source.canReadInBackground.mockResolvedValueOnce(false);
    await run();
    nothingRead();
    expect(api.getConsents).not.toHaveBeenCalled();
    expect(data.get(NAME("background"))).toBe("true");
    await run();
    expect(api.importWorkouts).toHaveBeenCalledTimes(1);
  });

  it("ends quietly and stays on when the tokens cannot be read", async () => {
    const { data, nothingRead, run, tokens } = phone();
    jest.spyOn(tokens, "get").mockRejectedValue(new Error("locked"));
    await expect(run()).resolves.toBeUndefined();
    nothingRead();
    expect(data.get(NAME("connected"))).toBe("true");
    expect(data.get(NAME("background"))).toBe("true");
  });

  it("is off without a session", async () => {
    const { api, data, nothingRead, run, tokens, source } = phone();
    await tokens.set(null);
    await AsyncStorage.setItem(REMINDERS_KEY, JSON.stringify({ checkin: { on: true, minutes: 450 } }));
    await run();
    expect(await AsyncStorage.getItem(REMINDERS_KEY)).toBeNull();
    nothingRead();
    expect(api.getConsents).not.toHaveBeenCalled();
    expect(data.size).toBe(0);
    expect(source.unwatch).toHaveBeenCalled();
  });

  it("is off once the server ended the session", async () => {
    const it_ = phone();
    await AsyncStorage.setItem(REMINDERS_KEY, JSON.stringify({ checkin: { on: true, minutes: 450 } }));
    jest.mocked(it_.api.getConsents).mockImplementation(async () => {
      it_.expire();
      throw new Error("401");
    });
    await it_.run();
    expect(await AsyncStorage.getItem(REMINDERS_KEY)).toBeNull(); // the reminders end with the session
    it_.nothingRead();
    expect(it_.data.size).toBe(0);
    expect(it_.source.unwatch).toHaveBeenCalled();
  });

  it.each([{ granted: false, current: false }, { current: false }])(
    "reads nothing and is off without the current health-data consent (%p)",
    async (change) => {
      const { data, nothingRead, run, source } = phone(ON, {
        getConsents: jest.fn().mockResolvedValue(withoutHealthConsent(change)),
      });
      await AsyncStorage.setItem(REMINDERS_KEY, JSON.stringify({ checkin: { on: true, minutes: 450 } }));
      await run();
      expect(await AsyncStorage.getItem(REMINDERS_KEY)).toBeNull();
      nothingRead();
      expect(data.has(NAME("background"))).toBe(false);
      expect(data.get(NAME("connected"))).toBe("true"); // the open app goes on once it is given again
      expect(source.unwatch).toHaveBeenCalled();
    },
  );

  it("ends quietly when the server cannot be reached, and stays on", async () => {
    const { data, nothingRead, run } = phone(ON, { getConsents: jest.fn().mockRejectedValue(new Error("offline")) });
    await expect(run()).resolves.toBeUndefined();
    nothingRead();
    expect(data.get(NAME("background"))).toBe("true");
  });

  it("keeps the cursor when sending fails, without a word in the log", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((m) => jest.spyOn(console, m));
    const { data, run } = phone(ON, { importWorkouts: jest.fn().mockRejectedValue(new Error("500")) });
    await run();
    expect(data.has(NAME("cursor"))).toBe(false);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it("sends nothing after a logout while it was reading", async () => {
    const { api, data, run, source, state } = phone();
    source.readSince.mockImplementation(async () => {
      await forgetConnection(state, source);
      return { workouts: [WORKOUT], nextCursor: "next" };
    });
    await run();
    expect(api.importWorkouts).not.toHaveBeenCalled();
    expect(data.has(NAME("cursor"))).toBe(false);
  });

  it("reads nothing when switched off while consents are loading", async () => {
    const { api, nothingRead, run, source, state } = phone({ ...ON, [NAME("recovery")]: "true" });
    jest.mocked(api.getConsents).mockImplementationOnce(async () => {
      await new HealthSync(source, api, state).endBackground();
      return consents();
    });
    await run();
    nothingRead();
  });

  it("stops reading and keeps cursors when switched off during sleep import", async () => {
    const { api, data, run, source, state } = phone({ ...ON, [NAME("recovery")]: "true" });
    source.readRecoverySince.mockImplementationOnce(async () => {
      await new HealthSync(source, api, state).endBackground();
      return {
        asleep: [{ app: "w", start: Date.now() - 9 * 3_600_000, end: Date.now() - 3_600_000 }],
        hrv: [],
        resting: [],
      };
    });
    await run();
    expect(api.importNights).not.toHaveBeenCalled();
    expect(source.readSince).not.toHaveBeenCalled();
    expect(source.readWeightsSince).not.toHaveBeenCalled();
    expect(data.has(NAME("cursor"))).toBe(false);
    expect(data.has(NAME("last_sync"))).toBe(false);
  });

  it("does not advance cursors or read weights when switched off during an empty workout read", async () => {
    const { api, data, run, source, state } = phone();
    source.readSince.mockImplementationOnce(async () => {
      await new HealthSync(source, api, state).endBackground();
      return { workouts: [], nextCursor: "next" };
    });
    await run();
    expect(source.readWeightsSince).not.toHaveBeenCalled();
    expect(data.has(NAME("cursor"))).toBe(false);
    expect(data.has(NAME("last_sync"))).toBe(false);
  });

  it("times out a hanging background run, aborts its fetch, and does not block the open app", async () => {
    const { api, source, state, tokens } = phone();
    let aborted = false;
    const origFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(
      (_input, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    ) as typeof globalThis.fetch;
    try {
      const bg = syncInBackground(
        (_t, _onExpired, fetchImpl) =>
          fakeApi({
            getConsents: jest.fn(async () => {
              await fetchImpl?.("http://api.test/api/v1/privacy/consents");
              return consents();
            }),
          }),
        { source, state, tokens, timeoutMs: 25 },
      );
      await bg;
      expect(aborted).toBe(true);
      const fg = new HealthSync(source, api, state);
      expect(await fg.sync()).toMatchObject({ created: 1 });
      await expect(fg.disconnect()).resolves.toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("the open app and the background", () => {
  /** A background run that is reading until `finish`. */
  async function reading(setup = phone()) {
    let finish: (r: ReadResult) => void = () => undefined;
    setup.source.readSince.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const running = setup.run();
    while (setup.source.readSince.mock.calls.length === 0) await Promise.resolve();
    return { ...setup, running, finish: () => finish({ workouts: [WORKOUT], nextCursor: "next" }) };
  }

  it("renew the session once between them, so it is never taken for stolen", async () => {
    const { source, state, tokens } = phone();
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const refreshed: string[] = [];
    const fetch = async (request: Request): Promise<Response> => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/auth/refresh")) {
        refreshed.push(((await request.json()) as { refresh_token: string }).refresh_token);
        await new Promise((resolve) => setTimeout(resolve, 20));
        return json(200, { ...TOKENS, access_token: "a2", refresh_token: "r2" });
      }
      if (request.headers.get("Authorization") !== "Bearer a2") return json(401, { code: "unauthenticated", detail: "" });
      if (path.endsWith("/privacy/consents")) return json(200, consents());
      return json(200, path.endsWith("/import") ? { created: 1, updated: 0, skipped: 0 } : []);
    };
    const client = () => new BuddyClient({ baseUrl: "http://api.test", tokens, fetch: fetch as typeof globalThis.fetch });
    await Promise.all([syncInBackground(client, { source, state, tokens }), client().listGoals()]);
    expect(refreshed).toEqual(["r"]);
    expect((await tokens.get())?.refresh_token).toBe("r2");
    expect(source.readSince).toHaveBeenCalledTimes(1);
  });

  it("never sync at once: the app shows the result of the run it met", async () => {
    const { api, finish, running, source, state } = await reading();
    const shown = new HealthSync(source, api, state).sync();
    finish();
    expect(await shown).toMatchObject({ created: 1 });
    await running;
    expect(source.readSince).toHaveBeenCalledTimes(1);
    expect(api.importWorkouts).toHaveBeenCalledTimes(1);
  });

  it("the app syncs by itself after a background run that failed", async () => {
    const { api, finish, source, state } = await reading();
    jest.mocked(api.importWorkouts).mockRejectedValueOnce(new Error("suspended"));
    const shown = new HealthSync(source, api, state).sync();
    finish();
    expect(await shown).toMatchObject({ created: 1 });
    expect(source.readSince).toHaveBeenCalledTimes(2);
  });

  it("a wake-up during the app's sync starts none", async () => {
    const { api, run, source, state } = phone();
    let finish: (r: ReadResult) => void = () => undefined;
    source.readSince.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const shown = new HealthSync(source, api, state).sync();
    while (source.readSince.mock.calls.length === 0) await Promise.resolve();
    await run();
    expect(api.getConsents).not.toHaveBeenCalled();
    finish({ workouts: [], nextCursor: null });
    await shown;
    expect(source.readSince).toHaveBeenCalledTimes(1);
  });

  it("stopping waits for a background run, so nothing is written afterwards", async () => {
    const { api, data, finish, running, source, state } = await reading();
    const stopped = new HealthSync(source, api, state).disconnect();
    finish();
    await stopped;
    expect(data.size).toBe(0);
    await running;
    expect(data.size).toBe(0);
  });

  it("sends no night while the app deletes them", async () => {
    const { api, run, source, state } = phone({ ...ON, [NAME("recovery")]: "true" });
    let deleted: () => void = () => undefined;
    jest.mocked(api.deleteNights).mockImplementationOnce(() => new Promise<void>((resolve) => (deleted = resolve)));
    const ended = new HealthSync(source, api, state).endRecovery();
    while (jest.mocked(api.deleteNights).mock.calls.length === 0) await Promise.resolve();
    await run();
    deleted();
    await ended;
    expect(api.importWorkouts).toHaveBeenCalled();
    expect(api.importNights).not.toHaveBeenCalled();
  });
});

describe("choosing it", () => {
  const CONNECTED = { [NAME("connected")]: "true" };

  it("is off until allowed; then the phone wakes the app", async () => {
    const { api, source, state } = phone(CONNECTED);
    const sync = new HealthSync(source, api, state);
    expect(await sync.backgroundChosen()).toBe(false);
    source.allowBackground.mockResolvedValueOnce(false);
    expect(await sync.chooseBackground()).toBe(false);
    expect(await sync.backgroundChosen()).toBe(false);
    expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();

    expect(await sync.chooseBackground()).toBe(true);
    expect(await sync.backgroundChosen()).toBe(true);
    expect(source.watch).toHaveBeenCalledWith(false, expect.any(Function));
    expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith("buddy-coach.health-sync", { minimumInterval: 60 });
  });

  it("stays off when the session ended while the phone was asking, or the phone refuses to wake", async () => {
    const { api, data, source, state } = phone(CONNECTED);
    const sync = new HealthSync(source, api, state);
    jest.mocked(BackgroundTask.registerTaskAsync).mockRejectedValueOnce(new Error("refused"));
    await expect(sync.chooseBackground()).rejects.toThrow("refused");
    expect(await sync.backgroundChosen()).toBe(false);
    source.allowBackground.mockImplementationOnce(async () => {
      await forgetConnection(state, source);
      return true;
    });
    expect(await sync.chooseBackground()).toBe(false);
    expect(data.size).toBe(0);
  });

  it("watches for sleep only while that is chosen", async () => {
    const { api, source, state } = phone();
    const sync = new HealthSync(source, api, state);
    await sync.chooseRecovery();
    expect(source.watch).toHaveBeenLastCalledWith(true, expect.any(Function));
    await sync.endRecovery();
    expect(source.watch).toHaveBeenLastCalledWith(false, expect.any(Function));
  });

  it.each([
    ["switched off", (s: HealthSync) => s.endBackground()],
    ["the connection stopped", (s: HealthSync) => s.disconnect()],
  ])("stops waking when %s", async (_, end) => {
    const { api, source, state } = phone();
    const sync = new HealthSync(source, api, state);
    await end(sync);
    expect(await sync.backgroundChosen()).toBe(false);
    expect(source.unwatch).toHaveBeenCalled();
    expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalledWith("buddy-coach.health-sync");
  });

  it("goes on after a restart of the app, only when chosen", async () => {
    const off = phone(CONNECTED);
    await resumeBackground(off.state, off.source);
    expect(off.source.watch).not.toHaveBeenCalled();
    const on = phone({ ...ON, [NAME("recovery")]: "true" });
    await resumeBackground(on.state, on.source);
    expect(on.source.watch).toHaveBeenCalledWith(true, expect.any(Function));
  });

  it("tells the system what a wake-up does while the code loads", async () => {
    setUpBackgroundSync(() => fakeApi());
    const [name, task] = jest.mocked(TaskManager.defineTask).mock.calls[0]!;
    expect(name).toBe("buddy-coach.health-sync");
    expect(await task({} as never)).toBe(BackgroundTask.BackgroundTaskResult.Success);
  });
});
