#!/bin/sh
# Hourly encrypted off-server copy of data/ (all user data) with restic, e.g. to Cloudflare R2.
# Reads /etc/ironwill-backup.env (root-only, chmod 600):
#   RESTIC_REPOSITORY=s3:https://<account>.r2.cloudflarestorage.com/ironwill-backup
#   RESTIC_PASSWORD=...        (keep a copy somewhere safe: without it the backups are unreadable)
#   AWS_ACCESS_KEY_ID=...      (an R2 token limited to that bucket)
#   AWS_SECRET_ACCESS_KEY=...
# Cron (/etc/cron.d/ironwill-backup):  17 * * * * root /opt/ironwill/contrib/lightsail/backup.sh >> /var/log/ironwill-backup.log 2>&1
set -eu
set -a; . /etc/ironwill-backup.env; set +a
DATA=/opt/ironwill/data
# The app writes each file atomically (temp file + rename), so a live copy is consistent per file.
restic backup "$DATA" --tag ironwill --exclude "$DATA/db.json.before-*"
# 48 hourly, 30 daily, 12 monthly
restic forget --tag ironwill --keep-hourly 48 --keep-daily 30 --keep-monthly 12 --prune
