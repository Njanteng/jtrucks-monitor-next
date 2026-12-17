#!/bin/sh
# Sauvegarde à chaud de la base SQLite du Monitor (à lancer par cron sur le VPS,
# ex. « 0 2 * * * /opt/jtrucks-monitor/deploy/backup-db.sh »).
# Garde 30 jours de sauvegardes dans ./backups.
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
STAMP=$(date +%Y-%m-%d_%H%M)
docker compose exec -T monitor node -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/data/monitor.db');
db.exec(\"VACUUM INTO '/data/backup.db'\");
"
docker compose cp monitor:/data/backup.db "backups/monitor_$STAMP.db"
docker compose exec -T monitor rm -f /data/backup.db
find backups -name 'monitor_*.db' -mtime +30 -delete
echo "Sauvegarde : backups/monitor_$STAMP.db"
