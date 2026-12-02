import { expect, test } from "@playwright/test";

import { DEMO, logIn } from "./support";

test("logs in as the demo athlete and sees the dashboard with goals, weight and recent days", async ({ page }) => {
  await logIn(page, DEMO.email, DEMO.password);

  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  await expect(page.getByText("Half Ironman 70.3")).toBeVisible();
  await expect(page.getByRole("img", { name: /^Weight trend \(7-day average\)/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Readiness of the last days" }).getByRole("listitem")).not.toHaveCount(0);

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("shows the server's message for a wrong password", async ({ page }) => {
  await page.goto("/login");
  const form = page.getByRole("form", { name: "Log in" });
  await form.getByLabel("Email").fill(DEMO.email);
  await form.getByLabel("Password", { exact: true }).fill("not-the-password");
  await form.getByRole("button", { name: "Log in" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});
