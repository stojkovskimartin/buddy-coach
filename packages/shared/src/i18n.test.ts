import { describe, expect, it } from "vitest";

import { SHARED_TEXT, mkCount, mkPlural, pickLocale, waitText } from "./i18n";
import { foodSummary, readinessSummary, trainingSummary } from "./progress";

describe("language choice", () => {
  it("prefers a saved choice, then the device's languages, then English", () => {
    expect(pickLocale("mk", ["en-US"])).toBe("mk");
    expect(pickLocale("de", ["en-US"])).toBe("de");
    expect(pickLocale(null, ["de-CH", "mk-MK", "en"])).toBe("de");
    expect(pickLocale(undefined, ["de-CH", "en-GB"])).toBe("de");
    expect(pickLocale("fr", ["fr-FR"])).toBe("en");
  });
});

describe("Macedonian plural", () => {
  it.each([
    [1, "one"],
    [21, "one"],
    [101, "one"],
    [11, "other"],
    [111, "other"],
    [2, "other"],
    [5, "other"],
    [0, "other"],
  ] as const)("%i is %s", (n, form) => {
    expect(mkPlural(n)).toBe(form);
  });

  it("agrees with Intl where Intl knows Macedonian", () => {
    const rules = new Intl.PluralRules("mk");
    for (let n = 0; n < 250; n++) expect(mkPlural(n)).toBe(rules.select(n) === "one" ? "one" : "other");
  });

  it("writes the count with the right word", () => {
    expect(mkCount(1, "ден", "дена")).toBe("1 ден");
    expect(mkCount(11, "ден", "дена")).toBe("11 дена");
  });
});

describe("shared wording", () => {
  const { en, de, mk } = SHARED_TEXT;

  it("keeps English exactly as before", () => {
    expect(en.foodSummary).toBe(foodSummary);
    expect(en.trainingSummary).toBe(trainingSummary);
    expect(en.readinessSummary).toBe(readinessSummary);
    expect(en.readinessText.green).toBe("Good to train as planned.");
  });

  it("has every German and Macedonian text filled in", () => {
    const strings = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : value && typeof value === "object"
          ? Object.values(value).flatMap(strings)
          : [];
    for (const text of strings(de)) expect(text.trim()).not.toBe("");
    for (const text of strings(mk)) expect(text.trim()).not.toBe("");
    expect(Object.keys(de).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(mk).sort()).toEqual(Object.keys(en).sort());
  });

  it("names every activity and the ramp check in both languages", () => {
    expect(Object.keys(mk.activityLabel)).toEqual(Object.keys(en.activityLabel));
    expect(en.activityLabel.cross_country_skiing).toBe("Cross-country skiing");
    expect(mk.activityLabel.cross_country_skiing).toBe("Нордиско скијање");
    expect(en.rampText.ok(1700, 1800)).toBe(
      "This week's load is 1,700, within a safe step up from last week (up to 1,800).",
    );
    expect(mk.rampText.too_steep(1600, 1300)).toBe(
      "Оптоварувањето оваа недела е 1.600 и расте побрзо од безбедното (до 1.300). Планирај полесен ден.",
    );
  });

  it("formats Macedonian summaries with Macedonian words and units", () => {
    expect(mk.foodSummary([{ kcal: 2000, protein_g: 120 }], { kcal: 2400, protein_g: 140 })).toBe(
      "Внесено за 1 ден · просечно 2.000 ккал и 120 г протеини (денешна цел: 2.400 ккал, 140 г протеини)",
    );
    expect(mk.trainingSummary({ fitness: 42, fatigue: 55, form: -13 }, 1.2)).toBe(
      "Кондиција 42 · замор 55 · форма −13 · сооднос на оптоварување 1,2",
    );
    expect(mk.readinessSummary([70, 80], 365)).toBe("2 проверки · просечно 75 од 100 (последните 92 дена)");
    expect(mk.syncText({ synced: true, created: 21, updated: 0 }, "weight")).toBe("21 ново мерење");
    expect(mk.importText({ created: 3, updated: 1 })).toBe("3 нови тренинзи, 1 ажуриран");
    expect(mk.importText({ created: 3, updated: 2 })).toBe("3 нови тренинзи, 2 ажурирани");
    expect(mk.importText({ created: 0, updated: 0, skipped: 1 })).toBe(
      "0 нови тренинзи, 1 прескокнат (претходно избришан)",
    );
    expect(mk.importText({ created: 1, updated: 0, skipped: 21 })).toBe(
      "1 нов тренинг, 21 прескокнат (претходно избришан)",
    );
    expect(mk.trainingSummary({ fitness: 42.5, fatigue: 55, form: -12.5 }, null)).toBe(
      "Кондиција 42,5 · замор 55 · форма −12,5",
    );
    expect(mk.limitingText(["sleep", "pain"])).toBe("Ја намалуваат: сонот, болката.");
    const run = { trigger: "manual", outcome: "ok", created: 21, updated: 1, skipped: 2, error_code: null } as const;
    expect(mk.runText(run)).toBe("Синхронизирај сега · 21 нов, 1 ажуриран, 2 прескокнати");
    expect(mk.runText({ ...run, outcome: "failed", error_code: "provider_error" })).toBe(
      "Синхронизирај сега · не успеа: сервисот не одговори како што се очекува",
    );
  });

  it("writes a weight change with a decimal comma and a Macedonian date", () => {
    const text = mk.trendChangeText([
      { day: "2026-08-21", weight_kg: 78.4 },
      { day: "2026-09-21", weight_kg: 77.2 },
    ]);
    expect(text).toBe("−1,2 кг од 21 авг");
  });
});

it("says how long to wait, rounded up", () => {
  for (const [seconds, en, de, mk] of [
    [1, "1 second", "1 Sekunde", "1 секунда"],
    [42, "42 seconds", "42 Sekunden", "42 секунди"],
    [60, "1 minute", "1 Minute", "1 минута"],
    [61, "2 minutes", "2 Minuten", "2 минути"],
    [1260, "21 minutes", "21 Minuten", "21 минута"],
    [3600, "1 hour", "1 Stunde", "1 час"],
    [7201, "3 hours", "3 Stunden", "3 часа"],
  ] as const) {
    expect(waitText(seconds, "en")).toBe(en);
    expect(waitText(seconds, "de")).toBe(de);
    expect(waitText(seconds, "mk")).toBe(mk);
  }
});

it("keeps shared goal types, agents, errors and rate-limit wording in key order", () => {
  expect(Object.keys(SHARED_TEXT.de.goalTypes)).toEqual(Object.keys(SHARED_TEXT.en.goalTypes));
  expect(Object.keys(SHARED_TEXT.de.agents)).toEqual(Object.keys(SHARED_TEXT.en.agents));
  expect(Object.keys(SHARED_TEXT.de.errors)).toEqual(Object.keys(SHARED_TEXT.en.errors));
  expect(Object.keys(SHARED_TEXT.mk.goalTypes)).toEqual(Object.keys(SHARED_TEXT.en.goalTypes));
  expect(Object.keys(SHARED_TEXT.mk.agents)).toEqual(Object.keys(SHARED_TEXT.en.agents));
  expect(Object.keys(SHARED_TEXT.mk.errors)).toEqual(Object.keys(SHARED_TEXT.en.errors));
  expect(SHARED_TEXT.en.tooManyAttempts(60)).toBe("Too many attempts. Try again in 1 minute.");
  expect(SHARED_TEXT.de.tooManyAttempts(60)).toBe("Zu viele Versuche. Versuch es erneut in 1 Minute.");
  expect(SHARED_TEXT.mk.tooManyAttempts(60)).toBe("Премногу обиди. Обиди се повторно за 1 минута.");
});
