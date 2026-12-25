/**
 * Sleep, heart rate variability (HRV) and resting heart rate as both stores give them, put
 * together into the nights `POST /recovery/import` takes (ADR-0026). The server decides which day
 * a night belongs to, adds up its parts and leaves out what is implausible.
 */
import type { RecoveryNight } from "@buddy/api-client";
import { athleteDay } from "@buddy/shared";

import type { HealthPlatform } from "./types";

/** Time asleep (never only in bed), from one app. */
export interface AsleepTime {
  app: string;
  start: number;
  end: number;
}

/** One measurement: HRV in ms, or a heart rate per minute. */
export interface Reading {
  app: string;
  at: number;
  value: number;
}

export interface RecoveryReadings {
  asleep: AsleepTime[];
  hrv: Reading[];
  resting: Reading[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A check-in takes values up to 7 days back, so nothing older is read; one day more is, so that
 * the oldest night sent is whole. */
const SEND_DAYS = 8;
export const READ_DAYS = SEND_DAYS + 1;
/** Sleep going on within this gap is the same night (the server's rule). */
const SAME_NIGHT_GAP = 2 * HOUR;
/** The server's limit per request. One request only: a day must not be split over two. */
export const MAX_NIGHTS = 100;
/** HRV is computed in two ways that are never mixed: Apple Health has SDNN, Health Connect RMSSD. */
const HRV_METHOD = { apple_health: "sdnn", health_connect: "rmssd" } as const;

/** What the server takes for a resting heart rate; it leaves out the rest. */
const RESTING_HR = { min: 25, max: 120 };

interface Night {
  app: string;
  start: number;
  end: number;
  asleep: number;
}

/** One app's sleep as nights. Time recorded twice counts once. */
function nightsOf(app: string, times: AsleepTime[]): Night[] {
  const nights: Night[] = [];
  for (const { start, end } of [...times].sort((a, b) => a.start - b.start)) {
    const night = nights.at(-1);
    if (night && start - night.end <= SAME_NIGHT_GAP) {
      night.asleep += Math.max(0, end - Math.max(start, night.end));
      night.end = Math.max(night.end, end);
    } else {
      nights.push({ app, start, end, asleep: end - start });
    }
  }
  return nights.filter((n) => n.asleep >= 60_000);
}

function byApp<T extends { app: string }>(items: T[]): Map<string, T[]> {
  const apps = new Map<string, T[]>();
  for (const item of items) apps.set(item.app, [...(apps.get(item.app) ?? []), item]);
  return apps;
}

/** The night's average HRV from one app (values of two are never averaged): the one that recorded
 * the sleep, else the one with the most readings. HRV measured while awake is another quantity. */
function hrvOf(night: Night, readings: Reading[]): number | null {
  const apps = byApp(readings.filter((r) => r.at >= night.start && r.at <= night.end));
  const most = [...apps.values()].sort((a, b) => b.length - a.length || (a[0]!.app < b[0]!.app ? -1 : 1))[0];
  const chosen = apps.get(night.app) ?? most;
  return chosen ? Math.round((chosen.reduce((sum, r) => sum + r.value, 0) / chosen.length) * 10) / 10 : null;
}

/** Each app's first plausible reading of each day of the athlete's. The server takes the day's first
 * (ADR-0026), so nothing is lost, and an app that writes all day does not push older days out. */
function firstOfDays(resting: Reading[]): Reading[] {
  const first = new Map<string, Reading>();
  for (const r of resting) {
    if (!(r.value >= RESTING_HR.min && r.value <= RESTING_HR.max)) continue;
    const key = `${athleteDay(new Date(r.at))} ${r.app}`;
    const known = first.get(key);
    if (!known || r.at < known.at) first.set(key, r);
  }
  return [...first.values()];
}

/** What to send, the same each time for the same readings, so a repeated send changes nothing. */
export function toNights({ asleep, hrv, resting }: RecoveryReadings, platform: HealthPlatform, now: Date): RecoveryNight[] {
  const from = now.getTime() - SEND_DAYS * DAY;
  // Outside these limits the server refuses the whole request.
  const usableHrv = hrv.filter((r) => r.value > 0 && r.value <= 1000);
  const nights = [...byApp(asleep.filter((a) => a.end >= a.start))]
    .flatMap(([app, times]) => nightsOf(app, times))
    .filter((n) => n.end >= from && n.asleep <= DAY)
    .sort((a, b) => b.end - a.end)
    .map((n): RecoveryNight => {
      const value = hrvOf(n, usableHrv);
      return {
        started_at: new Date(n.start).toISOString(),
        ended_at: new Date(n.end).toISOString(),
        sleep_min: Math.round(n.asleep / 6_000) / 10,
        ...(value ? { hrv_ms: value, hrv_method: HRV_METHOD[platform] } : {}),
      };
    });
  const hearts = firstOfDays(resting.filter((r) => r.at >= from))
    .sort((a, b) => b.at - a.at)
    .map((r): RecoveryNight => ({ ended_at: new Date(r.at).toISOString(), resting_hr: r.value }));
  return [...nights, ...hearts].slice(0, MAX_NIGHTS);
}
