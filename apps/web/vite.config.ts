/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { configDefaults } from "vitest/config";

import { contentSecurityPolicy } from "./src/csp";

/** Puts the production Content Security Policy into index.html. Not applied in dev, because Vite's
 * hot reload needs inline scripts. */
function contentSecurityPolicyMeta(apiBaseUrl: string): Plugin {
  const policy = contentSecurityPolicy(apiBaseUrl);
  return {
    name: "buddy-csp",
    apply: "build",
    transformIndexHtml: (html) =>
      html.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
      ),
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react(), contentSecurityPolicyMeta(env.VITE_API_BASE_URL ?? "http://localhost:8000")],
    server: { port: 5173, strictPort: true },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test-setup.ts"],
      exclude: [...configDefaults.exclude, "e2e/**"], // Playwright runs those (pnpm e2e)
    },
  };
});
