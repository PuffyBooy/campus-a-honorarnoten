// Fehlerberichte (Sentry): Zeitmessung und Fehler vom Server, Weiterleitung der Browser-Berichte – ohne persönliche Daten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { phpServerStarten } from './php-server.mjs';
import { bereinigen, sauber, seitenName } from '../public/js/lib/fehlerberichte.js';
import { datenschutzHtml } from '../public/js/lib/rechtliches.js';

const SERVER_DSN = 'https://serverkey@o1.ingest.de.sentry.io/11';
const BROWSER_DSN = 'https://browserkey@o1.ingest.de.sentry.io/22';

/** gesammelte Umschläge (statt ins Netz schreibt der Server sie in eine Datei) */
async function umschlaege(datei, mindestens = 1) {
  for (let i = 0; i < 100; i++) {
    let text = '';
    try { text = readFileSync(datei, 'utf8'); } catch { /* noch nichts geschrieben */ }
    const zeilen = text.trim().split('\n').filter(Boolean);
    if (zeilen.length >= mindestens) {
      writeFileSync(datei, '');
      return zeilen.map((z) => {
        const { url, umschlag } = JSON.parse(z);
        const [kopf, ...rest] = umschlag.trim().split('\n').map((x) => JSON.parse(x));
        const eintraege = [];
        for (let j = 0; j < rest.length; j += 2) eintraege.push({ art: rest[j], inhalt: rest[j + 1] });
        return { url, kopf, eintraege, roh: umschlag };
      });
    }
    await new Promise((ok) => setTimeout(ok, 30));
  }
  throw new Error('keine Fehlerberichte angekommen');
}

test('Fehlerberichte: Zeitmessung mit Spur aus dem Browser, Weiterleitung bereinigt', async () => {
  const datei = join(mkdtempSync(join(tmpdir(), 'sentry-')), 'umschlaege.jsonl');
  const php = await phpServerStarten({ envZusatz: { SENTRY_DSN: SERVER_DSN, SENTRY_DSN_BROWSER: BROWSER_DSN, HONORARE_FEHLERBERICHTE_DATEI: datei } });
  try {
    // 1. Anfrage mit Spur aus dem Browser -> Transaktion am Server hängt daran
    const trace = 'a'.repeat(32);
    const res = await fetch(`${php.basis}/api/rechtliches`, {
      method: 'POST', headers: { 'X-Honorare': '1', 'sentry-trace': `${trace}-${'b'.repeat(16)}-1` }, body: '{}',
    });
    const r = await res.json();
    assert.equal(r.daten.fehlerberichte, true, 'Datenschutzerklärung erfährt, dass Sentry an ist');
    const [t] = await umschlaege(datei);
    assert.equal(t.url, 'https://o1.ingest.de.sentry.io/api/11/envelope/');
    assert.equal(t.kopf.dsn, SERVER_DSN);
    const tx = t.eintraege[0].inhalt;
    assert.equal(t.eintraege[0].art.type, 'transaction');
    assert.equal(tx.transaction, 'POST /api/rechtliches');
    assert.equal(tx.contexts.trace.trace_id, trace);
    assert.equal(tx.contexts.trace.parent_span_id, 'b'.repeat(16));
    assert.equal(tx.contexts.trace.status, 'ok');
    assert.ok(tx.spans.some((s) => s.op === 'function'), 'Phasen als Abschnitte');

    // 2. Bericht aus dem Browser: an das Browser-Projekt, ohne Benutzer, E-Mail und IBAN entfernt, Aufnahmen verworfen
    const ev = {
      event_id: 'c'.repeat(32), message: 'Fehler bei maria.muster@example.org, IBAN AT61 1904 3002 3457 3201',
      user: { ip_address: '{{auto}}', email: 'x@example.org' }, request: { url: 'https://app/#/x', headers: { Cookie: 'hn_sitzung=geheim' } },
    };
    const roh = [
      JSON.stringify({ event_id: ev.event_id, dsn: 'https://browser@fehlerberichte.invalid/1', trace: { trace_id: trace, public_key: 'browser', user_id: '7' } }),
      JSON.stringify({ type: 'event' }), JSON.stringify(ev),
      JSON.stringify({ type: 'replay_event' }), JSON.stringify({ x: 1 }),
    ].join('\n');
    const abgelehnt = await fetch(`${php.basis}/api/fehlerbericht`, { method: 'POST', body: roh });
    assert.equal(abgelehnt.status, 403, 'ohne eigenen Header (fremde Seite) abgelehnt');
    const ok = await fetch(`${php.basis}/api/fehlerbericht`, { method: 'POST', headers: { 'X-Honorare': '1', 'Content-Type': 'text/plain' }, body: roh });
    assert.equal(ok.status, 200);
    const [b] = await umschlaege(datei);
    assert.equal(b.url, 'https://o1.ingest.de.sentry.io/api/22/envelope/');
    assert.equal(b.kopf.dsn, BROWSER_DSN);
    assert.equal(b.kopf.trace.public_key, 'browserkey');
    assert.equal(b.kopf.trace.user_id, undefined);
    assert.deepEqual(b.eintraege.map((e) => e.art.type), ['event'], 'Bildschirmaufnahmen werden nicht weitergeleitet');
    const e = b.eintraege[0].inhalt;
    assert.equal(e.user, undefined);
    assert.equal(e.request.headers, undefined);
    assert.equal(e.message, 'Fehler bei [E-Mail], IBAN [IBAN]');
    assert.ok(!/hn_sitzung|example\.org/.test(b.roh));
  } finally {
    await php.stop();
  }
});

test('Fehlerberichte: ohne DSN bleibt alles aus', async () => {
  const datei = join(mkdtempSync(join(tmpdir(), 'sentry-')), 'umschlaege.jsonl');
  const php = await phpServerStarten({ envZusatz: { SENTRY_DSN: '', SENTRY_DSN_BROWSER: '', HONORARE_FEHLERBERICHTE_DATEI: datei } });
  try {
    const r = await (await fetch(`${php.basis}/api/rechtliches`, { method: 'POST', headers: { 'X-Honorare': '1' }, body: '{}' })).json();
    assert.equal(r.daten.fehlerberichte, false);
    const t = await fetch(`${php.basis}/api/fehlerbericht`, { method: 'POST', headers: { 'X-Honorare': '1' }, body: '{}\n' });
    assert.equal(t.status, 404);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(!existsSync(datei), 'nichts verschickt');
  } finally {
    await php.stop();
  }
});

test('Fehlerberichte im Browser: Texte bereinigen, Seitennamen ohne Nummern', () => {
  assert.equal(sauber('an a.b@c.at wegen DE89 3704 0044 0532 0130 00'), 'an [E-Mail] wegen [IBAN]');
  assert.deepEqual(bereinigen({ a: ['x@y.org', { b: 'AT611904300234573201' }], n: 3 }), { a: ['[E-Mail]', { b: '[IBAN]' }], n: 3 });
  assert.equal(seitenName('#/redaktion/abc123'), '/redaktion/:id');
  assert.equal(seitenName('#/leistungen'), '/leistungen');
  assert.equal(seitenName(''), '/');
});

test('Datenschutzerklärung nennt Sentry nur, wenn eingeschaltet', () => {
  const r = { betreiber: { name: 'Max', extern: false }, empfaenger: {}, datenschutzKontakt: 'd@example.org' };
  assert.ok(!/Sentry/.test(datenschutzHtml(r)));
  const d = datenschutzHtml({ ...r, fehlerberichte: true });
  assert.match(d, /Sentry \(Functional Software/);
  assert.match(d, /Auftragsverarbeiter\. Gespeichert wird in der EU/);
  assert.match(d, /Data Privacy Framework/);
});
