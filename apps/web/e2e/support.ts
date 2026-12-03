/** Shared steps for the end-to-end tests: accounts made through the API, login through the UI. */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, request, type Page } from "@playwright/test";

import { API_URL, MAIL_DIR } from "../playwright.config";

/** Seeded by global-setup.ts with four months of data (and the AI coach allowed). */
export const DEMO = { email: "e2e@example.com", password: "demo-password-2026" } as const;

export const PASSWORD = "e2e-password-2026";

/** An address no other test uses, so tests never depend on each other's data. */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

export const PROFILE = {
  birth_year: 1995,
  sex: "female",
  height_cm: 170,
  weight_kg: 65,
  experience: "intermediate",
  coach_style: "friendly",
  available_days_per_week: 4,
  minutes_per_session: 60,
  timezone: "Europe/Zurich",
  locale: "en",
} as const;

/** The e-mails written to an address so far, oldest first (the API writes mails as files here). */
export function mailsTo(email: string): { to: string; body: string }[] {
  return readdirSync(MAIL_DIR, { withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".json"))
    .map((f) => join(MAIL_DIR, f.name))
    .map((path) => ({ path, at: statSync(path).mtimeMs }))
    .sort((a, b) => a.at - b.at)
    .flatMap(({ path }) => {
      try {
        return [JSON.parse(readFileSync(path, "utf-8")) as { to: string; body: string }];
      } catch {
        return []; // still being written
      }
    })
    .filter((mail) => mail.to === email.toLowerCase());
}

/** The 6-digit code of the newest e-mail to an address, once more than `earlier` mails went to it
 * (pass the count from before the request, so an older code is never read). The mail is sent just
 * after the response, so this waits a moment for it. */
export async function mailedCode(email: string, earlier = 0): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(
      () => {
        const mails = mailsTo(email);
        code = mails.length > earlier ? mails.at(-1)?.body.match(/\b\d{6}\b/)?.[0] : undefined;
        return code;
      },
      { message: `a code mailed to ${email}`, timeout: 10_000 },
    )
    .toBeTruthy();
  return code as string;
}

/** A new, confirmed account with the health-data consent and, unless `profile` is false, a profile. */
export async function createAthlete(prefix: string, { profile = true } = {}): Promise<string> {
  const email = uniqueEmail(prefix);
  const api = await request.newContext({ baseURL: `${API_URL}/api/v1/` });
  try {
    const registered = await api.post("auth/register", {
      data: { email, password: PASSWORD, health_data_consent: true },
    });
    expect(registered.status()).toBe(202);
    const verified = await api.post("auth/verify", {
      data: { email, code: await mailedCode(email), password: PASSWORD },
    });
    expect(verified.status()).toBe(200);
    if (profile) {
      const { access_token } = (await verified.json()) as { access_token: string };
      const saved = await api.put("profile", {
        data: PROFILE,
        headers: { Authorization: `Bearer ${access_token}` },
      });
      expect(saved.ok()).toBe(true);
    }
  } finally {
    await api.dispose();
  }
  return email;
}

/** Log in through the login form and wait for the dashboard (or onboarding). */
export async function logIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/login");
  const form = page.getByRole("form", { name: "Log in" });
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

/** A new athlete with a profile, logged in on the dashboard. */
export async function newAthlete(page: Page, prefix: string): Promise<string> {
  const email = await createAthlete(prefix);
  await logIn(page, email);
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  return email;
}
