/**
 * Build-time check for release URLs so a misconfigured production build fails during config
 * evaluation instead of crashing on launch. Kept free of React Native / Expo imports so
 * `app.config.ts` can run it directly in Node.js.
 */

export type BuildEnv = Record<string, string | undefined>;

/** True for release/preview builds (never for EAS `development` builds or local dev/test). */
export function isReleaseBuild(env: BuildEnv): boolean {
  if (env.EAS_BUILD === "true" && env.EAS_BUILD_PROFILE !== "development") return true;
  if (env.NODE_ENV === "production") return true;
  return env.BUDDY_RELEASE_BUILD === "1";
}

/** True when `raw` parses as an `https://` URL with a non-empty hostname. */
export function isValidHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Throws if a release build is missing a valid HTTPS API URL or configures a non-HTTPS web URL. */
export function validateReleaseUrls(env: BuildEnv, release: boolean = isReleaseBuild(env)): void {
  if (!release) return;
  const apiUrl = (env.EXPO_PUBLIC_API_BASE_URL ?? "").trim();
  if (!apiUrl || !isValidHttpsUrl(apiUrl)) {
    throw new Error("EXPO_PUBLIC_API_BASE_URL must be a valid https:// URL in release builds.");
  }
  const webUrl = (env.EXPO_PUBLIC_WEB_URL ?? "").trim();
  if (webUrl && !isValidHttpsUrl(webUrl)) {
    throw new Error("EXPO_PUBLIC_WEB_URL must be a valid https:// URL in release builds.");
  }
}
