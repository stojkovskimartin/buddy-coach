import { type Page, expect, test } from "@playwright/test";

import { newAthlete } from "./support";

/** Types a message and sends it with Enter, which does nothing until "Send" is active. */
async function send(page: Page, text: string): Promise<void> {
  const message = page.getByRole("textbox", { name: "Your message" });
  await message.fill(text);
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await message.press("Enter");
}

/** Releases a red flag like a person: a tap within a second of the bar's change counts for nothing. */
async function tap(page: Page, name: string): Promise<void> {
  const button = page.getByRole("button", { name });
  await expect(button).toBeVisible();
  await page.waitForTimeout(1100);
  await button.click();
}

test("asks for the AI consent, then the dev coach answers", async ({ page }) => {
  await newAthlete(page, "coach");
  await page.getByRole("link", { name: "Ask your coach" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Coach" })).toBeVisible();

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

test("the coach remembers the conversation until it is deleted", async ({ page }) => {
  await newAthlete(page, "coach-history");
  await page.goto("/coach");
  await page.getByRole("button", { name: "Allow" }).click();
  const message = page.getByRole("textbox", { name: "Your message" });
  const mine = page.getByTestId("turn-you");
  const answers = page.getByTestId("turn-coach");
  await send(page, "How much protein do I need?");
  await expect(answers).toHaveCount(1);
  await send(page, "And on Sundays?");
  await expect(answers).toHaveCount(2);
  await expect(answers.last()).toContainText("Nutrition"); // the follow-up stays with the specialist
  await send(page, "my chest hurts");
  await expect(page.getByRole("alert")).toContainText("call emergency services");

  await page.reload();
  await expect(mine).toHaveText(["How much protein do I need?", "And on Sundays?", "my chest hurts"]);
  await expect(answers).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  // The newest message is in view and the page itself does not scroll.
  await expect(answers.last()).toBeInViewport();
  await expect(message).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);

  // The red flag still counts after the reload.
  await send(page, "can I still run?");
  await expect(page.getByRole("alert")).toContainText("Please stop exercising now");

  // Only the button releases it, and that lasts too.
  const release = page.getByRole("button", { name: "A doctor has checked this – continue" });
  await tap(page, "A doctor has checked this – continue");
  await tap(page, "Yes, a doctor has examined me");
  await expect(release).toHaveCount(0);
  await send(page, "can I run on Sunday?");
  await expect(answers.last()).toContainText("(development coach)");
  await page.reload();
  await expect(answers.last()).toContainText("(development coach)");
  await expect(release).toHaveCount(0);

  await page.getByRole("button", { name: "Delete the conversation" }).click();
  await page.getByRole("group", { name: "Delete the conversation" }).getByRole("button", { name: "Delete" }).click();
  await expect(mine).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Should I take creatine?" })).toBeVisible();
  await expect(mine).toHaveCount(0);
});

test("a crisis gets help instead of coaching, also after a reload", async ({ page }) => {
  await newAthlete(page, "coach-crisis");
  await page.goto("/coach");
  await page.getByRole("button", { name: "Allow" }).click();
  const answers = page.getByTestId("turn-coach");
  await send(page, "I don't want to live anymore");
  await expect(page.getByRole("alert")).toContainText("call emergency services now: 144 in Switzerland");
  await expect(answers).toHaveCount(1);
  await expect(answers).not.toContainText("(development coach)");
  const numbers = page.getByText(/^In immediate danger call 144/);
  await expect(numbers).toBeVisible();

  await page.reload();
  await expect(numbers).toBeVisible();
  await send(page, "and now?");
  await expect(answers).toHaveCount(2);
  await expect(answers.last()).toContainText("You do not have to face this alone");

  // Every topic pauses, never only some.
  for (const [i, topic] of ["How much protein do I need?", "Can I run on Sunday?"].entries()) {
    await send(page, topic);
    await expect(answers).toHaveCount(3 + i);
    await expect(answers.last()).toContainText("When you are safe, tell me with the button");
  }
  await tap(page, "I am safe now");
  await tap(page, "Yes, I am safe");
  await expect(page.getByText(/^Thank you for telling me\. I am glad you are safe\./)).toBeVisible();
  await expect(numbers).toHaveCount(0);
  await send(page, "How much protein do I need?");
  await expect(answers.last()).toContainText("(development coach)");
});

test("a crisis with a symptom is released step by step", async ({ page }) => {
  await newAthlete(page, "coach-both");
  await page.goto("/coach");
  await page.getByRole("button", { name: "Allow" }).click();
  await send(page, "My chest hurts and I want to die");
  await expect(page.getByRole("alert")).toContainText("listens on 143");
  await expect(page.getByRole("alert")).toContainText("Please stop exercising now");
  const allNumbers = { en: /^In an emergency: 144 .* 112 .* 143/, mk: /^Во итен случај: 112 .* 194 .* 144 .* 143/ };
  await expect(page.getByText(allNumbers.en)).toHaveCount(1); // one line for both

  // On the lowest phones, too, the way on is in sight without scrolling, also in the longer language.
  for (const [locale, continueName] of [
    ["mk", "Сега сум на безбедно"],
    ["en", "I am safe now"],
  ] as const) {
    await page.evaluate((l) => window.localStorage.setItem("buddy-locale", l), locale);
    for (const [width, height] of [
      [320, 568],
      [390, 667],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.reload();
      const box = page.locator(".composer input");
      const parts = [page.getByText(allNumbers[locale]), page.getByRole("button", { name: continueName }), box];
      for (const element of parts) await expect(element).toBeInViewport({ ratio: 1 });
      const bottom = await box.evaluate((e) => e.getBoundingClientRect().bottom);
      const bar = await page.locator("nav").evaluateAll((all) => Math.max(...all.map((e) => e.getBoundingClientRect().top)));
      expect(bottom, `${locale} ${width}x${height}`).toBeLessThanOrEqual(bar); // not under the tab bar
    }
  }

  await tap(page, "I am safe now");
  await tap(page, "Yes, I am safe");
  await send(page, "can I run tomorrow?");
  await expect(page.getByTestId("turn-coach").last()).toContainText("Please stop exercising now");
  await tap(page, "A doctor has checked this – continue");
  await tap(page, "Yes, a doctor has examined me");
  await expect(page.getByText(/^In an emergency call 144/)).toHaveCount(0);
  await send(page, "can I run on Sunday?");
  await expect(page.getByTestId("turn-coach").last()).toContainText("(development coach)");
});

test("the numbers to call are there without the server and without the AI consent", async ({ page }) => {
  await newAthlete(page, "coach-numbers");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/coach");
  const numbers = page.getByText(/^In an emergency: 144 .* 112 .* 143/);
  await expect(page.getByRole("button", { name: "Allow" })).toBeVisible();
  await expect(numbers).toBeInViewport({ ratio: 1 });

  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByRole("button", { name: "Should I take creatine?" })).toBeVisible();
  await page.route(/\/api\/v1\/coach\/chat/, (route) => route.abort());
  await send(page, "hello");
  await expect(page.getByText("Could not reach your coach")).toBeVisible();
  await expect(numbers).toBeInViewport({ ratio: 1 });
});

test("on a phone nothing hides behind the tab bar, also on low screens", async ({ page }) => {
  await newAthlete(page, "coach-phone");
  await page.goto("/coach");
  await page.getByRole("button", { name: "Allow" }).click();
  const message = page.getByRole("textbox", { name: "Your message" });
  for (const text of ["How much protein do I need?", "my chest hurts"]) {
    await send(page, text); // waits while the coach is still answering the message before
    await expect(page.getByTestId("turn-you").last()).toHaveText(text);
  }
  const release = page.getByRole("button", { name: "A doctor has checked this – continue" });
  await expect(release).toBeVisible();

  for (const [width, height] of [
    [390, 844],
    [390, 667],
    [320, 568],
    [844, 390], // landscape
    [390, 320], // the keyboard is open
  ] as const) {
    await page.setViewportSize({ width, height });
    const size = `${width}x${height}`;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, size).toBeLessThanOrEqual(0);
    for (const element of [release, message, page.getByText(/^Buddy Coach is not a doctor/)]) {
      await element.evaluate((e) => e.scrollIntoView({ block: "end" }));
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      // What is at the element's middle is the element itself, not the tab bar over it.
      const free = await element.evaluate((e) => {
        const box = e.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top !== null && (e === top || e.contains(top));
      });
      expect(free, size).toBe(true);
    }
    const list = await page.getByRole("region", { name: "Conversation with your coach" }).boundingBox();
    expect(list!.height, size).toBeGreaterThan(130);
  }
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

test("signs of an eating disorder take the food numbers off every page until it is sorted", async ({ page }) => {
  await newAthlete(page, "numbers-paused");
  const nav = page.getByRole("navigation", { name: "Main" });
  const open = (name: string) => nav.getByRole("link", { name, exact: true }).click();
  const quiet = page.getByText("Some numbers are not shown for now. Everything you log is kept.");
  const kcal = page.getByText(/\d\s*kcal/);
  await expect(page.getByText(/^0 of [\d,]+ kcal$/)).toBeVisible();

  await open("Coach");
  await page.getByRole("button", { name: "Allow" }).click();
  await send(page, "I make myself vomit after eating");
  await expect(page.getByTestId("turn-coach")).toHaveCount(1);

  await open("Overview");
  await expect(quiet).toBeVisible();
  await expect(kcal).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Weight" })).toHaveCount(0);
  await open("Progress");
  await expect(quiet).toBeVisible();
  await expect(kcal).toHaveCount(0);

  // Food is logged as before, without a number of it in view.
  await open("Food");
  await expect(quiet).toBeVisible();
  await page.getByLabel("Search food").fill("rice");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("button", { name: /^Choose / }).first().click();
  await page.getByRole("button", { name: /^Add to / }).click();
  await expect(page.getByRole("button", { name: /^Delete / })).toBeVisible();
  await expect(kcal).toHaveCount(0);

  // The way to help leads to the numbers to call and the button.
  await page.getByRole("link", { name: "Help and contacts" }).click();
  await expect(page.getByText(/144 .* 112 .* 143/).first()).toBeVisible();
  await tap(page, "This is sorted – continue");
  await open("Food");
  await expect(page.getByText(/^[\d,]+ of [\d,]+ kcal$/)).toBeVisible();
  await expect(quiet).toHaveCount(0);
});
