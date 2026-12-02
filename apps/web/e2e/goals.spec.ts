import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

function inDays(days: number): string {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return day.toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" }); // YYYY-MM-DD
}

test("adds an endurance goal as the main goal, then a second one", async ({ page }) => {
  await newAthlete(page, "goals");
  const card = page.getByRole("region", { name: "Your goals" });
  await expect(card.getByText(/^No active goal yet/)).toBeVisible();

  await card.getByRole("button", { name: "New goal" }).click();
  let form = card.getByRole("form", { name: "New goal" });
  await form.getByLabel("Type").selectOption("endurance_event");
  await form.getByLabel("Title").fill("Zurich Marathon");
  await form.getByLabel(/^Sport/).selectOption("running");
  await form.getByLabel("Distance (km)").fill("42.2");
  await form.getByLabel("Target date").fill(inDays(120));
  await expect(form.getByRole("checkbox", { name: "Make this my main goal" })).toBeChecked();
  await form.getByRole("button", { name: "Add goal" }).click();

  await expect(form).toHaveCount(0); // the panel closes
  const goals = card.getByRole("listitem");
  await expect(goals).toHaveCount(1);
  await expect(goals.first()).toContainText("Zurich Marathon");
  await expect(goals.first()).toContainText("Endurance event · main goal · 120 days to go");

  await card.getByRole("button", { name: "New goal" }).click();
  form = card.getByRole("form", { name: "New goal" });
  await form.getByLabel("Type").selectOption("lose_weight");
  await form.getByLabel("Title").fill("Race weight");
  await form.getByLabel("Target weight (kg)").fill("62");
  await expect(form.getByRole("checkbox", { name: "Make this my main goal" })).not.toBeChecked();
  await form.getByRole("button", { name: "Add goal" }).click();

  await expect(goals).toHaveCount(2);
  await expect(card.getByRole("listitem").filter({ hasText: "Race weight" })).toContainText("Lose weight");
  await expect(card.getByRole("listitem").filter({ hasText: "Race weight" })).not.toContainText("main goal");
});
