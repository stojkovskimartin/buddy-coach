import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

/** Today in Zurich plus `days` calendar days, as YYYY-MM-DD (as in goals.spec.ts). */
function inDays(days: number): string {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" }); // YYYY-MM-DD
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

test("corrects a typed-in workout and an active goal", async ({ page }) => {
  await newAthlete(page, "edit");

  // A goal: rename it and move its date; the type and the main goal stay.
  const card = page.getByRole("region", { name: "Your goals" });
  await card.getByRole("button", { name: "New goal" }).click();
  const added = card.getByRole("form", { name: "New goal" });
  await added.getByLabel("Title").fill("Get fitter");
  await added.getByRole("button", { name: "Add goal" }).click();
  await expect(added).toHaveCount(0);

  await card.getByRole("button", { name: "Edit Get fitter" }).click();
  const goalForm = card.getByRole("form", { name: "Edit Get fitter" });
  await expect(goalForm.getByLabel("Type")).toBeDisabled();
  await goalForm.getByLabel("Title").fill("Run 10 km");
  await goalForm.getByLabel(/^Target date/).fill(inDays(90));
  await goalForm.getByRole("button", { name: "Save changes" }).click();
  await expect(goalForm).toHaveCount(0);
  const goal = card.getByRole("listitem");
  await expect(goal).toHaveCount(1);
  await expect(goal).toContainText("Run 10 km");
  await expect(goal).toContainText("General fitness · main goal · 90 days to go");

  // A workout: log it, then change its activity, minutes and distance.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training" }).click();
  const log = page.getByRole("form", { name: "Log a workout" });
  await log.getByRole("radio", { name: "Running", exact: true }).check();
  await log.getByLabel("Minutes").fill("30");
  await log.getByRole("radio", { name: "Effort 5 of 10" }).check();
  await log.getByLabel("Distance (km) – optional").fill("5");
  await log.getByRole("button", { name: "Save workout" }).click();
  await expect(log.getByRole("status")).toHaveText("Workout saved.");

  const list = page.getByRole("region", { name: /^Workouts in / });
  const run = list.getByRole("listitem").filter({ hasText: "Running" });
  await expect(run).toContainText("Typed in · 30 min · 5 km · load 150");
  await run.getByRole("button", { name: /^Edit Running on / }).click();
  const edit = list.getByRole("form", { name: /^Edit Running on / });
  await expect(edit.getByLabel("Minutes")).toHaveValue("30");
  await edit.getByRole("radio", { name: "Trail running", exact: true }).check();
  await edit.getByLabel("Minutes").fill("45");
  await edit.getByLabel("Distance (km) – optional").fill("7,5");
  await edit.getByRole("button", { name: "Save changes" }).click();

  await expect(edit).toHaveCount(0);
  const trail = list.getByRole("listitem").filter({ hasText: "Trail running" });
  // The effort of 5 stays, so the load follows the new minutes.
  await expect(trail).toContainText("Typed in · 45 min · 7.5 km · load 225");
});
