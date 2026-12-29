// Prüfansicht der Redaktion: die Beiträge einer Abrechnung nach Art gruppiert (Honorierte Beiträge, Kolumnen, Andere;
// bei campus a master Faktentexte, Meinungstexte und Andere),
// jede Gruppe mit Summe und Prüfstand. Hinweise stehen nur da, wo etwas fehlt oder nicht passt.
import { KATEGORIE_LABEL, artText, esc, formatDatum, formatEuro, summe } from '../lib/format.js';
import { hatArtikel, titelLink } from '../lib/campus.js';
import { nachweiseHtml } from '../lib/nachweise.js';
import { standardBetrag, weichtAb } from '../lib/honorarsaetze.js';
import { istSocial, nachArt, spalteVon } from '../lib/monat.js';

const TITEL = { beitraege: 'Honorierte Beiträge', kolumnen: 'Kolumnen', texte: 'Faktentexte', meinung: 'Meinungstexte', andere: 'Andere Beiträge' };

/** Videos (auch Autotests), Drehs und Schnitte stehen nicht als Artikel auf der Website, dort fehlt also kein Link */
const ohneArtikel = (p) => istSocial(p.kategorie) || (p.kategorie === 'ausserordentlich' && /video|schnitt|autotest/i.test(artText(p)));

/**
 * Hinweise zu einem Beitrag: Betrag, Artikel-Link, schon anderswo abgerechnet, Nachweis: [['warn'|'fehler'|'info', Text]].
 * „info“ ist nur zur Kenntnis (der Nachweis beim Redigieren ist freiwillig) und zählt nicht als auffällig.
 */
export function hinweise(p, n, info, saetze) {
  const h = [];
  const pos = { ...p, medium: n.medium };
  if (weichtAb(pos, saetze)) {
    const soll = standardBetrag(saetze, pos);
    h.push(['warn', `${(p.betrag_eingereicht ?? p.betrag) > soll ? 'über' : 'unter'} Satz (${formatEuro(soll)})`]);
  }
  if (p.kategorie === 'redigieren') {
    if (!p.nachweise?.length) h.push(['info', 'ohne Nachweis']);
  } else if (!hatArtikel(p.artikel_url)) {
    if (!ohneArtikel(p)) h.push(['warn', 'ohne Artikel-Link']);
  } else if (info.doppelt?.[p.artikel_url]) {
    // derselbe Artikel in einer anderen Abrechnung (zurückgegebene zählen nicht, deren Beiträge kommen neu)
    h.push(['fehler', `schon in ${info.doppelt[p.artikel_url]}`]);
  }
  return h;
}

/** Sollte man sich diesen Beitrag genauer ansehen? */
export const auffaellig = (...args) => hinweise(...args).some(([art]) => art !== 'info');

/** Die Gruppen, die es in dieser Abrechnung gibt, nach Datum sortiert; bei den anderen stehen gleiche Arten beisammen */
export function pruefGruppen(positionen) {
  const nachDatum = [...positionen].sort((a, b) => a.veroeffentlichung.localeCompare(b.veroeffentlichung));
  return Object.entries(TITEL).map(([art, titel]) => {
    const teil = nachDatum.filter((p) => spalteVon(p.kategorie) === art);
    return { art, titel, positionen: art === 'andere' ? nachArt(teil).flatMap((g) => g.eintraege) : teil };
  }).filter((g) => g.positionen.length);
}

/** Prüfstand einer Gruppe; „Unauffällige abhaken“ nur, solange es etwas abzuhaken gibt */
export function gruppenStand(positionen, istAuffaellig, aenderbar) {
  const geprueft = positionen.filter((p) => p.geprueft_am).length;
  return {
    fertig: geprueft === positionen.length,
    text: geprueft === positionen.length ? '✓ alle geprüft' : `${geprueft} von ${positionen.length} geprüft`,
    abhaken: aenderbar && positionen.some((p) => !p.geprueft_am && !istAuffaellig(p)),
  };
}

const angaben = (p) => [
  formatDatum(p.veroeffentlichung),
  p.kategorie === 'redigieren' ? `${KATEGORIE_LABEL.redigieren} · ${artText(p)}` : istSocial(p.kategorie) ? KATEGORIE_LABEL[p.kategorie] : artText(p),
  p.vereinbart_mit ? `vereinbart mit ${p.vereinbart_mit}` : '', p.ausgabe,
].filter(Boolean).map(esc).join(' · ');

function zeile(p, n, h, aenderbar) {
  return `<li data-pos="${esc(p.id)}" class="${p.geprueft_am ? 'geprueft' : ''}">
    <label class="haken">
      <input type="checkbox" data-pruefen ${p.geprueft_am ? 'checked' : ''} ${aenderbar ? '' : 'disabled'} aria-label="${esc(p.titel)} geprüft">
      ${p.geprueft_von ? `<span class="klein">${esc(p.geprueft_von.split(' ')[0])}</span>` : ''}</label>
    <div class="pruef-beitrag">
      <strong>${hatArtikel(p.artikel_url) ? `${titelLink(p.artikel_url, p.titel, 'artikel-titel', n.medium)} <span aria-hidden="true">↗</span>` : esc(p.titel)}</strong>
      <span class="klein">${angaben(p)}</span>
      ${p.notiz ? `<span><span class="notiz-autor">Notiz: ${esc(p.notiz)}</span></span>` : ''}
      ${nachweiseHtml(p)}
      ${p.betrag_vermerk ? `<span class="hinweisbox klein">Betrag angepasst: ${esc(p.betrag_vermerk)}</span>` : ''}
    </div>
    ${h.length ? `<span class="hinweise">${h.map(([art, t]) => `<span class="zeichen zeichen-${art}">${esc(t)}</span>`).join('')}</span>` : ''}
    <span class="pruef-betrag"><span>${p.betrag !== p.betrag_eingereicht ? `<span class="durchgestrichen">${esc(formatEuro(p.betrag_eingereicht))}</span> ` : ''}${esc(formatEuro(p.betrag))}</span>
      ${aenderbar ? `<button type="button" class="link-knopf klein" data-korrigieren="${esc(p.id)}" aria-label="Betrag von ${esc(p.titel)} ändern">ändern</button>` : ''}</span>
  </li>`;
}

export function gruppenHtml(n, info, saetze, aenderbar) {
  const h = new Map(n.positionen.map((p) => [p, hinweise(p, n, info, saetze)]));
  return `<div class="pruef-gruppen">${pruefGruppen(n.positionen).map(({ art, titel, positionen }) => {
    const stand = gruppenStand(positionen, (p) => auffaellig(p, n, info, saetze), aenderbar);
    return `<section class="pruef-gruppe spalte-${art}${stand.fertig ? ' fertig' : ''}" data-gruppe="${art}" aria-labelledby="pruef-${art}">
      <div class="pruef-gruppe-kopf">
        <h3 id="pruef-${art}">${titel}</h3>
        <span class="pruef-stand">${stand.text}</span>
        <button type="button" class="link-knopf" data-abhaken aria-label="${titel}: Unauffällige abhaken" ${stand.abhaken ? '' : 'hidden'}>Unauffällige abhaken</button>
        <strong class="pruef-summe">${esc(formatEuro(summe(positionen)))}</strong>
      </div>
      <ul>${positionen.map((p) => zeile(p, n, h.get(p), aenderbar)).join('')}</ul>
    </section>`;
  }).join('')}
    <p class="pruef-gesamt"><span>Gesamtbetrag</span> <strong>${esc(formatEuro(n.betrag))}</strong></p>
  </div>`;
}
