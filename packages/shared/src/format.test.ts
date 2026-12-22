import { afterEach, describe, expect, it, vi } from "vitest";

import { formatDate, formatDateTime, formatMoment, formatNumber, formatTime } from "./format";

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
    for (const locale of ["en", "mk"] as const) {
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
