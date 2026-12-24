import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

import { expect, test } from "@playwright/test";

import { API_URL } from "../playwright.config";
import { createAthlete, logIn, newAthlete, PASSWORD } from "./support";

test("switches the language to Macedonian and back", async ({ page }) => {
  await newAthlete(page, "language");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  const main = page.getByRole("main");
  await main.getByRole("radio", { name: "Македонски" }).check();

  await expect(page.getByRole("heading", { level: 1, name: "Поставки" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Главно мени" }).getByRole("link", { name: "Исхрана" })).toBeVisible();
  // Remembered on the device after a reload.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Поставки" })).toBeVisible();

  await main.getByRole("radio", { name: "English" }).check();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test("switches the theme", async ({ page }) => {
  await newAthlete(page, "theme");
  await page.goto("/settings");
  const main = page.getByRole("main");
  await expect(main.getByRole("radio", { name: "System" })).toBeChecked();

  await main.getByRole("radio", { name: "Dark" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("banner").getByRole("radio", { name: "Dark" })).toBeChecked();

  await main.getByRole("radio", { name: "Light" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("colours the browser bar for the chosen theme", async ({ page }) => {
  await newAthlete(page, "theme-color");
  await page.goto("/settings");
  const main = page.getByRole("main");
  const barColours = () =>
    page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => m.getAttribute("content")));
  await expect.poll(barColours).toEqual(["#f4f6f5", "#0c1311"]); // one per device scheme

  await main.getByRole("radio", { name: "Dark" }).check();
  await expect.poll(barColours).toEqual(["#0c1311", "#0c1311"]);
  await page.reload();
  await expect.poll(barColours).toEqual(["#0c1311", "#0c1311"]); // before the first paint, too

  await page.getByRole("main").getByRole("radio", { name: "System" }).check();
  await expect.poll(barColours).toEqual(["#f4f6f5", "#0c1311"]);
});

test("downloads my data as one ZIP file", async ({ page }) => {
  const email = await newAthlete(page, "export");
  await page.goto("/settings");
  const requests: string[] = [];
  page.on("request", (r) => requests.push(`${r.method()} ${r.url()}`));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download my data" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^buddy-coach-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const zip = await readFile(await download.path());
  expect(zip.subarray(0, 4)).toEqual(Buffer.from("PK\x03\x04", "latin1"));
  const data = JSON.parse(zipEntry(zip, "data.json").toString("utf8")) as Record<string, unknown>;
  expect(JSON.stringify(data)).toContain(email);
  expect(data).toHaveProperty("profile");
  expect(data).toHaveProperty("export_errors", []);

  // The browser saved it itself: the address holds no secret and works a single time, and the
  // page is still there.
  await expect(page.getByText(/^The download has started/)).toBeVisible();
  const address = `${API_URL}/api/v1/privacy/export/download`;
  expect(download.url()).toBe(address);
  expect(requests).toContain(`POST ${API_URL}/api/v1/privacy/export/ticket`);
  const again = await page.request.get(address);
  expect(again.status()).toBe(410);
});

/** One file of a ZIP, found through its central directory (stored or deflated). */
function zipEntry(zip: Buffer, name: string): Buffer {
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + size);
      return method === 8 ? inflateRawSync(body) : body;
    }
    at += 46 + nameLength + extra;
  }
  throw new Error(`${name} is not in the ZIP`);
}

test("deletes the account of a fresh user", async ({ page }) => {
  const email = await createAthlete("delete");
  await logIn(page, email);
  await page.goto("/settings");
  const form = page.getByRole("form", { name: "Delete account" });
  const button = form.getByRole("button", { name: "Delete my account" });
  await form.getByLabel("Password").fill(PASSWORD);
  await expect(button).toBeDisabled(); // the confirmation is needed too
  await form.getByRole("checkbox", { name: /deleted for good/ }).check();
  await button.click();

  await expect(page.getByRole("status")).toHaveText("Your account and all its data have been deleted.");
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);

  const login = page.getByRole("form", { name: "Log in" });
  await login.getByLabel("Email").fill(email);
  await login.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await login.getByRole("button", { name: "Log in" }).click();
  await expect(login.getByRole("alert")).toBeVisible();
});
