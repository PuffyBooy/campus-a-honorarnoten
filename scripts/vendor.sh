#!/usr/bin/env bash
# Baut die Fremdbibliotheken als einzelne ES-Module nach public/vendor/
# (kein externes CDN zur Laufzeit – besser für Datenschutz und funktioniert offline).
set -euo pipefail
JSZIP_VERSION=3.10.1
PDFLIB_VERSION=1.17.1
QRCODE_VERSION=2.0.4
SENTRY_VERSION=11.14.0
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
npm init -y >/dev/null
npm install --silent --no-audit --no-fund "jszip@$JSZIP_VERSION" "pdf-lib@$PDFLIB_VERSION" "qrcode-generator@$QRCODE_VERSION" "@sentry/browser@$SENTRY_VERSION" esbuild
mkdir -p "$ROOT/public/vendor"
echo "import JSZip from 'jszip'; export default JSZip;" > entry.js
npx esbuild entry.js --bundle --format=esm --minify --platform=browser --target=es2020 \
  --legal-comments=eof --outfile="$ROOT/public/vendor/jszip.mjs"
echo "export { PDFDocument, StandardFonts, rgb } from 'pdf-lib';" > pdf-entry.js
npx esbuild pdf-entry.js --bundle --format=esm --minify --platform=browser --target=es2020 \
  --legal-comments=eof --outfile="$ROOT/public/vendor/pdf-lib.mjs"
# QR-Code für die Zwei-Faktor-Anmeldung
{ echo "/*! qrcode-generator $QRCODE_VERSION | Copyright (c) 2009 Kazuhiko Arase | MIT License | http://www.d-project.com/ */"
  npx esbuild node_modules/qrcode-generator/dist/qrcode.mjs --minify --format=esm --target=es2020; } \
  > "$ROOT/public/vendor/qrcode-generator.mjs"
# Fehlerberichte (Sentry) – wird nur geladen, wenn sie eingeschaltet sind (public/js/lib/fehlerberichte.js)
echo "export { init, browserTracingIntegration, breadcrumbsIntegration, captureException, logger } from '@sentry/browser';" > sentry-entry.js
{ echo "/*! @sentry/browser $SENTRY_VERSION | Copyright (c) Functional Software, Inc. dba Sentry | MIT License | https://github.com/getsentry/sentry-javascript */"
  npx esbuild sentry-entry.js --bundle --format=esm --minify --platform=browser --target=es2020 --legal-comments=none; } \
  > "$ROOT/public/vendor/sentry.mjs"
cat > "$ROOT/public/vendor/VERSIONS.txt" <<TXT
jszip $JSZIP_VERSION (MIT)
pdf-lib $PDFLIB_VERSION (MIT)
qrcode-generator $QRCODE_VERSION (MIT)
@sentry/browser $SENTRY_VERSION (MIT)
Neu erzeugen: bash scripts/vendor.sh
TXT
ls -la "$ROOT/public/vendor"
