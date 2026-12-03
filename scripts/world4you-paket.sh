#!/usr/bin/env bash
# Baut das Paket zum Hochladen auf World4You (oder jeden anderen Webspace mit Apache und PHP 8.1+):
#   dist/world4you/                 Inhalt für den Hauptordner der Domain
#   dist/honorarnoten-world4you.zip dasselbe als ZIP
# Aufruf: scripts/world4you-paket.sh [version]
# Fehlerberichte (Sentry), optional aus der Umgebung (in GitHub: Settings → Secrets and variables → Actions → Variables):
#   SENTRY_DSN_SERVER, SENTRY_DSN_BROWSER, SENTRY_UMGEBUNG (Standard production), SENTRY_STICHPROBE (0–1, Standard 1)
set -euo pipefail
cd "$(dirname "$0")/.."
version="${1:-$(git rev-parse --short=8 HEAD 2>/dev/null || date +%Y%m%d)}"
ziel=dist/world4you
rm -rf "$ziel" dist/honorarnoten-world4you.zip
mkdir -p "$ziel"

# App (Browser-Teil)
cp -R public/. "$ziel/"
# Redigier-Zähler ist noch im Test: Kurzbefehl „＋1 redigiert“ nicht ins Handy-Menü der echten App
node -e 'const f = process.argv[1], fs = require("fs"); const m = JSON.parse(fs.readFileSync(f, "utf8")); delete m.shortcuts;
  fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");' "$ziel/manifest.webmanifest"
# Fehlerberichte für den Browser: ohne DSN bleibt die Datei, wie sie ist (aus)
if [ -n "${SENTRY_DSN_BROWSER:-}" ]; then
  node -e 'const [f, release, umgebung, stichprobe] = process.argv.slice(1);
    const k = { release, umgebung: umgebung || "production", stichprobe: stichprobe === "" ? 1 : Number(stichprobe) };
    require("fs").writeFileSync(f, "// beim Bauen des Pakets erzeugt (scripts/world4you-paket.sh)\nexport const FEHLERBERICHTE = " + JSON.stringify(k) + ";\n");' \
    "$ziel/js/lib/fehlerberichte-konfig.js" "$version" "${SENTRY_UMGEBUNG:-}" "${SENTRY_STICHPROBE:-}"
fi
scripts/cache-bust.sh "$ziel" "$version"

# Server-Teil (PHP) im geschützten Ordner app/
mkdir -p "$ziel/app/daten"
cp -R server/lib "$ziel/app/lib"
cp server/api.php server/einrichten.php server/cli.php deploy/world4you/aktualisieren.sh "$ziel/app/"
cp deploy/world4you/htaccess-gesperrt "$ziel/app/.htaccess"
cp deploy/world4you/htaccess-gesperrt "$ziel/app/daten/.htaccess"
cp deploy/world4you/htaccess "$ziel/.htaccess"
cp deploy/world4you/api.php deploy/world4you/einrichten.php deploy/world4you/LIESMICH.txt "$ziel/"
echo "$version" > "$ziel/app/version.txt"
# Fehlerberichte für den Server (immer schreiben, damit ein Update sie auch wieder ausschalten kann)
php -r 'echo "<?php\n// beim Bauen des Pakets erzeugt (scripts/world4you-paket.sh) – Einstellungen für die Fehlerberichte (Sentry)\nreturn " . var_export(array_filter([
    "sentry_dsn" => getenv("SENTRY_DSN_SERVER") ?: null, "sentry_dsn_browser" => getenv("SENTRY_DSN_BROWSER") ?: null,
    "sentry_umgebung" => getenv("SENTRY_UMGEBUNG") ?: null,
    "sentry_stichprobe" => getenv("SENTRY_STICHPROBE") !== false && getenv("SENTRY_STICHPROBE") !== "" ? (float) getenv("SENTRY_STICHPROBE") : null,
  ], fn ($v) => $v !== null), true) . ";\n";' > "$ziel/app/fehlerberichte-konfig.php"

(cd "$ziel" && zip -qr -X ../honorarnoten-world4you.zip .)
echo "Paket gebaut: $ziel (Version $version) und dist/honorarnoten-world4you.zip"
