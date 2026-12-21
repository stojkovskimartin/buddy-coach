import { expect, test, type Page } from "@playwright/test";

import { newAthlete } from "./support";

/** Everything the page's scripts can see: web storage and document.cookie. */
async function visibleToScripts(page: Page) {
  return page.evaluate(() => ({
    cookies: document.cookie,
    storage: [window.localStorage, window.sessionStorage].flatMap((store) =>
      Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i) ?? "")}`),
    ),
  }));
}

test("keeps the session in an httpOnly cookie across a reload, out of reach of scripts", async ({ page, context }) => {
  await newAthlete(page, "session");

  const [cookie] = (await context.cookies()).filter((c) => c.name === "buddy_refresh");
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/api/v1/auth/web" });
  const seen = await visibleToScripts(page);
  expect(seen.cookies).not.toContain("buddy_refresh");
  expect(seen.storage.join("\n")).not.toContain(cookie?.value ?? "missing");
  expect(seen.storage.join("\n")).not.toMatch(/token|eyJ/);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("is signed out after logging out and reloading", async ({ page, context }) => {
  await newAthlete(page, "logout");

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  expect((await context.cookies()).filter((c) => c.name === "buddy_refresh")).toEqual([]);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login$/);
});

test("shows an unreachable server on a reload instead of the login page, and retries", async ({ page }) => {
  await newAthlete(page, "offline");

  await page.route("**/api/v1/auth/web/session/refresh", (route) => route.abort("internetdisconnected"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Can't reach Buddy Coach" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("You may be offline");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toHaveCount(0);

  await page.unroute("**/api/v1/auth/web/session/refresh");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
