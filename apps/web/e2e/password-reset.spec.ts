import { expect, test, type Page } from "@playwright/test";

import { createAthlete, logIn, mailedCode, mailsTo, PASSWORD, uniqueEmail } from "./support";

const NEW_PASSWORD = "e2e-new-password-2026";

async function requestCode(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByRole("form", { name: "Log in" }).getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();
  const request = page.getByRole("form", { name: "Request a code" });
  await expect(request.getByLabel("Email")).toHaveValue(email);
  await request.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check your inbox" })).toBeVisible();
}

test("sets a new password with the e-mailed code: the new one logs in, the old one no longer", async ({ page }) => {
  const email = await createAthlete("reset");
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  const earlier = mailsTo(email).length;

  await requestCode(page, email);
  await expect(page.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
  const code = await mailedCode(email, earlier);
  const form = page.getByRole("form", { name: "Set a new password" });
  await form.getByLabel("Code from the e-mail").fill(code);
  await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await form.getByRole("button", { name: "Set new password" }).click();

  await expect(page.getByRole("status")).toContainText("Log in with the new password.");
  await expect(page).toHaveURL(/\/login$/);
  // Neither the code nor a password ever goes into an address.
  for (const secret of [code, NEW_PASSWORD, PASSWORD]) {
    expect(urls.filter((url) => url.includes(secret))).toEqual([]);
  }

  const login = page.getByRole("form", { name: "Log in" });
  await expect(login.getByLabel("Email")).toHaveValue(email);
  await login.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(login.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  await logIn(page, email, NEW_PASSWORD);
});

test("answers an unknown address like a known one and sends nothing", async ({ page }) => {
  const email = uniqueEmail("nobody");
  await requestCode(page, email);
  await expect(page.getByText(`If ${email} has an account, we sent a 6-digit code to it.`)).toBeVisible();
  await expect(page.getByRole("form", { name: "Set a new password" })).toBeVisible();
  await page.waitForTimeout(1000); // a mail would be written just after the response
  expect(mailsTo(email)).toEqual([]);
});

test("refuses a wrong code and keeps the old password", async ({ page }) => {
  const email = await createAthlete("reset-wrong");
  const earlier = mailsTo(email).length;
  await requestCode(page, email);
  const code = await mailedCode(email, earlier);
  const form = page.getByRole("form", { name: "Set a new password" });
  await form.getByLabel("Code from the e-mail").fill(code === "000000" ? "111111" : "000000");
  await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await form.getByRole("button", { name: "Set new password" }).click();
  await expect(form.getByRole("alert")).toContainText("The code is wrong or has expired.");

  await page.getByRole("button", { name: "Back to log in" }).click();
  await logIn(page, email, PASSWORD);
});
