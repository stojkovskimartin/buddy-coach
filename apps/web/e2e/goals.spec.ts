import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

/** Today in Zurich plus `days` calendar days, as YYYY-MM-DD (calendar arithmetic, so neither the
 * runner's time zone nor a clock change near midnight shifts the day). */
function inDays(days: number): string {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" }); // YYYY-MM-DD
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

test("keeps a distance typed with a decimal comma, and refuses an unclear one", async ({ page }) => {
  await newAthlete(page, "goal-comma");
  await page.evaluate(() => localStorage.setItem("buddy-locale", "mk"));
  await page.reload();
  const card = page.getByRole("region", { name: "Твоите цели" });
  await card.getByRole("button", { name: "Нова цел" }).click();
  const form = card.getByRole("form", { name: "Нова цел" });
  await form.getByLabel("Вид").selectOption("endurance_event");
  await form.getByLabel("Наслов").fill("Полумаратон");
  await form.getByLabel("Целен датум").fill(inDays(60));
  const distance = form.getByLabel("Растојание (км)");
  await distance.pressSequentially("21,1,5");
  await form.getByRole("button", { name: "Додади цел" }).click();
  await expect(form.getByRole("alert")).toHaveText("Растојание (км): внеси од 0,1 до 10.000.");
  await distance.fill("");
  await distance.pressSequentially("21,1");
  await form.getByRole("button", { name: "Додади цел" }).click();
  await card.getByRole("button", { name: "Измени ја целта „Полумаратон“" }).click();
  await expect(card.getByLabel("Растојание (км)")).toHaveValue("21,1");
});

test("adds goals, marks one achieved, abandons one and reactivates the first", async ({ page }) => {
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

  const tabs = card.getByRole("group", { name: "Which goals" });
  await card.getByRole("button", { name: "Mark Zurich Marathon as achieved" }).click();
  await expect(goals).toHaveCount(1);
  await card.getByRole("button", { name: "Abandon Race weight" }).click();
  await expect(card.getByText(/^No active goal yet/)).toBeVisible();

  await tabs.getByRole("button", { name: "Done" }).click();
  await expect(tabs.getByRole("button", { name: "Done" })).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByRole("listitem").filter({ hasText: "Zurich Marathon" })).toContainText("main goal · achieved");
  await expect(card.getByRole("listitem").filter({ hasText: "Race weight" })).toContainText("· abandoned");

  await card.getByRole("button", { name: "Reactivate Zurich Marathon" }).click();
  await expect(card.getByRole("listitem")).toHaveCount(1); // only Race weight is left as done
  await tabs.getByRole("button", { name: "Active" }).click();
  await expect(goals).toHaveCount(1);
  await expect(goals.first()).toContainText("Zurich Marathon");
  await expect(goals.first()).toContainText("main goal · 120 days to go");
});
