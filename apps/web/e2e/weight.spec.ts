import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("logs a weight on the dashboard and deletes it", async ({ page }) => {
  await newAthlete(page, "weight");
  const card = page.getByRole("region", { name: "Weight" });
  const form = card.getByRole("form", { name: "Log your weight" });

  await form.getByLabel("Weight now (kg)").fill("12");
  await form.getByRole("button", { name: "Save weight" }).click();
  await expect(card.getByRole("alert")).toBeVisible(); // out of range, nothing sent

  await form.getByLabel("Weight now (kg)").fill("64,3"); // a decimal comma works too
  await form.getByRole("button", { name: "Save weight" }).click();
  const remove = card.getByRole("button", { name: /^Delete 64\.3 kg from \d{1,2} [A-Z][a-z]{2} \d{4}$/ });
  await expect(remove).toBeVisible();
  await expect(form.getByLabel("Weight now (kg)")).toHaveValue("");
  await expect(card.getByRole("alert")).toHaveCount(0);

  await remove.click();
  await expect(remove).toHaveCount(0);
});
