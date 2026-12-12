#!/bin/sh
# Builds the web app (iPhone PWA, Expo web export) into dist/web, served under /app
# (public/ holds the HTML template, manifest, service worker and icons).
set -eu
cd "$(dirname "$0")/.."

ARIVO_WEB_BASE_URL=/app npx expo export --platform web --output-dir dist/web --clear

# Invoice scanning runs Tesseract in the browser: its worker, WebAssembly engines (the
# browser picks one) and French model are served by the app itself, never by a CDN.
# The folder is named after the tesseract.js major version (BASE in src/services/ocr.web.ts):
# the service worker caches these files for good, so a new engine needs a new folder.
OCR=dist/web/ocr/v7
mkdir -p "$OCR"
cp node_modules/tesseract.js/dist/worker.min.js "$OCR/"
for core in tesseract-core-lstm tesseract-core-simd-lstm tesseract-core-relaxedsimd-lstm; do
  cp "node_modules/tesseract.js-core/$core.wasm.js" "$OCR/"
done
cp node_modules/@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz "$OCR/"
ls -la dist/web "$OCR"
