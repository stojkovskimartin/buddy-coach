import { expect, test } from "@playwright/test";

import { createAthlete, logIn, PASSWORD, uniqueEmail } from "./support";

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

test("signs up in Macedonian and the profile keeps the language", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("radio", { name: "Македонски" }).check();
  await expect(page.getByRole("heading", { name: "Добредојде повторно" })).toBeVisible();
  await page.getByRole("button", { name: "Направи нова сметка" }).click();

  const form = page.getByRole("form", { name: "Направи сметка" });
  await form.getByLabel("Е-пошта").fill(uniqueEmail("mk"));
  await form.getByLabel("Лозинка", { exact: true }).fill(PASSWORD);
  await form.getByRole("checkbox", { name: /здравствени податоци/ }).check();
  await form.getByRole("button", { name: "Направи сметка" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "За тебе" })).toBeVisible();
  const profile = page.getByRole("form", { name: "Профил" });
  await profile.getByLabel("Година на раѓање").fill("1990");
  await profile.getByLabel("Пол").selectOption("male");
  await profile.getByLabel("Висина (см)").fill("180");
  await profile.getByLabel("Тежина (кг)").fill("80");
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/v1/profile") && r.request().method() === "PUT");
  await profile.getByRole("button", { name: "Зачувај и продолжи" }).click();
  expect(((await (await saved).json()) as { locale: string }).locale).toBe("mk");

  await expect(page.getByRole("heading", { level: 1, name: /^(Добро утро|Добар ден|Добра вечер)$/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "mk");
});

test("onboarding refuses an athlete under 18", async ({ page }) => {
  await logIn(page, await createAthlete("young", { profile: false }));
  await expect(page).toHaveURL(/\/onboarding$/);
  const profile = page.getByRole("form", { name: "Profile" });
  const birthYear = profile.getByLabel("Birth year");
  await birthYear.fill(String(new Date().getFullYear() - 16));
  await profile.getByLabel("Sex").selectOption("male");
  await profile.getByLabel("Height (cm)").fill("175");
  await profile.getByLabel("Weight (kg)").fill("65");
  await profile.getByRole("button", { name: "Save and continue" }).click();

  await expect(birthYear).toHaveJSProperty("validity.rangeOverflow", true);
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/); // still no profile
});
