import { execSync } from "node:child_process";

import { apiEnv, uvRun, WORK_DIR } from "../playwright.config";
import { DEMO } from "./support";

/** Seeds the demo athlete (four months of data) into the freshly migrated database. Runs in the
 * work folder like the API, so no developer `.env` is read. */
export default function globalSetup(): void {
  execSync(`${uvRun} python -m buddy_coach.demo --email ${DEMO.email}`, {
    cwd: WORK_DIR,
    env: { ...process.env, ...apiEnv },
    stdio: ["ignore", "inherit", "inherit"],
  });
}
