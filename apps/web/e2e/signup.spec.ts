import { expect, test, type Page } from "@playwright/test";

import { createAthlete, logIn, mailedCode, PASSWORD, uniqueEmail } from "./support";

test("signs up with the health-data consent, confirms the e-mail, sets up the profile and reaches the dashboard", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Create an account" }).click();

  const email = uniqueEmail("signup");
  const form = page.getByRole("form", { name: "Create account" });
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
  const create = form.getByRole("button", { name: "Create account" });
  const consent = form.getByRole("checkbox", { name: /processes my health data/ });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await create.click();

  await expect(page.getByRole("heading", { level: 1, name: "Check your inbox" })).toBeVisible();
  const confirm = page.getByRole("form", { name: "Confirm e-mail" });
  await confirm.getByLabel("Code from the e-mail").fill(await mailedCode(email));
  await confirm.getByRole("button", { name: "Confirm" }).click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { level: 1, name: "About you" })).toBeVisible();
  const profile = page.getByRole("form", { name: "Profile" });
  await profile.getByLabel("Birth year").fill("1994");
  await profile.getByLabel("Sex").selectOption("female");
  await profile.getByLabel("Height (cm)").fill("168");
  await profile.getByLabel("Weight (kg)").fill("62.5");
  await profile.getByLabel("Experience").selectOption("advanced");
  await profile.getByRole("button", { name: "Save and continue" }).click();

  // The rest of the guided start (start.spec.ts) can be skipped.
  await expect(page.getByRole("heading", { level: 1, name: "Your ordinary day" })).toBeVisible();
  for (const name of ["Your ordinary day", "Health check", "How you eat"]) {
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.getByRole("button", { name: "Skip this step" }).click();
  }
  await expect(page.getByRole("heading", { level: 1, name: "Your main goal" })).toBeVisible();
  await page.getByRole("button", { name: "Skip this step" }).click();
  await page.getByRole("button", { name: "Go to the overview" }).click();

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

  const email = uniqueEmail("mk");
  const form = page.getByRole("form", { name: "Направи сметка" });
  await form.getByLabel("Е-пошта").fill(email);
  await form.getByLabel("Лозинка", { exact: true }).fill(PASSWORD);
  await form.getByRole("checkbox", { name: /здравствени податоци/ }).check();
  await form.getByRole("button", { name: "Направи сметка" }).click();

  const confirm = page.getByRole("form", { name: "Потврди е-пошта" });
  await confirm.getByLabel("Код од пораката").fill(await mailedCode(email));
  await confirm.getByRole("button", { name: "Потврди" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "За тебе" })).toBeVisible();
  const profile = page.getByRole("form", { name: "Профил" });
  await profile.getByLabel("Година на раѓање").fill("1990");
  await profile.getByLabel("Пол").selectOption("male");
  await profile.getByLabel("Висина (см)").fill("180");
  await profile.getByLabel("Тежина (кг)").fill("80");
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/v1/profile") && r.request().method() === "PUT");
  await profile.getByRole("button", { name: "Зачувај и продолжи" }).click();
  expect(((await (await saved).json()) as { locale: string }).locale).toBe("mk");

  await expect(page.getByRole("heading", { level: 1, name: "Твојот обичен ден" })).toBeVisible();
  await page.getByRole("radio", { name: /^Физичка работа/ }).check();
  await page.getByRole("button", { name: "Зачувај и продолжи" }).click();
  for (const name of ["Здравствена проверка", "Како се храниш"]) {
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.getByRole("button", { name: "Прескокни го чекорот" }).click();
  }
  await expect(page.getByRole("heading", { level: 1, name: "Твојата главна цел" })).toBeVisible();
  await page.getByRole("button", { name: "Прескокни го чекорот" }).click();
  await page.getByRole("button", { name: "Оди на прегледот" }).click();

  await expect(page.getByRole("heading", { level: 1, name: /^(Добро утро|Добар ден|Добра вечер)$/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "mk");
  await expect(page.getByText("Го вклучува твојот обичен ден без тренинзите: физичка работа.")).toBeVisible();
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

  await expect(profile.getByRole("alert")).toContainText("Buddy Coach is for people aged 18 and over.");
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/); // still no profile
});

test("a wrong code is refused and a new one can be asked for", async ({ page }) => {
  const email = uniqueEmail("code");
  await page.goto("/login");
  await page.getByRole("button", { name: "Create an account" }).click();
  const form = page.getByRole("form", { name: "Create account" });
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await form.getByRole("checkbox", { name: /processes my health data/ }).check();
  await form.getByRole("button", { name: "Create account" }).click();

  const code = await mailedCode(email);
  const confirm = page.getByRole("form", { name: "Confirm e-mail" });
  await confirm.getByLabel("Code from the e-mail").fill(code === "000000" ? "111111" : "000000");
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("alert")).toContainText("The code is wrong or has expired.");

  // Logging in before confirming leads back to the code.
  await page.getByRole("button", { name: "Back to log in" }).click();
  await logInForm(page, email);
  await expect(page.getByText("Your e-mail address is not confirmed yet.")).toBeVisible();
  await page.getByRole("button", { name: "Send a new code" }).click();
  await expect(page.getByRole("status")).toContainText("a new code is on its way");
  await confirm.getByLabel("Code from the e-mail").fill(code);
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

async function logInForm(page: Page, email: string): Promise<void> {
  const login = page.getByRole("form", { name: "Log in" });
  await login.getByLabel("Email").fill(email);
  await login.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await login.getByRole("button", { name: "Log in" }).click();
}
