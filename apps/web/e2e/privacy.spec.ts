import { expect, test } from "@playwright/test";

test("the privacy notice is public", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy notice" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your rights" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("sign-up links to the privacy notice in a new tab", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Create an account" }).click();
  const [notice] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "Read the privacy notice" }).click(),
  ]);
  await expect(notice.getByRole("heading", { level: 1, name: "Privacy notice" })).toBeVisible();
});
