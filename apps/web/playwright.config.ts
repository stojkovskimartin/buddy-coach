/**
 * Browser end-to-end tests: the real API (dev coach, fake Withings/WHOOP, its own database) and
 * a production build of the web app, driven through Chromium. See docs/testing.md.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

const API_PORT = Number(process.env.E2E_API_PORT ?? 8100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4180);
export const API_URL = `http://127.0.0.1:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;

// Computed once in the main process; workers load this file again, so values that must stay
// the same (key, media folder) are handed down through the environment.
process.env.E2E_INTEGRATIONS_KEY ??= randomBytes(32).toString("base64url") + "=";
process.env.E2E_MEDIA_DIR ??= mkdtempSync(join(tmpdir(), "buddy-e2e-media-"));

/** The API's settings, also used by globalSetup to seed the demo athlete. */
export const apiEnv: Record<string, string> = {
  BUDDY_ENVIRONMENT: "development", // the demo data command runs in development only
  BUDDY_DATABASE_URL:
    process.env.E2E_DATABASE_URL ?? "postgresql+asyncpg://buddy:buddy@127.0.0.1:5433/buddy_e2e",
  BUDDY_JWT_SECRET: "e2e-only-secret-that-is-long-enough-0123456789",
  BUDDY_LLM_PROVIDER: "dev",
  BUDDY_FAKE_PROVIDERS: "true",
  BUDDY_INTEGRATIONS_KEY: process.env.E2E_INTEGRATIONS_KEY,
  BUDDY_MEDIA_DIR: process.env.E2E_MEDIA_DIR,
  BUDDY_CORS_ORIGINS: WEB_URL,
  BUDDY_OAUTH_REDIRECT_URL: `${WEB_URL}/connections/callback`,
  BUDDY_LOG_LEVEL: "WARNING",
};

const WEB_DIST = "node_modules/.e2e-dist";
const chromiumPath = process.env.E2E_CHROMIUM_PATH; // local runs without Playwright's download

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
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
      cwd: "../../services/api",
      command: `uv run python ../../apps/web/e2e/reset_db.py && uv run uvicorn buddy_coach.main:app --host 127.0.0.1 --port ${API_PORT} --no-access-log`,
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
