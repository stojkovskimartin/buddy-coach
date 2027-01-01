import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

it.each([
  "apps/web/src/i18n/de.ts",
  "apps/mobile/src/i18n/de.ts",
  "packages/shared/src/foodTable.ts",
  "packages/shared/src/i18n.ts",
  "packages/shared/src/races.ts",
  "packages/shared/src/refusals.ts",
])("writes German the Swiss way, with ss: %s", (file) => {
  const source = readFileSync(join(__dirname, "../../../..", file), "utf8");
  // What people type may hold the letter: searches read it as ss.
  const shown = source.split("\n").filter((line) => line.includes("ß") && !line.includes('"ss"') && !line.includes("//"));
  expect(shown).toEqual([]);
});
