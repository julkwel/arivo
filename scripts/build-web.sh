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

# Invoices in PDF: pdf.js draws their pages before Tesseract reads them (PDF_BASE in
# src/services/ocr.web.ts, named after the pdfjs-dist major version for the same reason).
PDF=dist/web/ocr/pdf6
mkdir -p "$PDF/wasm"
# ES modules renamed .js: every server sends that as JavaScript, which a module needs.
cp node_modules/pdfjs-dist/legacy/build/pdf.min.mjs "$PDF/pdf.min.js"
cp node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs "$PDF/pdf.worker.min.js"
cp node_modules/pdfjs-dist/LICENSE "$PDF/"
cp -R node_modules/pdfjs-dist/standard_fonts "$PDF/"
# Decoders of scanned pages (JBIG2, JPEG 2000) and colour profiles.
cp node_modules/pdfjs-dist/wasm/jbig2.wasm node_modules/pdfjs-dist/wasm/openjpeg.wasm node_modules/pdfjs-dist/wasm/qcms_bg.wasm node_modules/pdfjs-dist/wasm/LICENSE_* "$PDF/wasm/"
ls -la dist/web "$OCR" "$PDF"
