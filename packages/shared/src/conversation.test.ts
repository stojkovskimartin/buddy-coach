import { describe, expect, it, vi } from "vitest";

import { daySeparator, flagNumbers, hidesFoodNumbers, newestOnly, tapGuard, withStoredTurns, type ChatTurn } from "./conversation";
import { formatDate } from "./format";
import { SHARED_TEXT } from "./i18n";

const stored = (id: string, answered = true) => ({
  id,
  message: `question ${id}`,
  language: "en",
  asked_at: "2026-12-21T18:00:00Z",
  reply: answered ? { text: `answer ${id}`, agent: "nutrition", language: "en", escalated: false } : null,
});

describe("the conversation with the coach", () => {
  it("puts a page of stored exchanges above the ones shown", () => {
    const shown = withStoredTurns([], [stored("3")]);
    const all = withStoredTurns(shown, [stored("1", false), stored("2")]);
    expect(all.map((turn) => [turn.id, turn.state])).toEqual([
      ["1", "unanswered"],
      ["2", "answered"],
      ["3", "answered"],
    ]);
    expect(all[1]!.reply?.text).toBe("answer 2");
  });

  it("keeps an exchange sent while the page was loading as it is, once", () => {
    const sent: ChatTurn = { id: "2", message: "hello", askedAt: new Date(), state: "sending", live: true };
    const all = withStoredTurns([sent], [stored("1"), stored("2", false)]);
    expect(all.map((turn) => turn.id)).toEqual(["1", "2"]);
    expect(all[1]).toBe(sent);
  });

  it("names the day where it changes", () => {
    const at = (daysAgo: number, hour: number) => {
      const date = new Date();
      date.setHours(hour, 0, 0, 0);
      date.setDate(date.getDate() - daysAgo);
      return { askedAt: date };
    };
    const names = { today: "Today", yesterday: "Yesterday" };
    expect(daySeparator(at(40, 12), undefined, "en", names)).toBe(formatDate(at(40, 12).askedAt, "en", "long"));
    expect(daySeparator(at(1, 1), at(40, 12), "en", names)).toBe("Yesterday");
    expect(daySeparator(at(1, 23), at(1, 1), "en", names)).toBeNull();
    expect(daySeparator(at(0, 0), at(1, 23), "en", names)).toBe("Today");
  });
});

it("ignores an answer older than the one shown", () => {
  const show = vi.fn();
  const request = newestOnly<string>(show);
  const first = request();
  const second = request();
  second("new");
  first("old");
  expect(show.mock.calls).toEqual([["new"]]);
  request()("newer");
  expect(show).toHaveBeenLastCalledWith("newer");
});

describe("the numbers to call", () => {
  it("name every number once, in the language's order", () => {
    const numbers = (text: string) => text.match(/\d+/g);
    expect(numbers(SHARED_TEXT.en.allNumbers)).toEqual(["144", "112", "143"]);
    expect(numbers(SHARED_TEXT.mk.allNumbers)).toEqual(["112", "194", "144", "143"]);
  });

  it("are one line for a red flag, whatever the message named", () => {
    expect(flagNumbers({ safety_category: "emergency" })).toBe("emergencyNumbers");
    expect(flagNumbers({ safety_category: "mental_health", also: [] })).toBe("crisisNumbers");
    expect(flagNumbers({ safety_category: "mental_health", also: ["emergency"] })).toBe("allNumbers");
    expect(flagNumbers({ safety_category: "emergency", also: ["mental_health"] })).toBe("allNumbers");
    expect(flagNumbers({ safety_category: "injury", also: ["eating_disorder"] })).toBeNull();
  });
});

it("knows a tap that was meant for what was there before", () => {
  let now = 5_000;
  const guard = tapGuard(() => now);
  expect(guard.early()).toBe(true);
  now += 1_000;
  expect(guard.early()).toBe(false);
  guard.changed();
  now += 999;
  expect(guard.early()).toBe(true);
});

describe("hidden food numbers", () => {
  it("follow signs of an eating disorder only, also beside a more serious flag", () => {
    expect(hidesFoodNumbers({ safety_category: "eating_disorder" })).toBe(true);
    expect(hidesFoodNumbers({ safety_category: "mental_health", also: ["eating_disorder"] })).toBe(true);
    expect(hidesFoodNumbers({ safety_category: "mental_health", also: ["injury"] })).toBe(false);
    expect(hidesFoodNumbers(null)).toBe(false);
  });

  it("are replaced by words that give no reason and no number", () => {
    for (const text of Object.values(SHARED_TEXT)) {
      const shown = `${text.numbersPaused} ${text.helpContacts} ${text.safeAgain}`;
      expect(shown).not.toMatch(/\d|ß|calor|kalor|калор|weight|gewicht|тежин|eating|essstör|исхран|because|weil|затоа/i);
    }
  });
});
