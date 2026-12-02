import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("daily check-in shows today's readiness and adds the day to recent days", async ({ page }) => {
  await newAthlete(page, "checkin");
  await expect(page.getByText("No check-ins in the last 7 days yet.")).toBeVisible();

  const form = page.getByRole("form", { name: "Daily check-in" });
  const save = form.getByRole("button", { name: "Save check-in" });
  await expect(save).toBeDisabled(); // three answers are needed
  await form.getByRole("group", { name: "How did you sleep?" }).getByRole("radio", { name: "4 of 5" }).check();
  await form.getByRole("group", { name: "How do your muscles feel?" }).getByRole("radio", { name: "3 of 5" }).check();
  await form.getByRole("group", { name: "How do you feel?" }).getByRole("radio", { name: "5 of 5 (Great)" }).check();
  await form.getByLabel("Hours of sleep (optional)").fill("7.5");
  await save.click();

  const readiness = page.getByRole("status").filter({ hasText: /^Readiness \d+\/100/ });
  await expect(readiness).toBeVisible();
  const before = await readiness.textContent();
  await expect(page.getByRole("list", { name: "Readiness of the last days" }).getByRole("listitem")).toHaveCount(1);

  // Changing the answers keeps one check-in for the day.
  await page.getByRole("button", { name: "Change today's answers" }).click();
  await form.getByRole("group", { name: "How did you sleep?" }).getByRole("radio", { name: "1 of 5 (Very badly)" }).check();
  await form.getByRole("group", { name: "How do your muscles feel?" }).getByRole("radio", { name: "1 of 5 (Very sore)" }).check();
  await form.getByRole("group", { name: "How do you feel?" }).getByRole("radio", { name: "1 of 5 (Very low)" }).check();
  const saved = page.waitForResponse((r) => r.url().includes("/api/v1/checkins/") && r.request().method() === "PUT");
  await save.click();
  expect((await saved).ok()).toBe(true);
  await expect(readiness).toBeVisible();
  await expect(readiness).not.toHaveText(before!);
  await expect(page.getByRole("list", { name: "Readiness of the last days" }).getByRole("listitem")).toHaveCount(1);
});
