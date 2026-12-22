import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test.use({ viewport: { width: 390, height: 844 } });

test("a phone has the menu at the bottom, and every page starts at its top", async ({ page }) => {
  await newAthlete(page, "phone");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Overview", "Food", "Progress", "Coach"]);
  const bar = (await nav.boundingBox())!;
  expect(Math.round(bar.y + bar.height)).toBe(844);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  // The end of the page is above the bar, not behind it.
  const end = (await page.getByRole("main").boundingBox())!;
  expect(end.y + end.height).toBeLessThanOrEqual(bar.y);

  await nav.getByRole("button", { name: "More" }).click();
  await nav.getByRole("link", { name: "Training" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Training" })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveTitle("Training · Buddy Coach");
  await expect(nav.getByRole("link", { name: "Settings" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
