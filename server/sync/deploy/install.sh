#!/usr/bin/env bash
# Installs or updates the family sync relay on the VPS (docs/sync-famille.md §5, §7.3).
# The code is copied from this checkout (no git pull on the VPS: nothing needs pushing).
# Idempotent: only the arivo-sync service, its timer and the sync.evolueoo.com vhost are
# touched; Apache is reloaded only after apache2ctl configtest passes.
#
#   server/sync/deploy/install.sh
set -euo pipefail

HOST="${ARIVO_DEPLOY_HOST:-root@evolueoo.com}"
DOMAIN=sync.evolueoo.com
cd "$(dirname "$0")"

python3 -m unittest discover -s .. -q

STAGE=/tmp/arivo-sync-install
ssh "$HOST" "mkdir -p -m 700 $STAGE && rm -f $STAGE/*"
scp -q ../arivo_sync.py backup.py arivo-sync.service arivo-sync-backup.service arivo-sync-backup.timer "$DOMAIN.conf" "$HOST:$STAGE/"

ssh "$HOST" DOMAIN="$DOMAIN" STAGE="$STAGE" bash -s <<'REMOTE'
set -euo pipefail
id arivo-sync >/dev/null 2>&1 || useradd --system --home-dir /var/lib/arivo-sync --shell /usr/sbin/nologin arivo-sync
install -d -m 700 -o arivo-sync -g arivo-sync /var/lib/arivo-sync
install -d -m 755 /opt/arivo-sync
install -d -m 700 /etc/arivo-sync /var/backups/arivo-sync
install -m 644 "$STAGE/arivo_sync.py" "$STAGE/backup.py" /opt/arivo-sync/
# Backup passphrase: made once on the VPS, never in git.
[ -s /etc/arivo-sync/backup.key ] || (umask 077 && head -c 32 /dev/urandom | base64 > /etc/arivo-sync/backup.key)

install -m 644 "$STAGE/arivo-sync.service" "$STAGE/arivo-sync-backup.service" "$STAGE/arivo-sync-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q arivo-sync.service arivo-sync-backup.timer
systemctl restart arivo-sync.service
systemctl start arivo-sync-backup.timer
for i in $(seq 1 20); do curl -fsS http://127.0.0.1:8790/v1/health >/dev/null 2>&1 && break; sleep 0.5; done
curl -fsS http://127.0.0.1:8790/v1/health; echo

# Only the HTTP vhost comes from git; certbot owns the -le-ssl copy once it exists.
if [ ! -f "/etc/apache2/sites-available/$DOMAIN-le-ssl.conf" ]; then
  install -m 644 "$STAGE/$DOMAIN.conf" /etc/apache2/sites-available/
  a2ensite -q "$DOMAIN" >/dev/null
  apache2ctl configtest
  systemctl reload apache2
  certbot --apache --non-interactive --redirect -d "$DOMAIN"
fi
apache2ctl configtest
rm -f "$STAGE"/* && rmdir "$STAGE"
REMOTE

curl -fsS -w " https://$DOMAIN/v1/health -> %{http_code}\n" "https://$DOMAIN/v1/health"
