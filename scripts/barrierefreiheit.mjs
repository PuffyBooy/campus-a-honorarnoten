#!/usr/bin/env node
// Barrierefreiheit prüfen: öffnet die Demo in einem echten Browser (Playwright), meldet sich mit jeder Rolle an,
// besucht die wichtigsten Seiten in Hell und Dunkel und prüft sie mit axe-core (WCAG 2.1 AA).
// Bricht ab, wenn es ernste oder kritische Verstöße gibt.
//
// Aufruf:  npm i --no-save playwright axe-core && npx playwright install chromium
//          node scripts/barrierefreiheit.mjs            (alle Verstöße, auch leichte, mit --alle)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const suche = [process.cwd(), ...(process.env.NODE_PATH ?? '').split(':').filter(Boolean)];
const laden = (name) => require(require.resolve(name, { paths: suche }));
const { chromium } = laden('playwright');
const AXE = await readFile(require.resolve('axe-core/axe.min.js', { paths: suche }), 'utf8');

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ALLE = process.argv.includes('--alle');
const TYPEN = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.docx': 'application/octet-stream' };

// kleiner Server für public/ (wie GitHub Pages)
const server = createServer(async (req, res) => {
  const pfad = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const datei = join(WURZEL, pfad === '/' ? 'index.html' : pfad);
  if (!datei.startsWith(WURZEL)) { res.writeHead(403).end(); return; }
  try {
    const inhalt = await readFile(datei);
    res.writeHead(200, { 'Content-Type': TYPEN[extname(datei)] ?? 'application/octet-stream' }).end(inhalt);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASIS = `http://127.0.0.1:${server.address().port}/`;

const OHNE_ANMELDUNG = ['', 'datenschutz', 'impressum'];
const KONTEN = [
  ['maria@demo.at', ['leistungen', 'noten', 'extern', 'profil', 'hilfe', 'zaehlen']],
  ['redaktion@demo.at', ['redaktion', 'redigieren']],
  ['buchhaltung@demo.at', ['zahlung', 'zahlung/bezahlt']],
  ['admin@demo.at', ['admin', 'admin/anfragen', 'admin/einladen', 'admin/benutzer', 'admin/abrechnungen', 'admin/protokoll',
    'admin/einstellungen', 'admin/email', 'admin/daten']],
];

const browser = await chromium.launch();
const funde = [];

async function pruefen(seite, name) {
  await seite.waitForTimeout(400);
  await seite.waitForFunction(() => !document.querySelector('.laden'), null, { timeout: 5000 }).catch(() => {});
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

for (const schema of ['light', 'dark']) {
  const ctx = await browser.newContext({ colorScheme: schema, viewport: { width: 1280, height: 900 }, bypassCSP: true });
  const seite = await ctx.newPage();
  // Cookie-Auswahl schon getroffen, damit das Banner nicht alles überdeckt
  await seite.addInitScript(() => {
    localStorage.setItem('campus-a-honorare:cookie-wahl', JSON.stringify({ version: 1, komfort: false, am: new Date().toISOString() }));
  });
  for (const p of OHNE_ANMELDUNG) {
    await seite.goto(`${BASIS}#/${p}`);
    await pruefen(seite, `${schema}: /${p || 'anmelden'}`);
  }
  await ctx.close();

  for (const [email, seiten] of KONTEN) {
    const ctx2 = await browser.newContext({ colorScheme: schema, viewport: { width: 1280, height: 900 }, bypassCSP: true });
    const s = await ctx2.newPage();
    await s.addInitScript(() => {
      localStorage.setItem('campus-a-honorare:cookie-wahl', JSON.stringify({ version: 1, komfort: false, am: new Date().toISOString() }));
    });
    await s.goto(BASIS);
    await s.fill('input[type=email]', email);
    await s.fill('input[type=password]', 'demo1234');
    await s.keyboard.press('Enter');
    await s.waitForFunction(() => !location.hash.includes('anmelden') && document.querySelector('.kopf .nav'), null, { timeout: 10000 });
    for (const p of seiten) {
      await s.goto(`${BASIS}#/${p}`);
      await pruefen(s, `${schema}: ${email} /${p}`);
    }
    await ctx2.close();
  }
}
// Tastatur: „Zum Inhalt springen“ ist das erste Ziel und setzt den Fokus auf den Inhalt
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const s = await ctx.newPage();
  await s.addInitScript(() => {
    localStorage.setItem('campus-a-honorare:cookie-wahl', JSON.stringify({ version: 1, komfort: false, am: new Date().toISOString() }));
  });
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
}

await browser.close();
server.close();

if (!funde.length) {
  console.log(`Barrierefreiheit: keine ${ALLE ? '' : 'ernsten '}Verstöße gefunden.`);
} else {
  for (const f of funde) console.log(`✗ [${f.schwere}] ${f.seite}: ${f.regel} – ${f.hilfe}\n    ${f.stellen.join('\n    ')}`);
  console.log(`\n${funde.length} Verstöße.`);
  process.exitCode = 1;
}
