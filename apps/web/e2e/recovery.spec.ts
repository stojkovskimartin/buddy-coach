import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("sleep from a connected WHOOP fills in the check-in, the athlete changes it and saves", async ({ page }) => {
  await newAthlete(page, "recovery");
  await page.goto("/connections");
  const whoop = page.getByRole("region", { name: "Accounts" }).locator("li.account").filter({ hasText: "WHOOP" });
  await whoop.getByRole("button", { name: "Connect WHOOP" }).click();
  await expect(page.getByRole("status")).toHaveText(/^WHOOP is connected: \d+ new workouts\.$/);

  // Off until chosen; WHOOP then has to allow it in a new sign-in, which also syncs.
  const recovery = whoop.getByRole("checkbox", { name: "Sleep and recovery" });
  await expect(recovery).not.toBeChecked();
  await recovery.click();
  await expect(whoop.getByText(/WHOOP has to allow this too/)).toBeVisible();
  await whoop.getByRole("button", { name: "Sign in to WHOOP again" }).click();
  await expect(page.getByRole("status")).toHaveText(/^WHOOP is connected: \d+ new entries/);
  await expect(recovery).toBeChecked();
  await expect(whoop.getByText(/WHOOP has to allow this too/)).toHaveCount(0);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
  const form = page.getByRole("form", { name: "Daily check-in" });
  const sleep = form.getByLabel("Hours of sleep (optional)");
  await expect(sleep).toHaveValue(/^\d(\.\d)?$/);
  await expect(sleep).toHaveAccessibleDescription("From WHOOP");
  const hrv = await form.getByLabel("Heart rate variability (ms)").inputValue();
  await expect(form.getByLabel("Resting heart rate (beats per minute)")).toHaveAccessibleDescription("From WHOOP");

  await sleep.fill("5.5"); // the athlete knows better
  await expect(form.getByRole("button", { name: /^Use .* from WHOOP$/ })).toBeVisible();
  for (const question of ["How did you sleep?", "How do your muscles feel?", "How do you feel?"])
    await form.getByRole("group", { name: question }).getByRole("radio", { name: "4 of 5" }).check();
  await form.getByRole("button", { name: "Save check-in" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Readiness \d+\/100/ })).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Progress" }).click();
  const today = page
    .getByRole("region", { name: "Check-in history" })
    .getByRole("list", { name: /^Check-ins from / })
    .getByRole("listitem")
    .first();
  await expect(today).toContainText(`Sleep 4/5, 5.5 h · Muscles 4/5 · Mood 4/5 · HRV ${hrv} ms (WHOOP)`);
});

test("sleep chosen right after connecting comes in with Sync now, and only once", async ({ page }) => {
  await newAthlete(page, "recovery-now");
  await page.goto("/connections");
  const accounts = page.getByRole("region", { name: "Accounts" });
  const polar = accounts.locator("li.account").filter({ hasText: "Polar" });
  await polar.getByRole("button", { name: "Connect Polar" }).click();
  await expect(page.getByRole("status")).toHaveText(/^Polar is connected/);
  await polar.getByRole("checkbox", { name: "Sleep and recovery" }).click();
  await expect(accounts.getByText(/^Saved/)).toBeVisible();
  const sync = polar.getByRole("button", { name: "Sync Polar now" });
  await sync.click();
  await expect(accounts.getByText(/^\d+ new entries/)).toBeVisible();
  await sync.click();
  await expect(accounts.getByText("Synced less than 10 minutes ago, try again later.")).toBeVisible();
});
