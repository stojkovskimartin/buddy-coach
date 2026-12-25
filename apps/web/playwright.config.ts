/**
 * Browser end-to-end tests: the real API (dev coach, dev food recognition, fake Withings/WHOOP,
 * its own database) and a production build of the web app, driven through Chromium. See
 * docs/testing.md.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { defineConfig, devices } from "@playwright/test";

const API_PORT = Number(process.env.E2E_API_PORT ?? 8100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4180);
/** "localhost" like the web app: the same site, so the SameSite=Strict session cookie is set and
 * sent (127.0.0.1 would be another site). */
export const API_URL = `http://localhost:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_DIR = resolve(import.meta.dirname, "../../services/api");
const RESET_DB = resolve(import.meta.dirname, "e2e/reset_db.py");

// Computed once in the main process; workers load this file again, so values that must stay
// the same (key, work folder) are handed down through the environment.
process.env.E2E_INTEGRATIONS_KEY ??= randomBytes(32).toString("base64url") + "=";
process.env.E2E_WORK_DIR ??= mkdtempSync(join(tmpdir(), "buddy-e2e-"));
/** The API runs here: no `.env` of the developer's is read; photos go to `media`, mails to `mail`
 * (removed in teardown). */
export const WORK_DIR = process.env.E2E_WORK_DIR;
mkdirSync(join(WORK_DIR, "media"), { recursive: true });
/** E-mails the API sends (codes) land here as JSON files; `mailedCode` in e2e/support.ts reads them. */
export const MAIL_DIR = join(WORK_DIR, "mail");
mkdirSync(MAIL_DIR, { recursive: true });

// Only the settings below reach the API: a developer's own BUDDY_* variables (real provider
// keys, another database) are left out.
for (const key of Object.keys(process.env)) if (key.startsWith("BUDDY_")) delete process.env[key];

/** The API's settings, also used by globalSetup to seed the demo athlete. */
export const apiEnv: Record<string, string> = {
  BUDDY_ENVIRONMENT: "development", // the demo data command runs in development only
  BUDDY_DATABASE_URL:
    process.env.E2E_DATABASE_URL ?? "postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_e2e",
  BUDDY_JWT_SECRET: "e2e-only-secret-that-is-long-enough-0123456789",
  BUDDY_LLM_PROVIDER: "dev",
  BUDDY_FAKE_PROVIDERS: "true",
  BUDDY_AUTO_SYNC_HOURS: "6", // off by default; the test runs the job itself
  BUDDY_VISION_PROVIDER: "dev", // food recognition with a fixed result, no model
  BUDDY_INTEGRATIONS_KEY: process.env.E2E_INTEGRATIONS_KEY,
  BUDDY_MEDIA_DIR: join(WORK_DIR, "media"),
  BUDDY_MAIL_BACKEND: "file", // development only; the server refuses it elsewhere
  BUDDY_MAIL_DIR: MAIL_DIR,
  // Every test browser comes from one address, so the per-IP limits would stop the run.
  BUDDY_ATTEMPT_LIMITS: "false",
  BUDDY_CORS_ORIGINS: WEB_URL,
  BUDDY_OAUTH_REDIRECT_URL: `${WEB_URL}/connections/callback`,
  BUDDY_LOG_LEVEL: "WARNING",
};

/** `uv run` in the API's project, from the work folder (paths quoted for spaces). */
export const uvRun = `uv run --project "${API_DIR}"`;

const WEB_DIST = "node_modules/.e2e-dist";
const chromiumPath = process.env.E2E_CHROMIUM_PATH; // local runs without Playwright's download

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // Failures print the error and the page's accessibility snapshot; traces stay in test-results/.
  reporter: "list",
  use: {
    baseURL: WEB_URL,
    locale: "en-GB",
    timezoneId: "Europe/Zurich",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
      },
    },
  ],
  webServer: [
    {
      name: "api",
      cwd: WORK_DIR,
      command: `${uvRun} python "${RESET_DB}" && ${uvRun} uvicorn buddy_coach.main:app --host localhost --port ${API_PORT} --no-access-log`,
      url: `${API_URL}/health/live`,
      env: apiEnv,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "pipe",
    },
    {
      name: "web",
      // A production build (with its Content Security Policy), kept apart from dist/.
      command: `pnpm exec vite build --outDir ${WEB_DIST} && pnpm exec vite preview --outDir ${WEB_DIST} --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      env: { VITE_API_BASE_URL: API_URL },
      timeout: 180_000,
      reuseExistingServer: false,
    },
  ],
});
