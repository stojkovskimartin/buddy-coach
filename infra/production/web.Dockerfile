# The web app built for https://${DOMAIN}, served by Caddy with the Caddyfile in this folder.
# Build context: the repository root (see compose.prod.yml).
FROM node:22-alpine AS build
ARG DOMAIN
RUN test -n "$DOMAIN" || (echo "DOMAIN build argument is required" >&2 && exit 1)
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@buddy/web..."
ENV VITE_API_BASE_URL=https://${DOMAIN}
RUN pnpm --filter @buddy/web build

FROM caddy:2.10-alpine
COPY infra/production/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
