import { expect, test } from "@playwright/test";

import {
  ageTwoStep,
  createAthlete,
  enableTwoStep,
  logInToSecondStep,
  mailedCode,
  mailsTo,
  newAthlete,
  PASSWORD,
  uniqueEmail,
} from "./support";

const NEW_PASSWORD = "e2e-new-password-2026";

test("adds a backup e-mail in Settings and confirms it with the mailed code", async ({ page }) => {
  const email = await newAthlete(page, "backup");
  const backup = uniqueEmail("backup-address");
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "Protect your account" });
  await expect(card.getByText("No backup address yet.")).toBeVisible();
  await card.getByRole("button", { name: "Add a backup e-mail" }).click();
  // The card's heading follows its step, so the steps are found on the page.
  const form = page.getByRole("form", { name: "Backup e-mail" });
  await form.getByLabel("Backup e-mail address").fill(backup);
  await form.getByLabel("Password").fill(PASSWORD);
  await form.getByRole("button", { name: "Send the code" }).click();

  const code = await mailedCode(backup);
  await expect(page.getByText(/code we sent to the backup address/)).toBeVisible();
  await page.getByLabel("Code from the e-mail").fill(code);
  await page.getByRole("button", { name: "Confirm" }).click();

  await expect(card.getByRole("status")).toContainText("The backup address is confirmed.");
  await expect(card.getByText(/: confirmed\.$/)).toBeVisible();
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("backup e-mail address was added");
});

test("a lost phone: the recovery waits 7 days, then a reset removes two-step login", async ({ page }) => {
  const email = await createAthlete("lost-phone");
  await enableTwoStep(email);
  ageTwoStep(email); // turned on 8 days ago: a reset alone no longer removes it

  await logInToSecondStep(page, email);
  await page.getByRole("button", { name: "Lost your phone and recovery codes?" }).click();
  await page.getByRole("button", { name: "Start the 7-day wait" }).click();
  await expect(page.getByRole("status")).toContainText(/^From .+, choose "Forgot password"/);
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("asked to remove two-step login");

  ageTwoStep(email, "recovery"); // the 7 days are over
  const earlier = mailsTo(email).length;
  await page.goto("/login");
  await page.getByRole("form", { name: "Log in" }).getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByRole("form", { name: "Request a code" }).getByRole("button", { name: "Send code" }).click();
  const form = page.getByRole("form", { name: "Set a new password" });
  await form.getByLabel("Code from the e-mail").fill(await mailedCode(email, earlier));
  await form.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await form.getByRole("button", { name: "Set new password" }).click();

  // No second step: the e-mailed code was enough after the wait.
  await expect(page.getByRole("status")).toContainText("Log in with the new password.");
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("two-step login was removed");
  const login = page.getByRole("form", { name: "Log in" });
  await login.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
