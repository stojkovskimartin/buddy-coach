import { rmSync } from "node:fs";
import { basename } from "node:path";

import { WORK_DIR } from "../playwright.config";

/** Removes the temporary work folder with the photos uploaded during the run. */
export default function globalTeardown(): void {
  if (basename(WORK_DIR).startsWith("buddy-e2e-")) rmSync(WORK_DIR, { recursive: true, force: true });
}
