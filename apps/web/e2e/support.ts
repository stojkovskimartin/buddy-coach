/** Shared steps for the end-to-end tests: accounts made through the API, login through the UI. */
import { randomUUID } from "node:crypto";

import { expect, request, type Page } from "@playwright/test";

import { API_URL } from "../playwright.config";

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

/** A new account with the health-data consent and, unless `profile` is false, a profile. */
export async function createAthlete(prefix: string, { profile = true } = {}): Promise<string> {
  const email = uniqueEmail(prefix);
  const api = await request.newContext({ baseURL: `${API_URL}/api/v1/` });
  try {
    const registered = await api.post("auth/register", {
      data: { email, password: PASSWORD, health_data_consent: true },
    });
    expect(registered.status()).toBe(201);
    if (profile) {
      const login = await api.post("auth/login", { data: { email, password: PASSWORD } });
      const { access_token } = (await login.json()) as { access_token: string };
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
