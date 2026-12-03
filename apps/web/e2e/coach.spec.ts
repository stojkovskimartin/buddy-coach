import { expect, test } from "@playwright/test";

import { newAthlete } from "./support";

test("asks for the AI consent, then the dev coach answers", async ({ page }) => {
  await newAthlete(page, "coach");
  await page.getByRole("link", { name: "Ask your coach" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your coach" })).toBeVisible();

  const card = page.getByRole("region", { name: "Allow the AI coach?" });
  await expect(card).toContainText("no one: answers come from the app itself");
  const message = page.getByRole("textbox", { name: "Your message" });
  await message.fill("How much protein do I need?");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

  // Allow sends the waiting message.
  await card.getByRole("button", { name: "Allow" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("turn-you")).toHaveText("How much protein do I need?");
  await expect(page.getByTestId("turn-coach")).toContainText("(development coach)");

  await message.fill("Should I take creatine?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("turn-coach")).toHaveCount(2);
  await expect(page.getByTestId("turn-coach").last()).not.toHaveAttribute("role", "alert");
  await expect(page.getByTestId("turn-coach").last()).toContainText("(development coach)");
});

test("withdrawing the AI consent in Settings brings the consent card back", async ({ page }) => {
  await newAthlete(page, "coach-withdraw");
  await page.goto("/settings");
  const ai = page.getByRole("switch", { name: "Allow the AI coach" });
  await expect(ai).not.toBeChecked();
  await ai.click(); // a controlled switch: it turns on once the server has saved the consent
  await expect(ai).toBeChecked();
  await expect(page.getByText(/^Allowed on .* The coach's data goes to/)).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coach" }).click();
  await expect(page.getByRole("button", { name: "How many calories should I eat today?" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Allow the AI coach?" })).toHaveCount(0);

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await ai.click();
  await expect(ai).not.toBeChecked();
  await expect(page.getByText(/^Off: the coach does not answer\./)).toBeVisible();

  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coach" }).click();
  await expect(page.getByRole("region", { name: "Allow the AI coach?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
});
