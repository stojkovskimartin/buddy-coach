import { appleHealthSource } from "../src/health/appleHealth";
import { healthConnectSource } from "../src/health/healthConnect";

const SINCE = new Date("2026-10-20T00:00:00Z");

describe("while the app is closed", () => {
  const TYPES = ["HKWorkoutTypeIdentifier", "HKQuantityTypeIdentifierBodyMass"];
  const SLEEP = "HKCategoryTypeIdentifierSleepAnalysis";

  it.each([
    [false, TYPES],
    [true, [...TYPES, SLEEP]],
  ])("Apple Health wakes the app at most hourly, for sleep only when chosen (%p)", async (recovery, types) => {
    const kit = { configureBackgroundTypes: jest.fn(async () => true), subscribeToChanges: jest.fn() };
    const wake = jest.fn();
    await appleHealthSource(kit as never).watch(recovery, wake);
    expect(kit.configureBackgroundTypes).toHaveBeenCalledWith(types, 2);
    expect(kit.subscribeToChanges.mock.calls).toEqual(types.map((type) => [type, wake]));
  });

  it("Apple Health stops waking the app", async () => {
    const kit = { clearBackgroundTypes: jest.fn(), disableAllBackgroundDelivery: jest.fn() };
    await appleHealthSource(kit as never).unwatch();
    expect(kit.clearBackgroundTypes).toHaveBeenCalled();
    expect(kit.disableAllBackgroundDelivery).toHaveBeenCalled();
  });

  it.each([true, false])("an iPhone reads only while it is unlocked (%p)", async (unlocked) => {
    const kit = { isProtectedDataAvailableAsync: async () => unlocked };
    expect(await appleHealthSource(kit as never).canReadInBackground()).toBe(unlocked);
  });

  it.each([true, false])("Health Connect has a permission of its own for it (granted: %p)", async (granted) => {
    const permission = { accessType: "read", recordType: "BackgroundAccessPermission" };
    const given = [{ accessType: "read", recordType: "ExerciseSession" }, ...(granted ? [permission] : [])];
    const hc = {
      initialize: async () => true,
      requestPermission: jest.fn(async () => given),
      getGrantedPermissions: async () => given,
    };
    const source = healthConnectSource(hc as never);
    expect(await source.allowBackground()).toBe(granted);
    expect(hc.requestPermission).toHaveBeenCalledWith([permission]);
    expect(await source.canReadInBackground()).toBe(granted);
  });

  it.each([appleHealthSource(null), healthConnectSource(null)])("is not offered without the native module", async (source) => {
    expect(await source.allowBackground()).toBe(false);
    expect(await source.canReadInBackground()).toBe(false);
    await source.watch(true, jest.fn());
    await source.unwatch();
  });
});

describe("appleHealthSource", () => {
  function fakeHealthKit(overrides: Record<string, unknown> = {}) {
    const proxy = {
      toJSON: () => ({
        uuid: "HK-1",
        workoutActivityType: 13,
        startDate: new Date("2026-11-18T07:00:00Z"),
        duration: { quantity: 3600, unit: "s" },
        totalDistance: { quantity: 30000, unit: "meters" },
        totalEnergyBurned: { quantity: 800, unit: "kcal" },
        metadata: { HKIndoorWorkout: true },
      }),
      getStatistic: jest.fn().mockResolvedValue({
        averageQuantity: { quantity: 140, unit: "count/min" },
        maximumQuantity: { quantity: 165, unit: "count/min" },
      }),
      dispose: jest.fn(),
    };
    return {
      proxy,
      module: {
        isHealthDataAvailable: () => true,
        requestAuthorization: jest.fn().mockResolvedValue(true),
        queryWorkoutSamplesWithAnchor: jest.fn().mockResolvedValue({
          workouts: [proxy],
          deletedSamples: [],
          newAnchor: "anchor-2",
        }),
        ...overrides,
      },
    };
  }

  it("asks to read workouts, heart rate and body weight only", async () => {
    const { module } = fakeHealthKit();
    await appleHealthSource(module as never).connect();
    expect(module.requestAuthorization).toHaveBeenCalledWith({
      toRead: ["HKWorkoutTypeIdentifier", "HKQuantityTypeIdentifierHeartRate", "HKQuantityTypeIdentifierBodyMass"],
    });
  });

  it("needs weight access only while body weight was never asked for", async () => {
    const getRequestStatusForAuthorization = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const source = appleHealthSource(fakeHealthKit({ getRequestStatusForAuthorization }).module as never);
    expect(await source.needsWeightAccess()).toBe(true);
    expect(await source.needsWeightAccess()).toBe(false);
    expect(getRequestStatusForAuthorization).toHaveBeenCalledWith({ toRead: ["HKQuantityTypeIdentifierBodyMass"] });
  });

  it("reads scale weights in kg, first from a date and then from the anchor", async () => {
    const queryQuantitySamplesWithAnchor = jest.fn().mockResolvedValue({
      samples: [{ uuid: "HK-W1", startDate: new Date("2026-11-19T06:30:00Z"), quantity: 77.6 }],
      deletedSamples: [],
      newAnchor: "w-anchor-2",
    });
    const source = appleHealthSource(fakeHealthKit({ queryQuantitySamplesWithAnchor }).module as never);

    const first = await source.readWeightsSince(null, SINCE);
    expect(queryQuantitySamplesWithAnchor).toHaveBeenLastCalledWith("HKQuantityTypeIdentifierBodyMass", {
      limit: 0,
      unit: "kg",
      filter: { date: { startDate: SINCE } },
    });
    expect(first).toEqual({
      weights: [{ external_id: "HK-W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 }],
      nextCursor: "w-anchor-2",
    });

    await source.readWeightsSince("w-anchor-2", SINCE);
    expect(queryQuantitySamplesWithAnchor).toHaveBeenLastCalledWith("HKQuantityTypeIdentifierBodyMass", {
      limit: 0,
      unit: "kg",
      anchor: "w-anchor-2",
    });
  });

  it("reads a window first, then from the anchor, and converts units", async () => {
    const { module, proxy } = fakeHealthKit();
    const source = appleHealthSource(module as never);

    const first = await source.readSince(null, SINCE);
    expect(module.queryWorkoutSamplesWithAnchor).toHaveBeenLastCalledWith({
      limit: 0,
      filter: { date: { startDate: SINCE } },
    });
    expect(first).toEqual({
      nextCursor: "anchor-2",
      workouts: [
        {
          external_id: "HK-1",
          activity: "indoor_cycling",
          started_at: "2026-11-18T07:00:00.000Z",
          duration_min: 60,
          distance_km: 30,
          kcal: 800,
          avg_hr: 140,
          max_hr: 165,
        },
      ],
    });
    expect(proxy.dispose).toHaveBeenCalled();

    await source.readSince("anchor-2", SINCE);
    expect(module.queryWorkoutSamplesWithAnchor).toHaveBeenLastCalledWith({ limit: 0, anchor: "anchor-2" });
  });

  it("releases every native workout object even when a statistic query fails", async () => {
    const { module, proxy } = fakeHealthKit();
    const second = { ...proxy, dispose: jest.fn() };
    proxy.getStatistic.mockRejectedValueOnce(new Error("HealthKit busy"));
    module.queryWorkoutSamplesWithAnchor.mockResolvedValueOnce({
      workouts: [proxy, second],
      deletedSamples: [],
      newAnchor: "a",
    });
    await expect(appleHealthSource(module as never).readSince(null, SINCE)).rejects.toThrow("busy");
    expect(proxy.dispose).toHaveBeenCalled();
    expect(second.dispose).toHaveBeenCalled();
  });

  it("asks for sleep, HRV and resting heart rate only when they are chosen", async () => {
    const { module } = fakeHealthKit();
    expect(await appleHealthSource(module as never).connectRecovery()).toBe(true);
    expect(module.requestAuthorization.mock.calls).toEqual([
      [
        {
          toRead: [
            "HKCategoryTypeIdentifierSleepAnalysis",
            "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
            "HKQuantityTypeIdentifierRestingHeartRate",
          ],
        },
      ],
    ]);
  });

  it("reads time asleep in every stage, never in bed or awake, with HRV and resting heart rate", async () => {
    const at = (time: string) => new Date(`2026-11-19T${time}:00Z`);
    const sourceRevision = { source: { name: "Watch", bundleIdentifier: "com.apple.health.W" } };
    const sleep = (value: number, start: string, end: string) => ({
      value,
      startDate: at(start),
      endDate: at(end),
      sourceRevision,
    });
    const queryCategorySamples = jest.fn().mockResolvedValue([
      sleep(0, "00:00", "07:00"), // in bed
      sleep(1, "00:10", "01:00"),
      sleep(2, "01:00", "01:20"), // awake
      sleep(3, "01:20", "02:00"),
      sleep(4, "02:00", "03:00"),
      sleep(5, "03:00", "04:00"),
    ]);
    const queryQuantitySamples = jest.fn(async (type: string) =>
      type === "HKQuantityTypeIdentifierHeartRateVariabilitySDNN"
        ? [{ quantity: 48.2, startDate: at("02:00"), endDate: at("02:02"), sourceRevision }]
        : [{ quantity: 51, startDate: at("00:00"), endDate: at("08:00"), sourceRevision }],
    );
    const { module } = fakeHealthKit({ queryCategorySamples, queryQuantitySamples });
    const found = await appleHealthSource(module as never).readRecoverySince(SINCE);

    const app = "com.apple.health.W";
    const time = (start: string, end: string) => ({ app, start: at(start).getTime(), end: at(end).getTime() });
    expect(found).toEqual({
      asleep: [time("00:10", "01:00"), time("01:20", "02:00"), time("02:00", "03:00"), time("03:00", "04:00")],
      hrv: [{ app, at: at("02:01").getTime(), value: 48.2 }],
      resting: [{ app, at: at("04:00").getTime(), value: 51 }], // the middle of what it covers
    });
    const window = { limit: 0, filter: { date: { startDate: SINCE } } };
    expect(queryCategorySamples).toHaveBeenCalledWith("HKCategoryTypeIdentifierSleepAnalysis", window);
    expect(queryQuantitySamples.mock.calls).toEqual([
      ["HKQuantityTypeIdentifierHeartRateVariabilitySDNN", { ...window, unit: "ms" }],
      ["HKQuantityTypeIdentifierRestingHeartRate", { ...window, unit: "count/min" }],
    ]);
  });

  it("is unavailable without the native module (Expo Go)", async () => {
    const source = appleHealthSource(null);
    expect(await source.availability()).toBe("unavailable");
    expect(await source.connect()).toBe(false);
    expect(await source.connectRecovery()).toBe(false);
    expect(await source.readRecoverySince(SINCE)).toEqual({ asleep: [], hrv: [], resting: [] });
  });
});

describe("healthConnectSource", () => {
  const session = (id: string) => ({
    metadata: { id, dataOrigin: "com.garmin.android.apps.connectmobile" },
    exerciseType: 56,
    startTime: "2026-11-18T07:00:00Z",
    endTime: "2026-11-18T07:45:00Z",
  });

  function fakeHealthConnect(overrides: Record<string, unknown> = {}) {
    return {
      SdkAvailabilityStatus: {
        SDK_UNAVAILABLE: 1,
        SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2,
        SDK_AVAILABLE: 3,
      },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      requestPermission: jest.fn().mockResolvedValue([{ accessType: "read", recordType: "ExerciseSession" }]),
      readRecords: jest
        .fn()
        .mockResolvedValueOnce({ records: [session("S1")], pageToken: "p2" })
        .mockResolvedValueOnce({ records: [session("S2")], pageToken: "" }),
      getChanges: jest.fn().mockResolvedValue({
        upsertionChanges: [],
        deletionChanges: [],
        nextChangesToken: "token-1",
        changesTokenExpired: false,
        hasMore: false,
      }),
      aggregateRecord: jest.fn(async ({ recordType }: { recordType: string }) => {
        if (recordType === "HeartRate") return { BPM_AVG: 152, BPM_MAX: 171, BPM_MIN: 90, MEASUREMENTS_COUNT: 300 };
        if (recordType === "Distance") return { DISTANCE: { inKilometers: 9.1 } };
        throw Object.assign(new Error("permission not granted"), { code: "PERMISSION_ERROR" });
      }),
      ...overrides,
    };
  }

  it("reports when Health Connect needs an update", async () => {
    const hc = fakeHealthConnect({ getSdkStatus: jest.fn().mockResolvedValue(2) });
    expect(await healthConnectSource(hc as never).availability()).toBe("update_required");
  });

  it("first sync takes a token, pages through the window (empty page token ends) and aggregates metrics", async () => {
    const hc = fakeHealthConnect();
    const result = await healthConnectSource(hc as never).readSince(null, SINCE);

    expect(hc.getChanges).toHaveBeenCalledWith({ recordTypes: ["ExerciseSession"] });
    expect(hc.readRecords).toHaveBeenCalledTimes(2);
    expect(result.nextCursor).toBe("token-1");
    expect(result.workouts.map((w) => w.external_id)).toEqual(["S1", "S2"]);
    expect(result.workouts[0]).toMatchObject({
      activity: "running",
      duration_min: 45,
      avg_hr: 152,
      max_hr: 171,
      distance_km: 9.1,
      kcal: null, // no calories permission: the field stays empty
    });
    expect(hc.aggregateRecord).toHaveBeenCalledWith(
      expect.objectContaining({ dataOriginFilter: ["com.garmin.android.apps.connectmobile"] }),
    );
  });

  it("fails the sync on errors other than a missing permission", async () => {
    const hc = fakeHealthConnect({
      aggregateRecord: jest.fn().mockRejectedValue(Object.assign(new Error("busy"), { code: "SERVICE_UNAVAILABLE" })),
    });
    await expect(healthConnectSource(hc as never).readSince(null, SINCE)).rejects.toThrow("busy");

    const denied = fakeHealthConnect({
      aggregateRecord: jest.fn().mockRejectedValue(Object.assign(new Error("no"), { code: "PERMISSION_ERROR" })),
    });
    const result = await healthConnectSource(denied as never).readSince(null, SINCE);
    expect(result.workouts[0]).toMatchObject({ avg_hr: null, distance_km: null, kcal: null });
  });

  it("follows the changes token and re-reads the window when it expired", async () => {
    const changes = fakeHealthConnect({
      getChanges: jest.fn().mockResolvedValue({
        upsertionChanges: [{ record: { recordType: "ExerciseSession", ...session("S3") } }],
        deletionChanges: [],
        nextChangesToken: "token-2",
        changesTokenExpired: false,
        hasMore: false,
      }),
    });
    const next = await healthConnectSource(changes as never).readSince("token-1", SINCE);
    expect(next.workouts.map((w) => w.external_id)).toEqual(["S3"]);
    expect(next.nextCursor).toBe("token-2");
    expect(changes.readRecords).not.toHaveBeenCalled();

    const expired = fakeHealthConnect({
      getChanges: jest
        .fn()
        .mockResolvedValueOnce({ upsertionChanges: [], deletionChanges: [], nextChangesToken: "", changesTokenExpired: true, hasMore: false })
        .mockResolvedValueOnce({ upsertionChanges: [], deletionChanges: [], nextChangesToken: "fresh", changesTokenExpired: false, hasMore: false }),
    });
    const reread = await healthConnectSource(expired as never).readSince("old", SINCE);
    expect(reread.nextCursor).toBe("fresh");
    expect(reread.workouts).toHaveLength(2);
  });

  it("reads scale weights in kg from the changes feed", async () => {
    const hc = fakeHealthConnect({
      readRecords: jest.fn().mockResolvedValue({
        records: [
          { metadata: { id: "HC-W1" }, time: "2026-11-19T06:30:00Z", weight: { inKilograms: 77.6 } },
          { metadata: {}, time: "2026-11-19T06:31:00Z", weight: { inKilograms: 70 } }, // no id: left out
        ],
        pageToken: "",
      }),
    });
    const result = await healthConnectSource(hc as never).readWeightsSince(null, SINCE);
    expect(hc.getChanges).toHaveBeenCalledWith({ recordTypes: ["Weight"] });
    expect(hc.readRecords).toHaveBeenCalledWith("Weight", expect.anything());
    expect(result).toEqual({
      weights: [{ external_id: "HC-W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 }],
      nextCursor: "token-1",
    });
  });

  it("needs weight access until Weight read is granted", async () => {
    const without = fakeHealthConnect({
      getGrantedPermissions: jest.fn().mockResolvedValue([{ accessType: "read", recordType: "ExerciseSession" }]),
    });
    expect(await healthConnectSource(without as never).needsWeightAccess()).toBe(true);
    const granted = fakeHealthConnect({
      getGrantedPermissions: jest.fn().mockResolvedValue([{ accessType: "read", recordType: "Weight" }]),
    });
    expect(await healthConnectSource(granted as never).needsWeightAccess()).toBe(false);
  });

  it("reads no weights, and keeps the cursor, while weight access is not granted", async () => {
    const hc = fakeHealthConnect({
      getChanges: jest.fn().mockRejectedValue(Object.assign(new Error("no"), { code: "PERMISSION_ERROR" })),
    });
    expect(await healthConnectSource(hc as never).readWeightsSince("w-1", SINCE)).toEqual({
      weights: [],
      nextCursor: "w-1",
    });
  });

  describe("sleep and recovery", () => {
    const RECOVERY = ["SleepSession", "HeartRateVariabilityRmssd", "RestingHeartRate"];
    const metadata = { id: "r", dataOrigin: "com.sec.android.app.shealth" };
    const app = metadata.dataOrigin;
    const ms = (time: string) => Date.parse(`2026-11-19T${time}:00Z`);
    const iso = (time: string) => `2026-11-19T${time}:00Z`;

    it("asks for exactly these three, and is refused only when none was allowed", async () => {
      const granted = (...types: string[]) =>
        jest.fn().mockResolvedValue(types.map((recordType) => ({ accessType: "read", recordType })));
      const partly = fakeHealthConnect({ requestPermission: granted("ExerciseSession", "RestingHeartRate") });
      expect(await healthConnectSource(partly as never).connectRecovery()).toBe(true);
      expect(partly.requestPermission).toHaveBeenCalledWith(
        RECOVERY.map((recordType) => ({ accessType: "read", recordType })),
      );
      const refused = fakeHealthConnect({ requestPermission: granted("ExerciseSession") });
      expect(await healthConnectSource(refused as never).connectRecovery()).toBe(false);
    });

    it("reads the asleep stages of a session, or the whole session without stages", async () => {
      const stage = (n: number, start: string, end: string) => ({ stage: n, startTime: iso(start), endTime: iso(end) });
      const records: Record<string, unknown[]> = {
        SleepSession: [
          {
            metadata,
            startTime: iso("00:00"),
            endTime: iso("07:00"),
            stages: [
              stage(1, "00:00", "00:10"), // awake
              stage(4, "00:10", "01:00"), // light
              stage(5, "01:00", "02:00"), // deep
              stage(3, "02:00", "02:10"), // out of bed
              stage(6, "02:10", "03:00"), // REM
              stage(2, "03:00", "06:00"), // sleeping
              stage(0, "06:00", "06:30"), // unknown whether asleep
              stage(7, "06:30", "07:00"), // awake in bed
            ],
          },
          { metadata, startTime: iso("13:00"), endTime: iso("13:30"), stages: [] },
        ],
        HeartRateVariabilityRmssd: [{ metadata, time: iso("07:00"), heartRateVariabilityMillis: 61.5 }],
        RestingHeartRate: [{ metadata, time: iso("07:05"), beatsPerMinute: 49 }],
      };
      const hc = fakeHealthConnect({
        readRecords: jest.fn(async (type: string) => ({ records: records[type], pageToken: "" })),
      });
      const found = await healthConnectSource(hc as never).readRecoverySince(SINCE);
      const time = (start: string, end: string) => ({ app, start: ms(start), end: ms(end) });
      expect(found).toEqual({
        asleep: [
          time("00:00", "00:00"), // where the night begins
          time("00:10", "01:00"),
          time("01:00", "02:00"),
          time("02:10", "03:00"),
          time("03:00", "06:00"),
          time("07:00", "07:00"), // and ends
          time("13:00", "13:30"),
        ],
        hrv: [{ app, at: ms("07:00"), value: 61.5 }],
        resting: [{ app, at: ms("07:05"), value: 49 }],
      });
      for (const type of RECOVERY) {
        expect(hc.readRecords).toHaveBeenCalledWith(
          type,
          expect.objectContaining({ timeRangeFilter: { operator: "after", startTime: SINCE.toISOString() } }),
        );
      }
    });

    it("reads what is allowed when a part is refused, and fails on any other error", async () => {
      const refuse = (code: string) =>
        fakeHealthConnect({
          readRecords: jest.fn(async (type: string) => {
            if (type !== "RestingHeartRate") throw Object.assign(new Error(code), { code });
            return { records: [{ metadata, time: iso("07:05"), beatsPerMinute: 49 }], pageToken: "" };
          }),
        });
      expect(await healthConnectSource(refuse("PERMISSION_ERROR") as never).readRecoverySince(SINCE)).toEqual({
        asleep: [],
        hrv: [],
        resting: [{ app, at: ms("07:05"), value: 49 }],
      });
      await expect(healthConnectSource(refuse("IO_EXCEPTION") as never).readRecoverySince(SINCE)).rejects.toThrow(
        "IO_EXCEPTION",
      );
    });
  });
});
