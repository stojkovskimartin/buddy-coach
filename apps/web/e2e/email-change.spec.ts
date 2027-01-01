import { expect, test } from "@playwright/test";

import { logIn, mailedCode, mailsTo, newAthlete, PASSWORD, uniqueEmail } from "./support";

const NEW_PASSWORD = "e2e-new-password-2026";

test("changes the e-mail address, and the previous address undoes it", async ({ page }) => {
  const email = await newAthlete(page, "moving");
  const moved = uniqueEmail("moved");
  await page.goto("/settings");
  const section = page.getByRole("group", { name: "E-mail address" });
  await expect(section.getByText(email)).toBeVisible();
  await section.getByRole("button", { name: "Change the e-mail address" }).click();
  const form = page.getByRole("form", { name: "E-mail address" });
  await form.getByLabel("New e-mail address").fill(moved);
  await form.getByLabel("Password").fill(PASSWORD);
  await form.getByRole("button", { name: "Send the code" }).click();
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("asked to change the e-mail address");

  await form.getByLabel("Code from the e-mail").fill(await mailedCode(moved));
  await form.getByRole("button", { name: "Confirm" }).click();

  await expect(section.getByText(moved)).toBeVisible(); // still logged in here
  await expect(section.getByText(/with the previous address brings that one back/)).toBeVisible();
  await expect.poll(() => mailsTo(email).at(-1)?.body ?? "").toContain("was changed from");

  // The owner of the previous address did not do this: "Forgot password" brings it back.
  const earlier = mailsTo(email).length;
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByRole("form", { name: "Log in" }).getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByRole("form", { name: "Request a code" }).getByRole("button", { name: "Send code" }).click();
  const reset = page.getByRole("form", { name: "Set a new password" });
  await reset.getByLabel("Code from the e-mail").fill(await mailedCode(email, earlier));
  await reset.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await reset.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByRole("status")).toContainText("Log in with the new password.");

  await logIn(page, email, NEW_PASSWORD);
  await page.goto("/settings");
  await expect(section.getByText(email)).toBeVisible();
  await expect.poll(() => mailsTo(moved).at(-1)?.body ?? "").toContain("was undone");
});
