#!/usr/bin/env bash
# Deploys the landing page (https://arivo.evolueoo.com).
# The VPS holds a clone of this repo in /var/www/arivo and Apache serves its landing/ folder,
# so deploying is a git pull of main. The APK is not in git: it lives next to the clone in
# /var/www/arivo-files/arivo.apk (served as /arivo.apk) and is uploaded with --apk.
# The web app (iPhone PWA, npm run build:web) is not in git either: dist/web is uploaded
# to /var/www/arivo-web (served as /app) with --web.
#
#   ./deploy.sh                    pull main on the VPS
#   ./deploy.sh --apk [file.apk]   also upload the APK (default: dist/arivo.apk)
#   ./deploy.sh --web              also upload the web app (dist/web)
set -euo pipefail

HOST="${ARIVO_DEPLOY_HOST:-root@evolueoo.com}"
APP_DIR=/var/www/arivo
APK_DIR=/var/www/arivo-files
WEB_DIR=/var/www/arivo-web
cd "$(dirname "$0")"

apk=""
web=""
if [ "${1:-}" = "--apk" ]; then
  apk="${2:-dist/arivo.apk}"
  [ -f "$apk" ] || { echo "APK not found: $apk" >&2; exit 1; }
elif [ "${1:-}" = "--web" ]; then
  web=dist/web
  [ -f "$web/index.html" ] || { echo "Web build not found: run npm run build:web" >&2; exit 1; }
elif [ $# -gt 0 ]; then
  sed -n '9,11p' "$0" | sed 's/^# *//' >&2
  exit 1
fi

# The VPS pulls from GitHub: what is not pushed is not deployed.
git fetch -q origin main
if [ -n "$(git log origin/main..HEAD --oneline 2>/dev/null)" ]; then
  echo "Warning: local commits not pushed to origin/main, they will not be deployed." >&2
fi

ssh "$HOST" "set -e; cd $APP_DIR && git pull -q --ff-only origin main && git log -1 --format='Deployed %h %s'"

if [ -n "$apk" ]; then
  scp -q "$apk" "$HOST:$APK_DIR/arivo.apk.tmp"
  ssh "$HOST" "chmod 644 $APK_DIR/arivo.apk.tmp && mv $APK_DIR/arivo.apk.tmp $APK_DIR/arivo.apk && ls -l $APK_DIR/arivo.apk"
fi

if [ -n "$web" ]; then
  # No --delete: pages still open (or cached by the service worker) may load older chunks.
  COPYFILE_DISABLE=1 tar -C "$web" -cf - . | ssh "$HOST" "tar -C $WEB_DIR -xf - --no-same-owner && chmod -R u=rwX,go=rX $WEB_DIR"
  ssh "$HOST" "grep -o 'entry-[0-9a-f]*' $WEB_DIR/index.html"
  curl -s -o /dev/null -w "https://arivo.evolueoo.com/app/ -> %{http_code}\n" https://arivo.evolueoo.com/app/
fi

curl -s -o /dev/null -w "https://arivo.evolueoo.com/ -> %{http_code}\n" https://arivo.evolueoo.com/
curl -sI https://arivo.evolueoo.com/arivo.apk | grep -iE "^(HTTP|content-type|content-length)" || true
