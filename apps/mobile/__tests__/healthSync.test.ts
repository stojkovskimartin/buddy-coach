import { HealthSync, forgetConnection, type SyncState } from "../src/health/sync";
import type { HealthSource, ReadResult, WeightReadResult } from "../src/health/types";

const NOW = new Date("2026-11-19T08:00:00Z");

function memoryState(initial: Record<string, string> = {}): SyncState & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
}

function source(
  read: (cursor: string | null, since: Date) => Promise<ReadResult>,
  readWeights: (cursor: string | null, since: Date) => Promise<WeightReadResult> = async () => ({
    weights: [],
    nextCursor: null,
  }),
): HealthSource {
  return {
    platform: "health_connect",
    availability: async () => "available",
    connect: jest.fn().mockResolvedValue(true),
    readSince: jest.fn(read),
    readWeightsSince: jest.fn(readWeights),
    needsWeightAccess: jest.fn().mockResolvedValue(false),
    connectRecovery: jest.fn().mockResolvedValue(true),
    readRecoverySince: jest.fn().mockResolvedValue({ asleep: [], hrv: [], resting: [] }),
    allowBackground: jest.fn(async () => true),
    canReadInBackground: jest.fn(async () => true),
    watch: jest.fn(async () => undefined),
    unwatch: jest.fn(async () => undefined),
  };
}

const run = (id: string) => ({
  external_id: id,
  activity: "running" as const,
  started_at: "2026-11-18T07:00:00.000Z",
  duration_min: 40,
});

/** For the tests in which sleep and recovery were not chosen. */
const noNights = { importNights: jest.fn(), deleteNights: jest.fn() };

const CURSOR = "buddy-coach.health.health_connect.cursor";
const WEIGHT_CURSOR = "buddy-coach.health.health_connect.weight_cursor";

describe("HealthSync", () => {
  it("first sync reads the last 30 days and saves the cursor after the server accepted", async () => {
    const src = source(async () => ({ workouts: [run("1"), run("2")], nextCursor: "token-1" }));
    const api = { importWorkouts: jest.fn().mockResolvedValue({ created: 2, updated: 0 }), importWeights: jest.fn(), ...noNights };
    const state = memoryState();
    const sync = new HealthSync(src, api, state, () => NOW);

    const outcome = await sync.sync();

    expect(src.readSince).toHaveBeenCalledWith(null, new Date("2026-10-20T08:00:00Z"));
    expect(api.importWorkouts.mock.calls[0][0]).toHaveLength(2);
    expect(outcome).toMatchObject({ created: 2, updated: 0, skipped: 0 });
    expect(state.data.get(CURSOR)).toBe("token-1");
  });

  it("keeps the old cursor when the server refuses, so the next sync repeats", async () => {
    const src = source(async () => ({ workouts: [run("1")], nextCursor: "token-2" }));
    const api = { importWorkouts: jest.fn().mockRejectedValue(new Error("422")), importWeights: jest.fn(), ...noNights };
    const state = memoryState({ [CURSOR]: "token-1" });
    const sync = new HealthSync(src, api, state, () => NOW);

    await expect(sync.sync()).rejects.toThrow("422");
    expect(state.data.get(CURSOR)).toBe("token-1");
    expect(src.readSince).toHaveBeenCalledWith("token-1", expect.any(Date));
  });

  it("skips invalid workouts and sends the rest", async () => {
    const src = source(async () => ({
      workouts: [run("ok"), { ...run("future"), started_at: "2026-11-20T08:00:00Z" }],
      nextCursor: "t",
    }));
    const api = { importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }), importWeights: jest.fn(), ...noNights };
    const outcome = await new HealthSync(src, api, memoryState(), () => NOW).sync();
    expect(outcome.skipped).toBe(1);
    expect(api.importWorkouts.mock.calls[0][0].map((w: { external_id: string }) => w.external_id)).toEqual(["ok"]);
  });

  it("counts workouts the server skipped because they were deleted earlier", async () => {
    const src = source(async () => ({ workouts: [run("1"), run("2")], nextCursor: "t" }));
    const api = {
      importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 1 }),
      importWeights: jest.fn(),
      ...noNights,
    };
    const outcome = await new HealthSync(src, api, memoryState(), () => NOW).sync();
    expect(outcome).toMatchObject({ created: 1, skipped: 0, deleted: 1 });
  });

  it("counts workouts the server rejected as skipped", async () => {
    const src = source(async () => ({
      workouts: [run("1"), run("2"), { ...run("future"), started_at: "2026-11-20T08:00:00Z" }],
      nextCursor: "t",
    }));
    const rejected = [{ index: 1, external_id: "2", reason: "implausible" }];
    const api = {
      importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0, rejected }),
      importWeights: jest.fn(),
      ...noNights,
    };
    const outcome = await new HealthSync(src, api, memoryState(), () => NOW).sync();
    expect(outcome).toMatchObject({ created: 1, skipped: 2, deleted: 0 });
  });

  it("sends nothing when there is nothing new", async () => {
    const api = { importWorkouts: jest.fn(), importWeights: jest.fn(), ...noNights };
    await new HealthSync(source(async () => ({ workouts: [], nextCursor: "t" })), api, memoryState(), () => NOW).sync();
    expect(api.importWorkouts).not.toHaveBeenCalled();
  });

  it("runs one sync at a time", async () => {
    let finish: (r: ReadResult) => void = () => undefined;
    const src = source(() => new Promise((resolve) => (finish = resolve)));
    const api = { importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }), importWeights: jest.fn(), ...noNights };
    const sync = new HealthSync(src, api, memoryState(), () => NOW);

    const first = sync.sync();
    const second = sync.sync();
    while ((src.readSince as jest.Mock).mock.calls.length === 0) await Promise.resolve();
    finish({ workouts: [run("1")], nextCursor: "t" });

    expect(await first).toBe(await second);
    expect(src.readSince).toHaveBeenCalledTimes(1);
  });

  it("disconnect waits for a running sync, so nothing is written afterwards", async () => {
    let finish: (r: ReadResult) => void = () => undefined;
    const src = source(() => new Promise((resolve) => (finish = resolve)));
    const state = memoryState({ "buddy-coach.health.health_connect.connected": "true" });
    const sync = new HealthSync(src, { importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }), importWeights: jest.fn(), ...noNights }, state, () => NOW);

    const running = sync.sync();
    while ((src.readSince as jest.Mock).mock.calls.length === 0) await Promise.resolve();
    const stopped = sync.disconnect();
    finish({ workouts: [run("1")], nextCursor: "t" });
    await running;
    await stopped;
    expect(state.data.size).toBe(0);
  });

  it("sends smart-scale weights from their own cursor and counts the new ones", async () => {
    const reading = { external_id: "W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 };
    const src = source(
      async () => ({ workouts: [], nextCursor: "t" }),
      async () => ({ weights: [reading], nextCursor: "w-2" }),
    );
    const api = {
      importWorkouts: jest.fn(),
      importWeights: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0 }),
      ...noNights,
    };
    const state = memoryState({ [WEIGHT_CURSOR]: "w-1" });

    const outcome = await new HealthSync(src, api, state, () => NOW).sync();

    expect(src.readWeightsSince).toHaveBeenCalledWith("w-1", new Date("2026-10-20T08:00:00Z"));
    expect(api.importWeights).toHaveBeenCalledWith([{ ...reading, source: "health_connect" }]);
    expect(outcome.weights).toBe(1);
    expect(state.data.get(WEIGHT_CURSOR)).toBe("w-2");
  });

  it("keeps the weight cursor when the server refuses the weights", async () => {
    const reading = { external_id: "W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 };
    const src = source(
      async () => ({ workouts: [], nextCursor: "t" }),
      async () => ({ weights: [reading], nextCursor: "w-2" }),
    );
    const api = { importWorkouts: jest.fn(), importWeights: jest.fn().mockRejectedValue(new Error("500")), ...noNights };
    const state = memoryState({ [WEIGHT_CURSOR]: "w-1" });
    await expect(new HealthSync(src, api, state, () => NOW).sync()).rejects.toThrow("500");
    expect(state.data.get(WEIGHT_CURSOR)).toBe("w-1");
  });

  it("connect remembers access; disconnect forgets the cursors", async () => {
    const state = memoryState();
    const sync = new HealthSync(
      source(
        async () => ({ workouts: [], nextCursor: "t" }),
        async () => ({ weights: [], nextCursor: "w" }),
      ),
      { importWorkouts: jest.fn(), importWeights: jest.fn(), ...noNights },
      state,
      () => NOW,
    );
    expect(await sync.isConnected()).toBe(false);
    await sync.connect();
    await sync.sync();
    expect(await sync.isConnected()).toBe(true);
    expect(state.data.get(WEIGHT_CURSOR)).toBe("w");
    await sync.disconnect();
    expect(await sync.isConnected()).toBe(false);
    expect(state.data.size).toBe(0);
  });

  describe("sleep and recovery", () => {
    const CHOSEN = "buddy-coach.health.health_connect.recovery";
    const CONNECTED = "buddy-coach.health.health_connect.connected";
    const HOUR = 3_600_000;
    const wake = NOW.getTime() - 2 * HOUR;
    const readings = { asleep: [{ app: "a", start: wake - 7 * HOUR, end: wake }], hrv: [], resting: [] };
    const nights = [{ started_at: "2026-11-18T23:00:00.000Z", ended_at: "2026-11-19T06:00:00.000Z", sleep_min: 420 }];

    function setup(state = memoryState({ [CHOSEN]: "true" })) {
      const src = source(async () => ({ workouts: [run("1")], nextCursor: "t" }));
      (src.readRecoverySince as jest.Mock).mockResolvedValue(readings);
      const api = {
        importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }),
        importWeights: jest.fn(),
        importNights: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0 }),
        deleteNights: jest.fn().mockResolvedValue(undefined),
      };
      return { src, api, state, sync: new HealthSync(src, api, state, () => NOW) };
    }

    it("reads nothing of it until it is chosen", async () => {
      const { src, api, sync } = setup(memoryState());
      expect(await sync.recoveryChosen()).toBe(false);
      expect(await sync.sync()).toMatchObject({ created: 1, nights: 0, nightsFailed: false });
      expect(src.readRecoverySince).not.toHaveBeenCalled();
      expect(src.connectRecovery).not.toHaveBeenCalled();
      expect(api.importNights).not.toHaveBeenCalled();
    });

    it("sends the last days' nights, the same each time", async () => {
      const { src, api, state, sync } = setup();
      expect(await sync.sync()).toMatchObject({ nights: 1, nightsFailed: false });
      api.importNights.mockResolvedValue({ created: 0, updated: 0, skipped: 0 });
      expect(await sync.sync()).toMatchObject({ nights: 0, nightsFailed: false });
      expect(src.readRecoverySince).toHaveBeenCalledWith(new Date("2026-11-10T08:00:00Z"));
      expect(api.importNights.mock.calls).toEqual([
        ["health_connect", nights],
        ["health_connect", nights],
      ]);
      // Nothing of the nights stays on the phone.
      expect([...state.data.keys()].sort()).toEqual([CURSOR, "buddy-coach.health.health_connect.last_sync", CHOSEN].sort());
    });

    it("sends no empty request", async () => {
      const { src, api, sync } = setup();
      (src.readRecoverySince as jest.Mock).mockResolvedValue({ asleep: [], hrv: [], resting: [] });
      expect(await sync.sync()).toMatchObject({ nights: 0, nightsFailed: false });
      expect(api.importNights).not.toHaveBeenCalled();
    });

    it.each(["reading", "sending"])("still syncs workouts and weights when %s sleep fails", async (what) => {
      const { src, api, state, sync } = setup();
      (src.readWeightsSince as jest.Mock).mockResolvedValue({
        weights: [{ external_id: "W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 }],
        nextCursor: "w-2",
      });
      api.importWeights.mockResolvedValue({ created: 1, updated: 0, skipped: 0 });
      const failing = what === "reading" ? (src.readRecoverySince as jest.Mock) : api.importNights;
      failing.mockRejectedValue(new Error("down"));
      expect(await sync.sync()).toMatchObject({ created: 1, weights: 1, nights: 0, nightsFailed: true });
      expect(state.data.get(CURSOR)).toBe("t");
      expect(state.data.get(WEIGHT_CURSOR)).toBe("w-2");
    });

    it("stays off when the phone allows none of it", async () => {
      const { src, sync } = setup(memoryState());
      (src.connectRecovery as jest.Mock).mockResolvedValue(false);
      expect(await sync.chooseRecovery()).toBe(false);
      expect(await sync.recoveryChosen()).toBe(false);
    });

    it("is chosen once access was given, and ends a sync that began without it", async () => {
      const { src, api, sync } = setup(memoryState({ [CONNECTED]: "true" }));
      let finish: (r: ReadResult) => void = () => undefined;
      (src.readSince as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const before = sync.sync();
      while ((src.readSince as jest.Mock).mock.calls.length === 0) await Promise.resolve();
      const chosen = sync.chooseRecovery();
      finish({ workouts: [], nextCursor: "t" });
      expect(await chosen).toBe(true);
      expect((await before).nights).toBe(0);
      expect((await sync.sync()).nights).toBe(1);
      expect(api.importNights).toHaveBeenCalledTimes(1);
    });

    it("switched off while reading, sends nothing and deletes what was sent", async () => {
      const { src, api, sync } = setup();
      let finish: (r: typeof readings) => void = () => undefined;
      (src.readRecoverySince as jest.Mock).mockImplementation(() => new Promise((resolve) => (finish = resolve)));
      const running = sync.sync();
      while ((src.readRecoverySince as jest.Mock).mock.calls.length === 0) await Promise.resolve();
      const ended = sync.endRecovery();
      finish(readings);
      await running;
      await ended;
      expect(api.importNights).not.toHaveBeenCalled();
      expect(api.deleteNights).toHaveBeenCalledWith("health_connect");
      expect(await sync.recoveryChosen()).toBe(false);
    });

    it("stays chosen when the server could not delete, so it can be switched off again", async () => {
      const { api, sync } = setup();
      api.deleteNights.mockRejectedValueOnce(new Error("Offline"));
      await expect(sync.endRecovery()).rejects.toThrow("Offline");
      expect(await sync.recoveryChosen()).toBe(true);
      await sync.endRecovery();
      expect(await sync.recoveryChosen()).toBe(false);
    });

    it("does not bring the choice back when the session ended during the deletion", async () => {
      const { api, state, sync } = setup();
      api.deleteNights.mockImplementationOnce(async () => {
        await forgetConnection(state); // logged out
        throw new Error("Session expired");
      });
      await expect(sync.endRecovery()).rejects.toThrow("Session expired");
      expect(await sync.recoveryChosen()).toBe(false);
    });

    it("sends nothing in a sync that starts during the deletion", async () => {
      const { api, sync } = setup();
      let deleted: () => void = () => undefined;
      api.deleteNights.mockImplementationOnce(() => new Promise<void>((resolve) => (deleted = resolve)));
      const ended = sync.endRecovery();
      while (api.deleteNights.mock.calls.length === 0) await Promise.resolve();
      expect((await sync.sync()).nights).toBe(0);
      deleted();
      await ended;
      expect(api.importNights).not.toHaveBeenCalled();
    });

    it("deletes on the server when the phone stops syncing, and only if it was chosen", async () => {
      const chosen = setup();
      await chosen.sync.disconnect();
      expect(chosen.api.deleteNights).toHaveBeenCalledTimes(1);
      expect(chosen.state.data.size).toBe(0);
      const never = setup(memoryState());
      await never.sync.disconnect();
      expect(never.api.deleteNights).not.toHaveBeenCalled();
    });

    it("stays off when the session ended while the phone was asking", async () => {
      const { src, state, sync } = setup(memoryState({ [CONNECTED]: "true" }));
      (src.connectRecovery as jest.Mock).mockImplementation(async () => {
        await forgetConnection(state);
        return true;
      });
      expect(await sync.chooseRecovery()).toBe(false);
      expect(await sync.recoveryChosen()).toBe(false);
    });

    it("forgets the connection and the choice at logout, and keeps the cursors", async () => {
      const state = memoryState({ [CONNECTED]: "true", [CHOSEN]: "true", [CURSOR]: "t", [WEIGHT_CURSOR]: "w" });
      await forgetConnection(state);
      expect([...state.data.keys()].sort()).toEqual([CURSOR, WEIGHT_CURSOR].sort());
    });
  });
});
