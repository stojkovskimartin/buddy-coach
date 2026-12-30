import { describe, expect, it } from "vitest";

import { REFUSAL_DE, REFUSAL_MK } from "./refusals";

describe("refusal translations", () => {
  it("keeps REFUSAL_DE key-identical with REFUSAL_MK and non-empty", () => {
    expect(Object.keys(REFUSAL_DE).sort()).toEqual(Object.keys(REFUSAL_MK).sort());
    for (const [key, value] of Object.entries(REFUSAL_DE)) {
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });
});
