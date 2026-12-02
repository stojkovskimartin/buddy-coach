import { expect, test } from "@playwright/test";

import { DEMO, logIn } from "./support";

test("progress shows every chart and switches the period", async ({ page }) => {
  await logIn(page, DEMO.email, DEMO.password);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Progress" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Progress" })).toBeVisible();

  const period = page.getByRole("group", { name: "Period" });
  await expect(period.getByRole("button", { name: "4 weeks" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("img", { name: "Weight over 28 days, 7-day trend and measurements" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Calories per logged day over 28 days/ })).toBeVisible();
  await expect(page.getByRole("img", { name: "Fitness and fatigue over 28 days" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Readiness score per check-in, 0 to 100" })).toBeVisible();

  await period.getByRole("button", { name: "3 months" }).click();
  await expect(period.getByRole("button", { name: "3 months" })).toHaveAttribute("aria-pressed", "true");
  await expect(period.getByRole("button", { name: "4 weeks" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("img", { name: "Weight over 90 days, 7-day trend and measurements" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Fitness and fatigue over 90 days" })).toBeVisible();

  await period.getByRole("button", { name: "1 year" }).click();
  await expect(page.getByRole("img", { name: /^Calories per logged day over 365 days/ })).toBeVisible();
});
