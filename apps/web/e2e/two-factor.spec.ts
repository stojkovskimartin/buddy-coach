import { expect, test, type Page } from "@playwright/test";

import {
  ageTwoStep,
  createAthlete,
  enableTwoStep,
  freshTotp,
  logInToSecondStep,
  mailedCode,
  mailsTo,
  newAthlete,
  PASSWORD,
  totp,
  totpStep,
} from "./support";

const NEW_PASSWORD = "e2e-new-password-2026";

async function enterAppCode(page: Page, code: string): Promise<void> {
  const form = page.getByRole("form", { name: "Second step" });
  await form.getByLabel("Code from the app").fill(code);
  await form.getByRole("button", { name: "Continue" }).click();
}

async function enterRecoveryCode(page: Page, code: string): Promise<void> {
  await page.getByRole("button", { name: "Use a recovery code instead" }).click();
  const form = page.getByRole("form", { name: "Second step" });
  await form.getByLabel("Recovery code").fill(code);
  await form.getByRole("button", { name: "Continue" }).click();
}

async function logOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("form", { name: "Log in" })).toBeVisible();
}

test("turns two-step login on in Settings; then a login needs the app's code", async ({ page }) => {
  const email = await newAthlete(page, "two-factor");
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "Protect your account" });
  await card.getByRole("button", { name: "Turn on two-step login" }).click();
  const setup = page.getByRole("form", { name: "Set up two-step login" });
  await setup.getByLabel("Password").fill(PASSWORD);
  await setup.getByRole("button", { name: "Continue" }).click();

  // The QR code is drawn in the page (allowed by the Content Security Policy) next to the key.
  const qr = page.getByRole("img", { name: "QR code for your authenticator app" });
  await expect(qr).toBeVisible();
  expect(await qr.evaluate((node) => node.tagName.toLowerCase())).toBe("svg");
  const secret = ((await page.locator(".secret-key").textContent()) ?? "").replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const enrolStep = totpStep();
  await page.getByLabel("Code from the app").fill(totp(secret, enrolStep));
  await page.getByRole("button", { name: "Turn on" }).click();

  const list = page.getByRole("list", { name: "Your recovery codes" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download as .txt" }).click();
  expect((await download).suggestedFilename()).toBe("buddy-coach-recovery-codes.txt");
  await expect(page.getByRole("button", { name: "Done" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "I have saved my recovery codes" }).check();
  await page.getByRole("button", { name: "Done" }).click();
  // Turning it on ended every session, this one too.
  await expect(page.getByRole("form", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("every device was logged out");
  expect(mailsTo(email).at(-1)?.body).toContain("Two-step login is now on");

  await logInToSecondStep(page, email);
  // No session yet: a reload goes back to the login page.
  await page.reload();
  await expect(page.getByRole("form", { name: "Log in" })).toBeVisible();
  await logInToSecondStep(page, email);
  await enterAppCode(page, "000000");
  await expect(page.getByRole("alert")).toContainText("The code is wrong.");
  const { code } = await freshTotp(secret, enrolStep);
  await enterAppCode(page, code);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  // The session is a normal web session: it survives a reload.
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("a recovery code logs in once", async ({ page }) => {
  const email = await createAthlete("two-factor-recovery");
  const { codes } = await enableTwoStep(email);

  await logInToSecondStep(page, email);
  await enterRecoveryCode(page, codes[0]!.toUpperCase());
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("Recovery codes left: 9");

  await logOut(page);
  await logInToSecondStep(page, email);
  await enterRecoveryCode(page, codes[0]!);
  await expect(page.getByRole("alert")).toContainText("The code is wrong.");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
});

test("a password reset still asks for the app's code", async ({ page }) => {
  const email = await createAthlete("two-factor-reset");
  const { secret, codes, step } = await enableTwoStep(email);
  ageTwoStep(email); // turned on 8 days ago: a reset no longer removes it
  const earlier = mailsTo(email).length;

  await page.goto("/login");
  await page.getByRole("form", { name: "Log in" }).getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByRole("form", { name: "Request a code" }).getByRole("button", { name: "Send code" }).click();
  const form = page.getByRole("form", { name: "Set a new password" });
  await form.getByLabel("Code from the e-mail").fill(await mailedCode(email, earlier));
  await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await form.getByRole("button", { name: "Set new password" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Two-step login" })).toBeVisible();
  await expect(page.getByText(/Enter the code from your authenticator app to set the new password/)).toBeVisible();
  const { code } = await freshTotp(secret, step);
  await enterAppCode(page, code);
  await expect(page.getByRole("status")).toContainText("Log in with the new password.");

  // The new password logs in, and still only with the second factor.
  await logInToSecondStep(page, email, NEW_PASSWORD);
  await enterRecoveryCode(page, codes[1]!);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
