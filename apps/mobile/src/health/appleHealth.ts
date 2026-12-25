/**
 * Apple Health (HealthKit) on iPhone: Apple Watch and every app that writes workouts there
 * (Garmin, WHOOP, Polar, Huawei, Xiaomi, Strava, ...), and smart scales that write body weight
 * (Withings, Eufy, Renpho, ...). Sleep, HRV and resting heart rate only when chosen. Read-only.
 */
import { healthKitActivity } from "./activityMapping";
import type { RecoveryReadings } from "./recovery";
import type { Availability, HealthSource, RawWorkout, ReadResult, WeightReadResult } from "./types";
import { toKilocalories, toKilometers, toMinutes } from "./units";

type HealthKit = typeof import("@kingstinct/react-native-healthkit");

/** The native module is missing in Expo Go; health sync then reports "unavailable". */
function load(): HealthKit | null {
  try {
    return require("@kingstinct/react-native-healthkit") as HealthKit;
  } catch {
    return null;
  }
}

/** `AuthorizationRequestStatus.shouldRequest`: the user was never asked for these types. */
const SHOULD_REQUEST = 1;

const READ = [
  "HKWorkoutTypeIdentifier",
  "HKQuantityTypeIdentifierHeartRate",
  "HKQuantityTypeIdentifierBodyMass",
] as const;

const READ_RECOVERY = [
  "HKCategoryTypeIdentifierSleepAnalysis",
  "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
  "HKQuantityTypeIdentifierRestingHeartRate",
] as const;

/** What wakes the closed app. Heart rate would wake it all day; HRV and resting heart rate are read
 * with the night. */
const WATCHED = ["HKWorkoutTypeIdentifier", "HKQuantityTypeIdentifierBodyMass"] as const;
const WATCHED_RECOVERY = "HKCategoryTypeIdentifierSleepAnalysis";
/** `UpdateFrequency.hourly`: at most one wake-up an hour per type. */
const HOURLY = 2;

/** `HKCategoryValueSleepAnalysis`: asleep without a stage, core, deep and REM; not 0 (in bed) and
 * not 2 (awake). */
const ASLEEP: readonly number[] = [1, 3, 4, 5];

interface Sample {
  startDate: Date;
  endDate: Date;
  sourceRevision?: { source: { bundleIdentifier: string } };
}

const appOf = (sample: Sample) => sample.sourceRevision?.source.bundleIdentifier ?? "";

export function appleHealthSource(healthKit: HealthKit | null = load()): HealthSource {
  return {
    platform: "apple_health",

    async availability(): Promise<Availability> {
      return healthKit?.isHealthDataAvailable() ? "available" : "unavailable";
    },

    async connect(): Promise<boolean> {
      if (!healthKit) return false;
      // HealthKit never tells whether reading was allowed; a denial simply looks like no data.
      return healthKit.requestAuthorization({ toRead: READ });
    },

    async readSince(cursor: string | null, since: Date): Promise<ReadResult> {
      if (!healthKit) return { workouts: [], nextCursor: cursor };
      const result = await healthKit.queryWorkoutSamplesWithAnchor({
        limit: 0,
        ...(cursor ? { anchor: cursor } : { filter: { date: { startDate: since } } }),
      });
      const workouts: RawWorkout[] = [];
      try {
        for (const proxy of result.workouts) {
          const sample = proxy.toJSON();
          const heartRate = await proxy.getStatistic(
            "HKQuantityTypeIdentifierHeartRate",
            "count/min",
          );
          const minutes = toMinutes(sample.duration.quantity, sample.duration.unit);
          if (minutes !== null) {
            const indoor = sample.metadata?.HKIndoorWorkout === true;
            workouts.push({
              external_id: sample.uuid,
              activity: healthKitActivity(sample.workoutActivityType, indoor),
              started_at: new Date(sample.startDate).toISOString(),
              duration_min: minutes,
              distance_km: sample.totalDistance
                ? toKilometers(sample.totalDistance.quantity, sample.totalDistance.unit)
                : null,
              kcal: sample.totalEnergyBurned
                ? toKilocalories(sample.totalEnergyBurned.quantity, sample.totalEnergyBurned.unit)
                : null,
              avg_hr: heartRate?.averageQuantity?.quantity ?? null,
              max_hr: heartRate?.maximumQuantity?.quantity ?? null,
            });
          }
        }
      } finally {
        // Native objects are released on every path, also when a statistic query fails.
        for (const proxy of result.workouts) proxy.dispose();
      }
      return { workouts, nextCursor: result.newAnchor };
    },

    async needsWeightAccess(): Promise<boolean> {
      if (!healthKit) return false;
      const status = await healthKit.getRequestStatusForAuthorization({
        toRead: ["HKQuantityTypeIdentifierBodyMass"],
      });
      return status === SHOULD_REQUEST;
    },

    async readWeightsSince(cursor: string | null, since: Date): Promise<WeightReadResult> {
      if (!healthKit) return { weights: [], nextCursor: cursor };
      const result = await healthKit.queryQuantitySamplesWithAnchor("HKQuantityTypeIdentifierBodyMass", {
        limit: 0,
        unit: "kg",
        ...(cursor ? { anchor: cursor } : { filter: { date: { startDate: since } } }),
      });
      return {
        weights: result.samples.map((s) => ({
          external_id: s.uuid,
          measured_at: new Date(s.startDate).toISOString(),
          weight_kg: s.quantity,
        })),
        nextCursor: result.newAnchor,
      };
    },

    async connectRecovery(): Promise<boolean> {
      if (!healthKit) return false;
      return healthKit.requestAuthorization({ toRead: READ_RECOVERY });
    },

    async readRecoverySince(since: Date): Promise<RecoveryReadings> {
      if (!healthKit) return { asleep: [], hrv: [], resting: [] };
      const window = { limit: 0, filter: { date: { startDate: since } } };
      const [sleep, hrv, resting] = await Promise.all([
        healthKit.queryCategorySamples("HKCategoryTypeIdentifierSleepAnalysis", window),
        healthKit.queryQuantitySamples("HKQuantityTypeIdentifierHeartRateVariabilitySDNN", { ...window, unit: "ms" }),
        healthKit.queryQuantitySamples("HKQuantityTypeIdentifierRestingHeartRate", { ...window, unit: "count/min" }),
      ]);
      // A sample may span the day it was measured on; its middle is on that day in any case.
      const reading = (sample: Sample & { quantity: number }) => ({
        app: appOf(sample),
        at: (sample.startDate.getTime() + sample.endDate.getTime()) / 2,
        value: sample.quantity,
      });
      return {
        asleep: sleep
          .filter((s) => ASLEEP.includes(s.value))
          .map((s) => ({ app: appOf(s), start: s.startDate.getTime(), end: s.endDate.getTime() })),
        hrv: hrv.map(reading),
        resting: resting.map(reading),
      };
    },

    async allowBackground(): Promise<boolean> {
      return healthKit !== null; // iPhones do not ask: what may be read may be read in the background
    },

    async canReadInBackground(): Promise<boolean> {
      // A locked iPhone encrypts Apple Health and the login tokens.
      return healthKit ? healthKit.isProtectedDataAvailableAsync() : false;
    },

    async watch(recovery: boolean, wake: () => void): Promise<void> {
      if (!healthKit) return;
      const types = recovery ? [...WATCHED, WATCHED_RECOVERY] as const : WATCHED;
      await healthKit.configureBackgroundTypes([...types], HOURLY);
      for (const type of types) healthKit.subscribeToChanges(type, wake);
    },

    async unwatch(): Promise<void> {
      await healthKit?.clearBackgroundTypes();
      await healthKit?.disableAllBackgroundDelivery();
    },
  };
}
