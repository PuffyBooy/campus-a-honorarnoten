// „Mein Monat“ in Spalten: Verteilung, Zähler, Bündel und Vorschlag für Artikel; Umbau der Datenbank mit vorhandenen Daten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { artikelVorschlag, fortschritt, gezaehltOffen, kolumneVon, istNeu, monatsSpalten, nachArt, nachStand, neueArtikel, redigierenFehlt } from '../public/js/lib/monat.js';
import { spaltenHtml } from '../public/js/views/monat-spalten.js';
import { KACHELN, kachelVon, zuletztVereinbart } from '../public/js/views/hinzufuegen.js';
import { auffaellig, gruppenHtml, gruppenStand, hinweise, pruefGruppen } from '../public/js/views/pruef-gruppen.js';
import { KATEGORIEN, STANDARD_SAETZE } from '../public/js/lib/honorarsaetze.js';
import { ausserordentlichePositionen, standardAbschnitte } from '../public/js/lib/format.js';

const p = (kategorie, veroeffentlichung, mehr = {}) => ({ id: `${kategorie}-${veroeffentlichung}`, kategorie, titel: 'X', veroeffentlichung, betrag: 15, ...mehr });
const mitKolumne = (hat, mehr = {}) => ({ kolumne: { hat, name: '', takt: 'monat', anzahl: 4, ...mehr } });
const heute = '2026-12-16';

test('Spalten: gesammelt und schon eingereicht, nur der laufende Monat zählt', () => {
  const liste = [p('beitrag', '2026-12-03'), p('beitrag', '2026-11-20'), p('kolumne', '2026-12-02'), p('redigieren', '2026-12-10', { anzahl: 3 })];
  const noten = [
    { nummer: 'A-1', status: 'eingereicht', medium: 'college', positionen: [p('beitrag', '2026-12-01'), p('beitrag', '2026-11-01')] },
    { nummer: 'A-2', status: 'abgelehnt', medium: 'college', positionen: [p('beitrag', '2026-12-04')] },
  ];
  const s = monatsSpalten({ liste, noten, nutzer: mitKolumne(true), heute });
  assert.deepEqual(s.beitraege.map((x) => [x.veroeffentlichung, x.zaehlt, x.eingereicht]),
    [['2026-11-20', false, undefined], ['2026-12-01', true, 'A-1'], ['2026-12-03', true, undefined]]);
  assert.equal(s.beitraege[1].medium, 'college');
  assert.deepEqual([s.kolumnen.length, s.andere.length], [1, 1]);
  // ohne Kolumne zählen frühere „Kolumnen“ zu den honorierten Beiträgen
  assert.deepEqual([monatsSpalten({ liste, noten: [], nutzer: mitKolumne(false), heute })].map((x) => [x.beitraege.length, x.kolumnen.length]), [[3, 0]]);
});

test('Schon Eingereichtes steht für sich und zählt nicht in die Summe', () => {
  const liste = ['02', '04', '15'].map((t) => p('ausserordentlich', `2026-12-${t}`, { art: 'Video', betrag: 50 }));
  const noten = [{ nummer: 'A-7', status: 'eingereicht', medium: 'college', positionen: [p('redigieren', '2026-12-02', { betrag: 348, anzahl: 174 })] }];
  const { andere } = monatsSpalten({ liste, noten, nutzer: mitKolumne(true), heute });
  const { offen, eingereicht } = nachStand(andere);
  assert.deepEqual([offen.length, eingereicht.map((x) => x.eingereicht)], [3, ['A-7']]);
  const html = spaltenHtml({ liste, noten, nutzer: mitKolumne(true), heute, mitMedium: true, bearbeiteId: null });
  const spalte = html.slice(html.indexOf('id="spalte-andere"')).replace(/\s+/g, ' ');
  assert.match(spalte, /1 schon eingereicht<\/span> <span class="kachel-betrag">€\s348,00/);
  assert.match(spalte, /Noch nicht eingereicht<\/span> <strong>€\s150,00/);
  assert.ok(spalte.indexOf('A-7') > spalte.indexOf('schon eingereicht'), 'steht nur im zugeklappten Teil');
  assert.match(spalte, /<strong>4<\/strong> diesen Monat/);
  assert.match(html, /<span>Zusammen<\/span>/, 'Spalten ohne Eingereichtes wie bisher');
});

test('Honorierte Beiträge nur für Redakteur:innen', () => {
  const liste = [p('beitrag', '2026-12-03'), p('kolumne', '2026-12-02'), p('redigieren', '2026-12-10', { anzahl: 3 })];
  const spalten = (redakteur, hat) => {
    const nutzer = { redakteur, ...mitKolumne(hat) };
    const html = spaltenHtml({ liste, noten: [], nutzer, heute, mitMedium: false, bearbeiteId: null });
    const s = monatsSpalten({ liste, noten: [], nutzer, heute });
    return [[...html.matchAll(/<h2 id="spalte-(\w+)"/g)].map((m) => m[1]).join(), [s.beitraege, s.kolumnen, s.andere].map((x) => x.length).join(), /id="kolumne-frage"/.test(html)];
  };
  assert.deepEqual(spalten(true, true), ['beitraege,kolumnen,andere', '1,1,1', false]);
  assert.deepEqual(spalten(true, false), ['beitraege,andere', '2,0,1', false]);
  // nur eine Kolumne: keine Spalte für honorierte Beiträge, schon Gesammeltes geht nicht verloren
  assert.deepEqual(spalten(false, true), ['kolumnen,andere', '0,1,2', false]);
  assert.deepEqual(spalten(false, false), ['andere', '0,0,3', false]);
  // noch nicht gefragt: alles sichtbar wie bisher, mit Frage; „keine Kolumne“ von früher heißt Redakteur:in
  assert.deepEqual(spalten(null, true), ['beitraege,kolumnen,andere', '1,1,1', true]);
  assert.deepEqual(spalten(null, false), ['beitraege,andere', '2,0,1', false]);
  const v = (redakteur, hat, a = {}) => artikelVorschlag({ titel: 'X', ...a }, kolumneVon({ redakteur, ...mitKolumne(hat) }));
  assert.deepEqual(v(false, true), { kategorie: 'kolumne', hinweis: 'Kein Tag „Kolumne“. Bitte prüfen' });
  assert.equal(v(false, false).kategorie, 'ausserordentlich');
  assert.equal(v(true, true).kategorie, 'beitrag');
});

test('Gezähltes Redigieren steht gestrichelt da, bis es hinzugefügt ist', () => {
  const stand = { anzahl: 12, satz: 2 };
  const video = p('ausserordentlich', '2026-12-04', { art: 'Video', betrag: 50 });
  const red = (anzahl) => p('redigieren', '2026-12-10', { anzahl, betrag: anzahl * 2 });
  assert.deepEqual(gezaehltOffen(stand, [video]), { anzahl: 12, betrag: 24 });
  assert.deepEqual(gezaehltOffen(stand, [red(10)]), { anzahl: 2, betrag: 4 }, 'nur der Rest');
  assert.deepEqual([gezaehltOffen(stand, [red(12)]), gezaehltOffen({ anzahl: 0, satz: 2 }, []), gezaehltOffen(null, [])], [null, null, null]);
  const html = (liste) => spaltenHtml({ liste, noten: [], nutzer: mitKolumne(true), heute, bearbeiteId: null, zaehlStand: stand });
  assert.match(html([video]), /12 Texte, noch nicht hinzugefügt[\s\S]*Zusammen<\/span> <strong>€\s50,00[\s\S]*laut Zähler<\/span> <strong>€\s74,00/);
  assert.doesNotMatch(html([video, red(12)]), /laut Zähler/);
});

test('Vor dem Einreichen: fehlt das Redigieren?', () => {
  const artikel = p('beitrag', '2026-12-03', { medium: 'college' });
  const red = p('redigieren', '2026-12-10', { medium: 'college' });
  const f = (mehr) => redigierenFehlt({ redigiert: true, medien: ['college'], auswahl: [artikel], liste: [artikel], noten: [], heute, ...mehr });
  assert.deepEqual(f({}), { art: 'nichts' });
  assert.deepEqual(f({ gezaehlt: 12 }), { art: 'gezaehlt', anzahl: 12 });
  assert.deepEqual(f({ liste: [artikel, red], gezaehlt: 12 }), { art: 'liegt' });
  assert.equal(f({ redigiert: false, gezaehlt: 12 }), null, 'wer nicht redigiert, wird nie gefragt');
  assert.equal(f({ liste: [artikel, red], auswahl: [artikel, red] }), null);
  // diesen Monat schon abgerechnet: nur fragen, wenn der Zähler wieder etwas hat; Zurückgegebenes zählt nicht
  const noten = (status) => [{ monat: '2026-12', status, positionen: [red] }];
  assert.equal(f({ noten: noten('eingereicht') }), null);
  assert.deepEqual(f({ noten: noten('eingereicht'), gezaehlt: 3 }), { art: 'gezaehlt', anzahl: 3 });
  assert.deepEqual(f({ noten: noten('abgelehnt') }), { art: 'nichts' });
  // campus a zuerst: gefragt wird erst bei campus a college, außer es gibt dort nichts
  const a = p('beitrag', '2026-12-04', { medium: 'campus-a' });
  assert.equal(f({ medien: ['campus-a'], auswahl: [a], liste: [a, artikel] }), null);
  assert.deepEqual(f({ medien: ['campus-a'], auswahl: [a], liste: [a] }), { art: 'nichts' });
});

test('Fortschritt: pro Monat und pro Woche', () => {
  const e = (...tage) => tage.map((t) => ({ veroeffentlichung: `2026-12-${t}`, zaehlt: true }));
  assert.deepEqual(fortschritt(e('01', '02', '03'), { heute }), { anzahl: 3, ziel: 4, felder: [true, true, true, false], text: 'Noch 1 bis Monatsende.' });
  assert.equal(fortschritt(e('01', '02', '03', '04'), { heute }).text, 'Alles geschafft.');
  assert.match(fortschritt(e('01', '02', '03'), { heute, ziel: 2 }).text, /1 mehr/);
  const w = fortschritt(e('02', '16'), { heute, takt: 'woche' });
  assert.deepEqual(w.felder, [true, false, true, false]);
  assert.equal(w.text, 'Woche 2 ohne Kolumne. Diese Woche ist erledigt.');
  assert.match(fortschritt(e('02', '09'), { heute, takt: 'woche' }).text, /^Diese Woche fehlt noch eine/);
  assert.match(fortschritt([], { heute: '2026-12-26', takt: 'woche' }).text, /^Woche 1, 2 und 3 ohne Kolumne/);
  assert.deepEqual(fortschritt(e('31'), { heute: '2026-12-31', takt: 'woche' }).felder, [false, false, false, true]);
});

test('Andere Beiträge: nach Art, die häufigste zuerst', () => {
  const video = (art) => p('ausserordentlich', '2026-12-01', { art });
  assert.deepEqual(nachArt([]), []);
  assert.deepEqual(nachArt([video('Video'), video('Autotest')]).map((x) => x.art), ['Autotest', 'Video']);
  const g = nachArt([video('Interview'), video('Video'), video('video'), video('Video'), p('redigieren', '2026-12-01')]);
  assert.deepEqual(g.map((x) => [x.art, x.eintraege.length]), [['Video', 3], ['Interview', 1], ['Redigieren', 1]]);
});

test('Artikel: Vorschlag aus Schlagwort und Titel', () => {
  const v = (a, k) => artikelVorschlag({ titel: 'Handys reparieren', schlagworte: '', kategorie: 'Meinung', ressort: 'Wirtschaft', ...a }, mitKolumne(...k).kolumne);
  assert.equal(v({ schlagworte: 'Handy, Kolumne' }, [true]).kategorie, 'kolumne');
  assert.equal(v({ schlagworte: 'Kolumne' }, [null]).kategorie, 'kolumne', 'auch wenn noch nicht gefragt wurde');
  assert.equal(v({ schlagworte: 'Kolumnenstreit' }, [true]).kategorie, 'beitrag');
  assert.deepEqual(v({ titel: 'Netzblick: Handys' }, [true, { name: 'netzblick' }]).kategorie, 'kolumne');
  assert.match(v({ titel: 'Netzblick: Handys' }, [true, { name: 'netzblick' }]).hinweis, /Bitte prüfen/);
  assert.equal(v({}, [true]).kategorie, 'beitrag');
  assert.equal(v({ schlagworte: 'Kolumne' }, [false]).kategorie, 'beitrag', 'laut Profil keine Kolumne');
  assert.equal(v({}, [false]).hinweis, '');
});

test('Abschnitte auf Word und PDF: ohne honorierte Beiträge wie bisher', () => {
  const titel = (...k) => standardAbschnitte(k.map((x) => p(x, '2026-12-01'))).map((a) => a.titel);
  assert.deepEqual(titel('ausserordentlich'), ['Kolumnen']);
  assert.deepEqual(titel('kolumne'), ['Kolumnen']);
  assert.deepEqual(titel('beitrag'), ['Honorierte Beiträge']);
  assert.deepEqual(titel('kolumne', 'beitrag'), ['Honorierte Beiträge', 'Kolumnen']);
});

// Datenbank im Stand vor den Spalten anlegen, eine Leistung hineinschreiben, dann mit dem heutigen Code öffnen
const UMBAU = `
require 'server/lib/basis.php'; require 'server/lib/db.php';
$k = json_decode(getenv('HONORARE_TEST_MYSQL') ?: 'null', true);
$nutzer = "insert into nutzer (id, email, vorname, nachname, passwort, erstellt_am) values ('n', 'a@example.org', 'A', 'B', 'x', '2026-01-01')";
$leistung = "insert into positionen (id, autor_id, kategorie, art, titel, veroeffentlichung, betrag_cent, erstellt_am, anzahl, zurueck_grund, artikel_url, medium)
  values ('p', 'n', 'kolumne', '', 'Ältere Kolumne', '2026-12-01', 1500, '2026-12-01', 2, 'Betrag prüfen', 'https://campus-a.at/news/news-detail/x-y', 'campus-a')";
if ($k) {
  $name = 'hn_umbau_' . getmypid();
  $db = new PDO("mysql:host={$k['host']};port=" . ($k['port'] ?? 3306) . ';charset=utf8mb4', $k['benutzer'], $k['passwort'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
  $db->exec("create database $name character set utf8mb4"); $db->exec("use $name");
  $db->exec('create table schema_version (version int not null)');
  for ($v = 0; $v < 20; $v++) foreach (array_filter(array_map('trim', explode(';', MYSQL_MIGRATIONEN[$v]))) as $b) $db->exec($b);
  $db->exec('insert into schema_version values (20)');
  $ziel = ['typ' => 'mysql', 'name' => $name, 'dauerhaft' => false] + $k;
} else {
  $ziel = tempnam(sys_get_temp_dir(), 'umbau');
  $db = new PDO("sqlite:$ziel", null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
  for ($v = 0; $v < 27; $v++) $db->exec(MIGRATIONEN[$v]);
  $db->exec('pragma user_version = 27');
}
$db->exec($nutzer); $db->exec($leistung);
$db->exec("insert into artikel_listen (schluessel, zeit, artikel) values ('campus-a:abc', 1, '[{\\"url\\":\\"https://campus-a.at/news/news-detail/x-y\\"}]')");
$neu = oeffne_datenbank($ziel);
$neu->exec("insert into positionen (id, autor_id, kategorie, art, titel, veroeffentlichung, betrag_cent, erstellt_am) values ('b', 'n', 'beitrag', '', 'Neu', '2026-12-02', 1500, '2026-12-02')");
$neu->exec("insert into positionen (id, autor_id, kategorie, art, titel, veroeffentlichung, betrag_cent, erstellt_am, medium) values ('f', 'n', 'text', '', 'Text', '2026-12-02', 6000, '2026-12-02', 'campus-a')");
try { $neu->exec("update positionen set kategorie = 'quatsch' where id = 'b'"); $geprueft = false; } catch (PDOException) { $geprueft = true; }
$neu->exec("insert into positionen (id, autor_id, kategorie, art, titel, veroeffentlichung, betrag_cent, erstellt_am, medium) values ('m', 'n', 'meinung', '', 'Meinung', '2026-12-02', 1500, '2026-12-02', 'campus-a')");
$r = ['leistungen' => zeilen($neu, 'select id, kategorie, titel, anzahl, zurueck_grund from positionen order by id'),
  'nutzer' => zeile($neu, 'select hat_kolumne, kolumne_takt, kolumne_anzahl, ansicht from nutzer'), 'geprueft' => $geprueft,
  'url' => wert($neu, "select artikel_url from positionen where id = 'p'"), 'liste' => json_decode(wert($neu, 'select artikel from artikel_listen'), true)];
$neu->exec("delete from nutzer"); $r['rest'] = (int) wert($neu, 'select count(*) from positionen');
if ($k) $db->exec("drop database $name"); else unlink($ziel);
echo json_encode($r);`;

test('Umbau der Datenbank: vorhandene Leistungen bleiben, neue Kategorie erlaubt', () => {
  const r = JSON.parse(execFileSync(process.env.HONORARE_PHP || 'php', ['-r', UMBAU], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' }));
  assert.deepEqual(r.leistungen, [
    { id: 'b', kategorie: 'beitrag', titel: 'Neu', anzahl: 0, zurueck_grund: '' },
    { id: 'f', kategorie: 'text', titel: 'Text', anzahl: 0, zurueck_grund: '' },
    { id: 'm', kategorie: 'meinung', titel: 'Meinung', anzahl: 0, zurueck_grund: '' },
    { id: 'p', kategorie: 'kolumne', titel: 'Ältere Kolumne', anzahl: 2, zurueck_grund: 'Betrag prüfen' },
  ]);
  assert.deepEqual(r.nutzer, { hat_kolumne: null, kolumne_takt: 'monat', kolumne_anzahl: 4, ansicht: 'spalten' });
  // campus-a.at heißt jetzt campus-a-master.at: gespeicherte Adressen ziehen mit
  assert.equal(r.url, 'https://campus-a-master.at/news/news-detail/x-y');
  assert.deepEqual(r.liste, [{ url: r.url }]);
  assert.ok(r.geprueft, 'unbekannte Kategorien lehnt die Datenbank ab');
  assert.equal(r.rest, 0, 'Leistungen verschwinden mit dem Konto');
});

test('Andere Beiträge: Überschrift ab zwei gleichen, aufgeklappt bei wenigen', () => {
  const html = (...arten) => spaltenHtml({ noten: [], nutzer: mitKolumne(true), heute, bearbeiteId: null,
    liste: arten.map((art, i) => p('ausserordentlich', `2026-12-0${i + 1}`, { art })) });
  const buendel = (h) => [...h.matchAll(/data-buendel="([^"]*)"[^>]*?( open)?>/g)].map((m) => [m[1], !!m[2]]);
  assert.deepEqual(buendel(html('Video', 'Autotest')), []);
  assert.match(html('Video', 'Autotest'), /· Autotest/);
  assert.deepEqual(buendel(html('Video', 'video', 'Autotest')), [['video', true]]);
  assert.deepEqual(buendel(html('Video', 'Video', 'Video', 'Interview', 'Interview', 'Autotest')), [['video', false], ['interview', false]]);
});

test('Prüfansicht der Redaktion: nach Art gruppiert, Hinweise nur wo nötig', () => {
  const link = 'https://www.campus-a-college.at/news/detail/ein-artikel';
  const pos = (kategorie, datum, mehr = {}) => p(kategorie, datum, { betrag_eingereicht: mehr.betrag ?? 15, artikel_url: link, ...mehr });
  const n = { medium: 'college', betrag: 100 };
  const texte = (x, info = {}) => hinweise(x, n, info, STANDARD_SAETZE);
  const auf = (x, info = {}) => auffaellig(x, n, info, STANDARD_SAETZE);
  assert.deepEqual(texte(pos('beitrag', '2026-12-01')), []);
  assert.match(texte(pos('kolumne', '2026-12-01', { betrag: 18 }))[0][1], /^über Satz/);
  assert.deepEqual(texte(pos('beitrag', '2026-12-01', { artikel_url: '' })), [['warn', 'ohne Artikel-Link']]);
  assert.deepEqual(texte(pos('beitrag', '2026-12-01'), { doppelt: { [link]: 'A-7' } }), [['fehler', 'schon in A-7']]);
  // Videos haben keinen Artikel; ein fehlender Nachweis ist nur eine Info
  assert.deepEqual(texte(pos('ausserordentlich', '2026-12-01', { art: 'Video', artikel_url: '' })), []);
  assert.equal(auf(pos('ausserordentlich', '2026-12-01', { art: 'Reportage', artikel_url: '' })), true);
  const red = pos('redigieren', '2026-12-01', { anzahl: 12, betrag: 24, artikel_url: '' });
  assert.deepEqual(texte(red), [['info', 'ohne Nachweis']]);
  assert.equal(auf(red), false);

  const alle = [pos('ausserordentlich', '2026-12-09', { art: 'Video' }), pos('ausserordentlich', '2026-12-08', { art: 'Autotest' }),
    pos('ausserordentlich', '2026-12-10', { art: 'Video' }), pos('beitrag', '2026-12-05'), pos('beitrag', '2026-12-02')];
  const g = pruefGruppen(alle);
  assert.deepEqual(g.map((x) => [x.art, x.positionen.map((y) => y.veroeffentlichung.slice(8))]), [['beitraege', ['02', '05']], ['andere', ['09', '10', '08']]]);

  const [a, b] = [pos('beitrag', '2026-12-01', { geprueft_am: 'x' }), pos('beitrag', '2026-12-02', { artikel_url: '' })];
  assert.deepEqual(gruppenStand([a, b], auf, true), { fertig: false, text: '1 von 2 geprüft', abhaken: false });
  assert.equal(gruppenStand([a, pos('beitrag', '2026-12-03')], auf, true).abhaken, true);
  assert.equal(gruppenStand([a, pos('beitrag', '2026-12-03')], auf, false).abhaken, false);
  assert.equal(gruppenStand([a], auf, true).fertig, true);
  const html = gruppenHtml({ ...n, positionen: [pos('beitrag', '2026-12-01', { titel: '<b>', artikel_url: '' })] }, {}, STANDARD_SAETZE, true);
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
});

test('campus a master: Faktentexte und Meinungstexte statt honorierter Beiträge und Kolumnen', () => {
  const m = { medium: 'campus-a' };
  const liste = [p('text', '2026-12-03', { ...m, betrag: 30 }), p('meinung', '2026-12-02', { ...m, betrag: 15 })];
  const spalten = (profil, eintraege, mehr = {}) => {
    const html = spaltenHtml({ liste: eintraege, noten: [], nutzer: { profil, rollen: ['autor'], ...mitKolumne(null), ...mehr }, heute, bearbeiteId: null, saetze: STANDARD_SAETZE });
    return { html, arten: [...html.matchAll(/<h2 id="spalte-([\w-]+)"/g)].map((x) => x[1]).join(), titel: (html.match(/class="monat-medium-titel"/g) ?? []).length };
  };
  const nur = spalten({ campus_profil: '', campus_a_profil: 'abc' }, liste);
  assert.deepEqual([nur.arten, nur.titel], ['texte,meinung,andere-master', 0], 'keine college-Spalten');
  assert.doesNotMatch(nur.html, /kolumne-frage|von 4|Redigieren/);
  assert.match(nur.html.replace(/\s+/g, ' '), /€ 30,00 pro Text.*€ 15,00 pro Text/);
  assert.match(nur.html.replace(/\s+/g, ' '), /Social-Media-Dreh \(€ 20,00\), Schnitt \(€ 30,00\)/);
  assert.deepEqual([...nur.html.matchAll(/data-neu="(\w+)"/g)].map((x) => x[1]), ['text', 'meinung', 'ausserordentlich']);
  // für beide Medien: untereinander, jedes mit Überschrift
  const beide = spalten({ campus_profil: 'abc', campus_a_profil: 'abc' }, liste, { redakteur: true, ...mitKolumne(true) });
  assert.deepEqual([beide.arten, beide.titel], ['beitraege,kolumnen,andere,texte,meinung,andere-master', 2]);
  assert.equal(spalten({ campus_profil: 'abc', campus_a_profil: '' }, [], { redakteur: true, ...mitKolumne(false) }).arten, 'beitraege,andere');
  // von früher als Kolumne gesammelt: steht bei den Texten, der Satz passt noch nicht
  const alt = spalten({ campus_a_profil: 'abc' }, [p('kolumne', '2026-12-03', m)]);
  assert.equal(alt.arten, 'texte,meinung,andere-master');
  assert.equal(spalten({ campus_a_profil: 'abc' }, [p('ausserordentlich', '2026-12-03', { ...m, art: 'Video' })]).arten, 'texte,meinung,andere-master');
  assert.match(alt.html, /Von früher/);
  // nur campus a master, aber mit der Rolle Redigieren: das zählt zu campus a college
  assert.equal(spalten({ campus_a_profil: 'abc' }, liste, { rollen: ['autor', 'redigieren'] }).arten, 'andere,texte,meinung,andere-master');
});

test('campus a master: Vorschlag, Abschnitt auf der Abrechnung, Gruppen der Redaktion', () => {
  const v = (kategorie, schlagworte = '') => artikelVorschlag({ medium: 'campus-a', titel: 'X', kategorie, schlagworte }, kolumneVon({}));
  assert.deepEqual([v('Fakten'), v('Meinung', 'Kolumne'), v('', 'Politik, Meinung'), v('Österreich')].map((x) => x.kategorie), ['text', 'meinung', 'meinung', 'text']);
  assert.match(v('').hinweis, /Bitte prüfen/);
  const positionen = [p('schnitt', '2026-12-05'), p('meinung', '2026-12-01'), p('text', '2026-12-02'), p('dreh', '2026-12-04'), p('ausserordentlich', '2026-12-04', { art: 'Video' })];
  assert.deepEqual(standardAbschnitte(positionen, 'campus-a').map((a) => a.titel), ['Faktentexte', 'Meinungstexte']);
  assert.deepEqual(standardAbschnitte([], 'campus-a').map((a) => a.titel), ['Faktentexte']);
  assert.deepEqual(pruefGruppen(positionen).map((g) => g.titel), ['Faktentexte', 'Meinungstexte', 'Andere Beiträge']);
  assert.deepEqual(ausserordentlichePositionen([p('dreh', '2026-12-04', { titel: 'Reel' })]).map((x) => [x.titel, x.vereinbart_mit]), [['Social-Media-Dreh: Reel', '–']]);
  const drehs = spaltenHtml({ liste: [1, 2].map((i) => p('dreh', '2026-12-04', { medium: 'campus-a', titel: `R${i}` })), noten: [], nutzer: { profil: { campus_a_profil: 'abc' }, rollen: ['autor'] }, heute, bearbeiteId: null });
  assert.match(drehs, /2 × Social-Media-Dreh/);
});

test('neue Artikel: nur die letzten 7 Tage, höchstens zwei je Spalte, ohne schon erfasste', () => {
  const a = (titel, datum, mehr = {}) => ({ titel, datum, medium: 'college', ...mehr });
  assert.equal(istNeu(a('X', '2026-12-23'), '2026-12-29'), true);
  assert.equal(istNeu(a('X', '2026-12-22'), '2026-12-29'), false, 'derselbe Wochentag der Vorwoche');
  assert.equal(istNeu(a('X', null), '2026-12-29'), false);
  const neu = neueArtikel([
    a('B1', '2026-12-24'), a('B2', '2026-12-28'), a('B3', '2026-12-26'), a('erfasst', '2026-12-28', { erfasst: true }), a('alt', '2026-12-10'),
    a('K', '2026-12-27', { schlagworte: 'Kolumne' }), a('F', '2026-12-27', { medium: 'campus-a', kategorie: 'Fakten' }), a('U', '2026-12-26', { medium: 'campus-a' }), a('M', '2026-12-27', { medium: 'campus-a', kategorie: 'Meinung' }),
  ], kolumneVon({ redakteur: true, kolumne: { hat: true } }), '2026-12-29');
  assert.deepEqual(neu.beitraege.zeigen.map((x) => x.a.titel), ['B2', 'B3'], 'die neuesten zuerst');
  assert.equal(neu.beitraege.mehr, 1);
  assert.deepEqual([neu.kolumnen.zeigen[0].kategorie, neu.texte.zeigen[0].kategorie], ['kolumne', 'text']);
  assert.equal(neu.meinung.zeigen[0].a.titel, 'M');
  assert.deepEqual(neu.texte.zeigen.map((x) => Boolean(x.pruefen)), [false, true], 'nur Unklares mit Hinweis zum Prüfen');
  // weder Redakteur:in noch Kolumne: steht bei den anderen
  assert.deepEqual(Object.keys(neueArtikel([a('X', '2026-12-28')], kolumneVon({ redakteur: false, kolumne: { hat: false } }), '2026-12-29')), ['andere']);
});

test('Beitrag hinzufügen: Kachel zur Art, Vorschlag vom letzten Mal', () => {
  assert.deepEqual([kachelVon('kolumne'), kachelVon('ausserordentlich', 'video'), kachelVon('ausserordentlich', 'Schnitt'), kachelVon('ausserordentlich', 'Autotest'), kachelVon('ausserordentlich', '')],
    ['kolumne', 'video', 'videoschnitt', 'anderes', 'anderes']);
  assert.equal(kachelVon('ausserordentlich', 'Video', 'campus-a'), 'anderes', 'campus a master hat kein Video, nur Social-Media-Dreh');
  assert.deepEqual(Object.keys(KACHELN).filter((k) => KACHELN[k].medium !== 'campus-a'), ['beitrag', 'kolumne', 'video', 'videoschnitt', 'redigieren', 'anderes']);
  assert.deepEqual(Object.keys(KACHELN).filter((k) => KACHELN[k].medium !== 'college'), ['text', 'meinung', 'dreh', 'schnitt', 'anderes']);
  const video = (datum, betrag, mit) => p('ausserordentlich', datum, { art: 'Video', betrag, vereinbart_mit: mit });
  const z = zuletztVereinbart([video('2026-12-01', 40, 'Rita')], [
    { status: 'bezahlt', positionen: [video('2026-11-01', 30, 'Karl')] }, { status: 'abgelehnt', positionen: [video('2026-12-20', 99, 'Falsch')] }]);
  assert.deepEqual([z.betrag('video'), z.mit, z.betrag('videoschnitt'), z.betrag('anderes')], [40, 'Rita', null, null]);
});

test('Beitrag hinzufügen: für jede Kategorie gibt es eine Kachel beim richtigen Medium', () => {
  for (const [medium, kategorien] of Object.entries(KATEGORIEN)) {
    for (const k of kategorien) assert.ok(Object.values(KACHELN).some((x) => x.kategorie === k && (!x.medium || x.medium === medium)), `${medium}: ${k}`);
  }
});
