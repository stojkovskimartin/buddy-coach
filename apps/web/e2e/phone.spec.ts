import { expect, test } from "@playwright/test";

import { DEMO, logIn, newAthlete } from "./support";

test.use({ viewport: { width: 390, height: 844 } });

test("a phone has the menu at the bottom, and every page starts at its top", async ({ page }) => {
  await newAthlete(page, "phone");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Overview", "Food", "Progress", "Coach"]);
  const bar = (await nav.boundingBox())!;
  expect(Math.round(bar.y + bar.height)).toBe(844);

  // The end of the page is above the bar, not behind it (the page grows while its cards load).
  const end = async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const main = (await page.getByRole("main").boundingBox())!;
    return main.y + main.height;
  };
  await expect.poll(end).toBeLessThanOrEqual(bar.y);

  await nav.getByRole("button", { name: "More" }).click();
  await nav.getByRole("link", { name: "Training" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Training" })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveTitle("Training · Buddy Coach");
  await expect(nav.getByRole("link", { name: "Settings" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("a chart's values stay inside a narrow page", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await logIn(page, DEMO.email, DEMO.password);
  await page.evaluate(() => localStorage.setItem("buddy-locale", "mk"));
  await page.goto("/progress");
  const plot = page.locator(".chart-plot").first();
  const box = (await plot.boundingBox())!;
  for (const part of [0.2, 0.45, 0.5, 0.55, 0.9]) {
    await plot.hover({ position: { x: box.width * part, y: 80 } });
    await expect(page.locator(".chart-tip")).toBeVisible();
    const [scroll, client] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    expect(scroll).toBeLessThanOrEqual(client!);
  }
});

test("the More menu scrolls on a very low screen", async ({ page }) => {
  await newAthlete(page, "low");
  await page.setViewportSize({ width: 640, height: 260 });
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "More" }).click();
  expect((await page.locator("#more-menu").boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await nav.getByRole("button", { name: "Log out" }).click(); // the last entry, scrolled to
  await expect(page.getByRole("form", { name: "Log in" })).toBeVisible();
});

test("the page stays clear of a notch in landscape", async ({ page }) => {
  await newAthlete(page, "notch");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 47, right: 47, bottom: 21 } });
  const nav = page.getByRole("navigation", { name: "Main" });

  await page.setViewportSize({ width: 812, height: 375 }); // a phone: content and menu
  await nav.getByRole("button", { name: "More" }).click();
  const menu = (await page.locator("#more-menu").boundingBox())!;
  expect(menu.x + menu.width).toBeLessThanOrEqual(812 - 47);
  const content = (await page.locator("#content").boundingBox())!;
  expect(content.x).toBeGreaterThanOrEqual(47);
  expect(content.x + content.width).toBeLessThanOrEqual(812 - 47);

  await page.setViewportSize({ width: 932, height: 430 }); // a large phone: the sidebar
  // The page is drawn again for the new width, so the header may be gone for a moment.
  await expect.poll(async () => (await page.getByRole("banner").boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(47);
});
