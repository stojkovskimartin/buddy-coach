import { expect, test, type Page } from "@playwright/test";

import { DEMO, logIn, newAthlete } from "./support";

/** A small JPEG drawn by the browser itself. */
async function generatedJpeg(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2e7d32";
    context.fillRect(0, 0, 64, 48);
    context.fillStyle = "#f9a825";
    context.fillRect(16, 12, 32, 24);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  });
  return Buffer.from(base64, "base64");
}

test("logs a typed-in food and deletes it", async ({ page }) => {
  await newAthlete(page, "food");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Food" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Food" })).toBeVisible();
  await expect(page.getByText("Nothing logged for this day yet.")).toBeVisible();

  const add = page.getByRole("region", { name: "Add food" });
  await add.getByLabel("Meal").selectOption("snack");
  await add.getByRole("button", { name: "Type in a food instead" }).click();
  const form = add.getByRole("form", { name: "Type in a food" });
  await form.getByLabel("Food", { exact: true }).fill("Apple");
  await form.getByLabel("Grams eaten").fill("150");
  await form.getByLabel("Calories (kcal)").fill("78");
  await form.getByLabel("Carbs (g)").fill("21");
  await form.getByRole("button", { name: "Add to snack" }).click();

  const diary = page.getByRole("region", { name: "Food", exact: true });
  await expect(diary.getByRole("heading", { name: "Snack" })).toBeVisible();
  await expect(diary.getByRole("listitem").filter({ hasText: "Apple" })).toContainText("150 g · 78 kcal");
  await expect(diary.getByRole("definition").first()).toContainText("78");

  await diary.getByRole("button", { name: "Delete Apple" }).click();
  await expect(diary.getByRole("listitem").filter({ hasText: "Apple" })).toHaveCount(0);
  await expect(page.getByText("Nothing logged for this day yet.")).toBeVisible();
});

test("uploads a meal photo, opens it and deletes it", async ({ page }) => {
  await newAthlete(page, "photo");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Food" }).click();
  const photos = page.getByRole("group", { name: "Meal photos" });
  await photos.getByLabel("Add a photo").setInputFiles({
    name: "meal.jpg",
    mimeType: "image/jpeg",
    buffer: await generatedJpeg(page),
  });

  const open = photos.getByRole("button", { name: /^Open meal photos from \d{1,2} [A-Z][a-z]{2} \d{4}$/ });
  await expect(open).toHaveCount(1);
  await expect(open.getByRole("img")).toHaveJSProperty("complete", true);
  await open.click();
  await expect(photos.getByRole("figure").getByRole("img", { name: /^Meal photos from / })).toBeVisible();
  await photos.getByRole("button", { name: "Delete photo" }).click();
  await expect(open).toHaveCount(0);
});

test("refuses a file that is not a photo", async ({ page }) => {
  await newAthlete(page, "not-photo");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Food" }).click();
  const photos = page.getByRole("group", { name: "Meal photos" });
  await photos.getByLabel("Add a photo").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a photo"),
  });
  await expect(photos.getByRole("alert")).toHaveText("Choose a JPEG, PNG or WebP photo.");
});

test("switches the day: food goes on the day shown and today comes back", async ({ page }) => {
  await newAthlete(page, "food-day");
  await page.goto("/food");
  const add = page.getByRole("region", { name: "Add food" });
  await add.getByRole("button", { name: "Type in a food instead" }).click();
  const form = add.getByRole("form", { name: "Type in a food" });
  await form.getByLabel("Food", { exact: true }).fill("Rice");
  await form.getByLabel("Grams eaten").fill("200");
  await form.getByLabel("Calories (kcal)").fill("260");
  await form.getByRole("button", { name: /^Add to / }).click();

  const diary = page.getByRole("region", { name: "Food", exact: true });
  await expect(diary.getByRole("listitem").filter({ hasText: "Rice" })).toBeVisible();
  const dayInput = diary.getByLabel("Day", { exact: true });
  const today = await dayInput.inputValue();
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  await dayInput.fill(yesterday);
  await expect(diary.getByText("Nothing logged for this day yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Add food on / })).toBeVisible();
  await expect(page.getByRole("group", { name: "Meal photos" }).getByLabel("Add a photo")).toHaveCount(0);
  // Used today, so one tap adds it to yesterday too.
  await page.getByRole("button", { name: /^Add Rice, 200 g, to / }).click();
  await expect(diary.getByRole("listitem").filter({ hasText: "Rice" })).toBeVisible();
  await expect(dayInput).toHaveValue(yesterday);
  await diary.getByRole("button", { name: "Delete Rice" }).click();
  await expect(diary.getByText("Nothing logged for this day yet.")).toBeVisible();

  await diary.getByRole("button", { name: "Today", exact: true }).click();
  await expect(dayInput).toHaveValue(today);
  await expect(diary.getByRole("listitem").filter({ hasText: "Rice" })).toBeVisible();
  await expect(add).toBeVisible();
});

test("logs yesterday's meal again with one tap, once also after a lost answer, and undoes it", async ({ page }) => {
  await newAthlete(page, "food-copy");
  await page.goto("/food");
  const diary = page.getByRole("region", { name: "Food", exact: true });
  const add = page.getByRole("region", { name: /^Add food/ });
  const dayInput = diary.getByLabel("Day", { exact: true });
  await expect(dayInput).not.toHaveValue("");
  const today = await dayInput.inputValue();
  await diary.getByRole("button", { name: "Previous day" }).click();
  await add.getByLabel("Meal").selectOption("lunch");
  for (const [name, grams, kcal] of [["Rice", "150", "195"], ["Tofu", "120", "150"]] as const) {
    await add.getByRole("button", { name: "Type in a food instead" }).click();
    const form = add.getByRole("form", { name: "Type in a food" });
    await form.getByLabel("Food", { exact: true }).fill(name);
    await form.getByLabel("Grams eaten").fill(grams);
    await form.getByLabel("Calories (kcal)").fill(kcal);
    await form.getByRole("button", { name: "Add to lunch" }).click();
    await expect(diary.getByRole("listitem").filter({ hasText: name })).toBeVisible();
  }

  await diary.getByRole("button", { name: "Today", exact: true }).click();
  const offer = diary.getByRole("button", { name: "Same as yesterday: add 2 foods to lunch" });
  await expect(diary.getByText("Rice 150 g · Tofu 120 g – 345 kcal")).toBeVisible();
  // The connection breaks after the server has stored it: no answer, and no diary to look at either.
  let offline = true;
  const stored: number[] = [];
  await page.route("**/api/v1/meals/**", async (route) => {
    if (!offline) return route.fallback();
    if (route.request().method() === "POST") stored.push((await route.fetch()).status());
    await route.abort();
  });
  await offer.click();
  await expect(diary.getByRole("alert")).toBeVisible();
  expect(stored).toEqual([201]);
  offline = false;
  await offer.click();
  await expect(diary.getByText("2 foods added.")).toBeVisible();
  const lunch = diary.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Edit / }) });
  await expect(lunch).toHaveText([/Rice.*150 g · 195 kcal/, /Tofu.*120 g · 150 kcal/]);

  await diary.getByRole("button", { name: "Undo: remove the 2 foods just added" }).click();
  await expect(diary.getByText("The 2 foods just added are removed.")).toBeVisible();
  await expect(lunch).toHaveCount(0);

  // From yesterday's page to today; a second time there is nothing left to add.
  await diary.getByRole("button", { name: "Previous day" }).click();
  await diary.getByRole("button", { name: "Copy to today: lunch" }).click();
  await expect(diary.getByText(/^2 foods added on /)).toBeVisible();
  await expect(async () => {
    // A second tap counts once the diary has loaded again.
    await diary.getByRole("button", { name: "Copy to today: lunch" }).click();
    await expect(diary.getByRole("alert")).toHaveText(/^These foods are already in this meal/, { timeout: 1000 });
  }).toPass();
  await diary.getByRole("button", { name: "Today", exact: true }).click();
  await expect(dayInput).toHaveValue(today);
  await expect(lunch).toHaveCount(2);

  // On the smallest phone "Undo" comes into view, clear of the bottom bar: it can be tapped where it is.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "Delete Rice" }).click();
  await page.getByRole("button", { name: "Delete Tofu" }).click();
  await offer.click();
  const undo = diary.getByRole("button", { name: /^Undo/ });
  await expect(undo).toBeInViewport({ ratio: 1 });
  const inFront = () =>
    undo.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === button;
    });
  await expect.poll(inFront).toBe(true);
});

test("recognises the food on a meal photo after consent and logs only what the user adds", async ({ page }) => {
  await newAthlete(page, "recognise");
  await page.goto("/food");
  const photos = page.getByRole("group", { name: "Meal photos" });
  await photos.getByLabel("Add a photo").setInputFiles({
    name: "meal.jpg",
    mimeType: "image/jpeg",
    buffer: await generatedJpeg(page),
  });
  await photos.getByRole("button", { name: "Recognise the food on meal photo 1" }).click();

  const consent = page.getByRole("region", { name: "Allow food recognition on photos?" });
  await expect(consent).toContainText("to: no one: answers come from the app itself");
  await consent.getByRole("button", { name: "Allow" }).click();

  const result = page.getByRole("region", { name: "Pasta with tomato sauce" });
  await expect(result.getByText(/Development recogniser/)).toBeVisible();
  await expect(result.getByLabel("Grams (estimate)")).toHaveCount(3);
  await expect(result.getByLabel("Grams (estimate)").first()).toHaveValue("180");
  const diary = page.getByRole("region", { name: "Food", exact: true });
  await expect(diary.getByText("Nothing logged for this day yet.")).toBeVisible(); // nothing yet

  await result.getByLabel("Grams (estimate)").first().fill("200");
  await result.getByRole("button", { name: "Type in values for Pasta" }).click();
  const form = page.getByRole("region", { name: "Add food" }).getByRole("form", { name: "Type in a food" });
  await expect(form.getByLabel("Food", { exact: true })).toHaveValue("Pasta");
  await expect(form.getByLabel("Grams eaten")).toHaveValue("200");
  await form.getByLabel("Calories (kcal)").fill("310");
  await form.getByRole("button", { name: /^Add to / }).click();

  await expect(diary.getByRole("listitem").filter({ hasText: "Pasta" }).last()).toContainText("200 g · 310 kcal");
  await expect(diary.getByRole("button", { name: "Edit Tomato sauce" })).toHaveCount(0);
});

test("photo, grams confirmed, all added, corrected, an earlier day, eaten against the target", async ({ page }) => {
  await newAthlete(page, "food-flow");
  await page.goto("/food");
  const diary = page.getByRole("region", { name: "Food", exact: true });
  await page.getByLabel("Recognise food from a photo").setInputFiles({
    name: "meal.jpg",
    mimeType: "image/jpeg",
    buffer: await generatedJpeg(page),
  });
  await page.getByRole("button", { name: "Allow" }).click();

  // The estimate follows the grams: pasta 141 kcal, tomato sauce 30, parmesan 456 per 100 g.
  const panel = page.getByRole("region", { name: "Pasta with tomato sauce" });
  await expect(panel.getByText(/^About 254 kcal/)).toBeVisible();
  await panel.getByLabel("Grams (estimate)").first().fill("200");
  await expect(panel.getByText(/^About 282 kcal/)).toBeVisible();
  await expect(panel.getByText(/^All of it: about 380 kcal/)).toBeVisible();
  await expect(diary.getByRole("button", { name: /^Edit / })).toHaveCount(0); // nothing logged yet
  await panel.getByLabel("Meal").selectOption("dinner");
  await panel.getByRole("button", { name: "Add all 3 to dinner" }).click();
  await expect(panel.getByText("✓ Added")).toHaveCount(3);
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(diary.getByText(/^380 of [\d,]+ kcal$/)).toBeAttached();

  // Corrected: the server works the values out again.
  await diary.getByRole("button", { name: "Edit Pasta" }).click();
  const form = diary.getByRole("form", { name: "Edit Pasta" });
  await form.getByLabel("Grams eaten").fill("100");
  await form.getByLabel("Meal").selectOption("lunch");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(diary.getByRole("button", { name: "Edit Pasta" })).toBeFocused();
  await expect(diary.getByRole("heading", { name: "Lunch" })).toBeVisible();
  await expect(diary.getByText(/^239 of [\d,]+ kcal$/)).toBeAttached();

  // Yesterday: a common food found in the built-in table, whatever Open Food Facts answers.
  await page.route("https://world.openfoodfacts.org/**", (route) => route.abort());
  await diary.getByRole("button", { name: "Previous day" }).click();
  const add = page.getByRole("region", { name: /^Add food on / });
  await add.getByLabel("Search food").fill("banana");
  await add.getByRole("button", { name: "Search", exact: true }).click();
  await add.getByRole("button", { name: "Choose Banana" }).click();
  await add.getByLabel("Grams eaten").fill("150");
  await add.getByRole("button", { name: /^Add to / }).click();
  await expect(diary.getByText(/^138 of [\d,]+ kcal$/)).toBeAttached();

  // Both days on Progress, today's against the target on the overview.
  await page.goto("/progress");
  await expect(page.getByText(/^2 days logged/)).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Today's food targets" }).getByText(/^239 of [\d,]+ kcal$/)).toBeAttached();
});

test("on a phone, a food added at the end of the page is confirmed where the user is", async ({ page }) => {
  await newAthlete(page, "food-phone");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://world.openfoodfacts.org/**", (route) => route.abort());
  await page.goto("/food");
  const add = page.getByRole("region", { name: "Add food" });
  for (const count of [1, 2]) {
    await add.getByLabel("Search food").fill("banana");
    await add.getByRole("button", { name: "Search", exact: true }).click();
    await add.getByRole("button", { name: "Choose Banana" }).click();
    await expect(add.getByLabel("Grams eaten")).toBeFocused();
    await add.getByRole("button", { name: /^Add to / }).click();
    await expect(page.getByRole("button", { name: "Edit Banana" })).toHaveCount(count);
    const said = page.getByText("1 food added.", { exact: true });
    await expect(said).toHaveCount(1);
    await expect(said).toBeInViewport();
    await expect(add.getByRole("heading", { name: "Add food" })).toBeFocused();
  }
});

test("the day's totals fit a 320 px screen in Macedonian", async ({ page }) => {
  await logIn(page, DEMO.email, DEMO.password);
  await page.evaluate(() => localStorage.setItem("buddy-locale", "mk"));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/food");
  await expect(page.getByText("Јаглехидрати", { exact: true })).toBeVisible();
  const cut = await page.locator(".totals div").evaluateAll(
    (tiles) => tiles.filter((tile) => tile.scrollWidth > tile.clientWidth).map((tile) => tile.textContent),
  );
  expect(cut).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "Претходен ден" }).click(); // now with the "Today" button
  await expect(page.getByRole("button", { name: "Денес", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
