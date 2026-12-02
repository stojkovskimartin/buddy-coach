import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("fills in a missed day in the check-in history and edits it", async ({ page }) => {
  await newAthlete(page, "history");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Progress" }).click();
  const history = page.getByRole("region", { name: "Check-in history" });
  const rows = history.getByRole("list", { name: /^Check-ins from / }).getByRole("listitem");
  // Today and the 7 days before can be filled in; nothing is checked in yet.
  await expect(rows).toHaveCount(8);
  await expect(history.getByRole("button", { name: /^Add a check-in for / })).toHaveCount(8);

  const yesterday = rows.nth(1);
  const add = yesterday.getByRole("button", { name: /^Add a check-in for / });
  const day = (await add.getAttribute("aria-label"))!.replace("Add a check-in for ", "");
  await add.click();
  const form = yesterday.getByRole("form", { name: "Daily check-in" });
  await form.getByRole("group", { name: "How did you sleep?" }).getByRole("radio", { name: "4 of 5" }).check();
  await form.getByRole("group", { name: "How do your muscles feel?" }).getByRole("radio", { name: "4 of 5" }).check();
  await form.getByRole("group", { name: "How do you feel?" }).getByRole("radio", { name: "4 of 5" }).check();
  await form.getByLabel("Hours of sleep (optional)").fill("8");
  await form.getByRole("button", { name: "Save check-in" }).click();

  await expect(form).toHaveCount(0);
  await expect(yesterday).toContainText("Sleep 4/5, 8 h · Muscles 4/5 · Mood 4/5");
  await expect(history.getByRole("button", { name: /^Add a check-in for / })).toHaveCount(7);

  await yesterday.getByRole("button", { name: `Edit the check-in of ${day}` }).click();
  await form.getByRole("group", { name: "How did you sleep?" }).getByRole("radio", { name: "2 of 5" }).check();
  await form.getByRole("button", { name: "Save check-in" }).click();
  await expect(yesterday).toContainText("Sleep 2/5, 8 h · Muscles 4/5 · Mood 4/5");
  // The readiness chart above follows the history.
  await expect(page.getByRole("img", { name: "Readiness score per check-in, 0 to 100" })).toBeVisible();
});
