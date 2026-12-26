// „Mein Monat“, neue Ansicht: drei Spalten (Honorierte Beiträge, Kolumnen, Andere Beiträge) mit Zähler
import { artText, esc, formatDatum, formatEuro, formatMonat, summe } from '../lib/format.js';
import { hatArtikel, mediumBadge, titelLink } from '../lib/campus.js';
import { andereArt, fortschritt, gezaehltOffen, kolumneVon, monatsSpalten, nachArt, nachStand, offeneFragen } from '../lib/monat.js';
import { nachweiseHtml } from '../lib/nachweise.js';
import { kolumneFelderHtml, redakteurFelderHtml } from '../lib/kolumne.js';

function kachel(p, { mitMedium, bearbeiteId, inAnderen }) {
  const zusatz = [
    formatDatum(p.veroeffentlichung), inAnderen && p.kategorie !== 'redigieren' ? andereArt(p) : artText(p),
    p.vereinbart_mit ? `mit ${p.vereinbart_mit}` : '',
    p.zaehlt ? '' : `aus ${formatMonat(p.veroeffentlichung)}`,
  ].filter(Boolean).map(esc).join(' · ');
  return `<li class="kachel${p.eingereicht ? ' eingereicht' : ''}${p.id === bearbeiteId ? ' in-bearbeitung' : ''}">
    <span class="kachel-titel">${hatArtikel(p.artikel_url) ? titelLink(p.artikel_url, p.titel, 'artikel-titel', p.medium) : esc(p.titel)}</span>
    <span class="kachel-betrag">${esc(formatEuro(p.betrag))}</span>
    <span class="klein kachel-zusatz">${mitMedium ? `${mediumBadge(p.medium)} ` : ''}${zusatz}</span>
    ${p.zurueck_nummer ? `<span class="zurueck-hinweis kachel-zusatz">Zurück aus ${esc(p.zurueck_nummer)} zum Überarbeiten${
      p.zurueck_grund ? `: „${esc(p.zurueck_grund)}“` : ''}</span>` : ''}
    ${p.nachweise?.length ? `<span class="kachel-zusatz">${nachweiseHtml(p)}</span>` : ''}
    ${p.eingereicht ? `<span class="klein kachel-zusatz">✓ eingereicht mit ${esc(p.eingereicht)}</span>` : `<span class="kachel-aktionen">
      <button type="button" class="link-knopf" data-bearbeiten="${esc(p.id)}" aria-label="${esc(p.titel)} bearbeiten">Bearbeiten</button>
      <button type="button" class="link-knopf link-gefahr" data-loeschen="${esc(p.id)}" aria-label="${esc(p.titel)} löschen">Löschen</button></span>`}
  </li>`;
}

/** Schon Eingereichtes steht zugeklappt für sich und zählt nicht in die Summe: Die zeigt nur, was noch einzureichen ist */
function fuss(art, { offen, eingereicht }, opt) {
  const schluessel = `eingereicht-${art}`;
  return `${eingereicht.length ? `<details class="buendel buendel-eingereicht" data-buendel="${schluessel}" ${offeneBuendel.has(schluessel) ? 'open' : ''}>
      <summary><span>✓ ${eingereicht.length} schon eingereicht</span> <span class="kachel-betrag">${esc(formatEuro(summe(eingereicht)))}</span></summary>
      <ul class="kacheln">${eingereicht.map((p) => kachel(p, opt)).join('')}</ul>
    </details>` : ''}
    <p class="spalte-summe"><span>${eingereicht.length ? 'Noch nicht eingereicht' : 'Zusammen'}</span> <strong>${esc(formatEuro(summe(offen)))}</strong></p>`;
}

function spalte({ art, titel, untertitel = '', eintraege, stand, knopf, kategorie, opt, hinweis = '' }) {
  const nach = nachStand(eintraege);
  return `<section class="karte monat-spalte spalte-${art}" aria-labelledby="spalte-${art}">
    <h2 id="spalte-${art}">${titel}</h2>
    <p class="klein spalte-unter">${untertitel}</p>
    <p class="spalte-zahl"><strong>${stand.anzahl}</strong> ${stand.anzahl > stand.ziel ? `mindestens ${stand.ziel} ausgemacht` : `von mindestens ${stand.ziel}`}</p>
    <div class="spalte-balken" aria-hidden="true">${stand.felder.map((voll, i) => `<span${voll ? ` class="voll${i >= stand.ziel ? ' extra' : ''}"` : ''}></span>`).join('')}</div>
    <p class="spalte-stand">${esc(stand.text)}</p>
    <ul class="kacheln">${nach.offen.map((p) => kachel(p, opt)).join('')}</ul>
    <button type="button" class="kachel-neu" data-neu="${kategorie}">＋ ${knopf}</button>
    ${hinweis ? `<p class="klein spalte-hinweis">${hinweis}</p>` : ''}
    ${fuss(art, nach, opt)}
  </section>`;
}

/** Offene Bündel merken, damit sie beim Neuzeichnen (z. B. nach dem Löschen) offen bleiben */
const offeneBuendel = new Set();
export function buendelMerken(details) {
  offeneBuendel[details.open ? 'add' : 'delete'](details.dataset.buendel);
}

/** Redigieren laut Zähler, noch nicht hinzugefügt: gestrichelt, dazu die Summe, die es damit wäre */
function gezaehltHtml(stand, liste, offen) {
  const g = gezaehltOffen(stand, liste);
  if (!g) return { kachel: '', summe: '' };
  return {
    kachel: `<div class="kachel kachel-gezaehlt">
      <span class="kachel-titel">Redigieren laut Zähler</span>
      <span class="kachel-betrag">${esc(formatEuro(g.betrag))}</span>
      <span class="klein kachel-zusatz">${g.anzahl} ${g.anzahl === 1 ? 'Text' : 'Texte'}, noch nicht hinzugefügt</span>
      <span class="kachel-aktionen"><button type="button" class="link-knopf" data-gezaehlt-hinzu>Hinzufügen</button></span>
    </div>`,
    summe: `<p class="spalte-summe summe-gezaehlt"><span>Mit Redigieren laut Zähler</span> <strong>${esc(formatEuro(summe(offen) + g.betrag))}</strong></p>`,
  };
}

/** Nach „＋1 redigiert“ oder „Rückgängig“: nur die gestrichelten Teile der Spalte neu schreiben */
export function gezaehltZeichnen(el, stand, liste, k) {
  const offen = monatsSpalten({ liste, noten: [], nutzer: k, heute: '' }).andere;
  const teile = gezaehltHtml(stand, liste, offen);
  for (const [name, html] of Object.entries(teile)) {
    const box = el.querySelector(`[data-gezaehlt="${name}"]`);
    if (box) box.innerHTML = html;
  }
}

function andereSpalte(eintraege, optionen) {
  const opt = { ...optionen, inAnderen: true };
  const nach = nachStand(eintraege);
  const gezaehlt = gezaehltHtml(opt.zaehlStand, opt.liste, nach.offen);
  const gruppen = nachArt(nach.offen);
  const inhalt = gruppen
    ? `<div class="kacheln">${gruppen.map((g) => `
      <details class="buendel" data-buendel="${esc(g.art.toLowerCase())}" ${
        offeneBuendel.has(g.art.toLowerCase()) || g.eintraege.some((p) => p.id === opt.bearbeiteId) ? 'open' : ''}>
        <summary><span><strong>${g.eintraege.length} × ${esc(g.art)}</strong></span> <span class="kachel-betrag">${esc(formatEuro(summe(g.eintraege)))}</span></summary>
        <ul class="kacheln">${g.eintraege.map((p) => kachel(p, opt)).join('')}</ul>
      </details>`).join('')}</div>`
    : `<ul class="kacheln">${nach.offen.map((p) => kachel(p, opt)).join('')}</ul>`;
  return `<section class="karte monat-spalte spalte-andere" aria-labelledby="spalte-andere">
    <h2 id="spalte-andere">Andere Beiträge</h2>
    <p class="klein spalte-unter">Videos, Interviews, Redigieren …</p>
    <p class="spalte-zahl"><strong>${eintraege.filter((p) => p.zaehlt).length}</strong> diesen Monat</p>
    <p class="spalte-stand">Ohne fixe Anzahl, wie mit der Redaktion vereinbart.</p>
    ${inhalt}
    <div data-gezaehlt="kachel">${gezaehlt.kachel}</div>
    <button type="button" class="kachel-neu" data-neu="ausserordentlich">＋ Anderen Beitrag hinzufügen</button>
    ${fuss('andere', nach, opt)}
    <div data-gezaehlt="summe">${gezaehlt.summe}</div>
  </section>`;
}

/** Einmalige Frage an Konten von früher, die beim Einrichten noch nicht gefragt wurden */
const frageHtml = (kolumne, fragen) => `<form class="karte kolumne-frage" id="kolumne-frage" novalidate>
  <h2>Was schreibst du?</h2>
  <p class="klein">Danach richtet sich, welche Spalten du hier siehst.${fragen.kolumne ? ` Hast du keine Kolumne, wird bei Redakteur:innen
    alles, was bisher als Kolumne gesammelt und noch nicht eingereicht ist, zu honorierten Beiträgen.` : ''}</p>
  ${fragen.redakteur ? redakteurFelderHtml(kolumne.redakteur) : ''}
  ${fragen.kolumne ? kolumneFelderHtml(kolumne) : ''}
  <p class="feldfehler" data-fehler="formular" role="alert"></p>
  <button type="submit" class="btn btn-primaer">Speichern</button>
</form>`;

export function spaltenHtml({ liste, noten, nutzer, heute, mitMedium, bearbeiteId, zaehlStand = null }) {
  const kolumne = kolumneVon(nutzer);
  const s = monatsSpalten({ liste, noten, nutzer, heute });
  const opt = { mitMedium, bearbeiteId, zaehlStand, liste };
  const fragen = offeneFragen(kolumne);
  const mitBeitraegen = kolumne.redakteur !== false;
  const mitKolumnen = kolumne.hat === true || s.kolumnen.length > 0;
  const mini = (art, titel, zahl) => `<li class="spalte-${art}"><strong>${zahl}</strong><span>${titel}</span></li>`;
  const b = fortschritt(s.beitraege, { heute });
  const k = fortschritt(s.kolumnen, { ziel: kolumne.anzahl, takt: kolumne.takt, heute });
  return `
    ${(fragen.redakteur || fragen.kolumne) && !nutzer.ansicht_von ? frageHtml(kolumne, fragen) : ''}
    <ul class="monat-mini" aria-hidden="true">
      ${mitBeitraegen ? mini('beitraege', 'Honorierte', `${b.anzahl}/${b.ziel}`) : ''}
      ${mitKolumnen ? mini('kolumnen', 'Kolumnen', `${k.anzahl}/${k.ziel}`) : ''}
      ${mini('andere', 'Andere', s.andere.filter((p) => p.zaehlt).length)}
    </ul>
    <div class="monat-spalten${[' eine', ' zwei', ''][mitBeitraegen + mitKolumnen]}" id="monat-spalten">
      ${mitBeitraegen ? spalte({ art: 'beitraege', titel: 'Honorierte Beiträge', untertitel: 'Für Redakteur:innen, mindestens 4 im Monat', eintraege: s.beitraege, stand: b,
        knopf: 'Honorierten Beitrag hinzufügen', kategorie: 'beitrag', opt }) : ''}
      ${mitKolumnen ? spalte({ art: 'kolumnen', titel: 'Kolumnen', eintraege: s.kolumnen, stand: k, knopf: 'Kolumne hinzufügen', kategorie: 'kolumne', opt,
        hinweis: 'Sonderkolumnen kommen auch hier dazu, mehr geht immer.',
        untertitel: `${kolumne.name ? `„${esc(kolumne.name)}“, ` : ''}${kolumne.takt === 'woche' ? 'mindestens 1 pro Woche' : `mindestens ${kolumne.anzahl} im Monat`} · <a href="#/profil">ändern</a>` }) : ''}
      ${andereSpalte(s.andere, opt)}
    </div>`;
}
