# Image de l'application web : fichiers construits par Vite, servis par Caddy, qui fait aussi
# le HTTPS (certificat automatique) et relaie /api vers l'API. Contexte de build : la racine
# du dépôt. Voir deploy/compose.yml et docs/EXPLOITATION.md.
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter @chantier/web...
# L'API est servie sous /api, sur le même domaine que l'application (cookie de session
# SameSite=Strict, pas de CORS).
ENV VITE_API_URL=/api
RUN pnpm --filter @chantier/web build
RUN printf 'header Content-Security-Policy "%s"\n' \
    "$(node --experimental-strip-types --no-warnings apps/web/scripts/csp-header.mjs)" \
    > /csp.caddy

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /csp.caddy /etc/caddy/csp.caddy
COPY --from=build /repo/apps/web/dist /srv
