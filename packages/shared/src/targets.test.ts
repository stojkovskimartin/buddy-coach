import { describe, expect, it } from "vitest";

import { SHARED_TEXT } from "./i18n";
import { DAILY_MOVEMENTS, TARGET_REASON_TEXT, type TargetReason, type TargetReasonCode } from "./targets";

const CODES = Object.keys(TARGET_REASON_TEXT) as TargetReasonCode[];

describe("reasons of the targets", () => {
  it("say that the training energy is an estimate, with its numbers", () => {
    const planned: TargetReason = { code: "training_planned", kcal: 1222, minutes: 43 };
    const [en] = SHARED_TEXT.en.targetReasons([planned]);
    expect(en).toContain("about 1,222 kcal for it, estimated from your available time (43 min a day on average)");
    const [mk] = SHARED_TEXT.mk.targetReasons([planned]);
    expect(mk).toContain("1.222 ккал за тренинг, проценети според времето што го имаш (просечно 43 мин дневно)");
  });

  it("name the training logged today", () => {
    const logged: TargetReason = { code: "training_logged", kcal: 516, minutes: 60 };
    expect(SHARED_TEXT.en.targetReasons([logged])[0]).toContain("about 516 kcal for the 60 min of training logged today");
    expect(SHARED_TEXT.mk.targetReasons([logged])[0]).toContain("околу 516 ккал за 60 мин тренинг внесен денес");
  });

  it("says that the estimate stays when less energy was logged, whatever the minutes", () => {
    const below: TargetReason = { code: "training_below_plan", kcal: 222, minutes: 60 };
    expect(SHARED_TEXT.en.targetReasons([below])[0]).toBe(
      "60 min of training logged today. That is less energy than the planned estimate, so the target keeps the " +
        "estimate of about 222 kcal for training.",
    );
    expect(SHARED_TEXT.mk.targetReasons([below])[0]).toContain("помалку енергија од планираната проценка");
  });

  it.each(DAILY_MOVEMENTS)("name the choice %s in the words of the profile", (choice) => {
    for (const texts of [SHARED_TEXT.en, SHARED_TEXT.mk]) {
      const [reason] = texts.targetReasons([{ code: `movement_${choice}` }]);
      expect(reason).toContain(`: ${texts.dailyMovement[choice].label.toLowerCase()}.`);
    }
  });

  it("keep German nouns with their capital", () => {
    const reason = (code: TargetReason["code"]) => SHARED_TEXT.de.targetReasons([{ code }])[0];
    expect(reason("movement_mostly_on_feet")).toContain(": überwiegend auf den Beinen.");
    expect(reason("movement_partly_on_feet")).toContain(": teilweise auf den Beinen.");
    expect(reason("movement_physical_work")).toContain(": körperliche Arbeit.");
  });

  it.each(CODES)("%s has its own text in both languages, Macedonian without English", (code) => {
    const reason: TargetReason = { code, kcal: 5, minutes: 7 };
    const [en] = SHARED_TEXT.en.targetReasons([reason]);
    const [mk] = SHARED_TEXT.mk.targetReasons([reason]);
    expect(en).toMatch(/^[A-Z0-9].+\.$/);
    expect(mk).toMatch(/^[А-Ш0-9].+\.$/);
    expect(mk).not.toMatch(/[A-Za-z]/);
  });

  it("say that beside a measured maintenance only training beyond the usual is added", () => {
    const reasons: TargetReason[] = [
      { code: "training_logged", kcal: 258, minutes: 90 },
      { code: "measured_maintenance" },
    ];
    expect(SHARED_TEXT.en.targetReasons(reasons)[0]).toContain("about 258 kcal for the part beyond your usual training day");
    expect(SHARED_TEXT.mk.targetReasons(reasons)[0]).toContain("околу 258 ккал за делот над твојот вообичаен тренинг-ден");
    expect(SHARED_TEXT.de.targetReasons(reasons)[0]).toContain("etwa 258 kcal für den Teil, der über deinen üblichen Trainingstag");
  });

  it("keeps the order and leaves out what this version does not know", () => {
    const reasons = [{ code: "safe_minimum" }, { code: "from_the_future" }, { code: "same_workout" }] as TargetReason[];
    expect(SHARED_TEXT.en.targetReasons(reasons)).toEqual([
      TARGET_REASON_TEXT.safe_minimum(),
      TARGET_REASON_TEXT.same_workout(),
    ]);
    // An older server sent whole sentences.
    expect(SHARED_TEXT.mk.targetReasons(["Training energy is estimated."] as unknown as TargetReason[])).toEqual([]);
  });
});
