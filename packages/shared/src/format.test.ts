import { afterEach, describe, expect, it, vi } from "vitest";

import {
  editableNumber,
  formatDate,
  formatDateTime,
  formatMoment,
  formatNumber,
  formatTime,
  monthGrid,
  monthName,
  shiftMonth,
  weekdayHeaders,
} from "./format";

const evening = new Date(2026, 11, 22, 18, 5); // this device's time

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("dates", () => {
  it.each([
    ["long", "Tuesday 22 December", "вторник, 22 декември"],
    ["weekday", "Tue 22 Dec", "вто, 22 дек"],
    ["short", "22 Dec", "22 дек"],
    ["medium", "22 Dec 2026", "22 дек 2026"],
    ["full", "22 December 2026", "22 декември 2026"],
    ["month", "December 2026", "декември 2026"],
  ] as const)("writes the %s style in both languages, for an ISO day and a moment", (style, en, mk) => {
    expect(formatDate("2026-12-22", "en", style)).toBe(en);
    expect(formatDate("2026-12-22", "mk", style)).toBe(mk);
    expect(formatDate(evening, "en", style)).toBe(en);
    expect(formatDate(evening, "mk", style)).toBe(mk);
  });

  it("names every month and weekday", () => {
    const days = Array.from({ length: 12 }, (_, m) => `2026-${String(m + 1).padStart(2, "0")}-0${(m % 7) + 1}`);
    for (const locale of ["en", "de", "mk"] as const) {
      expect(new Set(days.map((d) => formatDate(d, locale, "month"))).size).toBe(12);
      expect(new Set(days.map((d) => formatDate(d, locale, "short").split(" ")[1])).size).toBe(12);
    }
    expect(formatDate("2026-03-01", "mk", "long")).toBe("недела, 1 март");
    expect(formatDate("2026-10-31", "mk", "long")).toBe("сабота, 31 октомври");
  });

  it.each(["America/Los_Angeles", "UTC", "Pacific/Auckland"])("keeps an ISO day the same day in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe({ "America/Los_Angeles": 480, UTC: 0, "Pacific/Auckland": -780 }[zone]);
    expect(formatDate("2026-01-01", "en", "medium")).toBe("1 Jan 2026");
    expect(formatDate("2026-12-31", "mk", "long")).toBe("четврток, 31 декември");
  });

  it("writes times in 24 hours", () => {
    expect(formatTime(new Date(2026, 0, 1, 0, 7))).toBe("00:07");
    expect(formatDateTime(evening, "en")).toBe("22 Dec 2026, 18:05");
    expect(formatDateTime(evening, "mk")).toBe("22 дек 2026, 18:05");
    expect(formatMoment(evening, "en")).toBe("22 December 2026 at 18:05");
    expect(formatMoment(evening, "mk")).toBe("22 декември 2026 во 18:05");
  });

  it("needs no locale data from the device", () => {
    vi.stubGlobal("Intl", undefined);
    expect(formatDate("2026-12-22", "mk", "long")).toBe("вторник, 22 декември");
    expect(formatNumber(2573, "mk")).toBe("2.573");
    expect(formatDate("2026-12-22", "de", "long")).toBe("Dienstag, 22. Dezember");
    expect(formatDate("2026-12-22", "de", "weekday")).toBe("Di., 22. Dez.");
    expect(formatDate("2026-12-22", "de", "short")).toBe("22. Dez.");
    expect(formatDate("2026-12-22", "de", "medium")).toBe("22. Dez. 2026");
    expect(formatDate("2026-12-22", "de", "full")).toBe("22. Dezember 2026");
    expect(formatDate("2026-12-22", "de", "month")).toBe("Dezember 2026");
    expect(formatDateTime(new Date(2026, 11, 22, 18, 5), "de")).toBe("22. Dez. 2026, 18:05");
    expect(formatMoment(new Date(2026, 11, 22, 18, 5), "de")).toBe("22. Dezember 2026 um 18:05");
    expect(formatNumber(2573.4, "de")).toBe("2.573,4");
    expect(editableNumber(1250.5, "de")).toBe("1250,5");
    expect(monthName(3, "de")).toBe("März");
    expect(weekdayHeaders("de")[0]).toBe("Mo.");
  });
});

describe("numbers", () => {
  it("groups thousands and uses the language's decimal sign", () => {
    expect([formatNumber(2573, "en"), formatNumber(2573, "mk")]).toEqual(["2,573", "2.573"]);
    expect([formatNumber(78, "en", 1), formatNumber(78, "mk", 1)]).toEqual(["78.0", "78,0"]);
    expect([formatNumber(194.8, "en"), formatNumber(194.8, "mk")]).toEqual(["194.8", "194,8"]);
    expect(formatNumber(1234567.25, "mk")).toBe("1.234.567,25");
    expect([formatNumber(999, "en"), formatNumber(-1200, "en"), formatNumber(-12.5, "mk")]).toEqual(["999", "−1,200", "−12,5"]);
    expect([formatNumber(-0.4, "en", 0), formatNumber(-0, "en"), formatNumber(-0.04, "mk", 1)]).toEqual(["0", "0", "0,0"]);
  });
});

describe("calendar helpers", () => {
  it("lists short weekday headers Monday first in both languages", () => {
    expect(weekdayHeaders("en")).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(weekdayHeaders("mk")).toEqual(["пон", "вто", "сре", "чет", "пет", "саб", "нед"]);
  });

  it("shifts months across year boundaries", () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 6, 0)).toEqual({ year: 2026, month: 6 });
  });

  it("builds Monday-first 7-column weeks including leap years", () => {
    const feb2026 = monthGrid(2026, 2); // 1 Feb 2026 is Sunday -> 6 leading nulls, 28 days
    expect(feb2026.every((w) => w.length === 7)).toBe(true);
    expect(feb2026[0]).toEqual([null, null, null, null, null, null, "2026-02-01"]);
    expect(feb2026.flat().filter(Boolean)).toHaveLength(28);

    const feb2028 = monthGrid(2028, 2); // leap year -> 29 days
    expect(feb2028.every((w) => w.length === 7)).toBe(true);
    expect(feb2028.flat().filter(Boolean)).toHaveLength(29);
    expect(feb2028.flat().filter(Boolean).at(-1)).toBe("2028-02-29");

    const dec2026 = monthGrid(2026, 12);
    expect(dec2026.every((w) => w.length === 7)).toBe(true);
    expect(dec2026[0]![1]).toBe("2026-12-01"); // Tuesday
    expect(dec2026.flat().filter(Boolean)).toHaveLength(31);
  });
});
