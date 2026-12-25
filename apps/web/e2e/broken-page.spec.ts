import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("a page that cannot be drawn keeps the menu, and Reload brings it back", async ({ page }) => {
  await newAthlete(page, "broken");
  // An answer the page cannot read, as an old tab gets after an update of the API.
  await page.route(/\/api\/v1\/meals\/entries/, async (route) => {
    const response = await route.fetch();
    const { entries: _, ...rest } = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: rest });
  });
  let loads = 0;
  page.on("load", () => (loads += 1));
  const menu = page.getByRole("navigation", { name: "Main" });

  await menu.getByRole("link", { name: "Food" }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1, name: "This page could not be shown" })).toBeVisible();
  await expect(main).toBeFocused();
  await expect(main.getByRole("alert")).toContainText("Reload the page");
  expect(loads).toBe(0); // never by itself

  await menu.getByRole("link", { name: "Training" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Training" })).toBeVisible();
  await menu.getByRole("link", { name: "Food" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "This page could not be shown" })).toBeVisible();

  await page.unrouteAll({ behavior: "wait" }); // an answer may still be on its way
  await main.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await expect(page).toHaveURL(/\/food$/);
});

test("an old tab offers to load the new version when it is shown again", async ({ page }) => {
  await newAthlete(page, "old-tab");
  const shown = () => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
  const notice = page.getByText(/^A new version of Buddy Coach is ready/);
  await page.route("/", async (route) => {
    if (route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    const html = (await response.text()).replace(/\/assets\/[^"]+\.js/, "/assets/index-newer.js");
    await route.fulfill({ response, body: html });
  });
  await shown();
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("region", { name: "Your goals" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});
