import { describe, expect, it } from "vitest";

import { SHARED_TEXT } from "./i18n";
import { REFUSAL_DE, REFUSAL_MK } from "./refusals";

describe("refusal translations", () => {
  it("keeps REFUSAL_DE key-identical with REFUSAL_MK and non-empty", () => {
    expect(Object.keys(REFUSAL_DE).sort()).toEqual(Object.keys(REFUSAL_MK).sort());
    for (const [key, value] of Object.entries(REFUSAL_DE)) {
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it("says what to do with a file that is too large to read", () => {
    expect(REFUSAL_DE.fit_too_large).toContain("zu gross");
    expect(REFUSAL_MK.fit_too_large).toContain("преголема");
  });

  it("does not call an uploaded GPX or TCX file a FIT file", () => {
    for (const texts of [REFUSAL_DE, REFUSAL_MK]) {
      expect(`${texts.fit_too_many_sessions} ${texts.fit_implausible} ${texts.fit_too_large}`).not.toContain("FIT");
    }
    for (const { errors } of [SHARED_TEXT.de, SHARED_TEXT.mk]) expect(errors.fit_no_activity).not.toContain("FIT");
  });
});
