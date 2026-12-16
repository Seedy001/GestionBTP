#!/bin/sh
# Test de restauration : recharge une sauvegarde dans une base temporaire, vérifie qu'elle
# contient la structure et les données, puis la supprime. Ne touche jamais la base en service.
#
#   restore-test.sh [fichier.dump]     (par défaut : la sauvegarde la plus récente)
set -eu

DIR="${BACKUP_DIR:-/backups}"
FILE="${1:-$(ls -1t "$DIR"/chantierfacile_*.dump 2>/dev/null | head -1)}"
TEST_DB="restauration_test"

log() { echo "[test de restauration $(date '+%Y-%m-%d %H:%M:%S')] $*"; }
cleanup() { dropdb --if-exists "$TEST_DB" 2>/dev/null || true; }
fail() {
  log "ÉCHEC : $*"
  cleanup
  [ -n "${BACKUP_HEARTBEAT_URL:-}" ] && curl -fsS -m 10 "$BACKUP_HEARTBEAT_URL/fail" >/dev/null || true
  exit 1
}

[ -n "$FILE" ] && [ -f "$FILE" ] || fail "aucune sauvegarde trouvée dans $DIR"
log "Fichier : $FILE"
if [ -f "$FILE.sha256" ]; then sha256sum -c "$FILE.sha256" >/dev/null || fail "empreinte différente (fichier abîmé)"; fi

cleanup
createdb "$TEST_DB" || fail "création de la base temporaire"
pg_restore --no-owner --exit-on-error --dbname="$TEST_DB" "$FILE" || fail "pg_restore"

count() { psql -d "$TEST_DB" -tAc "SELECT count(*) FROM $1" || echo erreur; }
MIGRATIONS=$(count _prisma_migrations)
LIVE_MIGRATIONS=$(psql -tAc "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL" || echo ?)
COMPANIES=$(count companies)
USERS=$(count users)
WORKERS=$(count workers)
ATTENDANCES=$(count attendances)
log "Restauré : $MIGRATIONS migrations (base en service : $LIVE_MIGRATIONS), $COMPANIES entreprise(s), $USERS compte(s), $WORKERS ouvrier(s), $ATTENDANCES pointage(s)"

case "$MIGRATIONS$COMPANIES$USERS$WORKERS$ATTENDANCES" in *erreur*) fail "table manquante après restauration" ;; esac
[ "$MIGRATIONS" -gt 0 ] || fail "historique des migrations vide"
cleanup
log "Réussi"
