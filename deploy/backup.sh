#!/bin/sh
# Nightly database backup. Add to cron: 15 3 * * * /opt/chatshout/deploy/backup.sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
STAMP=$(date +%d-%m-%Y-%H%M)
docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml exec -T postgres pg_dump -U gateway -Fc gateway > "backups/chatshout-$STAMP.dump"
# Keep 14 days.
find backups -name 'chatshout-*.dump' -mtime +14 -delete
