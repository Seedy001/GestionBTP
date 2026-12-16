# Image de l'API. Contexte de build : la racine du dépôt (voir docker-compose.yml).
FROM node:22-bookworm-slim AS build
# OpenSSL : Prisma choisit d'après lui le moteur de migration qu'il télécharge à l'installation.
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter @chantier/api...
RUN pnpm --filter @chantier/api build
# Dossier autonome : dépendances de production (dont la commande prisma, qui applique les
# migrations au démarrage) + bundle + schéma et migrations.
RUN pnpm --filter @chantier/api deploy --prod --legacy /out \
  && cp -r apps/api/dist /out/dist
# Le moteur de migration de Prisma se télécharge à la première utilisation : on le fait ici,
# au build, pour que le conteneur démarre sans accès à Internet ni droit d'écriture.
RUN cd /out && ./node_modules/.bin/prisma --version

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3000
# Applique les migrations en attente, puis démarre l'API.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
