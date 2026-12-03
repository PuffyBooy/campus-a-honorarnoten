// Fehlerberichte (Sentry) für den Browser: null = aus. Beim Bauen des Pakets (scripts/world4you-paket.sh) wird diese
// Datei ersetzt, wenn in GitHub die Variable SENTRY_DSN_BROWSER gesetzt ist. Der DSN selbst steht nicht hier –
// der Browser schickt die Berichte an den eigenen Server (api/fehlerbericht), der sie weiterleitet.
export const FEHLERBERICHTE = null;
