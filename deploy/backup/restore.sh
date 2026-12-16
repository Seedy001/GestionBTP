#!/bin/sh
# Restauration RÉELLE : remplace la base en service par une sauvegarde. Les données saisies
# après cette sauvegarde sont perdues (les téléphones renverront ce qu'ils n'avaient pas encore
# synchronisé). Arrêter d'abord l'API (docs/EXPLOITATION.md, « Restaurer la base »).
#
#   restore.sh <fichier.dump> --oui
set -eu

FILE="${1:?Usage : restore.sh <fichier.dump> --oui}"
[ "${2:-}" = "--oui" ] || { echo "Ajouter --oui pour confirmer : la base en service sera remplacée." >&2; exit 2; }
[ -f "$FILE" ] || { echo "Fichier introuvable : $FILE" >&2; exit 1; }
if [ -f "$FILE.sha256" ]; then sha256sum -c "$FILE.sha256" >/dev/null || { echo "Empreinte différente : fichier abîmé." >&2; exit 1; }; fi

ACTIVE=$(psql -d postgres -tAc "SELECT count(*) FROM pg_stat_activity WHERE datname = '$PGDATABASE' AND pid <> pg_backend_pid()")
if [ "$ACTIVE" != "0" ]; then
  echo "La base est encore utilisée ($ACTIVE connexion(s)) : arrêter api et purge d'abord." >&2
  exit 1
fi

# Filet de sécurité : la base actuelle est sauvegardée avant d'être remplacée.
backup.sh avant-restauration
echo "→ Restauration de $FILE"
dropdb --maintenance-db=postgres --if-exists "$PGDATABASE"
createdb --maintenance-db=postgres "$PGDATABASE"
pg_restore --no-owner --exit-on-error --dbname="$PGDATABASE" "$FILE"
echo "✓ Base restaurée. Redémarrer : docker compose up -d"
