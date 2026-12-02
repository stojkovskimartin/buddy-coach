import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("connects the fake Withings, syncs and disconnects it", async ({ page }) => {
  await newAthlete(page, "connections");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Connections" }).click();
  const accounts = page.getByRole("region", { name: "Accounts" });
  const withings = accounts.getByRole("listitem").filter({ hasText: "Withings" });
  await expect(withings).toContainText("Not connected");

  await withings.getByRole("button", { name: "Connect Withings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Connecting your account" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(/^Withings is connected: \d+ new weights\.$/);
  await expect(page).toHaveURL(/\/connections\/callback$/); // the code is not kept in the address

  await page.getByRole("link", { name: "Back to Connections" }).click();
  await expect(withings).toContainText("Connected, last sync");
  await expect(page.getByRole("region", { name: "Typed in" })).toBeVisible();

  await withings.getByRole("button", { name: "Sync Withings now" }).click();
  await expect(page.getByText("Synced less than 10 minutes ago, try again later.")).toBeVisible();

  await withings.getByRole("button", { name: "Disconnect Withings" }).click();
  await expect(withings.getByRole("button", { name: "Connect Withings" })).toBeVisible();
  await expect(withings).toContainText("Not connected");
});

test("connects the fake WHOOP and syncs its workouts", async ({ page }) => {
  await newAthlete(page, "whoop");
  await page.goto("/connections");
  const whoop = page.getByRole("region", { name: "Accounts" }).getByRole("listitem").filter({ hasText: "WHOOP" });
  await whoop.getByRole("button", { name: "Connect WHOOP" }).click();
  await expect(page.getByRole("status")).toHaveText(/^WHOOP is connected: \d+ new workouts\.$/);

  await page.getByRole("link", { name: "Back to Connections" }).click();
  await expect(whoop).toContainText("Connected, last sync");
  await whoop.getByRole("button", { name: "Sync WHOOP now" }).click();
  await expect(page.getByText("Synced less than 10 minutes ago, try again later.")).toBeVisible();

  // The workouts are on the Training page, marked as WHOOP's.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training" }).click();
  const list = page.getByRole("region", { name: /^Workouts in / });
  await list.getByRole("group", { name: "Month" }).getByRole("button", { name: "Previous month" }).click();
  await expect(list.getByRole("listitem").filter({ hasText: "WHOOP" }).first()).toBeVisible();
});
