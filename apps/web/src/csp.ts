/**
 * The Content Security Policy of production builds. It limits what an injected script could do
 * (it cannot read the session cookie, but could use the access token in memory, see
 * lib/session.tsx). vite.config.ts puts it into index.html; the
 * server sends the same policy as a header plus `frame-ancestors` (infra/production/Caddyfile).
 */
export function contentSecurityPolicy(apiBaseUrl: string): string {
  const apiOrigin = new URL(apiBaseUrl).origin;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${apiOrigin} https://world.openfoodfacts.org`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}
