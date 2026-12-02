import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { createAthlete, logIn, newAthlete, PASSWORD } from "./support";

test("switches the language to Macedonian and back", async ({ page }) => {
  await newAthlete(page, "language");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  const main = page.getByRole("main");
  await main.getByRole("radio", { name: "Македонски" }).check();

  await expect(page.getByRole("heading", { level: 1, name: "Поставки" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Главно мени" }).getByRole("link", { name: "Исхрана" })).toBeVisible();
  // Remembered on the device after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Поставки" })).toBeVisible();

  await main.getByRole("radio", { name: "English" }).check();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test("switches the theme", async ({ page }) => {
  await newAthlete(page, "theme");
  await page.goto("/settings");
  const main = page.getByRole("main");
  await expect(main.getByRole("radio", { name: "System" })).toBeChecked();

  await main.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("banner").getByRole("radio", { name: "Dark" })).toBeChecked();

  await main.getByRole("radio", { name: "Light" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("downloads my data as one JSON file", async ({ page }) => {
  const email = await newAthlete(page, "export");
  await page.goto("/settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download my data" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^buddy-coach-export-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(await readFile(await download.path(), "utf8")) as Record<string, unknown>;
  expect(JSON.stringify(data)).toContain(email);
  expect(data).toHaveProperty("profile");
});

test("deletes the account of a fresh user", async ({ page }) => {
  const email = await createAthlete("delete");
  await logIn(page, email);
  await page.goto("/settings");
  const form = page.getByRole("form", { name: "Delete account" });
  const button = form.getByRole("button", { name: "Delete my account" });
  await form.getByLabel("Password").fill(PASSWORD);
  await expect(button).toBeDisabled(); // the confirmation is needed too
  await form.getByRole("checkbox", { name: /deleted for good/ }).check();
  await button.click();

  await expect(page.getByRole("status")).toHaveText("Your account and all its data have been deleted.");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);

  const login = page.getByRole("form", { name: "Log in" });
  await login.getByLabel("Email").fill(email);
  await login.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(login.getByRole("alert")).toBeVisible();
});
