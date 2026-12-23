import { expect, test, type Page } from "@playwright/test";

import { newAthlete } from "./support";

/** The calorie target shown with nothing eaten ("0 of 1,962 kcal"), as a number. */
async function calorieTarget(page: Page): Promise<number> {
  const text = await page.getByText(/^0 of [\d,]+ kcal$/).textContent();
  return Number(text!.match(/of ([\d,]+) kcal/)![1]!.replace(",", ""));
}

test("a logged workout changes the day's target and its reason", async ({ page }) => {
  await newAthlete(page, "targets"); // 4 x 60 min planned a week
  const nav = page.getByRole("navigation", { name: "Main" });
  const card = page.getByRole("region", { name: "Today's food targets" });
  await expect(card.getByText(/estimated from your available time \(34 min a day on average\)/)).toBeVisible();
  const planned = await calorieTarget(page);

  await nav.getByRole("link", { name: "Training" }).click();
  const form = page.getByRole("form", { name: "Log a workout" });
  await form.getByRole("radio", { name: "Running", exact: true }).check();
  await form.getByLabel("Minutes").fill("60");
  await form.getByRole("button", { name: "Save workout" }).click();
  await expect(form.getByRole("status")).toHaveText("Workout saved.");

  // Overview, food page and coach: the same new number.
  await nav.getByRole("link", { name: "Overview" }).click();
  await expect(card.getByText(/kcal for the 60 min of training logged today/)).toBeVisible();
  await expect(card.getByText(/estimated from your available time/)).toHaveCount(0);
  const logged = await calorieTarget(page);
  expect(logged).toBeGreaterThan(planned + 200);
  await nav.getByRole("link", { name: "Food" }).click();
  await expect(page.getByText(/^0 of [\d,]+ kcal$/)).toBeVisible();
  expect(await calorieTarget(page)).toBe(logged);
  await nav.getByRole("link", { name: "Coach" }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("How many calories should I eat?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("turn-coach")).toContainText(`Kcal: ${logged}`);

  // The reason in Macedonian, then the workout deleted: the estimate is back.
  await nav.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("radio", { name: "Македонски" }).check();
  const mk = page.getByRole("region", { name: "Денешни цели за исхрана" });
  await expect(mk.getByText(/ккал за 60 мин тренинг внесен денес/)).toBeVisible();
  await page.getByRole("radio", { name: "English" }).check();
  await nav.getByRole("link", { name: "Training" }).click();
  await page.getByRole("button", { name: /^Delete Running on / }).click();
  await page.getByRole("group", { name: /^Delete Running on / }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("No workouts in this month.")).toBeVisible();
  await nav.getByRole("link", { name: "Overview" }).click();
  await expect(card.getByText(/estimated from your available time/)).toBeVisible();
  expect(await calorieTarget(page)).toBe(planned);
});

test("two workouts typed in one after the other with the default time both count", async ({ page }) => {
  await newAthlete(page, "targets-two");
  const nav = page.getByRole("navigation", { name: "Main" });
  const card = page.getByRole("region", { name: "Today's food targets" });
  await expect(card.getByText(/about 146 kcal for it, estimated from your available time/)).toBeVisible();
  const planned = await calorieTarget(page);
  await nav.getByRole("link", { name: "Training" }).click();
  const form = page.getByRole("form", { name: "Log a workout" });
  for (const [activity, minutes] of [["Strength training", "60"], ["Running", "30"]] as const) {
    await form.getByRole("radio", { name: activity, exact: true }).check();
    await form.getByLabel("Minutes").fill(minutes);
    await form.getByRole("button", { name: "Save workout" }).click();
    await expect(form.getByLabel("Minutes")).toHaveValue(""); // saved, ready for the next one
  }
  await nav.getByRole("link", { name: "Overview" }).click();
  await expect(card.getByText(/about 340 kcal for the 90 min of training logged today/)).toBeVisible();
  await expect(card.getByText(/look like the same workout/)).toHaveCount(0);
  expect(Math.abs((await calorieTarget(page)) - planned - (340 - 146))).toBeLessThanOrEqual(1); // rounding
});
