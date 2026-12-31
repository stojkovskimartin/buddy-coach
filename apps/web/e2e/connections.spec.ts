import { expect, test } from "@playwright/test";

import { newAthlete, runAutomaticSync } from "./support";

test("connects the fake Withings, chooses imports, syncs, shows the history and disconnects", async ({ page }) => {
  await newAthlete(page, "connections");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Connections" }).click();
  const accounts = page.getByRole("region", { name: "Accounts" });
  const withings = accounts.locator("li.account").filter({ hasText: "Withings" });
  await expect(withings).toContainText("Not connected");

  await withings.getByRole("button", { name: "Connect Withings" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Withings is connected: \d+ new weights\.$/);
  await expect(page).toHaveURL(/\/connections$/); // the code is not kept in the address
  await page.reload(); // still connected, nothing sent again
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(withings.locator(".badge")).toHaveText("Connected");
  await expect(withings).toContainText("last sync");
  await expect(page.getByRole("region", { name: "Typed in" })).toBeVisible();

  // What to import: pause, then switch weights on again.
  const weights = withings
    .getByRole("group", { name: "What to import from Withings" })
    .getByRole("checkbox", { name: "Weights" });
  await weights.click(); // saved first, then shown: the box follows the server
  await expect(accounts.getByText("Nothing chosen: syncing is paused.")).toBeVisible();
  await expect(weights).not.toBeChecked();
  await weights.click();
  await expect(accounts.getByText("Saved. The next sync brings in what is chosen.")).toBeVisible();
  await page.reload();
  await expect(weights).toBeChecked();

  await withings.getByRole("button", { name: "Sync Withings now" }).click();
  await expect(page.getByText("Synced less than 10 minutes ago, try again later.")).toBeVisible();

  await withings.getByText("Sync history").click();
  const runs = withings.locator("ol.runs > li");
  await expect(runs).toHaveCount(1); // the 10-minute rule refused the second sync: not a run
  await expect(runs.first()).toContainText(/On connecting · \d+ new, 0 updated, 0 skipped/);

  await withings.getByRole("button", { name: "Disconnect Withings" }).click();
  await expect(withings.getByRole("button", { name: "Connect Withings" })).toBeVisible();
  await expect(withings).toContainText("Not connected");
  await expect(withings.getByText("Sync history")).toHaveCount(0);
});

test("connects the fake WHOOP and syncs its workouts", async ({ page }) => {
  await newAthlete(page, "whoop");
  await page.goto("/connections");
  const whoop = page.getByRole("region", { name: "Accounts" }).locator("li.account").filter({ hasText: "WHOOP" });
  await whoop.getByRole("button", { name: "Connect WHOOP" }).click();
  await expect(page.getByRole("status")).toHaveText(/^WHOOP is connected: \d+ new workouts\.$/);
  await expect(whoop).toContainText("last sync");
  await whoop.getByRole("button", { name: "Sync WHOOP now" }).click();
  await expect(page.getByText("Synced less than 10 minutes ago, try again later.")).toBeVisible();

  // The workouts are on the Training page, marked as WHOOP's.
  // Fake WHOOP brings in the last 30 days: on the 31st of a month all of them are in this month,
  // while on the 1st before the workout hour (or an odd ordinal day) they are in the previous month.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training" }).click();
  const list = page.getByRole("region", { name: /^Workouts in / });
  await expect(list.getByRole("listitem").or(list.getByText("No workouts in this month.")).first()).toBeVisible();
  if ((await list.getByRole("listitem").filter({ hasText: "WHOOP" }).count()) === 0) {
    await list.getByRole("group", { name: "Month" }).getByRole("button", { name: "Previous month" }).click();
  }
  await expect(list.getByRole("listitem").filter({ hasText: "WHOOP" }).first()).toBeVisible();
});

test("brings in sleep with the first sign-in when it was chosen before connecting", async ({ page }) => {
  await newAthlete(page, "sleep-first");
  await page.goto("/connections");
  const whoop = page.getByRole("region", { name: "Accounts" }).locator("li.account").filter({ hasText: "WHOOP" });
  const choice = whoop.getByRole("checkbox", { name: "Also bring in sleep and recovery from WHOOP" });
  await expect(choice).not.toBeChecked();
  await choice.check();
  await whoop.getByRole("button", { name: "Connect WHOOP" }).click();
  await expect(page.getByRole("status")).toHaveText(/^WHOOP is connected: \d+ new entries\.$/);
  await expect(whoop.getByRole("checkbox", { name: "Sleep and recovery", exact: true })).toBeChecked();
  await expect(whoop.getByRole("button", { name: "Sign in to WHOOP again" })).toHaveCount(0);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
  const sleep = page.getByRole("form", { name: "Daily check-in" }).getByLabel("Hours of sleep (optional)");
  await expect(sleep).toHaveAccessibleDescription("From WHOOP");
});

test("syncs a connected account by itself and says so", async ({ page }) => {
  const email = await newAthlete(page, "auto-sync");
  await page.goto("/connections");
  const whoop = page.getByRole("region", { name: "Accounts" }).locator("li.account").filter({ hasText: "WHOOP" });
  await expect(whoop).toContainText("Not connected");
  await expect(whoop).not.toContainText("Syncs by itself");
  await whoop.getByRole("button", { name: "Connect WHOOP" }).click();
  await expect(whoop).toContainText("Syncs by itself about every 6 hours if you used Buddy Coach in the last 14 days.");

  // Other accounts of this run have just synced, so only this one is due.
  expect(runAutomaticSync(email)).toMatch(/^sync-accounts: (\d+ not_due, )?1 synced\n$/);

  await page.reload();
  await whoop.getByText("Sync history").click();
  const runs = whoop.locator("ol.runs > li");
  await expect(runs).toHaveCount(2);
  await expect(runs.first()).toContainText(/Automatic · \d+ new, \d+ updated, 0 skipped/);
  await expect(whoop.locator(".badge")).toHaveText("Connected");
});

test("connects the fake Polar and lists Garmin, Strava and Oura as not available", async ({ page }) => {
  await newAthlete(page, "polar");
  await page.goto("/connections");
  const polar = page.getByRole("region", { name: "Accounts" }).locator("li.account").filter({ hasText: "Polar" });
  await polar.getByRole("button", { name: "Connect Polar" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Polar is connected: \d+ new workouts\.$/);
  await expect(polar.locator(".badge")).toHaveText("Connected");

  const unavailable = page.getByRole("region", { name: "Not available" });
  for (const name of ["Garmin", "Strava", "Oura"]) await expect(unavailable).toContainText(name);
  await expect(unavailable.getByRole("button")).toHaveCount(0);
  const phone = page.getByRole("region", { name: /Phone health app/ });
  await expect(phone.getByRole("img", { name: /QR code that opens the Buddy Coach app/ })).toBeVisible();
});
