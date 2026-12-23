import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("quick actions lead to each flow and the dashboard shows what was done", async ({ page }) => {
  await newAthlete(page, "today");
  const actions = page.getByRole("group", { name: "Quick actions" });
  const session = page.getByRole("region", { name: "Today's training" });
  await expect(session.getByText("No workout logged today yet.")).toBeVisible();
  await expect(session).toContainText("No training load this week yet.");

  // Log a workout on the Training page, then back to the dashboard.
  await actions.getByRole("link", { name: "Log a workout" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Training" })).toBeVisible();
  const form = page.getByRole("form", { name: "Log a workout" });
  await form.getByRole("radio", { name: "Running", exact: true }).check();
  await form.getByLabel("Minutes").fill("40");
  await form.getByRole("radio", { name: "Effort 6 of 10" }).check();
  await form.getByRole("button", { name: "Save workout" }).click();
  await expect(form.getByRole("status")).toHaveText("Workout saved.");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
  const today = session.getByRole("list", { name: "Workouts logged today" });
  await expect(today.getByRole("listitem")).toHaveCount(1);
  await expect(today).toContainText(/Running 40 min · load \d+/);
  await expect(session).toContainText(/This week's load is [1-9]\d*\. There is no load last week/);

  // Weight: the action moves the focus to the field and goes away once today's weight is saved.
  await actions.getByRole("button", { name: "Log weight" }).click();
  const weight = page.getByLabel("Weight now (kg)");
  await expect(weight).toBeFocused();
  await weight.fill("64,8");
  await page.getByRole("button", { name: "Save weight" }).click();
  await expect(actions.getByRole("button", { name: "Log weight" })).toHaveCount(0);

  // Check-in: "Not now" folds it away; the action opens the form again with the first answer focused.
  const checkin = page.getByRole("form", { name: "Daily check-in" });
  await checkin.getByRole("button", { name: "Not now" }).click();
  await expect(checkin).toHaveCount(0);
  await actions.getByRole("button", { name: "Daily check-in" }).click();
  await expect(checkin.getByRole("radio").first()).toBeFocused();
  for (const question of ["How did you sleep?", "How do your muscles feel?", "How do you feel?"]) {
    await checkin.getByRole("group", { name: question }).getByRole("radio", { name: /^4 of 5/ }).check();
  }
  await checkin.getByRole("button", { name: "Save check-in" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Readiness \d+\/100/ })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Daily check-in" })).toHaveCount(0);

  // After a reload the done actions stay away; the shortcuts to other pages remain.
  await page.reload();
  await expect(session.getByRole("list", { name: "Workouts logged today" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: /^Readiness \d+\/100/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Weight" }).getByText("64.8").first()).toBeVisible();
  await expect(actions.getByRole("link", { name: "Log a meal" })).toBeVisible();
  await expect(actions.getByRole("link", { name: "Ask your coach" })).toBeVisible();
  await expect(actions.getByRole("button")).toHaveCount(0);
});
