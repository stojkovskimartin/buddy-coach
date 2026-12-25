/** Shared steps for the end-to-end tests: accounts made through the API, login through the UI. */
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, request, type Page } from "@playwright/test";

import { API_DIR, API_URL, MAIL_DIR, WORK_DIR, apiEnv } from "../playwright.config";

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
      data: { email, password: PASSWORD, health_data_consent: true, health_data_consent_version: 2 },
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

/** The 30-second step of an authenticator app at `at` (milliseconds). */
export function totpStep(at = Date.now()): number {
  return Math.floor(at / 1000 / 30);
}

/** The 6-digit code an authenticator app shows for a base32 `secret` at a step (RFC 6238, SHA-1). */
export function totp(secret: string, step = totpStep()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/[\s=]/g, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const value = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
}

/**
 * A code the server has not seen yet: the server refuses a step already used (replay) and
 * accepts one step ahead. Waits (at most 30 s) until the step after `usedStep` is in reach.
 * Returns the code and its step, to pass as `usedStep` next time.
 */
export async function freshTotp(secret: string, usedStep: number): Promise<{ code: string; step: number }> {
  const step = usedStep + 1;
  while (totpStep() + 1 < step) await new Promise((resolve) => setTimeout(resolve, 500));
  return { code: totp(secret, step), step };
}

/** Turn two-step login on for an account through the API; returns the secret, the ten recovery
 * codes and the step the first code used. */
export async function enableTwoStep(
  email: string,
  password = PASSWORD,
): Promise<{ secret: string; codes: string[]; step: number }> {
  const api = await request.newContext({ baseURL: `${API_URL}/api/v1/` });
  try {
    const login = await api.post("auth/login", { data: { email, password } });
    const { access_token } = (await login.json()) as { access_token: string };
    const headers = { Authorization: `Bearer ${access_token}` };
    const started = await api.post("users/me/mfa/totp", { data: { password }, headers });
    expect(started.ok()).toBe(true);
    const { secret } = (await started.json()) as { secret: string };
    const step = totpStep();
    const confirmed = await api.post("users/me/mfa/totp/confirm", { data: { code: totp(secret, step) }, headers });
    expect(confirmed.ok()).toBe(true);
    const { recovery_codes } = (await confirmed.json()) as { recovery_codes: string[] };
    return { secret, codes: recovery_codes, step };
  } finally {
    await api.dispose();
  }
}

/** The login form up to the second step of two-step login. */
export async function logInToSecondStep(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/login");
  const form = page.getByRole("form", { name: "Log in" });
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Two-step login" })).toBeVisible();
}

/** Make an account's two-step login 8 days old, so a password reset still asks for it (one
 * turned on within 7 days is removed by a reset, ADR-0017); with `"recovery"`, move its open
 * recovery after a lost phone 8 days back, so its wait is over (ADR-0018). */
export function ageTwoStep(email: string, what: "factor" | "recovery" = "factor"): void {
  const script = join(dirname(fileURLToPath(import.meta.url)), "age_second_factor.py");
  execFileSync("uv", ["run", "--project", API_DIR, "python", script, email, what], {
    cwd: WORK_DIR,
    env: { ...process.env, ...apiEnv },
    stdio: ["ignore", "inherit", "inherit"],
  });
}

/** Let 7 hours pass for the athlete's connected accounts, then run the job that the server's timer
 * starts every hour (ADR-0029). Returns its report. */
export function runAutomaticSync(email: string): string {
  const uv = (...args: string[]) =>
    execFileSync("uv", ["run", "--project", API_DIR, "python", ...args], {
      cwd: WORK_DIR,
      env: { ...process.env, ...apiEnv },
      stdio: ["ignore", "pipe", "inherit"],
      encoding: "utf8",
    });
  uv(join(dirname(fileURLToPath(import.meta.url)), "age_syncs.py"), email);
  return uv("-m", "buddy_coach.maintenance", "sync-accounts");
}
