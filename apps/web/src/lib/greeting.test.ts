import { MESSAGES } from "../i18n/messages";
import { checkinSkippedOn, dayPart, shortDay, skipCheckinOn } from "./greeting";

afterEach(() => window.localStorage.clear());

it.each([
  [0, "morning"],
  [11, "morning"],
  [12, "afternoon"],
  [17, "afternoon"],
  [18, "evening"],
  [23, "evening"],
])("at %i h it is %s", (hour, part) => {
  expect(dayPart(new Date(2026, 10, 20, hour, 30))).toBe(part);
});

it("greets by the part of the day", () => {
  const part = dayPart(new Date(2026, 10, 20, 15));
  expect(MESSAGES.en.greeting[part]).toBe("Good afternoon");
  expect(MESSAGES.mk.greeting[part]).toBe("Добар ден");
});

it("shows an ISO day as that day in every time zone", () => {
  expect(shortDay("2026-11-20")).toBe("Fri 20 Nov");
  expect(shortDay("2026-11-20", "mk-MK")).toMatch(/20/);
});

it("remembers 'Not now' for the given day only", () => {
  expect(checkinSkippedOn("2026-11-20")).toBe(false);
  skipCheckinOn("2026-11-20");
  expect(checkinSkippedOn("2026-11-20")).toBe(true);
  expect(checkinSkippedOn("2026-11-21")).toBe(false);
  skipCheckinOn(null);
  expect(checkinSkippedOn("2026-11-20")).toBe(false);
});
