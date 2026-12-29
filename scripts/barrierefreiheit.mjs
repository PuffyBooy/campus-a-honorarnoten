#!/usr/bin/env node
// Barrierefreiheit prüfen: startet die App mit dem PHP-Server (wie bei World4You, eigene Test-Datenbank),
// legt Beispielkonten und -daten an, meldet sich im Browser (Playwright) mit jeder Rolle an, besucht die
// wichtigsten Seiten in Hell und Dunkel und prüft sie mit axe-core (WCAG 2.1 AA).
// Bricht ab, wenn es ernste oder kritische Verstöße gibt.
//
// Aufruf:  npm i --no-save playwright axe-core && npx playwright install chromium
//          node scripts/barrierefreiheit.mjs            (alle Verstöße, auch leichte, mit --alle)
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { phpServerStarten } from '../tests/php-server.mjs';
import { CAMPUS_A_PROFIL, campusHolen } from '../tests/campus-fixtures.mjs';

const require = createRequire(import.meta.url);
const suche = [process.cwd(), ...(process.env.NODE_PATH ?? '').split(':').filter(Boolean)];
const { chromium } = require(require.resolve('playwright', { paths: suche }));
const AXE = await readFile(require.resolve('axe-core/axe.min.js', { paths: suche }), 'utf8');
const ALLE = process.argv.includes('--alle');
const PASSWORT = 'barriere-frei-1';

const php = await phpServerStarten({ campusHolen });
const BASIS = `${php.basis}/`;

// ------------------------------------------------------------------ Beispieldaten über die API
function client() {
  let cookie = '';
  return async (name, ...args) => {
    const res = await fetch(`${php.basis}/api/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', Cookie: cookie },
      body: JSON.stringify({ args }),
    });
    const neu = res.headers.get('set-cookie');
    if (neu) cookie = neu.split(';')[0];
    const body = await res.json();
    if (res.status !== 200) throw new Error(`${name}: ${body.fehler}`);
    return body.daten;
  };
}

async function fertigMachen(c, email, startPw, profil = null) {
  await c('anmelden', email, startPw);
  await c('erstesPasswortSetzen', PASSWORT);
  if (profil) await c('profilSpeichern', profil);
  await c('hinweisBestaetigen');
  await c('tutorialGesehen');
}

php.sql("insert into einstellungen (schluessel, wert) values ('erinnerung_tage', '0')");
php.sql("insert into einstellungen (schluessel, wert) values ('redigier_zaehler', 'true')");
const startAdmin = php.cli('admin', 'admin@beispiel.at', 'Alex', 'Admin').match(/Startpasswort:\s+(\S+)/)[1];
const admin = client();
await fertigMachen(admin, 'admin@beispiel.at', startAdmin);
const anlegen = (vorname, nachname, email, rollen) => admin('nutzerAnlegen', { vorname, nachname, email, rollen });
const m = await anlegen('Maria', 'Musterfrau', 'maria@beispiel.at', ['autor', 'redigieren']);
const r = await anlegen('Rita', 'Redaktion', 'redaktion@beispiel.at', ['redaktion']);
const b = await anlegen('Bernd', 'Buchhaltung', 'buchhaltung@beispiel.at', ['buchhaltung']);
const maria = client();
// Maria: neue Ansicht mit drei Spalten; Anna unten: alte Ansicht
await fertigMachen(maria, m.email, m.passwort, {
  redakteur: true, kolumne: { hat: true, name: 'Netzblick', takt: 'monat', anzahl: 4 },
  vorname: 'Maria', nachname: 'Musterfrau', email: m.email, strasse: 'Musterstraße 1/2', plz_ort: '1010 Wien',
  kontoinhaber: 'Maria Musterfrau', iban: 'AT611904300234573201', campus_profil: 'https://www.campus-a-college.at/profil/ae1054937a1ae033e117',
  campus_a_profil: `https://campus-a-master.at/profil/${CAMPUS_A_PROFIL}`,
});
const redaktion = client();
await fertigMachen(redaktion, r.email, r.passwort);
await fertigMachen(client(), b.email, b.passwort);
const heute = new Date().toISOString().slice(0, 10);
for (const t of ['Schulweg im Winter', 'Mensa-Test', 'Interview mit der Direktorin']) {
  await maria('leistungSpeichern', { kategorie: 'kolumne', kolumnenart: 'Schule', titel: t, veroeffentlichung: heute, betrag: 15, medium: 'college' });
}
const [erste, ...rest] = await maria('meineLeistungen');
const note = await maria('abrechnungAbschicken', [erste.id]);
await redaktion('annehmen', note.id);
await maria('abrechnungAbschicken', rest.map((p) => p.id));
await maria('leistungSpeichern', { kategorie: 'kolumne', titel: 'Noch nicht eingereicht', veroeffentlichung: heute, betrag: 15, medium: 'college' });
await maria('leistungSpeichern', { kategorie: 'beitrag', titel: 'Honorierter Beitrag', veroeffentlichung: heute, betrag: 15, medium: 'college' });
await maria('leistungSpeichern', { kategorie: 'text', titel: 'Faktentext', veroeffentlichung: heute, betrag: 30, medium: 'campus-a' });
await maria('leistungSpeichern', { kategorie: 'meinung', titel: 'Meinungstext', veroeffentlichung: heute, betrag: 15, medium: 'campus-a' });
await maria('leistungSpeichern', { kategorie: 'dreh', titel: 'Reel vom Schulball', veroeffentlichung: heute, betrag: 20, medium: 'campus-a' });
for (const art of ['Video', 'Video', 'Video', 'Interview', 'Fotostrecke']) {
  await maria('leistungSpeichern', { kategorie: 'ausserordentlich', art, titel: `${art} vom Schulball`, veroeffentlichung: heute, betrag: 40, vereinbart_mit: 'Rita', medium: 'college' });
}
const a = await anlegen('Anna', 'Altbau', 'anna@beispiel.at', ['autor']);
const anna = client();
await fertigMachen(anna, a.email, a.passwort, {
  vorname: 'Anna', nachname: 'Altbau', email: a.email, strasse: 'Weg 1', plz_ort: '1010 Wien', kontoinhaber: 'Anna Altbau',
  iban: 'AT611904300234573201', campus_profil: 'https://www.campus-a-college.at/profil/ae1054937a1ae033e117',
});
await anna('leistungSpeichern', { kategorie: 'beitrag', titel: 'In der alten Ansicht', veroeffentlichung: heute, betrag: 15, medium: 'college' });
await anna('monatEinstellen', { ansicht: 'klassisch' });
const n = await anlegen('Nora', 'Neu', 'nora@beispiel.at', ['autor']); // noch nicht nach der Kolumne gefragt
await fertigMachen(client(), n.email, n.passwort, {
  vorname: 'Nora', nachname: 'Neu', email: n.email, strasse: 'Weg 2', plz_ort: '1010 Wien', kontoinhaber: 'Nora Neu',
  iban: 'AT611904300234573201', campus_profil: 'https://www.campus-a-college.at/profil/ae1054937a1ae033e117',
});
await maria('redigiertZaehlen');
await admin('redigierNachtragen', (await maria('aktuellerNutzer')).id, 2, 'Zwei Texte vom Montag vergessen');
await client()('zugangAnfragen', { vorname: 'Sophie', nachname: 'Neumann', email: 'sophie@beispiel.at', nachricht: 'Hallo!', zustimmung: true });

// ------------------------------------------------------------------ Prüfen im Browser
const OHNE_ANMELDUNG = ['', 'datenschutz', 'impressum'];
const KONTEN = [
  ['maria@beispiel.at', ['leistungen', 'noten', 'extern', 'profil', 'hilfe', 'zaehlen']],
  ['anna@beispiel.at', ['leistungen']],
  ['nora@beispiel.at', ['leistungen']],
  ['redaktion@beispiel.at', ['redaktion', `redaktion/${note.id}`, 'redigieren']],
  ['buchhaltung@beispiel.at', ['zahlung', 'zahlung/bezahlt']],
  ['admin@beispiel.at', ['redigieren', 'admin', 'admin/anfragen', 'admin/einladen', 'admin/benutzer', 'admin/noten', 'admin/protokoll',
    'admin/einstellungen', 'admin/mail', 'admin/daten']],
];

const browser = await chromium.launch();
const funde = [];
const cookieWahl = () => {
  localStorage.setItem('campus-a-honorare:cookie-wahl', JSON.stringify({ version: 1, komfort: false, am: new Date().toISOString() }));
};

/**
 * Seite über die Adresse wechseln. Bis der Server antwortet, steht noch die vorige Seite da: Ihre Überschrift markieren
 * und auf eine neue warten, sonst wird auf einem langsamen Rechner die alte oder die halb gezeichnete Seite geprüft.
 */
async function wechseln(seite, p) {
  const andere = await seite.evaluate((ziel) => {
    if (!location.protocol.startsWith('http') || location.hash === ziel) return false;
    document.querySelectorAll('main h1').forEach((h) => { h.dataset.alt = ''; });
    return true;
  }, `#/${p}`);
  await seite.goto(`${BASIS}#/${p}`);
  if (andere) await seite.waitForFunction(() => document.querySelector('main h1:not([data-alt])'), null, { timeout: 10000 }).catch(() => {});
}

async function pruefen(seite, name) {
  await seite.waitForTimeout(400);
  await seite.waitForFunction(() => !document.querySelector('.laden'), null, { timeout: 5000 }).catch(() => {});
  // Seiten ohne Lade-Anzeige zeichnen erst nach der Antwort des Servers – auf langsamen CI-Rechnern dauert das
  // länger als die 400 ms oben; sonst fehlt beim Zählen die h1 (fehlt sie wirklich, schlägt der Test weiter fehl)
  await seite.waitForSelector('main h1', { timeout: 5000 }).catch(() => {});
  await seite.addScriptTag({ content: AXE });
  const ergebnis = await seite.evaluate(async () => window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    resultTypes: ['violations'],
  }));
  // jede Seite braucht genau eine Hauptüberschrift, sonst finden Screenreader den Anfang nicht
  const h1 = await seite.locator('main h1').count();
  if (h1 !== 1) funde.push({ seite: name, regel: 'eine-h1', schwere: 'serious', hilfe: `Seite hat ${h1} Hauptüberschriften (h1), erwartet 1`, stellen: [] });
  for (const v of ergebnis.violations) {
    if (!ALLE && !['serious', 'critical'].includes(v.impact)) continue;
    funde.push({ seite: name, regel: v.id, schwere: v.impact, hilfe: v.help, stellen: v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')}  ${(n.any[0] ?? n.all[0])?.message ?? ''}`.trim()) });
  }
}

const kontext = (colorScheme) => browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 }, bypassCSP: true });

try {
  for (const schema of ['light', 'dark']) {
    const ctx = await kontext(schema);
    const seite = await ctx.newPage();
    await seite.addInitScript(cookieWahl);
    for (const p of OHNE_ANMELDUNG) {
      await wechseln(seite, p);
      await pruefen(seite, `${schema}: /${p || 'anmelden'}`);
    }
    await ctx.close();

    for (const [email, seiten] of KONTEN) {
      const ctx2 = await kontext(schema);
      const s = await ctx2.newPage();
      await s.addInitScript(cookieWahl);
      await s.goto(BASIS);
      await s.fill('#a-email', email);
      await s.fill('#a-pw', PASSWORT);
      await s.keyboard.press('Enter');
      // Das Menü steht vor dem Inhalt: Bis die erste Seite geladen ist, liegt darunter noch die Anmeldung. Ohne das
      // Warten prüft ein langsamer Rechner die Anmeldung oder „Wird geladen …“ (ohne h1) statt der Seite.
      await s.waitForFunction(() => document.querySelector('.kopf .nav-user') && document.querySelector('main h1')
        && !document.querySelector('#a-email, .laden'), null, { timeout: 15000 });
      for (const p of seiten) {
        await wechseln(s, p);
        await pruefen(s, `${schema}: ${email} /${p}`);
        // Fenster „Beitrag hinzufügen“: Auswahl und Formular
        if (p === 'leistungen' && await s.locator('#hinzu-knopf').count()) {
          await s.click('#hinzu-knopf');
          await pruefen(s, `${schema}: ${email} Fenster Auswahl`);
          await s.click('[data-ohne-artikel=video]');
          await pruefen(s, `${schema}: ${email} Fenster Formular`);
          await s.click('#hinzu-formular #l-abbrechen');
        }
      }
      await ctx2.close();
    }
  }

  // Tastatur: „Zum Inhalt springen“ ist das erste Ziel und setzt den Fokus auf den Inhalt
  const ctx = await kontext('light');
  const s = await ctx.newPage();
  await s.addInitScript(cookieWahl);
  await s.goto(BASIS);
  await s.waitForSelector('main h1');
  await s.keyboard.press('Tab');
  const erstes = await s.evaluate(() => document.activeElement?.className);
  await s.keyboard.press('Enter');
  const danach = await s.evaluate(() => [document.activeElement?.id, location.hash]);
  if (erstes !== 'skip' || danach[0] !== 'app' || danach[1].includes('app')) {
    funde.push({ seite: 'Tastatur', regel: 'zum-inhalt', schwere: 'serious', hilfe: '„Zum Inhalt springen“ funktioniert nicht', stellen: [`erstes Ziel: ${erstes}, danach: ${danach.join(' ')}`] });
  }
  await ctx.close();
} finally {
  await browser.close();
  await php.stop();
}

if (!funde.length) {
  console.log(`Barrierefreiheit: keine ${ALLE ? '' : 'ernsten '}Verstöße gefunden.`);
} else {
  for (const f of funde) console.log(`✗ [${f.schwere}] ${f.seite}: ${f.regel} – ${f.hilfe}\n    ${f.stellen.join('\n    ')}`);
  console.log(`\n${funde.length} Verstöße.`);
  process.exitCode = 1;
}
