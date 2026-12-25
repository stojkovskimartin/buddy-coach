import { setAthleteZone, todayIn } from "@buddy/shared";

import { MAX_NIGHTS, toNights, type AsleepTime, type Reading } from "../src/health/recovery";
import appConfig from "../app.json";

const NOW = new Date("2026-11-19T08:00:00Z");
const ms = (time: string) => Date.parse(`${time}:00Z`);
const asleep = (start: string, end: string, app = "watch"): AsleepTime => ({ app, start: ms(start), end: ms(end) });
const reading = (at: string, value: number, app = "watch"): Reading => ({ app, at: ms(at), value });
const nights = (asleep: AsleepTime[], hrv: Reading[] = [], resting: Reading[] = []) =>
  toNights({ asleep, hrv, resting }, "apple_health", NOW);

describe("toNights", () => {
  it("adds up the time asleep of one night over midnight, without the gaps", () => {
    expect(
      nights([
        asleep("2026-11-19T01:00", "2026-11-19T06:00"),
        asleep("2026-11-18T22:30", "2026-11-19T00:30"), // up for half an hour
      ]),
    ).toEqual([{ started_at: "2026-11-18T22:30:00.000Z", ended_at: "2026-11-19T06:00:00.000Z", sleep_min: 420 }]);
  });

  it("keeps a nap apart from the night, and a gap of exactly 2 hours in it", () => {
    const found = nights([
      asleep("2026-11-18T00:00", "2026-11-18T03:00"),
      asleep("2026-11-18T05:00", "2026-11-18T07:00"),
      asleep("2026-11-18T13:00", "2026-11-18T13:30"),
    ]);
    expect(found.map((n) => n.sleep_min)).toEqual([30, 300]);
  });

  it("counts time an app recorded twice once, and keeps two apps apart for the server", () => {
    const found = nights([
      asleep("2026-11-19T00:00", "2026-11-19T06:00"),
      asleep("2026-11-19T01:00", "2026-11-19T02:00"),
      asleep("2026-11-19T05:00", "2026-11-19T07:00"),
      asleep("2026-11-19T00:00", "2026-11-19T06:30", "mat"),
    ]);
    expect(found.map((n) => n.sleep_min)).toEqual([420, 390]);
  });

  it("averages the HRV of the night only, from the app that recorded the sleep", () => {
    const [night] = nights(
      [asleep("2026-11-19T00:00", "2026-11-19T06:00")],
      [
        reading("2026-11-19T01:00", 40),
        reading("2026-11-19T03:00", 51),
        reading("2026-11-19T03:00", 90, "strap"),
        reading("2026-11-19T04:00", 90, "strap"),
        reading("2026-11-19T04:30", 90, "strap"),
        reading("2026-11-19T07:30", 20), // awake
      ],
    );
    expect(night).toMatchObject({ hrv_ms: 45.5, hrv_method: "sdnn" });
  });

  it("takes the HRV of the app with the most readings when the sleep app has none", () => {
    const hrv = [
      reading("2026-11-19T01:00", 90, "strap"),
      reading("2026-11-19T02:00", 40, "watch"),
      reading("2026-11-19T03:00", 42, "watch"),
    ];
    const sleep = [asleep("2026-11-19T00:00", "2026-11-19T06:00", "sleep app")];
    expect(nights(sleep, hrv)[0]).toMatchObject({ hrv_ms: 41 });
    expect(nights(sleep, [...hrv].reverse())).toEqual(nights(sleep, hrv)); // whatever the order
  });

  it("names RMSSD for Health Connect, and no method without HRV", () => {
    const sleep = [asleep("2026-11-19T00:00", "2026-11-19T06:00")];
    const hrv = [reading("2026-11-19T01:00", 60)];
    expect(toNights({ asleep: sleep, hrv, resting: [] }, "health_connect", NOW)[0]).toMatchObject({
      hrv_ms: 60,
      hrv_method: "rmssd",
    });
    expect(nights(sleep)[0]).not.toHaveProperty("hrv_method");
  });

  it("sends the resting heart rate as a measurement of its own", () => {
    expect(nights([], [], [reading("2026-11-19T04:00", 51)])).toEqual([
      { ended_at: "2026-11-19T04:00:00.000Z", resting_hr: 51 },
    ]);
  });

  it("sends each app's first plausible resting heart rate of a day, the one the server takes", () => {
    setAthleteZone("Pacific/Auckland"); // midnight there is 11:00 UTC
    const often = Array.from({ length: 8 * 24 * 12 }, (_, i) => ({ app: "ring", at: NOW.getTime() - 120_000 - i * 300_000, value: 60 }));
    const found = nights([], [], [
      ...often,
      reading("2026-11-18T11:01", 20, "ring"), // no resting heart rate: not the day's
      reading("2026-11-18T11:02", 48, "ring"),
      reading("2026-11-18T10:59", 47, "ring"), // still the 18th in Auckland
      reading("2026-11-18T12:00", 55, "watch"),
    ]);
    setAthleteZone(null);
    expect(found.length).toBeLessThanOrEqual(2 * 9);
    const days = new Set(found.map((n) => todayIn("Pacific/Auckland", new Date(n.ended_at))));
    expect(days.size).toBe(9); // none pushed out
    const of19 = found.filter((n) => todayIn("Pacific/Auckland", new Date(n.ended_at)) === "2026-11-19");
    expect(of19).toEqual([
      { ended_at: "2026-11-18T12:00:00.000Z", resting_hr: 55 },
      { ended_at: "2026-11-18T11:02:00.000Z", resting_hr: 48 },
    ]);
  });

  it("leaves out what is older than a check-in can use, and what the server would refuse", () => {
    expect(
      nights(
        [
          asleep("2026-11-11T00:00", "2026-11-11T07:59"), // may have been cut off
          asleep("2026-11-19T02:00", "2026-11-19T02:00"),
          { app: "watch", start: Number.NaN, end: Number.NaN },
        ],
        [],
        [reading("2026-11-10T08:00", 50), reading("2026-11-19T04:00", 0), reading("2026-11-19T04:00", 301)],
      ),
    ).toEqual([]);
    const [night] = nights([asleep("2026-11-19T00:00", "2026-11-19T06:00")], [reading("2026-11-19T01:00", 1001)]);
    expect(night).not.toHaveProperty("hrv_ms");
  });

  it("never sends more than one request takes: every night, then the newest heart rates", () => {
    const hearts = Array.from({ length: 150 }, (_, i) => ({ app: `app ${i}`, at: NOW.getTime() - i * 60_000, value: 50 }));
    const found = nights([asleep("2026-11-19T00:00", "2026-11-19T06:00")], [], hearts);
    expect(found).toHaveLength(MAX_NIGHTS);
    expect(found[0]).toHaveProperty("sleep_min", 360);
    expect(found[1]!.ended_at).toBe(NOW.toISOString());
  });
});

it("declares on Android exactly what is read, and says on the iPhone what sleep is for", () => {
  expect(appConfig.expo.android.permissions.map((p) => p.replace("android.permission.health.", "")).sort()).toEqual(
    [
      "READ_ACTIVE_CALORIES_BURNED",
      "READ_DISTANCE",
      "READ_EXERCISE",
      "READ_HEALTH_DATA_IN_BACKGROUND", // only once syncing while the app is closed is switched on
      "READ_HEART_RATE",
      "READ_HEART_RATE_VARIABILITY",
      "READ_RESTING_HEART_RATE",
      "READ_SLEEP",
      "READ_WEIGHT",
    ],
  );
  expect(JSON.stringify(appConfig.expo.plugins)).toMatch(
    /If you switch on sleep and recovery, it also reads your sleep, heart rate variability and resting heart rate/,
  );
});
