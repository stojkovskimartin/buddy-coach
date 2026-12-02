import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("logs a workout, gives feedback and deletes it", async ({ page }) => {
  await newAthlete(page, "training");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Training" })).toBeVisible();
  const list = page.getByRole("region", { name: /^Workouts in / });
  await expect(list.getByText("No workouts in this month.")).toBeVisible();

  const form = page.getByRole("form", { name: "Log a workout" });
  await form.getByRole("radio", { name: "Cycling", exact: true }).check();
  await form.getByLabel("Minutes").fill("45");
  // Date and time start at now.
  await form.getByRole("radio", { name: "Effort 5 of 10" }).check();
  await form.getByLabel("Distance (km) – optional").fill("20");
  await form.getByRole("button", { name: "Save workout" }).click();
  await expect(form.getByRole("status")).toHaveText("Workout saved.");

  const ride = list.getByRole("listitem").filter({ hasText: "Cycling" });
  await expect(ride).toHaveCount(1);
  await expect(ride).toContainText("Typed in · 45 min · 20 km · load");
  const loadBefore = (await ride.textContent())!.match(/load (\d+)/)![1];

  const feedbackButton = ride.getByRole("button", { name: /^Feedback for Cycling on / });
  const label = (await feedbackButton.getAttribute("aria-label"))!;
  await feedbackButton.click();
  const feedback = ride.getByRole("form", { name: label });
  await feedback.getByRole("radio", { name: "Effort 9 of 10" }).check();
  await feedback.getByRole("radio", { name: "2 of 5" }).check();
  await feedback.getByRole("button", { name: "Save feedback" }).click();
  await expect(feedback).toHaveCount(0);
  await expect(ride).not.toContainText(`load ${loadBefore}`); // a harder effort, a higher load

  await ride.getByRole("button", { name: /^Delete Cycling on / }).click();
  await ride.getByRole("group", { name: /^Delete Cycling on / }).getByRole("button", { name: "Delete" }).click();
  await expect(list.getByText("No workouts in this month.")).toBeVisible();
});

test("refuses a workout without minutes", async ({ page }) => {
  await newAthlete(page, "training-invalid");
  await page.goto("/training");
  const form = page.getByRole("form", { name: "Log a workout" });
  await form.getByLabel("Minutes").fill("0");
  await form.getByRole("button", { name: "Save workout" }).click();
  await expect(form.getByRole("alert")).toHaveText("Enter the minutes (1–1440).");
});
