import { expect, test } from "@playwright/test";

import { PASSWORD, uniqueEmail } from "./support";

test("signs up with the health-data consent, sets up the profile and reaches the dashboard", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Create an account" }).click();

  const form = page.getByRole("form", { name: "Create account" });
  await form.getByLabel("Email").fill(uniqueEmail("signup"));
  await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
  const create = form.getByRole("button", { name: "Create account" });
  const consent = form.getByRole("checkbox", { name: /processes my health data/ });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await create.click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeVisible();
  const profile = page.getByRole("form", { name: "Profile" });
  await profile.getByLabel("Birth year").fill("1994");
  await profile.getByLabel("Sex").selectOption("female");
  await profile.getByLabel("Height (cm)").fill("168");
  await profile.getByLabel("Weight (kg)").fill("62.5");
  await profile.getByLabel("Experience").selectOption("advanced");
  await profile.getByRole("button", { name: "Save and continue" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today's food targets" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your goals" })).toBeVisible();
});

test("refuses a sign-up without the health-data consent", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Create an account" }).click();
  const form = page.getByRole("form", { name: "Create account" });
  await form.getByLabel("Email").fill(uniqueEmail("no-consent"));
  await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await form.getByRole("button", { name: "Create account" }).click();

  // The browser's own validation stops the form: still on the login page, nothing created.
  await expect(form.getByRole("checkbox", { name: /processes my health data/ })).toHaveJSProperty(
    "validity.valueMissing",
    true,
  );
  await expect(page).toHaveURL(/\/login$/);
});
