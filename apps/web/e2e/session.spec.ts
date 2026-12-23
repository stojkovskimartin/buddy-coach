import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { WEB_URL } from "../playwright.config";
import { createAthlete, newAthlete, PASSWORD } from "./support";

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

/** What an expired session looks like: the cookie is gone and the server refuses the next call. */
async function expireSession(page: Page, context: BrowserContext) {
  await context.clearCookies();
  await page.route(
    "**/api/v1/meals/**",
    (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/problem+json",
        headers: { "Access-Control-Allow-Origin": WEB_URL, "Access-Control-Allow-Credentials": "true" },
        body: JSON.stringify({ code: "unauthenticated", detail: "Expired." }),
      }),
    { times: 1 },
  );
}

test("says that the session ended and goes back to the page after the login", async ({ page, context }) => {
  const email = await newAthlete(page, "expired");
  await page.goto("/food");
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByRole("heading", { name: /^Add food on / })).toBeVisible();
  const address = page.url();
  expect(address).toMatch(/\/food\?day=\d{4}-\d{2}-\d{2}$/);
  await page.getByRole("button", { name: "Type in a food instead" }).click();
  await page.getByRole("textbox", { name: "Food" }).fill("Secret soup");
  await page.getByLabel("Grams eaten").fill("200");
  await page.getByLabel("Calories (kcal)").fill("90");

  await expireSession(page, context);
  await page.getByRole("button", { name: /^Add to / }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("status")).toContainText("Your session has ended.");
  const kept = await visibleToScripts(page);
  expect([...kept.storage, await page.evaluate(() => JSON.stringify(history.state))].join("\n")).not.toContain("soup");

  const form = page.getByRole("form", { name: "Log in" });
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await form.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: /^Add food on / })).toBeVisible();
  expect(page.url()).toBe(address);
});

test("a link opened while logged out leads to its page after the login", async ({ page }) => {
  const email = await createAthlete("link");
  await page.goto("/progress");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Progress" })).toBeVisible();
  await expect(page).toHaveURL(/\/progress$/);
});

test("shows a loading state, never the login page, while the session is restored", async ({ page }) => {
  await newAthlete(page, "slow");
  let answer: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/v1/auth/web/session/refresh", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/food");
  await expect(page.getByRole("status")).toHaveText("Loading…");
  await expect(page.getByRole("form", { name: "Log in" })).toHaveCount(0);
  answer();
  await expect(page.getByRole("heading", { level: 1, name: "Food" })).toBeVisible();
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
