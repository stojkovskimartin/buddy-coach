import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("withdrawing the health-data consent shows the consent screen until it is given again", async ({ page }) => {
  await newAthlete(page, "health-consent");
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Settings" }).click();
  const privacy = page.getByRole("region", { name: "Privacy" });
  const health = privacy.getByRole("switch", { name: "Allow processing of my health data" });
  await expect(health).toBeChecked();

  await health.click(); // asks first
  await privacy.getByRole("button", { name: "Withdraw consent" }).click();
  await expect(health).not.toBeChecked(); // a controlled switch: off once the server has saved it
  await expect(privacy.getByText(/Stored data stays until you delete it\./)).toBeVisible();

  await nav.getByRole("link", { name: "Food" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your consent is needed" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Food" })).toHaveCount(0);

  // After a reload the stored consents say the same.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Your consent is needed" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");

  await page.getByRole("button", { name: "I agree" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Food" })).toBeVisible();
  await expect(page.getByText("Nothing logged for this day yet.")).toBeVisible();

  await nav.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("switch", { name: "Allow processing of my health data" })).toBeChecked();
});
