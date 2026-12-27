import { expect, test, type Page } from "@playwright/test";

import { createAthlete, logIn, newAthlete } from "./support";

const title = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function fillProfile(page: Page): Promise<void> {
  const profile = page.getByRole("form", { name: "Profile" });
  await profile.getByLabel("Birth year").fill("1998");
  await profile.getByLabel("Sex").selectOption("male");
  await profile.getByLabel("Height (cm)").fill("182");
  await profile.getByLabel("Weight (kg)").fill("79");
  await profile.getByLabel("Training days per week").fill("5");
  await profile.getByLabel("Minutes per session").fill("60");
  await button(page, "Save and continue").click();
}

test("a new athlete goes through all steps with the keyboard on the headings, connects an account and checks in", async ({
  page,
}) => {
  await logIn(page, await createAthlete("start", { profile: false }));
  await expect(title(page, "About you")).toBeVisible();
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await fillProfile(page);

  await expect(title(page, "Your ordinary day")).toBeFocused();
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  // Keyboard only: Tab to the choices, arrow to the second, Enter saves.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /^On your feet part of the day/ })).toBeChecked();
  await page.keyboard.press("Enter");

  await expect(title(page, "Your main goal")).toBeFocused();
  await page.getByLabel("Type").selectOption("lose_weight");
  await page.getByLabel("Target weight (kg)").fill("85");
  await button(page, "Save and continue").click();
  await expect(page.getByRole("alert")).toBeVisible(); // the existing rule: below the current weight
  await page.getByLabel("Target weight (kg)").fill("75");
  await button(page, "Save and continue").click();

  // The sign-in at the provider leaves the app; the start goes on where it was.
  await expect(title(page, "Connect a watch or your phone")).toBeFocused();
  await button(page, "Connect Withings").click();
  await expect(page.getByText(/^Withings is connected/)).toBeVisible();
  await expect(page.getByText("Your setup is not finished yet.")).toBeVisible();
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(title(page, "Connect a watch or your phone")).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await button(page, "Go to the overview").click();

  await expect(title(page, /^Good /)).toBeVisible();
  await expect(page.getByText("Includes your ordinary day outside training: on your feet part of the day.")).toBeVisible();
  await expect(page.getByText("Lose weight · main goal")).toBeVisible();
  await button(page, "Start the check-in").click();
  const checkin = page.getByRole("form", { name: "Daily check-in" });
  await expect(checkin.getByRole("radio").first()).toBeFocused();
  for (const question of ["How did you sleep?", "How do your muscles feel?", "How do you feel?"]) {
    await checkin.getByRole("group", { name: question }).getByRole("radio", { name: /^4 of 5/ }).check();
  }
  await checkin.getByRole("button", { name: "Save check-in" }).click();
  await expect(page.getByRole("heading", { name: "First: how are you today?" })).toHaveCount(0);
});

test("leaving and coming back goes on at the first open step, and going back keeps what was typed", async ({ page }) => {
  const email = await createAthlete("start-back", { profile: false });
  await logIn(page, email);
  await fillProfile(page);
  await expect(title(page, "Your ordinary day")).toBeVisible();

  // Another page, then a new login: the profile is saved, the ordinary day is not.
  await page.goto("/food");
  await expect(page.getByText("Your setup is not finished yet.")).toBeVisible();
  await page.goto("/settings");
  await page.getByRole("banner").getByRole("button", { name: "Log out" }).click();
  await logIn(page, email);
  await expect(title(page, "Your ordinary day")).toBeVisible();
  await page.getByRole("radio", { name: /^Mostly sitting/ }).check();
  await button(page, "Save and continue").click();
  await expect(title(page, "Your main goal")).toBeVisible();
  await page.getByLabel(/^Title/).fill("Stay fit");

  // The browser's Back is a step back too.
  await page.goBack();
  await expect(title(page, "Your ordinary day")).toBeFocused();
  await expect(page.getByRole("radio", { name: /^Mostly sitting/ })).toBeChecked();
  await button(page, "Back").click();
  await expect(page.getByLabel("Weight (kg)")).toHaveValue("79");
  await button(page, "Save and continue").click();
  await button(page, "Skip this step").click();
  await expect(page.getByLabel(/^Title/)).toHaveValue("Stay fit");

  // The page's own Back leaves no entry behind: one browser Back leads to the step before.
  await button(page, "Back").click();
  await expect(title(page, "Your ordinary day")).toBeVisible();
  await page.goBack();
  await expect(title(page, "About you")).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(title(page, "Your main goal")).toBeVisible();

  // Nothing about the body or the day is kept in the browser.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/sitting|weight|79|1998/);

  await page.goto("/");
  await expect(title(page, "Your main goal")).toBeVisible();
});

test("skipping leads to the overview, and the profile answers the day later", async ({ page }) => {
  await logIn(page, await createAthlete("start-skip", { profile: false }));
  await expect(button(page, "Skip this step")).toHaveCount(0); // the profile is needed
  await fillProfile(page);
  await button(page, "Skip this step").click();
  await expect(title(page, "Your main goal")).toBeVisible();
  await button(page, "Skip this step").click();
  await button(page, "Go to the overview").click();

  await expect(page.getByRole("heading", { name: "First: how are you today?" })).toBeVisible();
  await expect(page.getByText("0 of 2,552 kcal")).toBeVisible();
  await expect(page.getByText(/^You have not said yet how much you move on an ordinary day/)).toBeVisible();
  await page.reload();
  await expect(title(page, /^Good /)).toBeVisible(); // finished: not asked again

  await page.getByRole("link", { name: "Say how much you move on an ordinary day" }).click();
  await page.getByLabel("An ordinary day outside training").selectOption("mostly_sitting");
  await button(page, "Save").click();
  await expect(page.getByText("0 of 2,732 kcal")).toBeVisible();
  await expect(page.getByRole("link", { name: /ordinary day/ })).toHaveCount(0);
});

test("connecting an account leads back to the last step, not to the ones skipped", async ({ page }) => {
  await logIn(page, await createAthlete("start-connect", { profile: false }));
  await fillProfile(page);
  await button(page, "Skip this step").click();
  await expect(title(page, "Your main goal")).toBeVisible();
  await button(page, "Skip this step").click();
  await button(page, "Connect Withings").click();
  await expect(page.getByText(/^Withings is connected/)).toBeVisible();
  await expect(page).toHaveURL(/\/connections$/);
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(title(page, "Connect a watch or your phone")).toBeVisible();
});

test("an athlete from before is not sent into the start", async ({ page }) => {
  await newAthlete(page, "start-old"); // no daily movement, no goal: straight to the overview
  await expect(page.getByRole("heading", { name: "First: how are you today?" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Say how much you move on an ordinary day" })).toBeVisible();
});

for (const width of [320, 390, 1280]) {
  test(`every step fits a ${width} px screen in Macedonian`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await logIn(page, await createAthlete(`start-${width}`, { profile: false }));
    await fillProfile(page);
    await expect(title(page, "Your ordinary day")).toBeVisible();
    await page.evaluate(() => localStorage.setItem("buddy-locale", "mk"));
    await page.reload();
    const fits = () =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
        .toBe(0);
    for (const name of ["Твојот обичен ден", "Твојата главна цел"]) {
      await expect(title(page, name)).toBeVisible();
      await fits();
      await button(page, "Прескокни го чекорот").click();
    }
    await expect(title(page, "Поврзи часовник или телефон")).toBeVisible();
    await expect(button(page, "Поврзи Withings")).toBeVisible();
    await fits();
    await button(page, "Оди на прегледот").click();
    await expect(page.getByRole("heading", { name: "Прво: како си денес?" })).toBeVisible();
    await fits();
  });
}
