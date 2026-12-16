#!/bin/sh
# Planification : sauvegarde chaque nuit, test de restauration chaque dimanche.
set -eu
cat > /etc/crontabs/root <<CRON
${BACKUP_SCHEDULE:-30 2 * * *} /usr/local/bin/backup.sh quotidienne >> /proc/1/fd/1 2>&1
${RESTORE_TEST_SCHEDULE:-0 4 * * 0} /usr/local/bin/restore-test.sh >> /proc/1/fd/1 2>&1
CRON
echo "Sauvegardes planifiées : ${BACKUP_SCHEDULE:-30 2 * * *} ; test de restauration : ${RESTORE_TEST_SCHEDULE:-0 4 * * 0} (heure de Dakar)."
exec crond -f -l 6
