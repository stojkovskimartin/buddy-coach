import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { apiEnv } from "../playwright.config";
import { DEMO } from "./support";

/** Seeds the demo athlete (four months of data) into the freshly migrated database. */
export default function globalSetup(): void {
  execFileSync("uv", ["run", "python", "-m", "buddy_coach.demo", "--email", DEMO.email], {
    cwd: resolve(import.meta.dirname, "../../../services/api"),
    env: { ...process.env, ...apiEnv },
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32", // uv.exe is found through PATH by the shell on Windows
  });
}
