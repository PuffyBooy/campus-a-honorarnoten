// Tests für den Server (PHP, wie auf World4You): Rollen, Rechte, Abläufe und E-Mails über die echte HTTP-API
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createPublicKey, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { phpServerStarten, mailAbwarten } from './php-server.mjs';
import { CAMPUS_A_PROFIL, campusSeiten, campusHolen } from './campus-fixtures.mjs';

let php;
let basis;
const basis_url = () => basis;

before(async () => {
  php = await phpServerStarten({ campusHolen, envZusatz: { HONORARE_PUSH_TEST: '1' } });
  basis = php.basis;
});

after(async () => {
  await php.stop();
  assert.deepEqual(php.fehler, [], 'keine PHP-Fehler oder Warnungen');
});


/** kleiner Client mit eigenem Cookie – wie ein Browser */
function client() {
  let cookie = '';
  const aufruf = async (name, ...args) => {
    const res = await fetch(`${basis}/api/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', Cookie: cookie },
      body: JSON.stringify({ args }),
    });
    const neu = res.headers.get('set-cookie');
    if (neu) cookie = neu.split(';')[0];
    // Anzahl SQL-Abfragen laut Server-Timing (für Tests, dass nichts pro Eintrag einzeln abgefragt wird)
    sql.letzte = Number(res.headers.get('server-timing')?.match(/desc="(\d+) SQL/)?.[1] ?? NaN);
    const body = await res.json();
    return { status: res.status, ...body };
  };
  const sql = { letzte: NaN };
  /** erwartet Erfolg und liefert die Daten */
  const ok = async (name, ...args) => {
    const r = await aufruf(name, ...args);
    assert.equal(r.status, 200, `${name}: ${r.fehler}`);
    return r.daten;
  };
  return { aufruf, ok, sql };
}

/** Wartet, bis eine eingereihte Mail verschickt oder gescheitert ist (sie geht nach der Antwort hinaus) */
async function mailStatusAbwarten(c, id) {
  let st;
  for (let i = 0; i < 60; i++) {
    st = await c.ok('mailStatus', id);
    if (st.status !== 'unterwegs') return st;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return st;
}

async function anmeldenMitNeuemPasswort(c, email, startPw, neu = 'geheim12345') {
  await c.ok('anmelden', email, startPw);
  await c.ok('erstesPasswortSetzen', neu);
}

const AT_IBAN = 'AT611904300234573201';
const k = {};

test('erstes Admin-Konto und Startpasswort', async () => {
  const passwort = php.cli('admin', 'Admin@Example.org', 'Alex', 'Admin').match(/Startpasswort:\s+(\S+)/)[1];
  // Erinnerung zum Monatsende in den Tests aus – schon vor der ersten Anfrage, sonst geht sie in den letzten Tagen
  // des Monats gleich beim Anmelden hinaus und ist für den Monat vermerkt; eigener Test unten
  php.sql("insert into einstellungen (schluessel, wert) values ('erinnerung_tage', '0')");
  k.admin = client();
  const ich = await k.admin.ok('anmelden', 'admin@example.org', passwort);
  assert.equal(ich.muss_passwort_aendern, true);
  // mit Startpasswort ist nichts anderes erlaubt
  assert.equal((await k.admin.aufruf('nutzerListe')).status, 403);
  assert.match((await k.admin.aufruf('erstesPasswortSetzen', passwort)).fehler, /Startpasswort/);
  await k.admin.ok('erstesPasswortSetzen', 'admin-passwort-1');
  assert.equal((await k.admin.ok('aktuellerNutzer')).muss_passwort_aendern, false);
});

test('E-Mail-Versand einrichten (Admin): Passwort bleibt geheim, Test-E-Mail', async () => {
  const mail = {
    aktiv: true, host: '127.0.0.1', port: php.smtp.port, verschluesselung: 'keine', benutzer: 'office@example.org',
    passwort: 'smtp-geheim', absender: 'office@example.org', absender_name: 'campus a Office',
    antwort_an: 'kontakt@example.org', adresse: 'https://honorare.example.org',
  };
  assert.match((await k.admin.aufruf('mailEinstellungenSpeichern', { ...mail, antwort_an: 'kein-mail' })).fehler, /gültige E-Mail/);
  await k.admin.ok('mailEinstellungenSpeichern', mail);
  const e = await k.admin.ok('mailEinstellungen');
  assert.equal(e.passwort, undefined, 'Passwort wird nie ausgeliefert');
  assert.equal(e.passwort_gesetzt, true);
  assert.equal(e.adresse, 'https://honorare.example.org/');
  // leeres Passwortfeld = unverändert
  await k.admin.ok('mailEinstellungenSpeichern', { ...mail, passwort: '' });
  const test = await k.admin.ok('testMail');
  assert.equal(test.an, 'admin@example.org');
  const m = php.smtp.mails.find((x) => x.betreff === 'Test-E-Mail der Anerkennungsprämien');
  assert.ok(m, 'Test-E-Mail angekommen');
  assert.equal(m.an, 'admin@example.org');
  assert.deepEqual(php.smtp.anmeldungen.slice(-2), ['office@example.org', 'smtp-geheim'], 'Anmeldung mit gespeichertem Passwort');
  assert.match(m.von, /"campus a Office" <office@example\.org>/);
  assert.match(m.roh, /^Reply-To: <kontakt@example\.org>$/m, 'Antworten gehen an die zweite Adresse');
  assert.match(m.html, /Der E-Mail-Versand funktioniert/);
  assert.match(m.text, /Zur App: https:\/\/honorare\.example\.org\//);
  assert.equal((await k.admin.aufruf('mailEinstellungen')).status, 200);
});

test('Anmeldung: falsches Passwort und unbekannte E-Mail geben dieselbe Meldung', async () => {
  const c = client();
  const a = await c.aufruf('anmelden', 'admin@example.org', 'falsch');
  const b = await c.aufruf('anmelden', 'gibtsnicht@example.org', 'falsch');
  assert.equal(a.status, 401);
  assert.equal(a.fehler, b.fehler);
});

test('Zugang anfragen und freischalten', async () => {
  const gast = client();
  assert.equal((await gast.aufruf('nutzerListe')).status, 401);
  // ohne Bestätigung von Datenschutzerklärung und Hinweis keine Anfrage
  assert.match((await gast.aufruf('zugangAnfragen', { vorname: 'Anna', nachname: 'Autorin', email: 'anna@example.org' })).fehler, /Datenschutzerklärung/);
  await gast.ok('zugangAnfragen', { vorname: 'Anna', nachname: 'Autorin', email: 'anna@example.org', nachricht: 'Hallo', zustimmung: true });
  await gast.ok('zugangAnfragen', { vorname: 'Bert', nachname: 'Beispiel', email: 'bert@example.org', zustimmung: true });
  // existierendes Konto: gleiche Antwort, aber keine Anfrage
  await gast.ok('zugangAnfragen', { vorname: 'X', nachname: 'Y', email: 'admin@example.org', zustimmung: true });

  const anfragen = await k.admin.ok('anfragen');
  assert.deepEqual(anfragen.map((a) => a.email).sort(), ['anna@example.org', 'bert@example.org']);
  assert.ok(anfragen.every((a) => a.zustimmung_am), 'Zeitpunkt der Bestätigung wird gespeichert');
  assert.equal(await k.admin.ok('offeneAnfragenAnzahl'), 2);

  const zugang = {};
  for (const a of anfragen) zugang[a.email] = await k.admin.ok('anfrageFreischalten', a.id, ['autor']);
  assert.equal(zugang['anna@example.org'].mail, true, 'Zugangsdaten gehen per E-Mail hinaus');
  k.zugang = zugang;
  assert.match((await k.admin.aufruf('anfrageFreischalten', anfragen[0].id, ['autor'])).fehler, /bereits bearbeitet/);

  k.anna = client();
  await anmeldenMitNeuemPasswort(k.anna, 'anna@example.org', zugang['anna@example.org'].passwort);
  k.bert = client();
  await anmeldenMitNeuemPasswort(k.bert, 'bert@example.org', zugang['bert@example.org'].passwort);
  await k.bert.ok('profilSpeichern', {
    vorname: 'Bert', nachname: 'Beispiel', email: 'bert@example.org', strasse: 'Weg 2', plz_ort: '8010 Graz',
    kontoinhaber: 'Bert Beispiel', iban: 'DE89370400440532013000', campus_a_profil: `https://campus-a.at/profil/${CAMPUS_A_PROFIL}`,
  });

  // Redaktion und Buchhaltung direkt anlegen
  const r = await k.admin.ok('nutzerAnlegen', { vorname: 'Rita', nachname: 'Redaktion', email: 'rita@example.org', rollen: ['redaktion'] });
  const b = await k.admin.ok('nutzerAnlegen', { vorname: 'Bernd', nachname: 'Kasse', email: 'kasse@example.org', rollen: ['buchhaltung'] });
  k.rita = client();
  await anmeldenMitNeuemPasswort(k.rita, r.email, r.passwort);
  k.kasse = client();
  await anmeldenMitNeuemPasswort(k.kasse, b.email, b.passwort);
});

test('Autor:in: Profil, Leistungen, Monatsabrechnung', async () => {
  const a = k.anna;
  assert.match((await a.aufruf('profilSpeichern', { vorname: 'Anna', nachname: 'Autorin', email: 'anna@example.org', iban: 'AT00 0000 0000 0000 0000' })).fehler, /IBAN|Prüfziffer/);
  // Konto einrichten ist Pflicht: ohne Adresse, Bankverbindung und Profil-Link geht nichts
  const leistung = { kategorie: 'kolumne', titel: 'X', veroeffentlichung: '2026-09-01', betrag: 15 };
  const gesperrt = await a.aufruf('leistungSpeichern', leistung);
  assert.equal(gesperrt.status, 403);
  assert.match(gesperrt.fehler, /Konto einrichten/);
  const profil = {
    vorname: 'Anna', nachname: 'Müller', email: 'anna@example.org', strasse: 'Hauptstraße 1', plz_ort: '1010 Wien',
    kontoinhaber: 'Anna Müller', iban: 'at61 1904 3002 3457 3201', bic: 'bkauatww',
  };
  await a.ok('profilSpeichern', profil);
  assert.match((await a.aufruf('meineLeistungen')).fehler, /Profil-Link/, 'ohne Profil-Link noch gesperrt');
  assert.match((await a.aufruf('profilSpeichern', { ...profil, campus_profil: 'https://campus-a.at/profil/ae1054937a1ae033e117' })).fehler,
    /Profil auf campus-a-college\.at/, 'Link der falschen Seite');
  await a.ok('profilSpeichern', { ...profil, campus_profil: 'https://www.campus-a-college.at/profil/ae1054937a1ae033e117' });
  assert.equal((await a.ok('aktuellerNutzer')).profil.iban, AT_IBAN);
  assert.deepEqual(await a.ok('meineLeistungen'), []);

  assert.match((await a.aufruf('leistungSpeichern', { kategorie: 'ausserordentlich', art: 'Interview', titel: 'X', veroeffentlichung: '2026-09-01', betrag: 10 })).fehler, /vereinbart/);
  assert.match((await a.aufruf('leistungSpeichern', { kategorie: 'ausserordentlich', art: ' ', titel: 'X', veroeffentlichung: '2026-09-01', betrag: 10, vereinbart_mit: 'Rita' })).fehler, /Art der Anerkennungsprämie/);
  assert.match((await a.aufruf('leistungSpeichern', { kategorie: 'kolumne', kolumnenart: 'Schule', titel: 'X', veroeffentlichung: '2026-09-01', betrag: 10.005 })).fehler, /Betrag/);
  await a.ok('leistungSpeichern', { kategorie: 'kolumne', kolumnenart: 'Schule', titel: 'Kolumne 1', veroeffentlichung: '2026-09-01', betrag: 15 });
  await a.ok('leistungSpeichern', { kategorie: 'ausserordentlich', art: 'Interview', titel: 'Interview', veroeffentlichung: '2026-09-05', betrag: 60.5, vereinbart_mit: 'Rita' });
  const liste = await a.ok('meineLeistungen');
  assert.equal(liste.length, 2);
  assert.equal(liste[1].betrag, 60.5);

  // Bert kann Annas Leistung weder ändern noch löschen
  assert.equal((await k.bert.aufruf('leistungLoeschen', liste[0].id)).status, 404);

  const jahr = new Date().getFullYear();
  assert.equal((await a.ok('naechsteNummer')).nummer, `MUELLER-AN-${jahr}-01`);
  const note = await a.ok('abrechnungAbschicken', liste.map((p) => p.id));
  assert.equal(note.nummer, `MUELLER-AN-${jahr}-01`);
  assert.equal(note.betrag, 75.5);
  assert.equal(note.zahlung.iban, AT_IBAN);
  assert.equal((await a.ok('meineLeistungen')).length, 0);
  assert.equal((await a.ok('naechsteNummer')).nummer, `MUELLER-AN-${jahr}-02`);

  // eigene Nummer festlegen (schon vor der App bis Nr. 6 geschrieben) → weiter mit 7; kleiner als in der App geht nicht
  assert.equal((await a.ok('nummerFestlegen', 6)).nummer, `MUELLER-AN-${jahr}-07`);
  assert.equal((await a.ok('naechsteNummer')).nummer, `MUELLER-AN-${jahr}-07`);
  assert.equal((await a.aufruf('nummerFestlegen', 0)).status, 400);
  assert.equal((await a.aufruf('nummerFestlegen', 'x')).status, 400);
  assert.equal((await a.ok('nummerFestlegen', 1)).nummer, `MUELLER-AN-${jahr}-02`);
  k.note = note;
});

test('Sichtbarkeit: fremde Noten und Rollen', async () => {
  assert.equal((await k.bert.aufruf('note', k.note.id)).status, 403);
  assert.equal((await k.bert.aufruf('alleNoten')).status, 403);
  assert.equal((await k.anna.aufruf('annehmen', k.note.id)).status, 403);
  assert.equal((await k.kasse.aufruf('note', k.note.id)).status, 403, 'Buchhaltung sieht eingereichte Noten nicht');
  assert.equal((await k.kasse.ok('offeneZahlungen')).length, 0);
});

test('Redaktion sieht keine IBAN und keine Adresse', async () => {
  const alle = await k.rita.ok('alleNoten');
  assert.equal(alle.length, 1);
  const text = JSON.stringify([alle, await k.rita.ok('note', k.note.id)]);
  assert.ok(!text.includes(AT_IBAN) && !text.includes('Hauptstraße') && !text.includes('BKAUATWW'));
  assert.equal(alle[0].zahlung, undefined);
});

test('Redaktion: ablehnen, korrigieren, kommentieren, annehmen', async () => {
  const r = k.rita;
  assert.match((await r.aufruf('ablehnen', k.note.id, '  ')).fehler, /Begründung/);
  const pos = k.note.positionen.find((p) => p.titel === 'Interview');
  assert.match((await r.aufruf('betragKorrigieren', k.note.id, pos.id, 50, '')).fehler, /Vermerk/);
  await r.ok('betragKorrigieren', k.note.id, pos.id, 50, 'Laut Vereinbarung');
  await r.ok('kommentieren', k.note.id, 'Passt');
  await r.ok('annehmen', k.note.id);
  assert.match((await r.aufruf('annehmen', k.note.id)).fehler, /nicht angenommen/);
  const verlauf = await r.ok('verlaufVon', k.note.id);
  assert.deepEqual(verlauf.map((v) => v.aktion).sort(), ['angenommen', 'betrag_korrigiert', 'eingereicht', 'kommentar']);
  assert.equal(verlauf.find((v) => v.aktion === 'angenommen').akteur_name, 'Rita Redaktion');
  // Autor:in sieht keine internen Kommentare und keinen Verlauf
  assert.equal((await k.anna.aufruf('kommentare', k.note.id)).status, 403);
  assert.equal((await k.anna.aufruf('verlaufVon', k.note.id)).status, 403);
  const meine = await k.anna.ok('meineNoten');
  assert.equal(meine[0].betrag, 65);
  assert.equal(meine[0].positionen.find((p) => p.titel === 'Interview').betrag_vermerk, 'Laut Vereinbarung');
});

test('Buchhaltung: bezahlen', async () => {
  const b = k.kasse;
  const offen = await b.ok('offeneZahlungen');
  assert.equal(offen.length, 1);
  assert.equal(offen[0].zahlung.iban, AT_IBAN, 'Buchhaltung sieht IBAN angenommener Noten');
  assert.equal((await k.rita.aufruf('alsBezahltMarkieren', k.note.id, '2026-01-01')).status, 403);
  assert.match((await b.aufruf('alsBezahltMarkieren', k.note.id, '2999-01-01')).fehler, /Zahlungsdatum/);
  const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
  const bezahlt = await b.ok('alsBezahltMarkieren', k.note.id, heute);
  assert.equal(bezahlt.status, 'bezahlt');
  assert.equal((await b.ok('bezahlteNoten', heute.slice(0, 7))).length, 1);
  assert.match((await k.rita.aufruf('betragKorrigieren', k.note.id, k.note.positionen[0].id, 20, 'x')).fehler, /Bezahlte/);
  // Zahlungsavis: als PDF im Anhang der Bezahlt-Mail und zum Herunterladen
  const mail = await mailAbwarten(php.smtp, (m) => m.betreff === `Prämienabrechnung ${k.note.nummer} bezahlt`);
  assert.match(mail.roh, /Content-Disposition: attachment; filename="Zahlungsavis_[\w-]+\.pdf"/);
  const avis = await b.ok('zahlungsavis', k.note.id);
  const pdf = Buffer.from(avis.inhalt, 'base64').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  assert.ok(pdf.includes('Zahlungsavis') && pdf.includes(k.note.nummer));
  assert.equal((await k.rita.aufruf('zahlungsavis', k.note.id)).status, 403);
  assert.ok(php.sql("select anhaenge from mails where betreff like '%bezahlt' and gesendet_am is not null").zeilen.every((z) => z.anhaenge === null),
    'Anhang wird nach dem Versand nicht aufgehoben');
});

test('Abgelehnte Note überarbeiten', async () => {
  await k.bert.ok('profilSpeichern', {
    vorname: 'Bert', nachname: 'Beispiel', email: 'bert@example.org', strasse: 'Weg 2', plz_ort: '8010 Graz',
    kontoinhaber: 'Bert Beispiel', iban: 'DE89370400440532013000', campus_a_profil: `https://campus-a.at/profil/${CAMPUS_A_PROFIL}`,
  });
  await k.bert.ok('leistungSpeichern', { kategorie: 'text', titel: 'Graz', veroeffentlichung: '2026-09-02', betrag: 15 });
  const note = await k.bert.ok('abrechnungAbschicken', (await k.bert.ok('meineLeistungen')).map((p) => p.id));
  assert.equal((await k.bert.ok('meineLeistungen')).length, 0);
  await k.rita.ok('ablehnen', note.id, 'Nicht erschienen');
  const abgelehnt = (await k.bert.ok('meineNoten'))[0];
  assert.equal(abgelehnt.ablehnungsgrund, 'Nicht erschienen');
  assert.ok(abgelehnt.zurueckgeholt_am, 'Ablehnen gibt die Leistungen sofort zurück');
  // die Leistungen sind sofort wieder bei Bert, mit Hinweis auf Note und Begründung
  const zurueck = await k.bert.ok('meineLeistungen');
  assert.deepEqual(zurueck.map((p) => [p.titel, p.betrag, p.zurueck_nummer, p.zurueck_grund]), [['Graz', 15, note.nummer, 'Nicht erschienen']]);
  assert.match((await k.bert.aufruf('leistungenZurueckholen', note.id)).fehler, /bereits/);
  assert.match((await k.rita.aufruf('annehmen', note.id)).fehler, /überarbeitet/);
  assert.ok((await k.rita.ok('verlaufVon', note.id)).some((v) => v.aktion === 'zurueckgeholt' && v.akteur_name === 'Rita Redaktion'));
  // überarbeiten und als neue Prämienabrechnung abschicken
  await k.bert.ok('leistungSpeichern', { ...zurueck[0], titel: 'Graz (korrigiert)' });
  const neu = await k.bert.ok('abrechnungAbschicken', [zurueck[0].id]);
  assert.notEqual(neu.nummer, note.nummer);
  assert.equal(neu.positionen[0].titel, 'Graz (korrigiert)');
});

test('Abgeschickte Note zurückziehen, solange sie nicht angenommen ist', async () => {
  await k.bert.ok('leistungSpeichern', { kategorie: 'text', titel: 'Leoben', veroeffentlichung: '2026-09-05', betrag: 15 });
  const ids = (await k.bert.ok('meineLeistungen')).map((p) => p.id);
  const note = await k.bert.ok('abrechnungAbschicken', ids);
  assert.equal((await k.rita.aufruf('abrechnungZurueckziehen', note.id)).status, 403);
  await k.bert.ok('abrechnungZurueckziehen', note.id);
  assert.ok(!(await k.bert.ok('meineNoten')).some((n) => n.id === note.id), 'die Abrechnung ist weg');
  assert.equal((await k.rita.aufruf('note', note.id)).status, 404);
  const zurueck = await k.bert.ok('meineLeistungen');
  assert.deepEqual(zurueck.map((p) => [p.titel, p.zurueck_nummer, p.zurueck_grund]), [['Leoben', note.nummer, '']]);
  assert.ok((await k.admin.ok('loeschprotokoll')).some((l) => l.nummer === note.nummer && /zurückgezogen/.test(l.geloescht_von)));
  // neu einreichen: die Nummer wird wieder verwendet, weil es die letzte war
  const neu = await k.bert.ok('abrechnungAbschicken', zurueck.map((p) => p.id));
  assert.equal(neu.nummer, note.nummer);
  await k.rita.ok('annehmen', neu.id);
  assert.match((await k.bert.aufruf('abrechnungZurueckziehen', neu.id)).fehler, /schon geprüft/);
});

test('Redaktion: Haken „geprüft“ pro Leistung', async () => {
  await k.bert.ok('leistungSpeichern', { kategorie: 'text', titel: 'Bruck', veroeffentlichung: '2026-09-06', betrag: 15 });
  const note = await k.bert.ok('abrechnungAbschicken', (await k.bert.ok('meineLeistungen')).map((p) => p.id));
  const pid = note.positionen[0].id;
  assert.equal(note.positionen[0].geprueft_am, null);
  assert.equal((await k.bert.aufruf('positionPruefen', note.id, pid, true)).status, 403);
  await k.rita.ok('positionPruefen', note.id, pid, true);
  await k.rita.ok('positionPruefen', note.id, pid, true); // zweimal geht auch (MySQL meldet dann 0 geänderte Zeilen)
  let p = (await k.rita.ok('note', note.id)).positionen[0];
  assert.equal(p.geprueft_von, 'Rita Redaktion');
  assert.ok(p.geprueft_am);
  await k.rita.ok('positionPruefen', note.id, pid, false);
  p = (await k.rita.ok('note', note.id)).positionen[0];
  assert.deepEqual([p.geprueft_von, p.geprueft_am], [null, null]);
  assert.equal((await k.rita.aufruf('positionPruefen', note.id, 'gibt-es-nicht', true)).status, 404);
  await k.rita.ok('annehmen', note.id);
});

test('Admin: Rollen, letzter Admin, Deaktivieren beendet Sitzungen', async () => {
  const ich = await k.admin.ok('aktuellerNutzer');
  assert.match((await k.admin.aufruf('rollenSetzen', ich.id, ['autor'])).fehler, /Admin-Konto/);
  assert.match((await k.admin.aufruf('nutzerAktivSetzen', ich.id, false)).fehler, /eigenes Konto/);
  const bert = (await k.admin.ok('nutzerListe')).find((n) => n.email === 'bert@example.org');
  assert.equal(bert.passwort, undefined, 'Passwort-Hash wird nie ausgeliefert');
  await k.admin.ok('nutzerAktivSetzen', bert.id, false);
  assert.equal((await k.bert.aufruf('meineNoten')).status, 401);
  assert.equal((await client().aufruf('anmelden', 'bert@example.org', 'geheim12345')).status, 403);
  await k.admin.ok('nutzerAktivSetzen', bert.id, true);
});

test('Zahlungskonto (SEPA): nur Admin speichert, Buchhaltung liest, sonst niemand', async () => {
  assert.deepEqual(await k.kasse.ok('zahlungskonto'), { name: '', iban: '', bic: '' });
  assert.equal((await k.rita.aufruf('zahlungskonto')).status, 403);
  assert.equal((await k.kasse.aufruf('zahlungskontoSpeichern', { name: 'x', iban: 'AT022050302101023600' })).status, 403);
  assert.match((await k.admin.aufruf('zahlungskontoSpeichern', { name: 'Firma', iban: 'AT00 1234' })).fehler, /IBAN/);
  assert.match((await k.admin.aufruf('zahlungskontoSpeichern', { iban: 'AT022050302101023600' })).fehler, /Namen/);
  const konto = await k.admin.ok('zahlungskontoSpeichern', { name: ' campus a Medien GmbH ', iban: 'at02 2050 3021 0102 3600', bic: 'spihat22xxx' });
  assert.deepEqual(konto, { name: 'campus a Medien GmbH', iban: 'AT022050302101023600', bic: 'SPIHAT22XXX' });
  assert.deepEqual(await k.kasse.ok('zahlungskonto'), konto);
  assert.equal((await k.rita.ok('einstellungen')).zahlungskonto, undefined, 'nicht in den allgemeinen Einstellungen');
});

test('Buchhaltung: PDF an sich selbst mailen (als Anhang)', async () => {
  const pdf = Buffer.from('%PDF-1.7\nTest\n%%EOF').toString('base64');
  assert.equal((await k.rita.aufruf('pdfMailen', 'a.pdf', pdf)).status, 403);
  assert.match((await k.kasse.aufruf('pdfMailen', '../a.pdf', pdf)).fehler, /Dateiname/);
  assert.match((await k.kasse.aufruf('pdfMailen', 'a.pdf', Buffer.from('<html>').toString('base64'))).fehler, /kein PDF/);
  assert.deepEqual(await k.kasse.ok('pdfMailen', 'Praemienabrechnungen_2026_KW43.pdf', pdf, 'Prämienabrechnungen KW 43'), { an: 'kasse@example.org' });
  const m = await mailAbwarten(php.smtp, (x) => x.an === 'kasse@example.org' && x.betreff === 'Prämienabrechnungen KW 43');
  assert.match(m.roh, /Content-Type: multipart\/mixed/);
  assert.match(m.roh, /Content-Disposition: attachment; filename="Praemienabrechnungen_2026_KW43\.pdf"/);
  assert.ok(m.roh.replace(/\r\n/g, '').includes(pdf), 'PDF unverändert im Anhang');
  assert.match(m.text, /im Anhang/);
});

test('Link in der Zugangs-Mail meldet direkt an (einmal, danach eigenes Passwort)', async () => {
  const vorher = php.smtp.mails.length;
  // persönliche Nachricht des Admins steht in der Zugangs-Mail (Standard-Nachricht lässt sich speichern)
  assert.match((await k.admin.aufruf('nutzerAnlegen', { vorname: 'Lina', nachname: 'Link', email: 'lina@example.org', rollen: ['autor'],
    nachricht: 'x'.repeat(2001) })).fehler, /zu lang/);
  assert.equal(await k.admin.ok('begruessungSpeichern', '  Willkommen im Team!\nBei Fragen: einfach melden.  '), 'Willkommen im Team!\nBei Fragen: einfach melden.');
  assert.equal((await k.admin.ok('einstellungen')).begruessung, 'Willkommen im Team!\nBei Fragen: einfach melden.');
  assert.equal((await k.rita.aufruf('begruessungSpeichern', 'x')).status, 403);
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Lina', nachname: 'Link', email: 'lina@example.org', rollen: ['autor'],
    nachricht: 'Schön, dass du dabei bist, Lina!\nAlex' });
  assert.equal(z.nachricht, 'Schön, dass du dabei bist, Lina!\nAlex');
  assert.match(z.link, /#\/link\/[\w-]{20,}$/);
  // die Antwort wartet nicht auf den Mailserver – die Mail geht gleich danach hinaus, die Seite fragt das Ergebnis ab
  assert.equal(z.mail, true);
  assert.ok(z.mail_id);
  assert.equal(z.mail_fehler, undefined);
  assert.equal((await mailStatusAbwarten(k.admin, z.mail_id)).status, 'gesendet');
  const mail = php.smtp.mails.slice(vorher).find((m) => m.an === 'lina@example.org' && m.betreff.startsWith('Dein Zugang'));
  assert.ok(mail, 'Zugangs-Mail verschickt');
  assert.equal((await k.rita.aufruf('mailStatus', z.mail_id)).status, 403, 'nur für Admins');
  assert.ok(mail.html.includes(z.link.replace(/&/g, '&amp;')), 'der Knopf führt zum Anmeldelink');
  assert.ok(mail.html.includes('Nachricht von Alex Admin:') && mail.html.includes('Schön, dass du dabei bist, Lina!<br />'), 'Nachricht in der Mail (HTML)');
  assert.ok(mail.text.includes('Schön, dass du dabei bist, Lina!'), 'Nachricht in der Mail (Text)');
  await k.admin.ok('begruessungSpeichern', '');
  const token = z.link.split('#/link/')[1];
  const lina = client();
  const n = await lina.ok('linkAnmelden', token);
  assert.equal(n.email, 'lina@example.org');
  assert.equal(n.muss_passwort_aendern, true, 'danach eigenes Passwort festlegen');
  assert.equal((await lina.ok('aktuellerNutzer')).email, 'lina@example.org');
  // neues Konto: Tour noch nicht gesehen – nach dem Ende vermerkt
  assert.equal((await lina.ok('aktuellerNutzer')).tutorial_gesehen, null);
  assert.equal((await lina.aufruf('tutorialGesehen')).status, 403, 'erst nach dem eigenen Passwort');
  assert.equal((await k.anna.ok('aktuellerNutzer')).tutorial_gesehen, null);
  await k.anna.ok('tutorialGesehen');
  assert.ok((await k.anna.ok('aktuellerNutzer')).tutorial_gesehen, 'Tour als gesehen vermerkt');
  assert.match((await client().aufruf('linkAnmelden', token)).fehler, /schon verwendet/);
  assert.equal((await client().aufruf('linkAnmelden', 'falsch')).status, 404);
  // neues Startpasswort: neuer Link, der alte gilt nicht mehr
  const z2 = await k.admin.ok('passwortZuruecksetzen', n.id);
  const z3 = await k.admin.ok('passwortZuruecksetzen', n.id);
  assert.equal((await client().aufruf('linkAnmelden', z2.link.split('#/link/')[1])).status, 410);
  // abgelaufen
  php.sql("update links set gueltig_bis = '2020-01-01T00:00:00.000Z' where nutzer_id = ?", [n.id]);
  assert.match((await client().aufruf('linkAnmelden', z3.link.split('#/link/')[1])).fehler, /abgelaufen/);
  await k.admin.ok('nutzerLoeschen', n.id);
});

/** TOTP-Code wie die Authenticator-App (RFC 6238) */
function totp(geheimnis, schritt = Math.floor(Date.now() / 30000)) {
  const bits = geheimnis.split('').map((z) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(z).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const zaehler = Buffer.alloc(8);
  zaehler.writeBigUInt64BE(BigInt(schritt));
  const h = createHmac('sha1', key).update(zaehler).digest();
  const o = h[19] & 0x0f;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}

test('Passwort vergessen: neutrale Antwort, Link per E-Mail (einmal, 1 Stunde), danach angemeldet', async () => {
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Vera', nachname: 'Vergessen', email: 'vera@example.org', rollen: ['autor'] });
  const vor = php.smtp.mails.length;
  assert.equal(await client().ok('passwortVergessen', 'niemand@example.org'), true, 'gleiche Antwort für unbekannte Adressen');
  assert.equal(await client().ok('passwortVergessen', 'VERA@example.org '), true);
  const mail = await mailAbwarten(php.smtp, (m) => m.an === 'vera@example.org' && m.betreff === 'Neues Passwort für die Anerkennungsprämien');
  assert.ok(mail, 'gleich nach der Antwort verschickt');
  assert.ok(!php.smtp.mails.slice(vor).some((m) => m.an === 'niemand@example.org'));
  const token = mail.html.match(/#\/passwort\/([\w-]+)/)[1];
  assert.equal((await client().aufruf('linkAnmelden', token)).status, 404, 'ist kein Anmeldelink');
  assert.match((await client().aufruf('passwortNeuSetzen', token, 'kurz')).fehler, /8 Zeichen/);
  const vera = client();
  assert.deepEqual(await vera.ok('passwortNeuSetzen', token, 'neues-passwort-1'), { angemeldet: true });
  const ich = await vera.ok('aktuellerNutzer');
  assert.equal(ich.email, 'vera@example.org');
  assert.equal(ich.muss_passwort_aendern, false);
  assert.match((await client().aufruf('passwortNeuSetzen', token, 'noch-eins-123')).fehler, /schon verwendet/);
  await client().ok('anmelden', 'vera@example.org', 'neues-passwort-1');
  assert.equal((await client().aufruf('linkAnmelden', z.link.split('#/link/')[1])).status, 410, 'Anmeldelink aus der Zugangs-Mail gilt nicht mehr');
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'vera@example.org' && m.betreff === 'Dein Passwort wurde geändert'));
  // ein neuer Link macht den alten ungültig; abgelaufen gilt er auch nicht
  await client().ok('passwortVergessen', 'vera@example.org');
  await client().ok('passwortVergessen', 'vera@example.org');
  // die Mails gehen nach der Antwort hinaus – auf beide warten
  for (let i = 0; i < 60 && php.smtp.mails.filter((m) => m.an === 'vera@example.org' && m.betreff.startsWith('Neues Passwort')).length < 3; i++) {
    await new Promise((ok) => setTimeout(ok, 50));
  }
  const links = php.smtp.mails.filter((m) => m.an === 'vera@example.org' && m.betreff.startsWith('Neues Passwort')).map((m) => m.html.match(/#\/passwort\/([\w-]+)/)[1]);
  assert.equal(links.length, 3);
  assert.equal((await client().aufruf('passwortNeuSetzen', links[1], 'neues-passwort-2')).status, 410);
  php.sql("update links set gueltig_bis = '2020-01-01T00:00:00.000Z' where nutzer_id = ?", [ich.id]);
  assert.match((await client().aufruf('passwortNeuSetzen', links[2], 'neues-passwort-2')).fehler, /abgelaufen/);
  await k.admin.ok('nutzerLoeschen', ich.id);
});

test('Zwei-Faktor: einrichten, Anmelden mit Code, kein Wiederverwenden, Ersatz-Codes, ausschalten, Admin setzt zurück', async () => {
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Zora', nachname: 'Zwei', email: 'zora@example.org', rollen: ['redaktion'] });
  const zora = client();
  await anmeldenMitNeuemPasswort(zora, 'zora@example.org', z.passwort, 'zora-geheim-1');
  const anderesGeraet = client();
  await anderesGeraet.ok('anmelden', 'zora@example.org', 'zora-geheim-1');
  const { geheimnis, uri } = await zora.ok('zweiFaktorStarten');
  assert.match(geheimnis, /^[A-Z2-7]{32}$/);
  assert.ok(uri.startsWith('otpauth://totp/') && uri.includes(`secret=${geheimnis}`));
  assert.equal((await zora.ok('aktuellerNutzer')).zwei_faktor, false, 'erst nach dem Bestätigen aktiv');
  assert.match((await zora.aufruf('zweiFaktorEinschalten', '000000')).fehler, /Code stimmt nicht/);
  const schritt = Math.floor(Date.now() / 30000);
  const { ersatzcodes } = await zora.ok('zweiFaktorEinschalten', totp(geheimnis, schritt));
  assert.equal(ersatzcodes.length, 8);
  assert.equal((await zora.ok('aktuellerNutzer')).zwei_faktor, true, 'eigene Sitzung bleibt');
  assert.equal((await anderesGeraet.aufruf('aktuellerNutzer')).daten, null, 'andere Geräte abgemeldet');
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'zora@example.org' && m.betreff === 'Zwei-Faktor-Anmeldung eingeschaltet'));
  const dump = JSON.stringify(await k.admin.ok('nutzerListe')) + await k.admin.ok('exportieren');
  assert.ok(!dump.includes(geheimnis), 'Geheimnis nie in Listen oder im Export');

  // Passwort allein reicht nicht mehr
  const c = client();
  assert.deepEqual(await c.ok('anmelden', 'zora@example.org', 'zora-geheim-1'), { code_noetig: true });
  assert.equal((await c.aufruf('aktuellerNutzer')).daten, null);
  assert.equal((await c.aufruf('anmelden', 'zora@example.org', 'zora-geheim-1', '123456')).status, 401);
  assert.equal((await c.aufruf('anmelden', 'zora@example.org', 'falsch', totp(geheimnis, schritt + 1))).status, 401);
  assert.equal((await c.aufruf('anmelden', 'zora@example.org', 'zora-geheim-1', totp(geheimnis, schritt))).status, 401, 'Code vom Einschalten nicht nochmal');
  await c.ok('anmelden', 'zora@example.org', 'zora-geheim-1', totp(geheimnis, schritt + 1));
  assert.equal((await c.ok('aktuellerNutzer')).email, 'zora@example.org');
  assert.equal((await client().aufruf('anmelden', 'zora@example.org', 'zora-geheim-1', totp(geheimnis, schritt + 1))).status, 401, 'jeder Code nur einmal');
  php.sql('delete from versuche'); // Bremse für Anmeldeversuche (10 in 15 Minuten) gilt auch hier
  // Ersatz-Code: einmal
  await client().ok('anmelden', 'zora@example.org', 'zora-geheim-1', ` ${ersatzcodes[0].toUpperCase()} `);
  assert.equal((await client().aufruf('anmelden', 'zora@example.org', 'zora-geheim-1', ersatzcodes[0])).status, 401);
  assert.ok((await k.admin.ok('protokoll', { suche: 'Ersatz-Code' })).eintraege.length);
  // Anmeldelink und Passwort-vergessen umgehen Zwei-Faktor nicht
  const z2 = await k.admin.ok('passwortZuruecksetzen', z.id ?? (await zora.ok('aktuellerNutzer')).id);
  assert.equal((await client().aufruf('linkAnmelden', z2.link.split('#/link/')[1])).status, 403);
  await client().ok('passwortVergessen', 'zora@example.org');
  const m = await mailAbwarten(php.smtp, (x) => x.an === 'zora@example.org' && x.betreff.startsWith('Neues Passwort'));
  const neu = client();
  assert.deepEqual(await neu.ok('passwortNeuSetzen', m.html.match(/#\/passwort\/([\w-]+)/)[1], 'zora-geheim-2'), { angemeldet: false });
  assert.equal((await neu.aufruf('aktuellerNutzer')).daten, null, 'mit Zwei-Faktor nicht automatisch angemeldet');

  php.sql('delete from versuche');
  // ausschalten nur mit Passwort
  const zora2 = client();
  await zora2.ok('anmelden', 'zora@example.org', 'zora-geheim-2', ersatzcodes[1]);
  assert.match((await zora2.aufruf('zweiFaktorAusschalten', 'falsch')).fehler, /Passwort stimmt nicht/);
  await zora2.ok('zweiFaktorAusschalten', 'zora-geheim-2');
  assert.equal((await zora2.ok('aktuellerNutzer')).zwei_faktor, false);
  assert.equal((await client().ok('anmelden', 'zora@example.org', 'zora-geheim-2')).email, 'zora@example.org');

  // Admin setzt zurück (Handy verloren); nur Admin
  const g2 = (await zora2.ok('zweiFaktorStarten')).geheimnis;
  await zora2.ok('zweiFaktorEinschalten', totp(g2));
  const id = (await zora2.ok('aktuellerNutzer')).id;
  assert.equal((await zora2.aufruf('zweiFaktorZuruecksetzen', id)).status, 403);
  await k.admin.ok('zweiFaktorZuruecksetzen', id);
  assert.equal((await k.admin.ok('nutzerListe')).find((n) => n.id === id).zwei_faktor, false);
  assert.equal((await client().ok('anmelden', 'zora@example.org', 'zora-geheim-2')).email, 'zora@example.org');
  await k.admin.ok('nutzerLoeschen', id);
});

test('Zugangs-Mail: Mailserver nicht erreichbar -> der Admin sieht den Fehler, später neuer Versuch', async () => {
  const e = await k.admin.ok('mailEinstellungen');
  await k.admin.ok('mailEinstellungenSpeichern', { ...e, port: 1 });
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Otto', nachname: 'Offline', email: 'otto@example.org', rollen: ['autor'] });
  assert.equal(z.mail, true);
  const st = await mailStatusAbwarten(k.admin, z.mail_id);
  assert.equal(st.status, 'fehler');
  assert.match(st.fehler, /Keine Verbindung zum Mailserver/);
  assert.ok((await k.admin.ok('protokoll', { stufe: 'warnung', suche: 'otto@example.org' })).eintraege.length, 'steht im Protokoll');
  await k.admin.ok('mailEinstellungenSpeichern', { ...e, port: php.smtp.port });
  php.sql('update mails set gesperrt_bis = 0');
  await k.admin.ok('statistik'); // nächste Anfrage verschickt im Hintergrund
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'otto@example.org'), 'zweiter Versuch klappt');
  const otto = (await k.admin.ok('nutzerListe')).find((n) => n.email === 'otto@example.org');
  await k.admin.ok('nutzerLoeschen', otto.id);
  // die erwartete Meldung im PHP-Fehlerprotokoll ist kein Fehler der App
  // (stderr kommt verzögert und ggf. in Stücken – auf die vollständige Zeile warten)
  for (let i = 0; i < 40 && !php.fehler.some((f) => /otto@example\.org nicht verschickt/.test(f)); i++) await new Promise((ok) => setTimeout(ok, 50));
  const erwartet = php.fehler.filter((f) => /otto@example\.org nicht verschickt/.test(f));
  assert.equal(erwartet.length, 1);
  php.fehler.splice(php.fehler.indexOf(erwartet[0]), 1);
});

test('Registrierungslink: Konto selbst anlegen, begrenzt in Zeit und Anzahl', async () => {
  assert.equal((await k.rita.aufruf('registrierungslinkErstellen', { tage: 7 })).status, 403);
  assert.match((await k.admin.aufruf('registrierungslinkErstellen', { tage: 5 })).fehler, /Gültigkeit/);
  const r = await k.admin.ok('registrierungslinkErstellen', { tage: 7, max: 1, rollen: ['autor', 'admin'], email: 'neu@example.org', notiz: 'Klasse 7B' });
  assert.equal(r.mail, true);
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'neu@example.org' && m.betreff === 'Einladung zu den Anerkennungsprämien'));
  const token = r.link.split('#/registrieren/')[1];
  const gast = client();
  assert.deepEqual((await gast.ok('einladungPruefen', token)).rollen, ['autor'], 'nie Admin über einen Link');
  const daten = { vorname: 'Nina', nachname: 'Neu', email: 'neu@example.org', passwort: 'geheim12345' };
  assert.match((await gast.aufruf('mitLinkRegistrieren', token, daten)).fehler, /Datenschutzerklärung/);
  assert.match((await gast.aufruf('mitLinkRegistrieren', token, { ...daten, zustimmung: true, passwort: 'kurz' })).fehler, /8 Zeichen/);
  assert.match((await gast.aufruf('mitLinkRegistrieren', token, { ...daten, zustimmung: true, email: 'anna@example.org' })).fehler, /schon ein Konto/);
  const nina = await gast.ok('mitLinkRegistrieren', token, { ...daten, zustimmung: true });
  assert.deepEqual([nina.rollen, nina.muss_passwort_aendern, Boolean(nina.hinweis_bestaetigt_am)], [['autor'], false, true]);
  assert.equal((await gast.ok('aktuellerNutzer')).email, 'neu@example.org', 'gleich angemeldet');
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'admin@example.org' && m.betreff === 'Neu registriert: Nina Neu'));
  // nur einmal
  assert.match((await client().aufruf('mitLinkRegistrieren', token, { ...daten, email: 'x@example.org', zustimmung: true })).fehler, /so oft/);
  // zurückziehen
  const r2 = await k.admin.ok('registrierungslinkErstellen', { tage: 1, max: null });
  const liste = await k.admin.ok('registrierungslinks');
  assert.deepEqual(liste.slice(0, 2).map((l) => [l.max, l.nutzungen, l.aktiv]), [[null, 0, true], [1, 1, false]]);
  assert.equal(liste[1].notiz, 'Klasse 7B');
  await k.admin.ok('registrierungslinkWiderrufen', liste[0].id);
  assert.match((await client().aufruf('einladungPruefen', r2.link.split('#/registrieren/')[1])).fehler, /zurückgezogen/);
  await k.admin.ok('nutzerLoeschen', nina.id);
});

test('Admin: Protokoll schreibt im Hintergrund mit (Info, Warnung, Fehler), mit Filtern', async () => {
  await client().aufruf('anmelden', 'anna@example.org', 'falsches-passwort');
  assert.equal((await k.rita.aufruf('protokoll')).status, 403);
  const alle = await k.admin.ok('protokoll');
  assert.ok(alle.eintraege.length > 5);
  assert.ok(alle.zaehler.alle >= alle.zaehler.info + alle.zaehler.warnung);
  const fehl = await k.admin.ok('protokoll', { stufe: 'warnung', suche: 'anna@example' });
  assert.match(fehl.eintraege[0].text, /Anmeldung fehlgeschlagen für anna@example\.org/);
  assert.equal(fehl.eintraege[0].wer, 'Anna Müller');
  assert.match(fehl.eintraege[0].ip, /^(127\.0\.0\.0|::1?|.*::)$|^$/, 'IP nur gekürzt');
  const konten = await k.admin.ok('protokoll', { bereich: 'konten' });
  assert.ok(konten.eintraege.every((e) => e.bereich === 'konten'));
  assert.ok(konten.eintraege.some((e) => /Konto angelegt: Lina Link/.test(e.text)));
  assert.ok((await k.admin.ok('protokoll', { bereich: 'abrechnungen' })).eintraege.some((e) => /^Angenommen: /.test(e.text)));
  // weiterblättern
  const seite2 = await k.admin.ok('protokoll', { vor: alle.eintraege.at(-1).zeit });
  assert.ok(seite2.eintraege.every((e) => e.zeit < alle.eintraege.at(-1).zeit));
  // mehrere Einträge mit derselben Zeit: beim Weiterblättern geht keiner verloren
  // (nicht älter als die Aufbewahrung, sonst löscht das zufällige Aufräumen im Hintergrund sie mitten im Test)
  const zeit = new Date(Date.now() - 86400000).toISOString();
  for (let i = 0; i < 3; i++) php.sql("insert into protokoll (zeit, stufe, bereich, text, wer, ip) values (?, 'info', 'system', ?, '', '')", [zeit, `gleich ${i}`]);
  const [erster] = (await k.admin.ok('protokoll', { suche: 'gleich ' })).eintraege;
  const rest = await k.admin.ok('protokoll', { suche: 'gleich ', vor: erster.zeit, vor_id: erster.id });
  assert.deepEqual(rest.eintraege.map((e) => e.text), ['gleich 1', 'gleich 0']);
  php.sql("delete from protokoll where text like 'gleich %'");
});

test('Admin: Übersicht und Sicherungen (jetzt sichern, herunterladen)', async () => {
  const d = await k.admin.ok('dashboard');
  assert.equal(typeof d.zahlen.zu_pruefen, 'number');
  assert.match(d.system.php, /^8\./);
  assert.ok(d.aktivitaet.length > 0);
  assert.equal((await k.kasse.aufruf('dashboard')).status, 403);
  const b = await k.admin.ok('jetztSichern');
  assert.match(b.name, /^honorarnoten-\d{4}-\d{2}-\d{2}-\d{6}\.(sqlite|sql)$/);
  assert.ok((await k.admin.ok('sicherungen')).liste.some((x) => x.name === b.name));
  const r = await k.admin.ok('sicherungHerunterladen', b.name);
  const inhalt = Buffer.from(r.inhalt, 'base64');
  assert.ok(inhalt.length === b.groesse && inhalt.length > 1000);
  assert.equal((await k.admin.aufruf('sicherungHerunterladen', '../konfig.php')).status, 404);
  assert.ok((await k.admin.ok('protokoll', { bereich: 'sicherung' })).eintraege.some((e) => e.stufe === 'warnung' && /heruntergeladen/.test(e.text)));
});

test('Redaktion: Liste am Server gefiltert und seitenweise, Prüf-Infos, Jahressumme der Buchhaltung', async () => {
  assert.equal((await k.anna.aufruf('redaktionListe')).status, 403);
  const alle = await k.rita.ok('alleNoten');
  const r = await k.rita.ok('redaktionListe', { status: '', limit: 2 });
  assert.equal(r.anzahl, alle.length);
  assert.equal(r.noten.length, 2);
  assert.deepEqual(Object.keys(r.zaehler).sort(), ['abgelehnt', 'angenommen', 'bezahlt', 'eingereicht']);
  assert.equal(Object.values(r.zaehler).reduce((a, b) => a + b, 0), alle.length);
  const seite2 = await k.rita.ok('redaktionListe', { status: '', limit: 2, offset: 2 });
  assert.ok(!seite2.noten.some((n) => r.noten.some((m) => m.id === n.id)), 'keine Doppelten zwischen den Seiten');
  const bezahlt = await k.rita.ok('redaktionListe', { status: 'bezahlt' });
  assert.ok(bezahlt.noten.every((n) => n.status === 'bezahlt'));
  assert.equal(bezahlt.summe, Math.round(bezahlt.noten.reduce((s, n) => s + n.betrag * 100, 0)) / 100);
  const anna = await k.rita.ok('redaktionListe', { suche: 'müller' });
  assert.ok(anna.noten.length && anna.noten.every((n) => /Müller/.test(n.autor.nachname)));
  const sortiert = await k.rita.ok('redaktionListe', { sortierung: 'betrag_desc' });
  assert.ok(sortiert.noten.every((n, i, l) => i === 0 || l[i - 1].betrag >= n.betrag));
  assert.ok(r.noten[0].positionen.length > 0, 'Leistungen sind dabei');
  const info = await k.rita.ok('pruefInfo', alle[0].id);
  assert.match(info.jahr, /^\d{4}$/);
  assert.equal(typeof info.jahr_summe, 'number');
  assert.equal(typeof info.doppelt, 'object');
  const jahr = await k.kasse.ok('ausgezahltImJahr');
  assert.equal(typeof jahr.anzahl, 'number');
  assert.equal((await k.rita.aufruf('ausgezahltImJahr')).status, 403);
});

test('Vorlagen für Rückgabegründe: Standard, vom Admin änderbar, gesäubert', async () => {
  const e = await k.rita.ok('einstellungen');
  assert.equal(e.rueckgabe_vorlagen.length, 5);
  const basis = { empfaenger: e.empfaenger, datenschutzKontakt: e.datenschutzKontakt };
  await k.admin.ok('einstellungenSpeichern', { ...basis, rueckgabe_vorlagen: ['  Eigene   Vorlage ', '', 'x'.repeat(400)] });
  const neu = (await k.rita.ok('einstellungen')).rueckgabe_vorlagen;
  assert.deepEqual([neu.length, neu[0], neu[1].length], [2, 'Eigene Vorlage', 300]);
  await k.admin.ok('einstellungenSpeichern', basis); // ohne Angabe bleiben sie
  assert.equal((await k.rita.ok('einstellungen')).rueckgabe_vorlagen.length, 2);
  await k.admin.ok('einstellungenSpeichern', { ...basis, rueckgabe_vorlagen: e.rueckgabe_vorlagen });
});

test('Admin: E-Mail-Adresse ändern, alte und neue Adresse bekommen eine Info', async () => {
  const bert = (await k.admin.ok('nutzerListe')).find((n) => n.email === 'bert@example.org');
  assert.equal((await k.rita.aufruf('emailAendern', bert.id, 'b@example.org')).status, 403);
  assert.match((await k.admin.aufruf('emailAendern', bert.id, 'kein-mail')).fehler, /gültige/);
  assert.match((await k.admin.aufruf('emailAendern', bert.id, 'ANNA@example.org')).fehler, /schon verwendet/);
  assert.match((await k.admin.aufruf('emailAendern', bert.id, 'bert@example.org')).fehler, /schon die E-Mail/);
  const r = await k.admin.ok('emailAendern', bert.id, ' Bert.Neu@Example.org ');
  assert.deepEqual(r, { email: 'bert.neu@example.org', mail: true });
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'bert@example.org' && m.betreff === 'Deine E-Mail-Adresse wurde geändert'));
  assert.ok(await mailAbwarten(php.smtp, (m) => m.an === 'bert.neu@example.org' && m.betreff === 'Deine E-Mail-Adresse wurde geändert'));
  // angemeldet wird ab jetzt mit der neuen Adresse, das Passwort bleibt
  assert.equal((await client().aufruf('anmelden', 'bert@example.org', 'geheim12345')).status, 401);
  const neu = client();
  await neu.ok('anmelden', 'bert.neu@example.org', 'geheim12345');
  assert.equal((await neu.ok('aktuellerNutzer')).email, 'bert.neu@example.org');
  await k.admin.ok('emailAendern', bert.id, 'bert@example.org');
});

test('Prämiensätze: Admin legt fest, alle sehen sie, ungültige Werte abgelehnt', async () => {
  const basisDaten = { empfaenger: { name: 'campus a Medien GmbH' }, datenschutzKontakt: '' };
  assert.deepEqual((await k.anna.ok('einstellungen')).honorarsaetze, {
    college: { beitrag: 15, kolumne: 15, ausserordentlich: null, redigieren: 2 }, 'campus-a': { text: 30, meinung: 15, dreh: 20, schnitt: 30, ausserordentlich: null },
  }, 'Standardsätze ab Werk, für beide Medien (Redigieren nur campus a college)');
  assert.equal((await k.rita.aufruf('einstellungenSpeichern', { ...basisDaten, honorarsaetze: { college: { kolumne: 20 } } })).status, 403);
  assert.match((await k.admin.aufruf('einstellungenSpeichern', { ...basisDaten, honorarsaetze: { 'campus-a': { text: -5 } } })).fehler, /Prämiensätze/);
  await k.admin.ok('einstellungenSpeichern', {
    ...basisDaten, honorarsaetze: { college: { beitrag: 16, kolumne: 17.5, ausserordentlich: '' }, 'campus-a': { text: 35, schnitt: '', ausserordentlich: 80 } },
  });
  assert.deepEqual((await k.anna.ok('einstellungen')).honorarsaetze, {
    college: { beitrag: 16, kolumne: 17.5, ausserordentlich: null, redigieren: 2 }, 'campus-a': { text: 35, meinung: 15, dreh: 20, schnitt: null, ausserordentlich: 80 },
  });
  // ältere Einstellungen ohne Medium gelten für beide
  php.sql("update einstellungen set wert = ? where schluessel = 'honorarsaetze'", [JSON.stringify({ kolumne: 16, ausserordentlich: null })]);
  assert.equal((await k.anna.ok('einstellungen')).honorarsaetze['campus-a'].text, 30, 'von früher ohne Satz für Texte: Standard');
});

test('Art der Kolumne (freier Text): Speichern, bleibt beim Abschicken erhalten', async () => {
  await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', art: 'foto', kolumnenart: '  Kultur  ', titel: 'Theaterkritik', veroeffentlichung: '2026-09-10', betrag: 15 });
  await k.anna.ok('leistungSpeichern', { kategorie: 'ausserordentlich', art: '  Foto   und Text ', kolumnenart: 'Kultur', titel: 'Fotostrecke', veroeffentlichung: '2026-09-11', betrag: 40, vereinbart_mit: 'Rita' });
  const [kolumne, extra] = await k.anna.ok('meineLeistungen');
  assert.equal(kolumne.kolumnenart, 'Kultur');
  assert.equal(kolumne.art, '', 'Kolumnen haben keine Art der Anerkennungsprämie');
  assert.equal(extra.kolumnenart, '', 'nur Kolumnen haben eine Kolumnenart');
  assert.equal(extra.art, 'Foto und Text', 'Art der Anerkennungsprämie ist freier Text');
  const note = await k.anna.ok('abrechnungAbschicken', [kolumne.id, extra.id]);
  assert.equal(note.positionen.find((p) => p.kategorie === 'kolumne').kolumnenart, 'Kultur');
  assert.equal((await k.rita.ok('note', note.id)).positionen[0].kolumnenart, 'Kultur');
});

test('Mein Monat: honorierter Beitrag, eigene Kolumne und Ansicht', async () => {
  const c = k.bert;
  await c.ok('anmelden', 'bert@example.org', 'geheim12345');
  // honorierte Beiträge und Kolumnen gibt es nur bei campus a college: Bert bekommt für diesen Test auch dort ein Profil
  const campusProfil = (campus) => c.ok('profilSpeichern', {
    vorname: 'Bert', nachname: 'Beispiel', email: 'bert@example.org', strasse: 'Weg 2', plz_ort: '8010 Graz',
    kontoinhaber: 'Bert Beispiel', iban: 'DE89370400440532013000', campus_profil: campus,
  });
  await campusProfil('0123456789ab');
  const ich = await c.ok('aktuellerNutzer');
  assert.deepEqual(ich.kolumne, { hat: null, name: '', takt: 'monat', anzahl: 4 }, 'noch nicht gefragt');
  assert.equal(ich.ansicht, 'spalten', 'neue Ansicht ist Standard');
  // honorierter Beitrag bis auf die Abrechnung; Art und Kolumnenart gehören nicht dazu
  await c.ok('leistungSpeichern', { kategorie: 'beitrag', art: 'x', kolumnenart: 'y', titel: 'Normaler Artikel', veroeffentlichung: '2026-09-10', betrag: 15 });
  await c.ok('leistungSpeichern', { kategorie: 'kolumne', kolumnenart: 'Kultur', titel: 'Als Kolumne gesammelt', veroeffentlichung: '2026-09-11', betrag: 15 });
  const [p] = await c.ok('meineLeistungen');
  assert.deepEqual([p.kategorie, p.art, p.kolumnenart], ['beitrag', '', '']);
  assert.match((await c.aufruf('leistungSpeichern', { kategorie: 'quatsch', titel: 'X', veroeffentlichung: '2026-09-10', betrag: 15 })).fehler, /was für ein Beitrag/);

  // Ansicht: umschalten bleibt am Konto; ungültige Werte ändern nichts
  assert.equal((await c.ok('monatEinstellen', { ansicht: 'klassisch' })).ansicht, 'klassisch');
  assert.equal((await c.aufruf('monatEinstellen', { ansicht: 'bunt' })).status, 400);
  assert.equal((await c.ok('monatEinstellen', { ansicht: 'spalten' })).ansicht, 'spalten');
  assert.equal((await k.rita.aufruf('monatEinstellen', { ansicht: 'klassisch' })).status, 403, 'nur Autor:innen');

  // zum ersten Mal „keine Kolumne“: bisher als Kolumne Gesammeltes wird zu honorierten Beiträgen
  assert.equal((await c.ok('monatEinstellen', { kolumne: { hat: false } })).kolumne.hat, false);
  const danach = await c.ok('meineLeistungen');
  assert.deepEqual(danach.map((x) => [x.kategorie, x.kolumnenart]), [['beitrag', ''], ['beitrag', '']]);
  // Kolumne mit Rhythmus; späteres „nein“ fasst Gesammeltes nicht mehr an
  assert.deepEqual((await c.ok('monatEinstellen', { kolumne: { hat: true, name: ' Netzblick ', takt: 'woche', anzahl: 9 } })).kolumne,
    { hat: true, name: 'Netzblick', takt: 'woche', anzahl: 4 });
  for (const falsch of [{}, { hat: 'ja' }, { hat: true, takt: 'jahr' }, { hat: true, anzahl: 0 }, { hat: true, anzahl: 32 }, null]) {
    assert.equal((await c.aufruf('monatEinstellen', { kolumne: falsch })).status, 400, JSON.stringify(falsch));
  }
  await c.ok('leistungSpeichern', { ...danach[1], kategorie: 'kolumne' });
  // Redakteur:in: zuerst nicht gefragt, danach ja oder nein; ohne Angabe bleibt es
  assert.equal((await c.ok('monatEinstellen', {})).redakteur, null);
  assert.equal((await c.ok('monatEinstellen', { redakteur: false })).redakteur, false);
  assert.match((await c.aufruf('monatEinstellen', { redakteur: 'ja' })).fehler, /Redakteur/);
  await c.ok('monatEinstellen', { kolumne: { hat: false } });
  assert.equal((await c.ok('meineLeistungen'))[1].kategorie, 'kolumne');

  // im Profil: mit Angabe ändern, ohne Angabe bleibt sie
  const profil = { vorname: ich.vorname, nachname: ich.nachname, email: ich.email, ...ich.profil };
  assert.equal((await c.ok('profilSpeichern', { ...profil, kolumne: { hat: true, anzahl: 2 } })).kolumne.anzahl, 2);
  assert.equal((await c.ok('profilSpeichern', profil)).redakteur, false);
  assert.equal((await c.ok('profilSpeichern', { ...profil, redakteur: true })).redakteur, true);
  assert.equal((await c.ok('profilSpeichern', profil)).kolumne.anzahl, 2);

  // auf der Abrechnung und nach dem Zurückziehen bleibt die Kategorie
  const note = await c.ok('abrechnungAbschicken', [danach[0].id]);
  assert.equal(note.positionen[0].kategorie, 'beitrag');
  await c.ok('abrechnungZurueckziehen', note.id);
  assert.ok((await c.ok('meineLeistungen')).some((x) => x.kategorie === 'beitrag' && x.titel === 'Normaler Artikel'));
  for (const x of await c.ok('meineLeistungen')) await c.ok('leistungLoeschen', x.id);
  await campusProfil('');
});

test('Art der Kolumne ist optional', async () => {
  await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', kolumnenart: '   ', titel: 'Ohne Art', veroeffentlichung: '2026-09-12', betrag: 15 });
  const p = (await k.anna.ok('meineLeistungen')).find((x) => x.titel === 'Ohne Art');
  assert.equal(p.kolumnenart, '');
  await k.anna.ok('leistungLoeschen', p.id);
});

test('Artikel von campus-a-college.at: Profil verknüpfen, alle Artikel sehen, übernehmen', async () => {
  const a = k.anna;
  const profil = { vorname: 'Anna', nachname: 'Müller', email: 'anna@example.org', strasse: 'Hauptstraße 1', plz_ort: '1010 Wien',
    kontoinhaber: 'Anna Müller', iban: AT_IBAN, bic: '' };
  assert.match((await a.aufruf('profilSpeichern', { ...profil, campus_profil: 'https://example.org/profil/abc' })).fehler, /Profil auf campus-a-college/);
  await a.ok('profilSpeichern', { ...profil, campus_profil: 'https://www.campus-a-college.at/profil/ae1054937a1ae033e117' });
  assert.equal((await a.ok('aktuellerNutzer')).profil.campus_profil, 'ae1054937a1ae033e117');
  await a.ok('profilSpeichern', profil);
  assert.equal((await a.ok('aktuellerNutzer')).profil.campus_profil, 'ae1054937a1ae033e117', 'ohne Angabe bleibt die Verknüpfung');

  // alle Artikel über beide Seiten der Liste, neueste zuerst, mit Datum und Kategorie von der Artikelseite
  const { verknuepft, artikel } = await a.ok('meineArtikel');
  assert.ok(verknuepft);
  assert.deepEqual(artikel.map((x) => x.titel), ['Das Packerl wird teurer', 'Alter bestätigen, bitte', 'Der freie Platz']);
  assert.deepEqual(artikel[0], {
    url: 'https://www.campus-a-college.at/news/detail/das-packerl-wird-teurer', medium: 'college', titel: 'Das Packerl wird teurer',
    datum: '2026-09-28', ressort: 'Wirtschaft', region: 'International', kategorie: 'Meinung', schlagworte: 'Kolumne, Handy', erfasst: false,
  });

  // übernehmen: ein Artikel lässt sich nur einmal erfassen
  const url = artikel[0].url;
  const leistung = { kategorie: 'kolumne', titel: artikel[0].titel, veroeffentlichung: artikel[0].datum, betrag: 15, artikel_url: url };
  assert.match((await a.aufruf('leistungSpeichern', { ...leistung, artikel_url: 'https://boese.example/news/detail/x' })).fehler, /Link zum Artikel/);
  await a.ok('leistungSpeichern', leistung);
  assert.match((await a.aufruf('leistungSpeichern', leistung)).fehler, /schon als Leistung/);
  const gespeichert = (await a.ok('meineLeistungen')).find((p) => p.artikel_url === url);
  await a.ok('leistungSpeichern', { ...leistung, id: gespeichert.id, betrag: 16 }); // eigene Leistung bearbeiten geht
  assert.deepEqual((await a.ok('meineArtikel')).artikel.map((x) => x.erfasst), [true, false, false]);
  // gespeicherte Artikel kommen mit einer Abfrage, nicht mit einer pro Artikel (bei 3 Artikeln vorher 8 Abfragen)
  assert.ok(a.sql.letzte <= 6, `meineArtikel: ${a.sql.letzte} SQL-Abfragen`);

  // bleibt nach dem Abschicken verknüpft und erfasst; die Redaktion sieht den Link
  const note = await a.ok('abrechnungAbschicken', [gespeichert.id]);
  assert.equal((await k.rita.ok('note', note.id)).positionen[0].artikel_url, url);
  assert.equal((await a.ok('meineArtikel')).artikel[0].erfasst, true);
  assert.match((await a.aufruf('leistungSpeichern', leistung)).fehler, /schon als Leistung/);

  // abgelehnt und zurückgeholt: Verknüpfung wandert zurück in die Leistungen
  await k.rita.ok('ablehnen', note.id, 'Bitte Betrag prüfen');
  assert.equal((await a.ok('meineLeistungen')).filter((p) => p.artikel_url === url).length, 1);
  assert.equal((await a.ok('meineArtikel')).artikel[0].erfasst, true);

  // Artikeldaten liegen in der Datenbank; die Artikelseiten werden nicht erneut geholt
  const vorher = campusSeiten.abrufe;
  await a.ok('meineArtikel', { neu: true });
  assert.equal(campusSeiten.abrufe - vorher, 1, 'nur die erste Listenseite (keine neuen Artikel)');
});

test('campus a und campus a college: Artikel beider Seiten, getrennte Prämienabrechnungen', async () => {
  const b = k.bert;
  await b.ok('anmelden', 'bert@example.org', 'geheim12345'); // Sitzung wurde beim Deaktivieren beendet
  // Bert hat nur ein Profil auf campus-a.at
  const { medien, artikel } = await b.ok('meineArtikel');
  assert.deepEqual(medien, ['campus-a']);
  assert.deepEqual(artikel.map((a) => [a.medium, a.titel, a.datum]), [['campus-a', 'Das Geschäft mit Universitäts-Rankings', '2026-09-11']]);
  const url = artikel[0].url;
  assert.equal(url, 'https://campus-a-master.at/news/news-detail/das-geschaeft-mit-universitaets-rankings');

  const basis = { kategorie: 'text', titel: 'Rankings', veroeffentlichung: '2026-09-11', betrag: 15 };
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, medium: 'college', kategorie: 'beitrag', artikel_url: url })).fehler, /campus-a-college\.at/, 'Artikel passt nicht zum Medium');
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, medium: 'zeitung' })).fehler, /campus a college oder campus a master/);
  // eine alte Adresse (campus-a.at) wird auf die neue umgeschrieben und gilt als derselbe Artikel
  await b.ok('leistungSpeichern', { ...basis, medium: 'campus-a', artikel_url: url.replace('campus-a-master.at', 'campus-a.at') });
  assert.equal((await b.ok('meineLeistungen')).find((p) => p.titel === 'Rankings').artikel_url, url);
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, medium: 'campus-a', artikel_url: url })).fehler, /schon/);
  // nur Medien mit Profil-Link: ohne Link zu campus-a-college.at keine Leistung dafür
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, titel: 'Schulbeitrag', medium: 'college', kategorie: 'beitrag' })).fehler, /kein Profil-Link/);
  await b.ok('leistungSpeichern', { ...basis, titel: 'Ohne Medium' });
  // jedes Medium hat eigene Arten
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, titel: 'Y', medium: 'campus-a', kategorie: 'kolumne' })).fehler, /nur bei campus a college/);
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, titel: 'Y', medium: 'college', kategorie: 'schnitt' })).fehler, /„Social-Media-Schnitt“ gibt es nur bei campus a master/);
  const reel = await b.ok('leistungSpeichern', { ...basis, titel: 'Reel', medium: 'campus-a', kategorie: 'dreh', betrag: 20, artikel_url: url });
  assert.equal((await b.ok('meineLeistungen')).find((p) => p.id === reel).artikel_url, '', 'zu einem Dreh gehört kein Artikel');
  await b.ok('leistungLoeschen', reel);
  const ohne = (await b.ok('meineLeistungen')).find((p) => p.titel === 'Ohne Medium');
  assert.equal(ohne.medium, 'campus-a', 'ohne Angabe: das verbundene Medium');
  await b.ok('leistungLoeschen', ohne.id);
  await b.ok('profilSpeichern', {
    vorname: 'Bert', nachname: 'Beispiel', email: 'bert@example.org', strasse: 'Weg 2', plz_ort: '8010 Graz',
    kontoinhaber: 'Bert Beispiel', iban: 'DE89370400440532013000', campus_profil: 'https://www.campus-a-college.at/profil/0123456789ab',
  });
  await b.ok('leistungSpeichern', { ...basis, kategorie: 'beitrag', titel: 'Schulbeitrag' }); // mit beiden Links ohne Angabe: campus a college
  assert.match((await b.aufruf('leistungSpeichern', { ...basis, titel: 'Y', medium: 'college' })).fehler, /nur bei campus a master/);
  const liste = (await b.ok('meineLeistungen')).filter((p) => ['Rankings', 'Schulbeitrag'].includes(p.titel));
  assert.deepEqual(liste.map((p) => p.medium).sort(), ['campus-a', 'college']);
  assert.equal((await b.ok('meineArtikel')).artikel[0].erfasst, true);

  // gemischt abschicken geht nicht, getrennt schon – jede Note hat ihr Medium
  assert.match((await b.aufruf('abrechnungAbschicken', liste.map((p) => p.id))).fehler, /getrennt/);
  const noteA = await b.ok('abrechnungAbschicken', [liste.find((p) => p.medium === 'campus-a').id]);
  const noteC = await b.ok('abrechnungAbschicken', [liste.find((p) => p.medium === 'college').id]);
  assert.deepEqual([noteA.medium, noteC.medium], ['campus-a', 'college']);
  assert.equal(noteA.positionen[0].medium, 'campus-a');
  assert.notEqual(noteA.nummer, noteC.nummer);
  const redaktion = await k.rita.ok('alleNoten');
  assert.equal(redaktion.find((n) => n.id === noteA.id).medium, 'campus-a', 'Redaktion sieht das Medium');

  // abgelehnt und zurückgeholt: Medium bleibt erhalten
  await k.rita.ok('ablehnen', noteA.id, 'Test');
  assert.equal((await b.ok('meineLeistungen')).find((p) => p.titel === 'Rankings').medium, 'campus-a');
  await k.rita.ok('ablehnen', noteC.id, 'Test');
});

test('Artikel: campus-a-college.at nicht erreichbar', async () => {
  campusSeiten.kaputt = true;
  try {
    const r = await k.anna.aufruf('meineArtikel', { neu: true });
    assert.equal(r.status, 502);
    assert.match(r.fehler, /nicht erreichbar/);
  } finally {
    campusSeiten.kaputt = false;
  }
});

test('Buchhaltung: ganze Woche als bezahlt markieren (alle oder keine)', async () => {
  const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
  const note = async (titel) => {
    await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel, veroeffentlichung: '2026-09-20', betrag: 15 });
    const p = (await k.anna.ok('meineLeistungen')).find((x) => x.titel === titel);
    return k.anna.ok('abrechnungAbschicken', [p.id]);
  };
  const [a, b, c] = [await note('Woche A'), await note('Woche B'), await note('Woche C')];
  await k.rita.ok('annehmen', a.id);
  await k.rita.ok('annehmen', b.id); // c bleibt eingereicht

  assert.equal((await k.rita.aufruf('alleAlsBezahltMarkieren', [a.id], heute)).status, 403);
  assert.match((await k.kasse.aufruf('alleAlsBezahltMarkieren', [a.id, c.id], heute)).fehler, /Nur angenommene/);
  assert.equal((await k.kasse.ok('offeneZahlungen')).filter((n) => [a.id, b.id].includes(n.id)).length, 2, 'nichts geändert');
  assert.match((await k.kasse.aufruf('alleAlsBezahltMarkieren', [], heute)).fehler, /mindestens eine/);

  const bezahlt = await k.kasse.ok('alleAlsBezahltMarkieren', [a.id, b.id], heute);
  assert.deepEqual(bezahlt.map((n) => [n.nummer, n.status, n.bezahlt_am]), [[a.nummer, 'bezahlt', heute], [b.nummer, 'bezahlt', heute]]);
  assert.equal(bezahlt[0].zahlung.iban, AT_IBAN, 'für das PDF: IBAN und Adresse dabei');
  const seit = await k.kasse.ok('bezahlteNotenSeit', heute);
  assert.ok([a.id, b.id].every((id) => seit.some((n) => n.id === id)));
  assert.match((await k.kasse.aufruf('bezahlteNotenSeit', 'gestern')).fehler, /Datum/);
  await k.rita.ok('ablehnen', c.id, 'Test');
});

test('Redigieren (campus a college): Kategorie wie Kolumne, Anzahl Texte × Satz', async () => {
  // Redigieren nur mit Rolle vom Admin (bringt die Rolle Autor:in automatisch mit)
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Ida', nachname: 'Lektor', email: 'ida@example.org', rollen: ['redigieren'] });
  assert.deepEqual(z.nutzer?.rollen ?? (await k.admin.ok('nutzerListe')).find((n) => n.email === 'ida@example.org').rollen, ['autor', 'redigieren']);
  const ida = client();
  await anmeldenMitNeuemPasswort(ida, 'ida@example.org', z.passwort);
  const profil = {
    vorname: 'Ida', nachname: 'Lektor', email: 'ida@example.org', strasse: 'Weg 3', plz_ort: '1010 Wien',
    kontoinhaber: 'Ida Lektor', iban: AT_IBAN, campus_a_profil: `https://campus-a.at/profil/${CAMPUS_A_PROFIL}`,
  };
  await ida.ok('profilSpeichern', profil);
  const red = { kategorie: 'redigieren', veroeffentlichung: '2026-09-30' };
  assert.match((await ida.aufruf('leistungSpeichern', { ...red, anzahl: 0 })).fehler, /Anzahl/);
  assert.match((await ida.aufruf('leistungSpeichern', { ...red, anzahl: 2.5 })).fehler, /Anzahl/);
  // Betrag rechnet der Server (5 × 2 €), immer campus a college – auch ohne Profil-Link dort
  await ida.ok('leistungSpeichern', { ...red, anzahl: 5, betrag: 999, medium: 'campus-a' });
  const [p] = await ida.ok('meineLeistungen');
  assert.deepEqual([p.kategorie, p.medium, p.anzahl, p.betrag, p.titel], ['redigieren', 'college', 5, 10, 'Redigieren (5 Texte)']);
  // ohne Rolle „Redigieren“ geht es nicht
  const ohne = await k.anna.aufruf('leistungSpeichern', { ...red, anzahl: 3 });
  assert.equal(ohne.status, 403);
  assert.match(ohne.fehler, /nicht freigeschaltet/);

  // Satz einstellbar; bearbeiten rechnet neu
  await k.admin.ok('einstellungenSpeichern', {
    empfaenger: { name: 'campus a Medien GmbH' }, honorarsaetze: { college: { kolumne: 15, redigieren: 2.5 }, 'campus-a': { kolumne: 15 } },
  });
  await ida.ok('leistungSpeichern', { ...red, id: p.id, anzahl: 4, titel: 'Redigieren September' });
  const [p2] = await ida.ok('meineLeistungen');
  assert.deepEqual([p2.anzahl, p2.betrag, p2.titel], [4, 10, 'Redigieren September']);

  const note = await ida.ok('abrechnungAbschicken', [p2.id]);
  assert.equal(note.medium, 'college');
  assert.deepEqual([note.positionen[0].kategorie, note.positionen[0].anzahl, note.betrag], ['redigieren', 4, 10]);
  // abgelehnt: kommt mit Anzahl zurück
  await k.rita.ok('ablehnen', note.id, 'Bitte Zeitraum angeben');
  const [zurueck] = await ida.ok('meineLeistungen');
  assert.deepEqual([zurueck.kategorie, zurueck.anzahl, zurueck.betrag, zurueck.zurueck_grund], ['redigieren', 4, 10, 'Bitte Zeitraum angeben']);
});

test('Redigieren mitzählen: Knopf, Chrome-Erweiterung mit Schlüssel, Übersicht der Redaktion – erst nach Einschalten', async () => {
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Rudi', nachname: 'Rotstift', email: 'rudi@example.org', rollen: ['redigieren'] });
  const rudi = client();
  await anmeldenMitNeuemPasswort(rudi, 'rudi@example.org', z.passwort);
  await rudi.ok('profilSpeichern', {
    vorname: 'Rudi', nachname: 'Rotstift', email: 'rudi@example.org', strasse: 'Weg 5', plz_ort: '1010 Wien',
    kontoinhaber: 'Rudi Rotstift', iban: AT_IBAN, campus_a_profil: `https://campus-a.at/profil/${CAMPUS_A_PROFIL}`,
  });
  // auf dem echten Server zuerst aus
  const e = await k.admin.ok('einstellungen');
  assert.equal(e.redigier_zaehler, false);
  assert.match((await rudi.aufruf('redigiertZaehlen')).fehler, /noch nicht eingeschaltet/);
  assert.equal((await rudi.ok('aktuellerNutzer')).redigier_zaehler, undefined, 'aus: kein Menüpunkt');
  assert.equal((await k.rita.aufruf('redigierUebersicht')).status, 403);
  const basis = { empfaenger: e.empfaenger, datenschutzKontakt: e.datenschutzKontakt, honorarsaetze: e.honorarsaetze };
  await k.admin.ok('einstellungenSpeichern', { ...basis, redigier_zaehler: true });
  assert.equal((await rudi.ok('einstellungen')).redigier_zaehler, true);
  // fürs Menü: nur wer redigiert, prüft oder Admin ist, erfährt, dass er an ist
  assert.equal((await rudi.ok('aktuellerNutzer')).redigier_zaehler, true);
  assert.equal((await k.rita.ok('aktuellerNutzer')).redigier_zaehler, true);
  assert.equal((await k.anna.ok('aktuellerNutzer')).redigier_zaehler, undefined);

  // Knopf: zählen und rückgängig
  for (let i = 0; i < 3; i++) await rudi.ok('redigiertZaehlen');
  let st = await rudi.ok('redigiertRueckgaengig');
  assert.equal(st.anzahl, 2);
  assert.equal(st.heute, 2);
  assert.equal(st.betrag, Math.round(2 * st.satz * 100) / 100);
  assert.equal((await k.anna.aufruf('redigiertZaehlen')).status, 403, 'ohne Redigier-Berechtigung');
  // vom Gerät vorgemerkter Klick: kommt er (nach Verbindungsabbruch) zweimal an, zählt er einmal
  st = await rudi.ok('redigiertZaehlen', 'knopf', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6');
  assert.equal(st.anzahl, 3);
  st = await rudi.ok('redigiertZaehlen', 'knopf', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6');
  assert.equal(st.anzahl, 3, 'derselbe Klick nicht doppelt');
  assert.match((await rudi.aufruf('redigiertZaehlen', 'knopf', 'x y')).fehler, /Ungültige Kennung/);
  st = await rudi.ok('redigiertRueckgaengig');
  assert.equal(st.anzahl, 2);

  // Chrome-Erweiterung: persönlicher Schlüssel statt Cookie, jeder Artikel zählt pro Monat einmal
  assert.equal((await rudi.ok('redigierSchluessel')).vorhanden, false);
  const { schluessel } = await rudi.ok('redigierSchluesselErstellen');
  assert.match(schluessel, /^hn_[\w-]{30,}$/);
  const melden = (key, name = 'redigiertMelden', args = ['4311', 'Bettwäsche, Geschirr, Müll']) => fetch(`${basis_url()}/api/${name}`, {
    method: 'POST', body: JSON.stringify({ args }),
    headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', 'X-Honorare-Schluessel': key, Origin: 'chrome-extension://abcdefgh' },
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  let r = await melden(schluessel);
  assert.equal(r.status, 200);
  assert.deepEqual([r.daten.neu, r.daten.anzahl], [true, 3]);
  r = await melden(schluessel);
  assert.deepEqual([r.daten.neu, r.daten.anzahl], [false, 3], 'derselbe Artikel nicht doppelt');
  assert.equal(r.daten.letzte[0].artikel_id, '4311');
  assert.equal((await melden(schluessel, 'redigierStand', [])).daten.anzahl, 3);
  assert.equal((await melden('hn_falsch'.padEnd(40, 'x'))).status, 401);
  assert.equal((await melden(schluessel, 'meineNoten', [])).status, 403, 'der Schlüssel gilt nur fürs Mitzählen');
  assert.match((await melden(schluessel, 'redigiertMelden', ['../x'])).fehler, /Artikel-Nummer/);
  assert.ok((await rudi.ok('redigierSchluessel')).zuletzt_am, 'zuletzt benutzt');

  // Redaktion: Übersicht pro Person, Summe, Verlauf über 12 Monate
  assert.equal((await k.anna.aufruf('redigierUebersicht')).status, 403);
  const u = await k.rita.ok('redigierUebersicht');
  const p = u.personen.find((x) => x.name === 'Rudi Rotstift');
  assert.deepEqual([p.anzahl, p.offen, p.automatisch, p.letzte_abrechnung], [3, 3, 1, null], 'noch nie abgerechnet: alles offen');
  assert.equal(u.offen.anzahl, u.personen.reduce((s, x) => s + x.offen, 0));
  assert.ok(u.personen.some((x) => x.name === 'Nina Nachweis' || x.name === 'Ida Lektor'), 'auch wer noch nichts gezählt hat');
  assert.ok(u.summe.anzahl >= 3);
  assert.equal(u.verlauf.length, 12);
  assert.equal(u.verlauf.at(-1).monat, u.monat);
  assert.ok(u.verlauf.at(-1).anzahl >= 3);
  assert.match((await k.rita.aufruf('redigierUebersicht', '2026-13')).fehler, /Monat/);
  await k.rita.ok('redigierUebersicht');
  const abfragen = k.rita.sql.letzte;

  // offen = seit der letzten Abrechnung mit Redigieren (nicht seit Monatsbeginn): manche rechnen z. B. am 3. für drei Monate ab
  const rudiP = (x) => x.personen.find((y) => y.name === 'Rudi Rotstift');
  const wien = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(d);
  const lid = await rudi.ok('leistungSpeichern', { kategorie: 'redigieren', anzahl: 12, veroeffentlichung: wien(), titel: 'September bis November' });
  const rnote = await rudi.ok('abrechnungAbschicken', [lid]);
  let v = await k.rita.ok('redigierUebersicht');
  assert.deepEqual([rudiP(v).offen, rudiP(v).anzahl, rudiP(v).letzte_abrechnung], [0, 3, { am: rnote.eingereicht_am, bis: wien(), anzahl: 12 }],
    'nach dem Einreichen nichts mehr offen, der Monat zählt weiter alles');
  // auch der eigene Zähler beginnt nach dem Einreichen wieder bei 0
  let eigen = await rudi.ok('redigierStand');
  assert.deepEqual([eigen.anzahl, eigen.seit, eigen.letzte.length, eigen.abgerechnet_bis], [0, rnote.eingereicht_am, 0, wien()],
    '„Redigiert bis“ heute: gilt bis zum Einreichen');
  assert.match((await rudi.aufruf('redigiertRueckgaengig')).fehler, /Seit der letzten Abrechnung ist noch nichts gezählt/, 'Abgerechnetes bleibt');
  eigen = await rudi.ok('redigiertZaehlen');
  assert.deepEqual([eigen.anzahl, eigen.heute, eigen.letzte.length], [1, 1, 1]);
  v = await k.rita.ok('redigierUebersicht');
  assert.deepEqual([rudiP(v).offen, rudiP(v).offen_betrag, rudiP(v).anzahl], [1, v.satz, 4]);
  assert.equal(k.rita.sql.letzte, abfragen, 'gleich viele Abfragen mit mehr Abrechnungen (nicht pro Person)');
  // eine Abrechnung ohne Redigieren setzt nichts zurück
  const knote = await rudi.ok('abrechnungAbschicken', [await rudi.ok('leistungSpeichern', { kategorie: 'text', titel: 'Kolumne', veroeffentlichung: '2026-10-01', betrag: 15 })]);
  assert.equal(rudiP(await k.rita.ok('redigierUebersicht')).offen, 1);
  await k.rita.ok('ablehnen', knote.id, 'Nur zum Testen');
  // zurückgegeben: zählt nicht als abgerechnet, alles wieder offen
  await k.rita.ok('ablehnen', rnote.id, 'Bitte Zeitraum angeben');
  v = await k.rita.ok('redigierUebersicht');
  assert.deepEqual([rudiP(v).offen, rudiP(v).letzte_abrechnung], [4, null]);
  eigen = await rudi.ok('redigierStand');
  assert.deepEqual([eigen.anzahl, eigen.seit], [4, null], 'zurückgegeben: wieder alles offen');
  assert.ok(eigen.erster < rnote.eingereicht_am);
  await rudi.ok('redigiertRueckgaengig');

  // Abrechnung am Tag X nur bis gestern („Redigiert bis“): was danach gezählt wurde, bleibt offen
  const gestern = wien(new Date(Date.now() - 86400000));
  const bnote = await rudi.ok('abrechnungAbschicken', [await rudi.ok('leistungSpeichern', { kategorie: 'redigieren', anzahl: 5, veroeffentlichung: gestern })]);
  v = await k.rita.ok('redigierUebersicht');
  assert.deepEqual([rudiP(v).offen, rudiP(v).letzte_abrechnung.bis, rudiP(v).letzte_abrechnung.am], [3, gestern, bnote.eingereicht_am]);
  eigen = await rudi.ok('redigierStand');
  assert.deepEqual([eigen.anzahl, eigen.abgerechnet_bis], [3, gestern]);
  await k.rita.ok('ablehnen', bnote.id, 'Nur zum Testen');

  // Admin trägt von Hand nach oder zieht ab – nur mit Grund, nachvollziehbar
  const rudiId = rudiP(v).nutzer_id;
  assert.equal(v.darf_nachtragen, false, 'Redaktion darf nicht nachtragen');
  assert.equal((await k.rita.aufruf('redigierNachtragen', rudiId, 2, 'vergessen')).status, 403);
  assert.match((await k.admin.aufruf('redigierNachtragen', rudiId, 2, ' ')).fehler, /Kommentar/);
  assert.match((await k.admin.aufruf('redigierNachtragen', rudiId, 0, 'vergessen')).fehler, /nicht 0/);
  assert.match((await k.admin.aufruf('redigierNachtragen', rudiId, 1.5, 'vergessen')).fehler, /ganze Zahl/);
  assert.match((await k.admin.aufruf('redigierNachtragen', rudiId, -4, 'zu viel')).fehler, /nur 3 Texte offen/);
  assert.match((await k.admin.aufruf('redigierNachtragen', rudiId, 2, 'vergessen', '2099-01')).fehler, /Monat/);
  assert.match((await k.admin.aufruf('redigierNachtragen', 'gibtsnicht', 2, 'vergessen')).fehler, /Person/);
  let nt = await k.admin.ok('redigierNachtragen', rudiId, 2, 'Zwei Texte vergessen');
  assert.equal(nt.darf_nachtragen, true);
  assert.deepEqual([rudiP(nt).offen, rudiP(nt).nachgetragen, rudiP(nt).anzahl], [5, 2, 5]);
  assert.deepEqual([nt.nachtraege[0].name, nt.nachtraege[0].anzahl, nt.nachtraege[0].kommentar], ['Rudi Rotstift', 2, 'Zwei Texte vergessen']);
  assert.ok(nt.nachtraege[0].von && nt.nachtraege[0].am, 'wer und wann');
  eigen = await rudi.ok('redigierStand');
  assert.deepEqual([eigen.anzahl, eigen.letzte[0].quelle, eigen.letzte[0].anzahl, eigen.letzte[0].kommentar], [5, 'nachtrag', 2, 'Zwei Texte vergessen']);
  // „Rückgängig“ der Person nimmt nur Eigenes zurück, nicht den Nachtrag
  st = await rudi.ok('redigiertRueckgaengig');
  assert.deepEqual([st.anzahl, st.letzte[0].quelle], [4, 'nachtrag']);
  await rudi.ok('redigiertZaehlen');
  nt = await k.admin.ok('redigierNachtragen', rudiId, '-2', 'Doppelt gezählt');
  assert.deepEqual([rudiP(nt).offen, rudiP(nt).nachgetragen, nt.nachtraege[0].anzahl], [3, 0, -2]);
  assert.equal((await rudi.ok('redigierStand')).anzahl, 3);

  // neuer Schlüssel (z. B. für Claude oder eine neu installierte Erweiterung): der alte gilt dann nicht mehr
  const { schluessel: zweiter } = await rudi.ok('redigierSchluesselErstellen');
  assert.notEqual(zweiter, schluessel);
  assert.equal((await melden(schluessel, 'redigierStand', [])).status, 401, 'alter Schlüssel ungültig');
  assert.equal((await melden(zweiter, 'redigierStand', [])).daten.anzahl, 3);
  assert.equal((await rudi.ok('redigierSchluessel')).vorhanden, true);

  // Schlüssel zurückziehen, Zähler wieder aus
  await rudi.ok('redigierSchluesselWiderrufen');
  assert.equal((await melden(zweiter)).status, 401);
  await k.admin.ok('einstellungenSpeichern', { ...basis, redigier_zaehler: false });
  assert.match((await rudi.aufruf('redigierStand')).fehler, /noch nicht eingeschaltet/);
  await k.admin.ok('nutzerLoeschen', (await k.admin.ok('nutzerListe')).find((n) => n.email === 'rudi@example.org').id);
});

test('Redigieren: Nachweis (PDF, Word …) anhängen, Redaktion sieht ihn, nur beim Redigieren', async () => {
  const z = await k.admin.ok('nutzerAnlegen', { vorname: 'Nina', nachname: 'Nachweis', email: 'nina@example.org', rollen: ['redigieren'] });
  const nina = client();
  await anmeldenMitNeuemPasswort(nina, 'nina@example.org', z.passwort);
  await nina.ok('profilSpeichern', {
    vorname: 'Nina', nachname: 'Nachweis', email: 'nina@example.org', strasse: 'Weg 4', plz_ort: '1010 Wien',
    kontoinhaber: 'Nina Nachweis', iban: AT_IBAN, campus_a_profil: `https://campus-a.at/profil/${CAMPUS_A_PROFIL}`,
  });
  const pid = await nina.ok('leistungSpeichern', { kategorie: 'redigieren', anzahl: 3, veroeffentlichung: '2026-10-01' });
  assert.equal(typeof pid, 'string', 'liefert die Id der Leistung');
  const pdf = Buffer.from('%PDF-1.4\nTexte: A, B, C\n%%EOF\n');
  const d = await nina.ok('nachweisHochladen', pid, '../../Liste Oktober.pdf', pdf.toString('base64'));
  assert.equal(d.name, 'Liste Oktober.pdf', 'kein Pfad im Namen');
  assert.equal(d.groesse, pdf.length);
  assert.match((await nina.aufruf('nachweisHochladen', pid, 'virus.exe', 'QQ==')).fehler, /Datei geht nicht/);
  assert.match((await nina.aufruf('nachweisHochladen', pid, 'leer.pdf', '')).fehler, /leer/);
  assert.match((await nina.aufruf('nachweisHochladen', pid, 'gross.pdf', Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64'))).fehler, /zu groß/);
  await nina.ok('nachweisHochladen', pid, 'Liste.docx', Buffer.from('PK word').toString('base64'));
  // nur Redigieren, nur eigene Leistungen
  const kol = await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Mit Nachweis?', veroeffentlichung: '2026-10-02', betrag: 15 });
  assert.match((await k.anna.aufruf('nachweisHochladen', kol, 'a.pdf', 'QQ==')).fehler, /nur beim Redigieren/);
  await k.anna.ok('leistungLoeschen', kol);
  assert.equal((await k.anna.aufruf('nachweisHochladen', pid, 'a.pdf', 'QQ==')).status, 404);
  assert.equal((await k.anna.aufruf('nachweisLaden', d.id)).status, 403, 'fremde Autor:innen nicht');
  assert.equal((await k.rita.aufruf('nachweisLaden', d.id)).status, 403, 'Entwürfe sieht die Redaktion nicht');
  const [p] = await nina.ok('meineLeistungen');
  assert.deepEqual(p.nachweise.map((x) => x.name), ['Liste Oktober.pdf', 'Liste.docx']);
  const geladen = await nina.ok('nachweisLaden', d.id);
  assert.deepEqual([geladen.typ, Buffer.from(geladen.inhalt, 'base64').equals(pdf)], ['application/pdf', true]);

  // abgeschickt: Redaktion sieht und lädt ihn, Löschen geht nicht mehr
  const note = await nina.ok('abrechnungAbschicken', [pid]);
  assert.equal(note.positionen[0].nachweise.length, 2);
  const fuerRita = await k.rita.ok('note', note.id);
  assert.equal(fuerRita.positionen[0].nachweise[0].name, 'Liste Oktober.pdf');
  assert.ok(Buffer.from((await k.rita.ok('nachweisLaden', d.id)).inhalt, 'base64').equals(pdf));
  assert.equal((await nina.aufruf('nachweisLoeschen', d.id)).status, 404);
  // zurückgegeben: Nachweise kommen mit zurück, die Abrechnung behält ihre
  await k.rita.ok('ablehnen', note.id, 'Bitte Anzahl prüfen');
  const [zurueck] = await nina.ok('meineLeistungen');
  assert.deepEqual(zurueck.nachweise.map((x) => x.name), ['Liste Oktober.pdf', 'Liste.docx']);
  assert.notEqual(zurueck.nachweise[0].id, d.id);
  await nina.ok('nachweisLoeschen', zurueck.nachweise[1].id);
  assert.equal((await k.rita.ok('note', note.id)).positionen[0].nachweise.length, 2);
  // Kategorie gewechselt oder gelöscht: Nachweise weg
  await nina.ok('leistungSpeichern', { id: zurueck.id, kategorie: 'text', titel: 'Doch Kolumne', veroeffentlichung: '2026-10-01', betrag: 15, medium: 'campus-a' });
  assert.equal(php.sql('select count(*) n from nachweise where position_id = ?', [zurueck.id]).zeilen[0].n, 0);
  await k.admin.ok('noteLoeschen', note.id);
  assert.equal(php.sql('select count(*) n from nachweise where id = ?', [d.id]).zeilen[0].n, 0, 'mit der Abrechnung gelöscht');
  await k.admin.ok('nutzerLoeschen', (await nina.ok('aktuellerNutzer')).id);
});

test('Rückfrage: Redaktion fragt nach, Autor:in antwortet im Chat, E-Mails, Zähler', async () => {
  await k.bert.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Unklarer Text', veroeffentlichung: '2026-10-03', betrag: 15 });
  const [p] = (await k.bert.ok('meineLeistungen')).filter((x) => x.titel === 'Unklarer Text');
  const note = await k.bert.ok('abrechnungAbschicken', [p.id]);
  assert.deepEqual([note.rueckfrage, note.nachrichten], [null, 0]);
  // Autor:in kann nicht von sich aus anfangen, fremde schon gar nicht
  assert.match((await k.bert.aufruf('rueckfrageBeantworten', note.id, 'Hallo?')).fehler, /keine Rückfrage/);
  assert.equal((await k.bert.aufruf('nachfragen', note.id, 'Frage')).status, 403);
  assert.match((await k.rita.aufruf('nachfragen', note.id, '  ')).fehler, /leer/);

  await k.rita.ok('nachfragen', note.id, 'Welcher Artikel ist „Unklarer Text“?');
  const frage = await mailAbwarten(php.smtp, (m) => m.an === 'bert@example.org' && m.betreff === `Rückfrage zu deiner Prämienabrechnung ${note.nummer}`);
  assert.ok(frage.text.includes('Welcher Artikel ist „Unklarer Text“?'));
  assert.equal((await k.bert.ok('navZaehler')).rueckfragen, 1);
  const n1 = (await k.bert.ok('meineNoten')).find((x) => x.id === note.id);
  assert.deepEqual([n1.status, n1.rueckfrage, n1.nachrichten], ['eingereicht', 'offen', 1], 'Abrechnung bleibt, wie sie ist');
  assert.equal((await k.anna.aufruf('nachrichten', note.id)).status, 403, 'andere Autor:innen sehen nichts');
  const liste = await k.rita.ok('redaktionListe', { rueckfrage: true });
  assert.ok(liste.noten.every((x) => x.rueckfrage) && liste.noten.some((x) => x.id === note.id));
  assert.equal(liste.rueckfragen.offen, 1);

  await k.bert.ok('rueckfrageBeantworten', note.id, 'Der über den Mensa-Streik.');
  const antwort = await mailAbwarten(php.smtp, (m) => m.an === 'rita@example.org' && m.betreff.startsWith('Antwort von Bert'));
  assert.ok(antwort.text.includes('Mensa-Streik'));
  assert.equal((await k.rita.ok('navZaehler')).antworten, 1);
  assert.equal((await k.bert.ok('navZaehler')).rueckfragen, 0);
  const chat = await k.rita.ok('nachrichten', note.id);
  assert.deepEqual(chat.map((m) => [m.von_redaktion, m.ich, m.text]),
    [[true, true, 'Welcher Artikel ist „Unklarer Text“?'], [false, false, 'Der über den Mensa-Streik.']]);
  assert.ok((await k.rita.ok('verlaufVon', note.id)).some((v) => v.aktion === 'antwort'));

  // geklärt markieren, oder Annehmen beendet die Rückfrage; danach kein Schreiben mehr
  await k.rita.ok('rueckfrageErledigt', note.id);
  assert.equal((await k.rita.ok('note', note.id)).rueckfrage, null);
  await k.rita.ok('nachfragen', note.id, 'Und das Datum stimmt?');
  await k.rita.ok('annehmen', note.id);
  const n2 = await k.bert.ok('note', note.id);
  assert.deepEqual([n2.rueckfrage, n2.nachrichten], [null, 3], 'Verlauf bleibt lesbar');
  assert.equal((await k.bert.ok('nachrichten', note.id)).length, 3);
  // angenommen: Antworten geht noch (die Redaktion sieht „Antwort da“), bezahlt nicht mehr
  await k.bert.ok('rueckfrageBeantworten', note.id, 'Ja, stimmt.');
  assert.equal((await k.rita.ok('note', note.id)).rueckfrage, 'beantwortet');
  await k.kasse.ok('alsBezahltMarkieren', note.id, new Date().toISOString().slice(0, 10));
  // mit der Zahlung ist die Rückfrage erledigt – kein Zähler bleibt hängen
  assert.equal((await k.rita.ok('note', note.id)).rueckfrage, null);
  assert.equal((await k.rita.ok('navZaehler')).antworten, 0);
  assert.match((await k.bert.aufruf('rueckfrageBeantworten', note.id, 'Noch was')).fehler, /schon erledigt/);
  assert.match((await k.rita.aufruf('nachfragen', note.id, 'Noch was')).fehler, /nicht bezahlt/);
  await k.admin.ok('noteLoeschen', note.id);
  assert.equal(php.sql('select count(*) n from nachrichten where note_id = ?', [note.id]).zeilen[0].n, 0, 'mit der Abrechnung gelöscht');
});

test('E-Mails: Anfrage, Zugang, Einreichen, Annehmen, Ablehnen, Bezahlen', async () => {
  const mail = (an, betreff) => mailAbwarten(php.smtp, (m) => m.an === an && betreff.test(m.betreff));
  const anfrage = await mail('admin@example.org', /^Neue Zugangsanfrage: Anna Autorin$/);
  assert.ok(anfrage, 'Zugangsanfrage an das Admin-Konto');
  assert.match(anfrage.text, /Nachricht: „Hallo“/);
  assert.match(anfrage.html, /href="https:\/\/honorare\.example\.org\/#\/admin\/anfragen"/);

  const zugang = await mail('anna@example.org', /^Dein Zugang zu den Anerkennungsprämien$/);
  assert.ok(zugang?.text.includes(k.zugang['anna@example.org'].passwort), 'Startpasswort in der Willkommens-Mail');

  const nummer = k.note.nummer;
  const redaktion = await mail('rita@example.org', new RegExp(`^Neue Prämienabrechnung von Anna Müller \\(${nummer}\\)$`));
  assert.ok(redaktion, 'neue Prämienabrechnung an das Konto der Redaktion');
  assert.ok(!php.smtp.mails.some((m) => m.an === 'admin@example.org' && m.betreff.startsWith('Neue Prämienabrechnung')), 'reine Admins: aus, solange nicht eingeschaltet');
  assert.match(redaktion.html, new RegExp(`#/redaktion/${k.note.id}`));
  assert.match(redaktion.text, /Kolumne 1 \(01\.09\.2026\): € 15,00/);
  assert.match(redaktion.text, /Gesamt: € 75,50/);
  assert.ok(!redaktion.text.includes('AT61'), 'keine IBAN in der Mail an die Redaktion');
  assert.ok(await mail('anna@example.org', new RegExp(`^Deine Prämienabrechnung ${nummer} ist eingegangen$`)), 'Eingangsbestätigung');

  const angenommen = await mail('anna@example.org', new RegExp(`^Prämienabrechnung ${nummer} angenommen$`));
  assert.match(angenommen.text, /Betrag geändert bei „Interview“: € 60,50 → € 50,00 \(Laut Vereinbarung\)/);
  assert.ok(await mail('kasse@example.org', new RegExp(`^Zur Zahlung: ${nummer} \\(€ 65,00\\)$`)), 'an die Buchhaltung');
  assert.ok(await mail('anna@example.org', new RegExp(`^Prämienabrechnung ${nummer} bezahlt$`)), 'bezahlt');

  const abgelehnt = await mail('bert@example.org', /bitte überarbeiten$/);
  assert.match(abgelehnt.text, /Begründung der Redaktion:\nNicht erschienen/);
  assert.match(abgelehnt.html, /#\/leistungen/);
  // Gestaltung: Kopf in Markenfarbe, Knopf, Textfassung
  assert.match(redaktion.html, /background:#0f6b66/);
  assert.match(redaktion.html, /Prämienabrechnung prüfen/);
  assert.ok(php.smtp.mails.every((m) => m.text && m.html), 'jede Mail mit Text- und HTML-Fassung');
});

test('Benachrichtigungen: jedes Konto wählt selbst', async () => {
  const rita = await k.rita.ok('aktuellerNutzer');
  assert.deepEqual(rita.benachrichtigungen, {}, 'ohne eigene Wahl: Standard');
  // nur Arten der eigenen Rollen werden gespeichert
  const neu = await k.rita.ok('benachrichtigungenSpeichern', { neue_note: false, bezahlt: false, quatsch: true });
  assert.deepEqual(neu.benachrichtigungen, { neue_note: false });
  const anna = await k.anna.ok('benachrichtigungenSpeichern', { eingang: false });
  assert.deepEqual(anna.benachrichtigungen, { eingang: false });
  // Admin schaltet die Redaktions-Mails für sich ein
  await k.admin.ok('benachrichtigungenSpeichern', { neue_note: true });

  const vorher = php.smtp.mails.length;
  await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Wahl-Test', veroeffentlichung: '2026-09-21', betrag: 15 });
  const p = (await k.anna.ok('meineLeistungen')).find((x) => x.titel === 'Wahl-Test');
  const note = await k.anna.ok('abrechnungAbschicken', [p.id]);
  const admin = await mailAbwarten(php.smtp, (m) => m.an === 'admin@example.org' && m.betreff.includes(note.nummer));
  assert.ok(admin, 'Admin hat es eingeschaltet');
  await k.anna.ok('aktuellerNutzer'); // nächste Anfrage: die Mails der vorigen sind sicher verschickt
  const neueMails = php.smtp.mails.slice(vorher).filter((m) => m.betreff.includes(note.nummer));
  assert.ok(!neueMails.some((m) => m.an === 'rita@example.org'), 'Rita hat neue Prämienabrechnungen ausgeschaltet');
  assert.ok(!neueMails.some((m) => m.an === 'anna@example.org'), 'Anna will keine Eingangsbestätigung');
  await k.rita.ok('ablehnen', note.id, 'Test');
  await k.rita.ok('benachrichtigungenSpeichern', { neue_note: true });
  await k.anna.ok('benachrichtigungenSpeichern', { eingang: true });
});

test('Wartungsmodus: nur Admins kommen hinein, alle anderen sehen den Hinweis', async () => {
  assert.equal((await k.rita.aufruf('wartungSetzen', true)).status, 403);
  const w = await k.admin.ok('wartungSetzen', true, 'Update läuft, gleich wieder da.');
  assert.equal(w.an, true);
  assert.equal(w.von, 'Alex Admin');
  const r = await k.rita.aufruf('redaktionListe', {});
  assert.deepEqual([r.status, r.wartung], [503, 'Update läuft, gleich wieder da.']);
  assert.equal((await k.rita.aufruf('aktuellerNutzer')).status, 503);
  assert.equal((await client().aufruf('aktuellerNutzer')).status, 503, 'auch ohne Anmeldung');
  assert.equal((await client().aufruf('rechtliches')).status, 200, 'Impressum bleibt lesbar');
  assert.equal((await client().aufruf('anmelden', 'rita@example.org', 'geheim12345')).status, 503, 'nur Admins können sich anmelden');
  const admin2 = client();
  await admin2.ok('anmelden', 'admin@example.org', 'admin-passwort-1');
  assert.equal((await admin2.ok('aktuellerNutzer')).wartung, true, 'Admins sehen, dass er an ist');
  assert.ok(!('wartung' in (await k.admin.ok('einstellungen'))));
  await k.admin.ok('wartungSetzen', false);
  assert.equal((await k.rita.aufruf('redaktionListe', {})).status, 200);
  assert.equal((await k.rita.ok('aktuellerNutzer')).wartung, undefined);
  assert.ok((await k.admin.ok('protokoll', { suche: 'Wartungsmodus' })).eintraege.length >= 2);
});

test('Warn-Mail an Admins bei Fehlern im Protokoll (höchstens eine pro Stunde)', async () => {
  php.sql("update einstellungen set wert = json_object('bis', (select max(id) from protokoll), 'zeit', 0) where schluessel = 'warnmail'");
  php.sql("insert into protokoll (zeit, stufe, bereich, text, wer, ip) values (?, 'fehler', 'sicherung', 'Tägliche Sicherung fehlgeschlagen: Platte voll', '', '')", [new Date().toISOString()]);
  await k.admin.ok('statistik'); // danach läuft die Hintergrundarbeit
  const m = await mailAbwarten(php.smtp, (x) => x.an === 'admin@example.org' && x.betreff === 'Probleme in der Anerkennungsprämien-App');
  assert.ok(m.text.includes('Tägliche Sicherung fehlgeschlagen: Platte voll'));
  assert.ok(m.html.includes('#/admin/protokoll'));
  assert.ok(!php.smtp.mails.some((x) => x.an === 'rita@example.org' && x.betreff === m.betreff), 'nur an Admins');
  // gleich danach: gesammelt, keine zweite Mail
  php.sql("insert into protokoll (zeit, stufe, bereich, text, wer, ip) values (?, 'fehler', 'system', 'Noch ein Fehler', '', '')", [new Date().toISOString()]);
  await k.admin.ok('statistik');
  await k.admin.ok('statistik');
  assert.equal(php.smtp.mails.filter((x) => x.betreff === m.betreff).length, 1);
  // nach einer Stunde kommt der gesammelte Fehler
  php.sql("update einstellungen set wert = json_set(wert, '$.zeit', 0) where schluessel = 'warnmail'");
  await k.admin.ok('statistik');
  const m2 = await mailAbwarten(php.smtp, (x) => x.betreff === m.betreff && x.text.includes('Noch ein Fehler'));
  assert.ok(!m2.text.includes('Platte voll'), 'jeder Fehler nur einmal');
});

test('Admin: Note löschen mit Protokoll, Export ohne Passwörter', async () => {
  assert.equal((await k.rita.aufruf('noteLoeschen', k.note.id)).status, 403);
  await k.admin.ok('noteLoeschen', k.note.id);
  assert.equal((await k.admin.ok('loeschprotokoll'))[0].nummer, k.note.nummer);
  const exp = await k.admin.ok('exportieren');
  assert.ok(!exp.includes('$2y$') && !exp.includes('scrypt$'), 'keine Passwort-Hashes');
  assert.ok(!exp.includes('smtp-geheim'), 'kein Passwort des Mail-Postfachs');
});

test('Impressum und Datenschutz: Betreiber, öffentlich lesbar, Hinweis bestätigen', async () => {
  const gast = client();
  const leer = await gast.ok('rechtliches');
  assert.equal(leer.betreiber.name, '', 'ohne Anmeldung lesbar, Standard ohne Betreiber');
  assert.match(leer.betreiber.hoster, /World4You/);
  const basisDaten = { empfaenger: { name: 'campus a Medien GmbH' }, datenschutzKontakt: 'datenschutz@example.org' };
  const betreiber = { name: 'Max Muster', anschrift: 'Weg 1\n1010 Wien', email: 'max@example.org', extern: true };
  assert.match((await k.admin.aufruf('einstellungenSpeichern', { ...basisDaten, betreiber: { ...betreiber, email: 'x' } })).fehler, /Betreibers/);
  assert.equal((await k.rita.aufruf('einstellungenSpeichern', { ...basisDaten, betreiber })).status, 403);
  await k.admin.ok('einstellungenSpeichern', { ...basisDaten, betreiber });
  const r = await gast.ok('rechtliches');
  assert.equal(r.betreiber.name, 'Max Muster');
  assert.equal(r.betreiber.anschrift, 'Weg 1\n1010 Wien');
  assert.equal(r.datenschutzKontakt, 'datenschutz@example.org');
  assert.ok(r.betreiber.stand, 'Stand gesetzt');
  assert.equal(r.empfaenger.name, 'campus a Medien GmbH');
  assert.equal(r.empfaenger.iban, undefined);

  // Hinweis zur Kenntnis nehmen; nur bei wichtigen Änderungen gilt ein neuer Stand
  assert.equal((await gast.aufruf('hinweisBestaetigen')).status, 401);
  const anna = await k.anna.ok('hinweisBestaetigen');
  assert.ok(anna.hinweis_bestaetigt_am >= r.betreiber.stand);
  await k.admin.ok('einstellungenSpeichern', { ...basisDaten, betreiber: { ...betreiber, telefon: '0660 123' } });
  assert.equal((await gast.ok('rechtliches')).betreiber.stand, r.betreiber.stand, 'Telefon ändert den Stand nicht');
  await new Promise((ok) => setTimeout(ok, 5));
  await k.admin.ok('einstellungenSpeichern', { ...basisDaten, betreiber: { ...betreiber, anschrift: 'Neu 2, 1020 Wien' } });
  assert.ok((await gast.ok('rechtliches')).betreiber.stand > anna.hinweis_bestaetigt_am, 'neue Anschrift: neu bestätigen');
  // auch für Angemeldete über die Einstellungen
  assert.equal((await k.anna.ok('einstellungen')).betreiber.name, 'Max Muster');
});

test('Erinnerung zum Monatsende: einmal pro Monat an alle mit gespeicherten Leistungen', async () => {
  const e = await k.admin.ok('einstellungen');
  assert.equal(e.erinnerung_tage, 0);
  assert.match((await k.admin.aufruf('einstellungenSpeichern', { ...e, erinnerung_tage: 40 })).fehler, /0 bis 31/);
  const id = await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Vergessen?', veroeffentlichung: '2026-10-20', betrag: 15 });
  await k.admin.ok('einstellungenSpeichern', { ...e, erinnerung_tage: 31 }); // 31: heute ist sicher „vor Monatsende“
  await k.admin.ok('statistik');
  const m = await mailAbwarten(php.smtp, (x) => x.an === 'anna@example.org' && /^Monatsende .*nicht eingereicht$/.test(x.betreff));
  assert.ok(m.text.includes('#/leistungen'));
  await k.admin.ok('statistik');
  await k.admin.ok('statistik');
  assert.equal(php.smtp.mails.filter((x) => x.an === 'anna@example.org' && x.betreff === m.betreff).length, 1, 'nur einmal pro Monat');
  assert.ok(!php.smtp.mails.some((x) => x.an === 'rita@example.org' && x.betreff.startsWith('Monatsende')), 'nur wer Leistungen gespeichert hat');
  assert.ok((await k.admin.ok('protokoll', { suche: 'Erinnerung zum Monatsende' })).eintraege.length);
  await k.admin.ok('einstellungenSpeichern', { ...e, erinnerung_tage: 0 });
  await k.anna.ok('leistungLoeschen', id);
});

test('Admin: Als Person ansehen – nur lesen, nur in dieser Sitzung, nicht für Admins', async () => {
  const liste = await k.admin.ok('nutzerListe');
  const anna = liste.find((n) => n.email === 'anna@example.org');
  const rita = liste.find((n) => n.email === 'rita@example.org');
  assert.equal((await k.rita.aufruf('ansichtStarten', anna.id)).status, 403, 'nur Admins');
  const admin = client();
  await admin.ok('anmelden', 'admin@example.org', 'admin-passwort-1');
  assert.match((await admin.aufruf('ansichtStarten', (await admin.ok('aktuellerNutzer')).id)).fehler, /eigenes Konto/);
  await admin.ok('ansichtStarten', anna.id);
  const ich = await admin.ok('aktuellerNutzer');
  assert.deepEqual([ich.email, ich.ansicht_von], ['anna@example.org', 'Alex Admin']);
  assert.ok(Array.isArray(await admin.ok('meineNoten')), 'lesen geht');
  const r = await admin.aufruf('leistungSpeichern', { kategorie: 'kolumne', titel: 'X', veroeffentlichung: '2026-10-01', betrag: 15 });
  assert.equal(r.status, 403);
  assert.match(r.fehler, /ändern geht dabei nicht/);
  assert.equal((await admin.aufruf('nutzerListe')).status, 403, 'auch keine Admin-Funktionen');
  assert.equal((await k.admin.ok('aktuellerNutzer')).email, 'admin@example.org', 'andere Sitzungen des Admins unberührt');
  await admin.ok('ansichtBeenden');
  assert.equal((await admin.ok('aktuellerNutzer')).ansicht_von, undefined);
  assert.ok((await admin.ok('nutzerListe')).length);
  // Admin-Konten nicht
  await k.admin.ok('rollenSetzen', rita.id, ['redaktion', 'admin']);
  assert.match((await admin.aufruf('ansichtStarten', rita.id)).fehler, /Admin-Konten/);
  await k.admin.ok('rollenSetzen', rita.id, ['redaktion']);
  assert.ok((await k.admin.ok('protokoll', { suche: 'Ansehen als' })).eintraege.length >= 2);
});

test('Funktionstest: ganzer Ablauf mit Testkonten, danach ist nichts mehr da', async () => {
  assert.equal((await k.rita.aufruf('funktionstest')).status, 403);
  const zaehlen = () => php.sql('select (select count(*) from nutzer) n, (select count(*) from noten) a, (select count(*) from mails) m').zeilen[0];
  const vorher = zaehlen();
  const r = await k.admin.ok('funktionstest');
  assert.equal(r.ok, true, JSON.stringify(r.schritte.filter((x) => x.stufe !== 'ok')));
  assert.deepEqual(r.schritte.map((x) => x.titel), ['Testkonten anlegen', 'Leistungen speichern', 'Prämienabrechnung einreichen',
    'Redaktion sieht die Abrechnung', 'Rückfrage und Antwort', 'Prüfen und annehmen', 'Buchhaltung bezahlt', 'Zahlungsavis (PDF)',
    'E-Mails vorbereitet', 'Aufgeräumt']);
  const nachher = zaehlen();
  assert.equal(nachher.n, vorher.n);
  assert.equal(nachher.a, vorher.a);
  assert.ok(!php.smtp.mails.some((m) => m.an.endsWith('@example.invalid')), 'keine E-Mail verschickt');
  assert.ok((await k.admin.ok('protokoll', { suche: 'Funktionstest' })).eintraege.some((e) => e.text.includes('alles in Ordnung')));
});

test('Sicherung zurückspielen: Stand davor wird gesichert, Daten wie in der Sicherung', async () => {
  const s = await k.admin.ok('jetztSichern');
  const id = await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Nach der Sicherung', veroeffentlichung: '2026-10-21', betrag: 15 });
  assert.equal((await k.rita.aufruf('sicherungZurueckspielen', s.name, 'WIEDERHERSTELLEN')).status, 403);
  assert.match((await k.admin.aufruf('sicherungZurueckspielen', s.name, 'ja')).fehler, /WIEDERHERSTELLEN/);
  assert.equal((await k.admin.aufruf('sicherungZurueckspielen', 'honorarnoten-1999-01-01.sqlite', 'WIEDERHERSTELLEN')).status, 404);
  await new Promise((r) => setTimeout(r, 1100)); // eigener Dateiname (Sekunde) für die Sicherung „davor“
  const r = await k.admin.ok('sicherungZurueckspielen', s.name, 'WIEDERHERSTELLEN');
  assert.ok(r.vorher.startsWith('honorarnoten-') && r.vorher !== s.name);
  assert.ok(!(await k.anna.ok('meineLeistungen')).some((p) => p.id === id), 'Stand der Sicherung');
  assert.ok((await k.admin.ok('sicherungen')).liste.some((x) => x.name === r.vorher), 'Stand davor gesichert');
  assert.ok((await k.admin.ok('protokoll', { suche: 'zurückgespielt' })).eintraege.length);
  assert.ok((await k.admin.ok('nutzerListe')).length > 3, 'Konten wieder da, Admin bleibt angemeldet');
});

test('Ablaufzeiten (für die Prognose) und „Was ist neu?“ gesehen', async () => {
  const z = await k.anna.ok('ablaufZeiten');
  assert.ok('pruefung_tage' in z && 'zahlung_tage' in z && typeof z.anzahl === 'number');
  assert.ok(z.anzahl < 3 ? z.zahlung_tage === null : z.zahlung_tage >= 0, 'erst ab drei bezahlten Abrechnungen');
  assert.equal((await client().aufruf('ablaufZeiten')).status, 401);
  assert.equal((await k.anna.ok('aktuellerNutzer')).neuigkeiten_gesehen, null);
  assert.match((await k.anna.aufruf('neuigkeitenGesehen', "x'; drop table nutzer;--")).fehler, /Ungültig/);
  await k.anna.ok('neuigkeitenGesehen', '2026-10-29');
  assert.equal((await k.anna.ok('aktuellerNutzer')).neuigkeiten_gesehen, '2026-10-29');
});

test('Kommandozentrale: Zustand, Messwerte je Stunde, Leistungstest, Wartungsaktionen – nur für Admins', async () => {
  for (const f of ['serverStatus', 'leistungstest']) assert.equal((await k.rita.aufruf(f)).status, 403);
  assert.equal((await k.rita.aufruf('serverAktion', 'aufraeumen')).status, 403);
  const s = await k.admin.ok('serverStatus');
  assert.ok(s.pruefungen.length >= 8 && s.pruefungen.every((p) => ['ok', 'warnung', 'fehler'].includes(p.stufe) && p.titel && p.text));
  assert.equal(s.auslastung.stunden.length, 48);
  assert.ok(s.auslastung.anfragen_24h > 10, 'jede Anfrage wird gezählt');
  assert.ok(s.auslastung.stunden.at(-1).anfragen > 0 && s.auslastung.stunden.at(-1).mittel_ms >= 0);
  // die Tests laufen mit SQLite und (in GitHub Actions) noch einmal mit MySQL
  const mysql = s.datenbank.typ === 'MySQL/MariaDB';
  assert.ok(mysql || s.datenbank.typ === 'SQLite', s.datenbank.typ);
  assert.ok(s.datenbank.schema >= (mysql ? 12 : 19), `Schema ${s.datenbank.schema}`);
  assert.ok(s.datenbank.groesse > 0 && s.datenbank.tabellen.messwerte >= 1);
  assert.ok(s.php.version && typeof s.php.erweiterungen.mbstring === 'boolean');
  assert.ok(!JSON.stringify(s).includes('smtp-geheim'), 'kein Passwort');

  const t = await k.admin.ok('leistungstest');
  const namen = t.ergebnisse.map((e) => e.titel);
  for (const n of ['Datenbank lesen', 'Datenbank schreiben', 'Rechenleistung', 'Dateien', 'PDF erstellen', 'campus-a-college.at', 'Mailserver']) assert.ok(namen.includes(n), n);
  assert.ok(t.ergebnisse.every((e) => ['ok', 'warnung', 'fehler'].includes(e.stufe)));
  assert.equal(t.ergebnisse.find((e) => e.titel === 'Mailserver').stufe === 'fehler', false, 'Test-Mailserver erreichbar');
  assert.equal(php.sql("select count(*) n from versuche where schluessel like 'leistungstest-%'").zeilen[0].n, 0, 'räumt hinter sich auf');
  for (const n of ['Datenbank-Verbindung', 'Antwort vor Hintergrundarbeit', 'OPcache']) assert.ok(namen.includes(n), n);
  assert.match(t.ergebnisse.find((e) => e.titel === 'Mailserver').text, /Verbindung \d/, 'Schritte des Mailservers mit Zeiten');

  // jede Anfrage: Phasen im Server-Timing-Header und im Anfrage-Protokoll
  const res = await fetch(`${basis}/api/ping`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Honorare': '1' }, body: '{}' });
  assert.equal(res.status, 401);
  const st = res.headers.get('server-timing');
  assert.match(st, /start;dur=[\d.]+/);
  assert.match(st, /gesamt;dur=[\d.]+/);
  assert.match(st, /sql;dur=[\d.]+;desc="\d+ SQL-Abfragen"/);
  for (let i = 0; i < 3; i++) await k.admin.ok('ping');
  assert.equal((await k.rita.aufruf('anfrageAnalyse')).status, 403);
  const a = await k.admin.ok('anfrageAnalyse', 24);
  assert.ok(a.anzahl > 10);
  assert.deepEqual(a.phasen.map((x) => x.schluessel), ['ms_start', 'ms_db', 'ms_sitzung', 'ms_funktion', 'sql_ms', 'ms_gesamt', 'ms_hintergrund']);
  assert.ok(a.phasen.every((x) => x.max >= x.p95 && x.p95 >= x.p50 && x.p50 >= 0));
  const ping = a.je_funktion.find((f) => f.funktion === 'ping');
  assert.ok(ping && ping.anzahl >= 3 && ping.sql_anzahl >= 1, 'ping: Sitzung prüfen braucht Abfragen');
  assert.ok(a.hintergrund.some((h) => h.aufgabe === 'mails'), 'Mailversand im Hintergrund gemessen');
  assert.ok(a.langsamste.length > 0 && a.langsamste[0].ms_gesamt >= a.langsamste.at(-1).ms_gesamt);
  assert.ok(a.befunde.length > 0 && a.befunde.every((b) => b.titel && b.text));

  assert.match(await k.admin.ok('serverAktion', 'artikel_neu'), /Artikellisten/);
  assert.match(await k.admin.ok('serverAktion', 'aufraeumen'), /entfernt/);
  assert.match(await k.admin.ok('serverAktion', 'mails_wiederholen'), /neu versucht/);
  assert.match((await k.admin.aufruf('serverAktion', 'rm -rf')).fehler, /Unbekannte Aktion/);
  const andere = client();
  await andere.ok('anmelden', 'admin@example.org', 'admin-passwort-1');
  assert.match(await k.admin.ok('serverAktion', 'sitzungen_beenden'), /Sitzungen beendet/);
  assert.equal((await andere.aufruf('aktuellerNutzer')).daten, null, 'andere abgemeldet');
  assert.equal((await k.admin.ok('aktuellerNutzer')).email, 'admin@example.org', 'eigene Sitzung bleibt');
  assert.ok((await k.admin.ok('protokoll', { suche: 'Kommandozentrale' })).eintraege.length >= 4);
});

test('Push-Mitteilungen: Gerät anmelden, leerer Push mit VAPID, Mitteilung abholen, abgelaufenes Gerät fällt weg', async () => {
  // nachgebauter Push-Dienst (wie FCM/Mozilla/Apple): merkt sich die Anfragen, antwortet mit „status“
  const empfangen = [];
  let status = 201;
  const dienst = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { empfangen.push({ pfad: req.url, auth: req.headers.authorization, ttl: req.headers.ttl, body }); res.writeHead(status); res.end(); });
  });
  await new Promise((ok) => dienst.listen(0, '127.0.0.1', ok));
  const endpoint = `http://127.0.0.1:${dienst.address().port}/push/admin-handy`;
  const abo = { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
  const warten = async (n) => { for (let i = 0; i < 60 && empfangen.length < n; i++) await new Promise((ok) => setTimeout(ok, 50)); };
  try {
    const schluessel = await k.admin.ok('pushSchluessel');
    assert.match(schluessel, /^[A-Za-z0-9_-]{87}$/, 'unkomprimierter P-256-Schlüssel, base64url');
    assert.equal(await k.admin.ok('pushSchluessel'), schluessel, 'bleibt gleich');
    assert.equal((await k.admin.ok('einstellungen')).vapid, undefined, 'privater Schlüssel geht nie an den Browser');
    assert.match((await k.admin.aufruf('pushAbonnieren', { ...abo, endpoint: 'http://boese.example/x' })).fehler, /keine Push/);
    assert.match((await k.admin.aufruf('pushTest')).fehler, /keinem Gerät/);
    await k.admin.ok('pushAbonnieren', abo, 'Testhandy');

    // Probe-Mitteilung: leerer Push mit gültiger VAPID-Signatur
    await k.admin.ok('pushTest');
    await warten(1);
    assert.equal(empfangen.length, 1);
    assert.equal(empfangen[0].pfad, '/push/admin-handy');
    assert.equal(empfangen[0].body, '', 'kein Inhalt – der geht nicht über den Push-Dienst');
    const [, jwt, k64] = empfangen[0].auth.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k64, schluessel);
    const [kopf, inhalt, sig] = jwt.split('.');
    const claims = JSON.parse(Buffer.from(inhalt, 'base64url'));
    assert.equal(claims.aud, `http://127.0.0.1:${dienst.address().port}`);
    assert.ok(claims.exp > Date.now() / 1000);
    const roh = Buffer.from(schluessel, 'base64url');
    const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: roh.subarray(1, 33).toString('base64url'), y: roh.subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(verify('sha256', Buffer.from(`${kopf}.${inhalt}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'ES256-Signatur stimmt');

    // der Service Worker holt die Mitteilung ab – jede nur einmal, andere Konten sehen nichts
    assert.deepEqual((await k.admin.ok('pushAbholen', endpoint)).map((m) => [m.titel, m.ziel]), [['Push-Mitteilungen funktionieren ✓', '#/profil']]);
    assert.deepEqual(await k.admin.ok('pushAbholen', endpoint), []);
    const kasse = client();
    await kasse.ok('anmelden', 'kasse@example.org', 'geheim12345');
    assert.deepEqual(await kasse.ok('pushAbholen', endpoint), [], 'fremdes Gerät: nichts');

    // Ereignis wie bei der E-Mail: neue Zugangsanfrage -> Push an die Admins
    await client().ok('zugangAnfragen', { vorname: 'Paula', nachname: 'Push', email: 'paula@example.org', zustimmung: true });
    await warten(2);
    assert.deepEqual((await k.admin.ok('pushAbholen', endpoint)).map((m) => [m.titel, m.ziel]),
      [['Neue Zugangsanfrage: Paula Push', '#/admin/anfragen']]);
    const anfrage = (await k.admin.ok('anfragen')).find((a) => a.email === 'paula@example.org');
    await k.admin.ok('anfrageAblehnen', anfrage.id);

    // Gerät abgemeldet beim Push-Dienst (410): Abo wird gelöscht
    status = 410;
    await k.admin.ok('pushTest');
    await warten(3);
    for (let i = 0; i < 40 && php.sql('select count(*) n from push_abos').zeilen[0].n; i++) await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(php.sql('select count(*) n from push_abos').zeilen[0].n, 0);
  } finally {
    dienst.close();
  }
});

test('Datenbankabfragen: Listen fragen nicht pro Eintrag einzeln ab (gleich viele Abfragen bei mehr Daten)', async () => {
  // bei der Datenbank auf einem anderen Rechner (World4You) kostet jede Abfrage eine Runde übers Netz –
  // die Zahl der Abfragen darf also nicht mit der Zahl der Abrechnungen wachsen
  // frisch anmelden (frühere Tests melden Konten ab, z. B. beim Wartungsmodus)
  php.sql('delete from versuche');
  const neu = async (email, pw = 'geheim12345') => { const c = client(); await c.ok('anmelden', email, pw); return c; };
  const k = { rita: await neu('rita@example.org'), anna: await neu('anna@example.org'), kasse: await neu('kasse@example.org'),
    admin: await neu('admin@example.org', 'admin-passwort-1') };
  const faelle = [
    [k.rita, 'redaktionListe', { status: '' }], [k.rita, 'redaktionListe', { status: 'eingereicht', medium: 'college' }],
    [k.rita, 'alleNoten'], [k.rita, 'navZaehler'], [k.anna, 'meineNoten'], [k.anna, 'meineLeistungen'], [k.anna, 'navZaehler'],
    [k.anna, 'notenDiesenMonat'], [k.kasse, 'offeneZahlungen'], [k.admin, 'dashboard'], [k.admin, 'statistik'], [k.admin, 'nutzerListe'],
    [k.admin, 'navZaehler'], [k.admin, 'mailEinstellungen'],
  ];
  const zaehlen = async () => {
    const z = {};
    for (const [c, name, ...args] of faelle) {
      await c.ok(name, ...args);
      z[`${name} ${JSON.stringify(args)}`] = c.sql.letzte;
    }
    return z;
  };
  const vorher = await zaehlen();
  assert.ok(Object.values(vorher).every((x) => Number.isInteger(x) && x > 0), 'Server-Timing liefert die Anzahl');
  // mehr Daten: sechs Abrechnungen mit je zwei Leistungen, die Hälfte angenommen
  for (let i = 0; i < 6; i++) {
    const ids = [];
    for (let j = 0; j < 2; j++) {
      ids.push(await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: `Mehr ${i}-${j}`, veroeffentlichung: '2026-09-01', betrag: 15 }));
    }
    const note = await k.anna.ok('abrechnungAbschicken', ids);
    if (i % 2) await k.rita.ok('annehmen', note.id);
  }
  await k.anna.ok('leistungSpeichern', { kategorie: 'kolumne', titel: 'Noch offen', veroeffentlichung: '2026-09-01', betrag: 15 });
  assert.deepEqual(await zaehlen(), vorher);
  // die Redaktionsliste kommt mit wenigen Abfragen aus (Anmeldung in einer Abfrage; Zähler, Summe und Monate
  // zusammengefasst) – vorher waren es 10
  assert.ok(vorher['redaktionListe [{"status":""}]'] <= 7, `redaktionListe: ${vorher['redaktionListe [{"status":""}]']} Abfragen`);
});

test('Aufbewahrungsfrist: erledigte Abrechnungen werden nach 7 Jahren automatisch gelöscht, offene nie', async () => {
  const jahr = new Date().getFullYear();
  const bezahlt = php.sql("select id, nummer from noten where status = 'bezahlt' order by id").zeilen;
  assert.ok(bezahlt.length >= 2, 'mindestens zwei bezahlte Abrechnungen aus den Tests davor');
  const [alt, grenze] = bezahlt;
  const offen = php.sql("select id from noten where status in ('eingereicht', 'angenommen') limit 1").zeilen[0];
  assert.ok(offen, 'eine offene Abrechnung aus den Tests davor');
  // bezahlt im Jahr (heute − 8): Frist abgelaufen; bezahlt am 1. 1. (heute − 7): läuft noch bis Jahresende
  php.sql('update noten set bezahlt_am = ? where id = ?', [`${jahr - 8}-12-31`, alt.id]);
  php.sql('update noten set bezahlt_am = ? where id = ?', [`${jahr - 7}-01-01`, grenze.id]);
  php.sql('update noten set eingereicht_am = ? where id = ?', [`${jahr - 20}-01-01T00:00:00.000Z`, offen.id]);
  const positionenVorher = php.sql('select count(*) n from note_positionen where note_id = ?', [alt.id]).zeilen[0].n;
  assert.ok(Number(positionenVorher) > 0);

  assert.match(await k.admin.ok('serverAktion', 'aufraeumen'), /Aufbewahrungsfrist/);
  const noch = (id) => php.sql('select count(*) n from noten where id = ?', [id]).zeilen[0].n;
  assert.equal(Number(noch(alt.id)), 0, 'abgelaufene Abrechnung gelöscht');
  assert.equal(Number(php.sql('select count(*) n from note_positionen where note_id = ?', [alt.id]).zeilen[0].n), 0, 'Leistungen mit gelöscht');
  assert.equal(Number(noch(grenze.id)), 1, 'Frist läuft noch');
  assert.equal(Number(noch(offen.id)), 1, 'offene Abrechnungen werden nie automatisch gelöscht');
  const log = await k.admin.ok('loeschprotokoll');
  assert.ok(log.some((z) => z.nummer === alt.nummer && /automatisch/.test(z.geloescht_von)), 'steht im Löschprotokoll');
});

test('Schutz: CSRF-Header, fremde Origin, unbekannte Funktionen', async () => {
  const ohne = await fetch(`${basis}/api/aktuellerNutzer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(ohne.status, 403);
  const fremd = await fetch(`${basis}/api/aktuellerNutzer`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', Origin: 'https://boese.example' }, body: '{}',
  });
  assert.equal(fremd.status, 403);
  assert.equal((await client().aufruf('constructor')).status, 404);
  assert.equal((await client().aufruf('toString')).status, 404);
});

test('Schutz: zu viele Anmeldeversuche werden gebremst', async () => {
  // erfolgreiche Anmeldungen zählen nicht (z. B. viele Leute hinter einer IP)
  php.sql('delete from versuche');
  for (let i = 0; i < 12; i++) assert.equal((await client().aufruf('anmelden', 'kasse@example.org', 'geheim12345')).status, 200);
  const c = client();
  let letzte;
  for (let i = 0; i < 11; i++) letzte = await c.aufruf('anmelden', 'rita@example.org', `falsch${i}`);
  assert.equal(letzte.status, 429);
});

test('Statische Dateien: Modus, Pfad-Tricks, Sicherheits-Header', async () => {
  const modus = await fetch(`${basis}/js/modus.js`);
  assert.match(await modus.text(), /'server'/);
  const start = await fetch(`${basis}/`);
  assert.equal(start.status, 200);
  assert.match(start.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(`${basis}/%2e%2e/server/lib/db.php`)).status, 404);
  assert.equal((await fetch(`${basis}/../server/lib/db.php`)).status, 404);
  assert.equal((await fetch(`${basis}/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${basis}/.nojekyll`)).status, 404);
  // Programmdateien mit Versionsnummer behält der Browser ein Jahr, ohne Nummer (index.html) fragt er jedes Mal nach
  assert.match((await fetch(`${basis}/js/lib/ui.js?v=abc123`)).headers.get('cache-control'), /max-age=31536000, immutable/);
  assert.equal(start.headers.get('cache-control'), 'no-cache');
  assert.equal((await fetch(`${basis}/js/lib/ui.js`)).headers.get('cache-control'), 'no-cache');
});
