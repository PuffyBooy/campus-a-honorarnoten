// Kontoauszug (CAMT) einlesen und Überweisungen den Prämienabrechnungen zuordnen
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { php, phpAufrufe } from './php-aufruf.mjs';
import { phpServerStarten } from './php-server.mjs';

/** Kleiner CAMT.053-Auszug; jeder Eintrag: {betrag, abgang, datum, status, e2e, zweck, name, einzeln: [...]} */
function camt(eintraege, ns = 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.08') {
  const tx = (t) => `<TxDtls>${t.betrag != null ? `<Amt Ccy="EUR">${t.betrag}</Amt>` : ''}
      <Refs>${t.e2e ? `<EndToEndId>${t.e2e}</EndToEndId>` : ''}</Refs>
      ${t.name ? `<RltdPties><Cdtr><Pty><Nm>${t.name}</Nm></Pty></Cdtr><CdtrAcct><Id><IBAN>AT611904300234573201</IBAN></Id></CdtrAcct></RltdPties>` : ''}
      ${t.zweck ? `<RmtInf><Ustrd>${t.zweck}</Ustrd></RmtInf>` : ''}</TxDtls>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${ns}"><BkToCstmrStmt><GrpHdr><MsgId>1</MsgId></GrpHdr><Stmt>
${eintraege.map((e) => `<Ntry><Amt Ccy="EUR">${e.betrag}</Amt><CdtDbtInd>${e.abgang === false ? 'CRDT' : 'DBIT'}</CdtDbtInd>
  <Sts><Cd>${e.status ?? 'BOOK'}</Cd></Sts><BookgDt><Dt>${e.datum ?? '2026-11-20'}</Dt></BookgDt><ValDt><Dt>2026-11-21</Dt></ValDt>
  ${e.sammel ? `<NtryDtls><Btch><NbOfTxs>${e.sammel}</NbOfTxs></Btch></NtryDtls>` : ''}
  ${e.einzeln ? `<NtryDtls>${e.einzeln.map(tx).join('')}</NtryDtls>` : e.sammel ? '' : `<NtryDtls>${tx({ e2e: e.e2e, zweck: e.zweck, name: e.name })}</NtryDtls>`}
  ${e.info ? `<AddtlNtryInf>${e.info}</AddtlNtryInf>` : ''}</Ntry>`).join('\n')}
</Stmt></BkToCstmrStmt></Document>`;
}

test('CAMT lesen: Abgänge, Gutschriften, vorgemerkte und Sammelbuchungen', () => {
  const b = php('kontoauszug_lesen', camt([
    { betrag: '15.00', e2e: 'MUELLER-AN-2026-01', zweck: 'Anerkennungspraemie MUELLER-AN-2026-01 campus a college', name: 'Anna Müller' },
    { betrag: '100.00', abgang: false, zweck: 'Gutschrift' },
    { betrag: '30.00', status: 'PDNG', zweck: 'vorgemerkt' },
    { betrag: '75.50', einzeln: [{ betrag: '60.50', e2e: 'A-BC-2026-02' }, { betrag: '15.00', e2e: 'D-EF-2026-03' }] },
    { betrag: '200.00', sammel: 4, info: 'SAMMLER 4 POSTEN' },
  ]));
  assert.equal(b.length, 5, 'vorgemerkt fällt weg, Sammelbuchung mit Einzelheiten zählt doppelt');
  assert.deepEqual(b[0], { betrag: 15, datum: '2026-11-20', abgang: true, name: 'Anna Müller', iban: 'AT611904300234573201', sammel: false,
    text: 'MUELLER-AN-2026-01 Anerkennungspraemie MUELLER-AN-2026-01 campus a college' });
  assert.equal(b[1].abgang, false);
  assert.deepEqual(b.slice(2, 4).map((x) => [x.betrag, x.text]), [[60.5, 'A-BC-2026-02'], [15, 'D-EF-2026-03']]);
  assert.equal(b[4].sammel, true);
  // ältere Version (camt.053.001.02, Name ohne Pty) und camt.054
  const alt = camt([{ betrag: '5.00', e2e: 'X-YZ-2026-01' }], 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.02');
  assert.equal(php('kontoauszug_lesen', alt)[0].text, 'X-YZ-2026-01');
});

test('CAMT lesen: Fehler, Schutz gegen XXE', () => {
  const r = phpAufrufe([
    { fn: 'kontoauszug_lesen', args: ['kein xml'] },
    { fn: 'kontoauszug_lesen', args: ['<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><Document>&e;</Document>'] },
    { fn: 'kontoauszug_lesen', args: ['<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09"><CstmrCdtTrfInitn/></Document>'] },
    { fn: 'kontoauszug_lesen', args: [camt([])] },
  ]);
  assert.match(r[0].fehler, /kein lesbarer Kontoauszug/);
  assert.match(r[1].fehler, /Sicherheitsgründen/);
  assert.match(r[2].fehler, /kein CAMT-Kontoauszug/, 'SEPA-Auftrag statt Kontoauszug');
  assert.deepEqual(r[3].ok, [], 'leerer Auszug');
});

test('Nummer im Text: Trennzeichen egal, aber genaue Grenzen', () => {
  const faelle = [
    ['MUELLER-AN-2026-01', 'Anerkennungspraemie MUELLER-AN-2026-01 campus', true],
    ['MUELLER-AN-2026-01', 'mueller an 2026 01', true],
    ['MUELLER-AN-2026-01', 'MUELLERAN202601', true],
    ['MUELLER-AN-2026-01', 'MUELLER-AN-2026-011', false],
    ['MUELLER-AN-2026-01', 'XMUELLER-AN-2026-01', false],
    ['MUELLER-AN-2026-01', 'MUELLER-AN-2026-10', false],
    ['GARCIA-LORCA-FE-2026-03', 'Praemie GARCIA LORCA FE 2026 03', true],
  ];
  const r = phpAufrufe(faelle.map(([n, t]) => ({ fn: 'nummer_im_text', args: [n, t] })));
  faelle.forEach(([n, t, soll], i) => assert.equal(r[i].ok, soll, `${n} in „${t}“`));
});

test('Abgleich: passt, Betrag weicht ab, schon bezahlt, ohne Treffer', () => {
  const noten = [
    { id: 'a', nummer: 'MUELLER-AN-2026-01', betrag: 15, status: 'angenommen' },
    { id: 'b', nummer: 'MUELLER-AN-2026-02', betrag: 30, status: 'angenommen' },
    { id: 'c', nummer: 'HUBER-EM-2026-01', betrag: 45, status: 'bezahlt' },
    { id: 'd', nummer: 'MUELLER-AN-2026-011', betrag: 15, status: 'angenommen' },
  ];
  const buchungen = [
    { betrag: 15, datum: '2026-11-20', abgang: true, text: 'Anerkennungspraemie MUELLER-AN-2026-01', name: 'Anna', iban: '', sammel: false },
    { betrag: 29.99, datum: '2026-11-20', abgang: true, text: 'MUELLER-AN-2026-02', name: 'Anna', iban: '', sammel: false },
    { betrag: 45, datum: '2026-11-21', abgang: true, text: 'HUBER-EM-2026-01', name: 'Emil', iban: '', sammel: false },
    { betrag: 12, datum: '2026-11-21', abgang: true, text: 'Miete November', name: 'Vermieter', iban: '', sammel: false },
    { betrag: 15, datum: '2026-11-21', abgang: false, text: 'MUELLER-AN-2026-011', name: '', iban: '', sammel: false },
  ];
  const r = php('kontoauszug_abgleichen', buchungen, noten);
  assert.deepEqual(r.treffer.map((t) => [t.note_id, t.passt, t.status]), [['a', true, 'angenommen'], ['b', false, 'angenommen'], ['c', true, 'bezahlt']]);
  assert.equal(r.treffer[0].datum, '2026-11-20');
  assert.deepEqual(r.ohne.map((o) => o.text), ['Miete November'], 'Gutschriften zählen nicht');
});

let server;
before(async () => { server = await phpServerStarten(); });
after(async () => {
  await server.stop();
  assert.deepEqual(server.fehler, [], 'keine PHP-Fehler oder Warnungen');
});

test('Über die API: nur Buchhaltung, ändert nichts, markieren mit Buchungsdatum', async () => {
  let cookie = '';
  const aufruf = async (name, ...args) => {
    const res = await fetch(`${server.basis}/api/${name}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', Cookie: cookie }, body: JSON.stringify({ args }),
    });
    const neu = res.headers.get('set-cookie');
    if (neu) cookie = neu.split(';')[0];
    return { status: res.status, ...(await res.json()) };
  };
  assert.equal((await aufruf('kontoauszugAbgleichen', camt([]))).status, 401);
  const start = server.cli('admin', 'kasse@example.org', 'Kai', 'Kasse').match(/Startpasswort:\s+(\S+)/)[1];
  await aufruf('anmelden', 'kasse@example.org', start);
  await aufruf('erstesPasswortSetzen', 'kasse-passwort-1');
  // eine angenommene Abrechnung direkt in der Datenbank
  const ich = (await aufruf('aktuellerNutzer')).daten;
  server.sql(`insert into noten (id, nummer, jahr, laufende_nummer, monat, autor_id, status, eingereicht_am, entschieden_am, autor_json, zahlung_json, empfaenger_json)
    values ('n1', 'KASSE-KA-2026-01', 2026, 1, '2026-11', ?, 'angenommen', '2026-11-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z', '{}', '{}', '{}')`, [ich.id]);
  server.sql(`insert into note_positionen (id, note_id, reihenfolge, kategorie, art, titel, veroeffentlichung, betrag_cent, betrag_eingereicht_cent)
    values ('p1', 'n1', 1, 'kolumne', 'Kolumne', 'Titel', '2026-11-01', 1500, 1500)`);
  const r = await aufruf('kontoauszugAbgleichen', camt([{ betrag: '15.00', e2e: 'KASSE-KA-2026-01', datum: '2026-11-20' }]));
  assert.equal(r.status, 200, r.fehler);
  assert.deepEqual(r.daten.treffer.map((t) => [t.note_id, t.passt, t.datum]), [['n1', true, '2026-11-20']]);
  assert.equal(server.sql("select status from noten where id = 'n1'").zeilen[0].status, 'angenommen', 'Abgleich allein ändert nichts');
  const m = await aufruf('alleAlsBezahltMarkieren', ['n1'], '2026-11-20');
  assert.equal(m.status, 200, m.fehler);
  assert.equal(server.sql("select bezahlt_am from noten where id = 'n1'").zeilen[0].bezahlt_am, '2026-11-20');
});
