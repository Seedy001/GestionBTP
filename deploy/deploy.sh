#!/bin/sh
# Déploie une version sur ce serveur, avec retour arrière automatique.
#
#   ./deploy.sh <version>      ex. ./deploy.sh 3f2a9c1e…  (le commit Git de la version)
#
# 1. sauvegarde la base (si le service de sauvegarde tourne) ;
# 2. tire les images de la version et redémarre les services ;
# 3. attend que l'API réponde (les migrations de la base passent au démarrage) ;
# 4. si l'API ne répond pas, remet la version précédente et sort en erreur.
# Le retour arrière ne défait pas une migration de la base : en cas de besoin, restaurer la
# sauvegarde « avant-deploiement » (docs/EXPLOITATION.md, « Restaurer »).
set -eu

cd "$(dirname "$0")"
TAG="${1:?Usage : ./deploy.sh <version>}"
[ -f .env ] || { echo "Fichier .env absent : copier .env.example et le remplir." >&2; exit 1; }

PREVIOUS=$(sed -n 's/^IMAGE_TAG=//p' .env)
set_tag() {
  if grep -q '^IMAGE_TAG=' .env; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env
  else
    echo "IMAGE_TAG=$1" >> .env
  fi
}

wait_healthy() {
  # Jusqu'à 3 minutes : premier démarrage, migrations.
  i=0
  while [ $i -lt 36 ]; do
    id=$(docker compose ps -q api)
    status=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo absent)
    [ "$status" = healthy ] && return 0
    i=$((i + 1))
    sleep 5
  done
  return 1
}

if [ -n "$(docker compose ps -q backup 2>/dev/null)" ]; then
  echo "→ Sauvegarde avant déploiement"
  docker compose exec -T backup backup.sh avant-deploiement
fi

echo "→ Version $TAG (précédente : ${PREVIOUS:-aucune})"
# On tire d'abord : si une image manque, rien n'a changé sur le serveur.
IMAGE_TAG="$TAG" docker compose pull api web backup
set_tag "$TAG"

# « up » échoue lui-même si l'API ne devient pas saine (le site attend l'API) : dans les deux
# cas on passe au retour arrière.
if docker compose up -d --remove-orphans && wait_healthy; then
  echo "✓ Version $TAG en service"
  docker image prune -f >/dev/null
  exit 0
fi

echo "✗ L'API ne répond pas avec la version $TAG. Journaux :" >&2
docker compose logs --tail 50 api >&2 || true
if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$TAG" ]; then
  echo "→ Retour à la version $PREVIOUS" >&2
  set_tag "$PREVIOUS"
  if docker compose up -d --remove-orphans && wait_healthy; then
    echo "✓ Version $PREVIOUS remise en service" >&2
  else
    echo "✗ La version $PREVIOUS ne repart pas non plus : intervention nécessaire." >&2
  fi
fi
exit 1
