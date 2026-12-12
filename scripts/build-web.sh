#!/bin/sh
# Builds the web app (iPhone PWA, Expo web export) into dist/web, served under /app
# (public/ holds the HTML template, manifest, service worker and icons).
set -eu
cd "$(dirname "$0")/.."

ARIVO_WEB_BASE_URL=/app npx expo export --platform web --output-dir dist/web --clear
ls -la dist/web
