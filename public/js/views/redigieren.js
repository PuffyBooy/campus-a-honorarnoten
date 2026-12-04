// Redaktion: „Redigier-Übersicht“ – wie viele Texte jede Person seit ihrer letzten Abrechnung redigiert hat, mit Verlauf
// der letzten 12 Monate. Aktualisiert sich alle 30 Sekunden; lässt sich als kleines eigenes Fenster öffnen
// (#/redigieren/fenster: ohne Kopfzeile und Menü).
import { esc, formatEuro, formatMonat, formatZeitpunkt, heuteIso } from '../lib/format.js';
import { fehlerText } from '../lib/ui.js';
import { tippBinden } from '../lib/diagramm.js';

const ALLE_MS = 30000;
let gewaehlt = null; // gewählter Monat (bleibt beim Seitenwechsel erhalten)

const monatKurz = (m) => {
  const [name, jahr] = formatMonat(m).split(' ');
  return `${name.slice(0, 3)} ${jahr.slice(2)}`;
};

const texte = (n) => `${n} ${n === 1 ? 'Text' : 'Texte'}`;
const tag = (iso) => formatZeitpunkt(iso).slice(0, 10);

/** Säulen als HTML (nicht SVG), damit die Beschriftung bei jeder Breite scharf und unverzerrt bleibt */
function verlaufHtml(u) {
  const { verlauf, monat } = u;
  const max = Math.max(1, ...verlauf.map((v) => v.anzahl));
  const hoehe = (n) => Math.max(3, Math.round((n / max) * 100)); // Prozent der Säulenfläche
  const monatPersonen = u.personen.filter((p) => p.anzahl);
  return `
    <figure class="diagramm redigier-verlauf">
      <div class="rl-karte-kopf">
        <h2>Verlauf <span class="klein">redigierte Texte je Monat</span></h2>
        <label class="sr-only" for="rl-monat">Monat</label>
        <select id="rl-monat">${[...verlauf].reverse().map((v) => `<option value="${v.monat}" ${v.monat === monat ? 'selected' : ''}>${esc(formatMonat(v.monat))}</option>`).join('')}</select>
      </div>
      <div class="diagramm-flaeche rl-saeulen" role="group" aria-label="Redigierte Texte je Monat, letzte 12 Monate">
        ${verlauf.map((v) => `
          <button type="button" class="saeule${v.monat === monat ? ' gewaehlt' : ''}" aria-pressed="${v.monat === monat}" data-monat="${esc(v.monat)}"
              data-tipp="${esc(`${formatMonat(v.monat)}: ${texte(v.anzahl)} · ${v.personen} ${v.personen === 1 ? 'Person' : 'Personen'}`)}">
            <span class="sr-only">${esc(formatMonat(v.monat))}: ${texte(v.anzahl)}</span>
            <span class="saeule-zahl" aria-hidden="true">${v.anzahl || ''}</span>
            <svg class="saeule-flaeche" viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true">${v.anzahl
              ? `<rect class="saeule-wert" x="0" y="${100 - hoehe(v.anzahl)}" width="10" height="${hoehe(v.anzahl)}" rx="1"/>` : ''}</svg>
            <span class="saeule-monat" aria-hidden="true"><span class="lang">${esc(monatKurz(v.monat))}</span><span class="kurz">${esc(formatMonat(v.monat).slice(0, 1))}</span></span>
          </button>`).join('')}
        <div class="diagramm-tipp" hidden></div>
      </div>
      <h3 class="rl-monat-titel">${esc(formatMonat(monat))}: ${texte(u.summe.anzahl)} · ${esc(formatEuro(u.summe.betrag))}</h3>
      ${monatPersonen.length ? `<ul class="rl-monat-liste">${monatPersonen.map((p) => `<li><span>${esc(p.name)}</span><strong>${p.anzahl}</strong></li>`).join('')}</ul>`
        : '<p class="klein">In diesem Monat wurde nichts gezählt.</p>'}
      <details class="aufklapp"><summary>Alle Monate als Tabelle</summary>
        <table class="tabelle kompakt"><thead><tr><th>Monat</th><th class="rechts">Texte</th><th class="rechts">Personen</th></tr></thead>
          <tbody>${[...verlauf].reverse().map((v) => `<tr><td>${esc(formatMonat(v.monat))}</td><td class="rechts">${v.anzahl}</td>
            <td class="rechts">${v.personen}</td></tr>`).join('')}</tbody></table>
      </details>
    </figure>`;
}

const abrechnungText = (p) => (p.letzte_abrechnung
  ? `zuletzt abgerechnet am ${esc(tag(p.letzte_abrechnung.am))} (${texte(p.letzte_abrechnung.anzahl)})`
  : 'noch nie abgerechnet');

function personenHtml(u) {
  const aktiv = u.personen.filter((p) => p.offen);
  const ohne = u.personen.filter((p) => !p.offen);
  const kopf = `<div class="rl-karte-kopf"><h2>Je Person <span class="klein">seit der letzten Abrechnung</span></h2></div>`;
  if (!aktiv.length) return `${kopf}<p class="klein">Seit der letzten Abrechnung wurde nichts gezählt.${ohne.length ? ` ${ohne.length} ${ohne.length === 1 ? 'Person darf' : 'Personen dürfen'} redigieren.` : ''}</p>`;
  const max = Math.max(...aktiv.map((p) => p.offen), 1);
  return `${kopf}
    <table class="tabelle redigier-tabelle">
      <thead><tr><th>Person</th><th class="nur-breit rl-anteil-zelle"><span class="sr-only">Anteil</span></th><th class="rechts">Texte</th><th class="rechts">Betrag</th>
        <th class="rechts nur-breit">Zuletzt gezählt</th></tr></thead>
      <tbody>${aktiv.map((p) => `
        <tr>
          <td><strong>${esc(p.name)}</strong><span class="klein rl-seit">${abrechnungText(p)}</span></td>
          <td class="nur-breit rl-anteil-zelle"><svg class="rl-anteil" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
            <rect class="anteil-grund" width="100" height="6" rx="3"/><rect class="anteil-wert" width="${Math.max(2, Math.round((p.offen / max) * 100))}" height="6" rx="3"/></svg></td>
          <td class="rechts gross-zahl">${p.offen}</td>
          <td class="rechts">${esc(formatEuro(p.offen_betrag))}</td>
          <td class="rechts nur-breit klein">${p.zuletzt ? esc(formatZeitpunkt(p.zuletzt)) : '–'}</td>
        </tr>`).join('')}</tbody>
      <tfoot><tr class="summe"><td>Zusammen</td><td class="nur-breit rl-anteil-zelle"></td><td class="rechts gross-zahl">${u.offen.anzahl}</td>
        <td class="rechts">${esc(formatEuro(u.offen.betrag))}</td><td class="nur-breit"></td></tr></tfoot>
    </table>
    ${ohne.length ? `<p class="klein rl-ohne">Nichts offen: ${ohne.map((p) => `${esc(p.name)} <span class="rl-ohne-seit">(${abrechnungText(p)})</span>`).join(', ')}</p>` : ''}`;
}

function inhaltHtml(u) {
  const jetzt = heuteIso().slice(0, 7);
  const offenPersonen = u.personen.filter((p) => p.offen).length;
  return `
    <section class="kennzahlen" aria-label="Überblick">
      <div class="kennzahl kennzahl-marke"><span class="kennzahl-titel">Noch nicht abgerechnet</span>
        <strong>${u.offen.anzahl}</strong><span class="klein">${u.offen.anzahl === 1 ? 'Text' : 'Texte'} · ${offenPersonen} ${offenPersonen === 1 ? 'Person' : 'Personen'}</span></div>
      <div class="kennzahl"><span class="kennzahl-titel">Betrag offen</span><strong>${esc(formatEuro(u.offen.betrag))}</strong>
        <span class="klein">${esc(formatEuro(u.satz))} pro Text</span></div>
      <div class="kennzahl"><span class="kennzahl-titel">${u.monat === jetzt ? 'Diesen Monat' : esc(formatMonat(u.monat))} gezählt</span>
        <strong>${u.summe.anzahl}</strong><span class="klein">${u.summe.anzahl === 1 ? 'Text' : 'Texte'}</span></div>
    </section>
    <section class="karte">${personenHtml(u)}</section>
    <section class="karte">${verlaufHtml(u)}</section>`;
}

export async function render(el, { store, params, istAktuell }) {
  const fenster = params.ansicht === 'fenster';
  gewaehlt ??= heuteIso().slice(0, 7);
  const laden = () => store.redigierUebersicht(gewaehlt);
  let u = await laden();
  if (!istAktuell()) return;
  el.innerHTML = `
    <div class="kopfzeile">
      <h1>Redigier-Übersicht${fenster ? '' : ' <span class="badge badge-test">Test</span>'}</h1>
      ${fenster ? '' : '<button type="button" class="btn" id="rl-fenster" title="Kleines Fenster, das neben der Arbeit offen bleiben kann">Als eigenes Fenster öffnen</button>'}
    </div>
    ${fenster ? '' : `<p class="seiten-intro">Wie viele Texte jede Person seit ihrer letzten Abrechnung redigiert hat – auch wenn sie
      mehrere Monate auf einmal abrechnet. Die Zahlen kommen live aus dem Knopf „＋1 redigiert“.</p>`}
    <div id="rl-inhalt"${fenster ? ' class="rl-fenster"' : ''}>${inhaltHtml(u)}</div>
    <p class="klein rl-stand" aria-live="off">Stand <span id="rl-zeit">${esc(formatZeitpunkt(u.stand))}</span> · aktualisiert sich alle 30 Sekunden
      · <button type="button" class="link-knopf" id="rl-jetzt">jetzt aktualisieren</button></p>`;
  const inhalt = el.querySelector('#rl-inhalt');
  const zeichnen = () => {
    const fokus = inhalt.contains(document.activeElement) ? document.activeElement.id || document.activeElement.dataset.monat : null;
    inhalt.innerHTML = inhaltHtml(u);
    // Fokus bleibt nach dem Neuzeichnen, wo er war (Tastatur, Screenreader)
    if (fokus) inhalt.querySelector(`#${CSS.escape(fokus)}, [data-monat="${CSS.escape(fokus)}"]`)?.focus();
    el.querySelector('#rl-zeit').textContent = formatZeitpunkt(u.stand);
    tippBinden(inhalt);
  };
  tippBinden(inhalt);
  let laeuft = false;
  let nochmal = false; // während des Ladens wurde z. B. ein anderer Monat gewählt
  const auffrischen = async () => {
    if (!istAktuell()) return;
    if (laeuft) { nochmal = true; return; }
    laeuft = true;
    try {
      const neu = await laden();
      if (!istAktuell()) return;
      const anders = JSON.stringify({ ...neu, stand: 0 }) !== JSON.stringify({ ...u, stand: 0 });
      u = neu;
      if (anders) zeichnen();
      else el.querySelector('#rl-zeit').textContent = formatZeitpunkt(u.stand);
    } catch (e) {
      if (istAktuell()) el.querySelector('#rl-zeit').textContent = `– ${fehlerText(e)}`;
    } finally {
      laeuft = false;
      if (nochmal) { nochmal = false; auffrischen(); }
    }
  };
  const monatWaehlen = (m) => {
    gewaehlt = m;
    auffrischen();
  };
  inhalt.addEventListener('change', (ev) => { if (ev.target.id === 'rl-monat') monatWaehlen(ev.target.value); });
  el.querySelector('#rl-jetzt').addEventListener('click', auffrischen);
  inhalt.addEventListener('click', (ev) => {
    const s = ev.target.closest('[data-monat]');
    if (s) monatWaehlen(s.dataset.monat);
  });
  el.querySelector('#rl-fenster')?.addEventListener('click', () => {
    const w = window.open(`${location.pathname}${location.search}#/redigieren/fenster`, 'redigieren-live', 'popup,width=560,height=820');
    if (!w) location.hash = '#/redigieren/fenster'; // Popup gesperrt: hier im Fenster
  });
  // alle 30 Sekunden, solange die Seite offen und sichtbar ist; beim Zurückkommen sofort
  const timer = setInterval(() => {
    if (!istAktuell()) { clearInterval(timer); document.removeEventListener('visibilitychange', sichtbar); return; }
    if (document.visibilityState === 'visible') auffrischen();
  }, ALLE_MS);
  const sichtbar = () => {
    if (!istAktuell()) document.removeEventListener('visibilitychange', sichtbar);
    else if (document.visibilityState === 'visible') auffrischen();
  };
  document.addEventListener('visibilitychange', sichtbar);
}
