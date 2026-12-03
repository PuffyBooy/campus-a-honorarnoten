// Fehlerberichte an Sentry: Fehler, Zeitmessung (Seitenaufbau und Anfragen an den Server) und wichtige Logs.
// Nur wenn eingeschaltet (fehlerberichte-konfig.js); dann wird die Bibliothek erst nach dem Start nachgeladen.
// Datenschutz: keine Bildschirmaufnahmen (Session Replay), keine Benutzerdaten, keine Cookies, keine Header oder
// Inhalte von Anfragen, keine Konsolenausgaben; E-Mail-Adressen und IBANs werden entfernt. Die Berichte gehen an
// den eigenen Server (api/fehlerbericht), nicht direkt an Sentry – Sentry sieht deine IP-Adresse also nicht.
import { FEHLERBERICHTE } from './fehlerberichte-konfig.js';

let sentry = null;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;

/** E-Mail-Adressen und IBANs aus einem Text entfernen */
export const sauber = (text) => String(text ?? '').replace(EMAIL, '[E-Mail]').replace(IBAN, '[IBAN]');

/** alle Texte in einem Objekt (Ereignis, Log …) bereinigen */
export function bereinigen(x, tiefe = 0) {
  if (typeof x === 'string') return sauber(x);
  if (!x || typeof x !== 'object' || tiefe > 12) return x;
  if (Array.isArray(x)) return x.map((v) => bereinigen(v, tiefe + 1));
  for (const k of Object.keys(x)) x[k] = bereinigen(x[k], tiefe + 1);
  return x;
}

/** Adresse ohne Nummern: #/redaktion/abc123 -> /redaktion/:id (für Namen von Seitenaufrufen) */
export const seitenName = (hash) => (`/${String(hash ?? '').replace(/^#\/?/, '').split('?')[0]}`)
  .split('/').map((t, i) => (i > 1 && t ? ':id' : t)).join('/').replace(/\/+$/, '') || '/';

function ereignisBereinigen(ev) {
  delete ev.user;
  if (ev.request) {
    delete ev.request.cookies;
    delete ev.request.headers;
    delete ev.request.data;
    delete ev.request.query_string;
    if (ev.request.url) ev.request.url = ev.request.url.split('#')[0];
  }
  return bereinigen(ev);
}

export async function fehlerberichteStarten() {
  if (!FEHLERBERICHTE || sentry) return;
  try {
    const S = await import('../../vendor/sentry.mjs');
    S.init({
      // Platzhalter: der eigene Server setzt beim Weiterleiten den richtigen DSN ein
      dsn: 'https://browser@fehlerberichte.invalid/1',
      tunnel: 'api/fehlerbericht',
      transportOptions: { headers: { 'X-Honorare': '1' } },
      release: FEHLERBERICHTE.release,
      environment: FEHLERBERICHTE.umgebung || 'production',
      tracesSampleRate: FEHLERBERICHTE.stichprobe ?? 1,
      // Zeitmessung von Browser und Server verbinden – nur bei Anfragen an den eigenen Server
      tracePropagationTargets: [/^api\//, new RegExp(`^${location.origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/api/`)],
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      integrations: (standard) => [
        ...standard.filter((i) => i.name !== 'Breadcrumbs'),
        S.breadcrumbsIntegration({ console: false }),
        S.browserTracingIntegration(),
      ],
      beforeSend: ereignisBereinigen,
      // Zeitmessung (Spans): Seitenaufrufe nach der Seite benennen, Texte bereinigen
      beforeSendSpan: (span) => {
        const op = span.attributes?.['sentry.op'];
        if (span.is_segment && ['pageload', 'navigation'].includes(op?.value ?? op)) span.name = seitenName(location.hash);
        return bereinigen(span);
      },
      beforeSendLog: (log) => bereinigen(log),
      beforeBreadcrumb: (b) => bereinigen(b),
    });
    sentry = S;
  } catch (e) {
    console.warn('Fehlerberichte konnten nicht gestartet werden', e);
  }
}

/** Abgefangener Fehler (z. B. beim Aufbau einer Seite) – Meldungen vom Server meldet der Server selbst */
export function fehlerMelden(e, wo = '') {
  if (!sentry || !e || e.vomServer || e.offline) return;
  sentry.captureException(e, { tags: wo ? { wo } : undefined });
}

/** Log-Eintrag (info, warn, error) */
export function logMelden(stufe, text, merkmale = {}) {
  sentry?.logger?.[stufe]?.(sauber(text), merkmale);
}
