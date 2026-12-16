# Sauvegardes de la base : pg_dump chaque nuit, copie chiffrée hors du serveur, test de
# restauration chaque semaine. Voir docs/EXPLOITATION.md, « Sauvegardes ».
FROM postgres:16-alpine
# age : chiffrement de la copie envoyée hors du serveur (le serveur n'a que la clé publique).
# rclone : envoi vers un stockage externe (S3, SFTP… selon l'hébergeur choisi).
RUN apk add --no-cache age rclone curl tzdata
COPY backup.sh restore.sh restore-test.sh entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh
ENV TZ=Africa/Dakar \
    BACKUP_DIR=/backups \
    BACKUP_RETENTION_DAYS=30
VOLUME /backups
ENTRYPOINT ["entrypoint.sh"]
