import { readFileSync } from "node:fs";
import { join } from "node:path";

import { contentSecurityPolicy } from "./csp";

test("the production server sends the app's policy plus frame-ancestors", () => {
  const caddyfile = readFileSync(join(__dirname, "../../../infra/production/Caddyfile"), "utf8");
  const header = /Content-Security-Policy "([^"]+)"/.exec(caddyfile)?.[1];

  expect(header?.replaceAll("{$DOMAIN}", "buddy.example.org")).toBe(
    `${contentSecurityPolicy("https://buddy.example.org")}; frame-ancestors 'none'`,
  );
});
