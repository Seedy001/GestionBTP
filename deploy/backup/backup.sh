#!/bin/sh
# Sauvegarde complète de la base, vérifiée, gardée BACKUP_RETENTION_DAYS jours sur le serveur
# et, si BACKUP_REMOTE est réglé, copiée chiffrée hors du serveur (même durée).
#
#   backup.sh [étiquette]       ex. backup.sh avant-deploiement
#
# Variables : PGHOST, PGUSER, PGPASSWORD, PGDATABASE (base à sauvegarder),
#   BACKUP_DIR, BACKUP_RETENTION_DAYS,
#   BACKUP_REMOTE (ex. distant:chantierfacile-sauvegardes, remote rclone),
#   BACKUP_AGE_RECIPIENT (clé publique age, obligatoire pour la copie externe),
#   BACKUP_HEARTBEAT_URL (facultatif : adresse appelée après chaque sauvegarde réussie,
#   « /fail » ajouté en cas d'échec, pour être prévenu quand une nuit manque).
set -eu

LABEL="${1:-manuelle}"
DIR="${BACKUP_DIR:-/backups}"
DAYS="${BACKUP_RETENTION_DAYS:-30}"
STAMP=$(date +%Y-%m-%d_%H%M%S)
FILE="$DIR/chantierfacile_${STAMP}_${LABEL}.dump"

log() { echo "[sauvegarde $(date '+%Y-%m-%d %H:%M:%S')] $*"; }
fail() {
  log "ÉCHEC : $*"
  rm -f "$FILE.part"
  [ -n "${BACKUP_HEARTBEAT_URL:-}" ] && curl -fsS -m 10 "$BACKUP_HEARTBEAT_URL/fail" >/dev/null || true
  exit 1
}

# Les sauvegardes contiennent des données personnelles : lisibles par root seulement.
umask 077
mkdir -p "$DIR"
log "Début ($LABEL) → $FILE"
pg_dump --format=custom --compress=6 --no-owner --file="$FILE.part" || fail "pg_dump"
# Vérification : le fichier doit être lisible par pg_restore et contenir les tables.
pg_restore --list "$FILE.part" | grep -q 'TABLE DATA public companies' || fail "fichier illisible"
mv "$FILE.part" "$FILE"
sha256sum "$FILE" > "$FILE.sha256"
log "Fichier prêt : $(du -h "$FILE" | cut -f1)"

if [ -n "${BACKUP_REMOTE:-}" ]; then
  [ -n "${BACKUP_AGE_RECIPIENT:-}" ] || fail "BACKUP_AGE_RECIPIENT manquant : pas de copie externe en clair"
  age --recipient "$BACKUP_AGE_RECIPIENT" --output "$FILE.age" "$FILE" || fail "chiffrement"
  rclone copyto --retries 5 "$FILE.age" "$BACKUP_REMOTE/$(basename "$FILE").age" || fail "envoi hors du serveur"
  rm -f "$FILE.age"
  rclone delete --min-age "${DAYS}d" "$BACKUP_REMOTE" || log "Attention : nettoyage externe impossible"
  log "Copie chiffrée envoyée vers $BACKUP_REMOTE"
else
  log "Attention : BACKUP_REMOTE non réglé, la sauvegarde reste sur ce serveur seulement"
fi

find "$DIR" -name 'chantierfacile_*' -type f -mtime +"$DAYS" -delete
log "Terminé. Sauvegardes sur le serveur : $(find "$DIR" -name '*.dump' | wc -l)"
[ -n "${BACKUP_HEARTBEAT_URL:-}" ] && curl -fsS -m 10 "$BACKUP_HEARTBEAT_URL" >/dev/null || true
