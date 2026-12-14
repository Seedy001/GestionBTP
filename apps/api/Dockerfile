# Image de l'API. Contexte de build : la racine du dépôt (voir docker-compose.yml).
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @chantier/api...
RUN pnpm --filter @chantier/api build
# Dossier autonome : dépendances de production + bundle + schéma et migrations.
RUN pnpm --filter @chantier/api deploy --prod --legacy /out \
  && cp -r apps/api/dist /out/dist \
  && cd /out && npm install --no-save prisma@7.10.1

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3000
# Applique les migrations en attente, puis démarre l'API.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
