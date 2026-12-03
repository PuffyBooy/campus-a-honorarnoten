// Darstellung wählen: „auto“ (wie das Gerät), „hell“ oder „dunkel“. Siehe auch js/darstellung.js im <head>.
const KEY = 'campus-a-honorare:darstellung';
const KOPF_HELL = '#0f6b66';
const KOPF_DUNKEL = '#0b3f3c';

export function darstellung() {
  try {
    const w = localStorage.getItem(KEY);
    return w === 'hell' || w === 'dunkel' ? w : 'auto';
  } catch {
    return 'auto';
  }
}

const dunkelAktiv = () => {
  const w = darstellung();
  return w === 'dunkel' || (w === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
};

/** Farbe der Browser-Leiste (Handy) an die Kopfzeile anpassen */
function leisteAnpassen() {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dunkelAktiv() ? KOPF_DUNKEL : KOPF_HELL);
}

export function darstellungSetzen(wahl) {
  try {
    if (wahl === 'hell' || wahl === 'dunkel') localStorage.setItem(KEY, wahl);
    else localStorage.removeItem(KEY);
  } catch { /* Speicher gesperrt: gilt dann nur bis zum Neuladen */ }
  if (wahl === 'hell' || wahl === 'dunkel') document.documentElement.dataset.darstellung = wahl;
  else delete document.documentElement.dataset.darstellung;
  leisteAnpassen();
}

export function darstellungStarten() {
  leisteAnpassen();
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', leisteAnpassen);
}
