import { expect, test, type Page } from "@playwright/test";

import { newAthlete } from "./support";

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

  const diary = page.getByRole("region", { name: "Food" });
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

test("switches the day: earlier days are read-only and today comes back", async ({ page }) => {
  await newAthlete(page, "food-day");
  await page.goto("/food");
  const add = page.getByRole("region", { name: "Add food" });
  await add.getByRole("button", { name: "Type in a food instead" }).click();
  const form = add.getByRole("form", { name: "Type in a food" });
  await form.getByLabel("Food", { exact: true }).fill("Rice");
  await form.getByLabel("Grams eaten").fill("200");
  await form.getByLabel("Calories (kcal)").fill("260");
  await form.getByRole("button", { name: /^Add to / }).click();

  const diary = page.getByRole("region", { name: "Food" });
  await expect(diary.getByRole("listitem").filter({ hasText: "Rice" })).toBeVisible();
  const dayInput = diary.getByLabel("Day");
  const today = await dayInput.inputValue();
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  await dayInput.fill(yesterday);
  await expect(diary.getByText("Nothing logged for this day yet.")).toBeVisible();
  await expect(add).toHaveCount(0); // food is added to today only
  await expect(page.getByRole("group", { name: "Meal photos" }).getByLabel("Add a photo")).toHaveCount(0);

  await dayInput.fill(today);
  await expect(diary.getByRole("listitem").filter({ hasText: "Rice" })).toBeVisible();
  await expect(add).toBeVisible();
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
  await expect(result.getByLabel("Grams (estimate — check it)")).toHaveCount(3);
  await expect(result.getByLabel("Grams (estimate — check it)").first()).toHaveValue("180");
  const diary = page.getByRole("region", { name: "Food", exact: true });
  await expect(diary.getByText("Nothing logged for this day yet.")).toBeVisible(); // nothing yet

  await result.getByLabel("Grams (estimate — check it)").first().fill("200");
  await result.getByRole("button", { name: "Type in values for pasta" }).click();
  const form = page.getByRole("region", { name: "Add food" }).getByRole("form", { name: "Type in a food" });
  await expect(form.getByLabel("Food", { exact: true })).toHaveValue("pasta");
  await expect(form.getByLabel("Grams eaten")).toHaveValue("200");
  await form.getByLabel("Calories (kcal)").fill("310");
  await form.getByRole("button", { name: /^Add to / }).click();

  await expect(diary.getByRole("listitem").filter({ hasText: "pasta" })).toContainText("200 g · 310 kcal");
  await expect(diary.getByRole("listitem").filter({ hasText: "tomato sauce" })).toHaveCount(0);
});
