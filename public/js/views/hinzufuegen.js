// „Beitrag hinzufügen“: Kacheln für die Art, das Fenster mit den noch nicht erfassten Artikeln
// und die neuen Artikel der Woche in den Spalten von „Mein Monat“
import { esc, formatDatum, formatEuro } from '../lib/format.js';
import { MEDIEN, artikelLink } from '../lib/campus.js';
import { satzFuer } from '../lib/honorarsaetze.js';
import { artikelVorschlag, istNeu, neueArtikel } from '../lib/monat.js';
import { fehlerText, mitSperre } from '../lib/ui.js';

const SCHERE = '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5L20 17M8 16.5L20 7"/>';
// Jede Kachel steht für eine Kategorie; bei den anderen Beiträgen ist die Art gleich dabei
export const KACHELN = {
  beitrag: { name: 'Honorierter Beitrag', kategorie: 'beitrag', medium: 'college', bild: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6"/>' },
  kolumne: { name: 'Kolumne', kategorie: 'kolumne', medium: 'college', bild: '<path d="M20 4C12 4 7 9 6 18M4 21l2-3M6 18c7 0 12-4 14-14M10 13h5"/>' },
  text: { name: 'Faktentext', kategorie: 'text', medium: 'campus-a', bild: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6"/>' },
  meinung: { name: 'Meinungstext', kategorie: 'meinung', medium: 'campus-a', bild: '<path d="M4 4h16v12H11l-5 5v-5H4zM8 8.5h8M8 12h5"/>' },
  dreh: { name: 'Social-Media-Dreh', kategorie: 'dreh', medium: 'campus-a', bild: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><circle cx="12" cy="11" r="2.5"/><path d="M11 19h2"/>' },
  schnitt: { name: 'Social-Media-Schnitt', kategorie: 'schnitt', medium: 'campus-a', bild: SCHERE },
  // Videos heißen bei campus a master Social-Media-Dreh und haben dort einen Satz
  video: { name: 'Video', kategorie: 'ausserordentlich', art: 'Video', medium: 'college', bild: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="M15 11l6-3v8l-6-3z"/>' },
  // campus a master hat fürs Schneiden eine eigene Kategorie mit Satz, bei campus a college wird der Betrag ausgemacht
  videoschnitt: { name: 'Schnitt', kategorie: 'ausserordentlich', art: 'Schnitt', medium: 'college', bild: SCHERE },
  redigieren: { name: 'Redigieren', kategorie: 'redigieren', medium: 'college', bild: '<path d="M4 20l1-4L16 5l3 3L8 19zM13 20h7"/>' },
  anderes: { name: 'Anderes', kategorie: 'ausserordentlich', art: '', bild: '<path d="M12 5v14M5 12h14"/>' },
};
const symbol = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${KACHELN[k].bild}</svg>`;

/** Welche Kachel gehört zu diesem Beitrag? */
export function kachelVon(kategorie, art = '', medium = 'college') {
  if (kategorie !== 'ausserordentlich') return kategorie;
  const a = String(art).trim().toLowerCase();
  return Object.keys(KACHELN).find((k) => a && KACHELN[k].art?.toLowerCase() === a && KACHELN[k].medium === medium) ?? 'anderes';
}

export const kachelnHtml = (namen, gewaehlt, medium) => `<fieldset class="art-kacheln">
    <legend>Was ist es?</legend>
    ${namen.map((k) => `<label class="art-kachel" ${KACHELN[k].medium ? `data-fuer="${KACHELN[k].medium}" ${KACHELN[k].medium === medium ? '' : 'hidden'}` : ''}>
      <input type="radio" name="kachel" value="${k}" ${k === gewaehlt ? 'checked' : ''}>${symbol(k)}<span>${KACHELN[k].name}</span></label>`).join('')}
  </fieldset>`;

/** Was beim letzten Mal ausgemacht war: Betrag je Art, Person aus der Redaktion */
export function zuletztVereinbart(liste, noten) {
  const alle = [...liste, ...noten.filter((n) => n.status !== 'abgelehnt').flatMap((n) => n.positionen)]
    .filter((p) => p.kategorie === 'ausserordentlich')
    .sort((a, b) => b.veroeffentlichung.localeCompare(a.veroeffentlichung));
  return {
    betrag: (kachel) => (KACHELN[kachel]?.art ? alle.find((p) => kachelVon(p.kategorie, p.art) === kachel)?.betrag ?? null : null),
    mit: alle.find((p) => p.vereinbart_mit)?.vereinbart_mit ?? '',
  };
}

const ALTE_ANFANG = 6; // so viele ältere Artikel zuerst, der Rest auf Knopfdruck
const SUCHE_AB = 10;

export const fensterHtml = ({ titel, formular, ohneArtikel, bearbeiten, medien }) => `
  <dialog class="dialog hinzu" id="hinzu" aria-labelledby="hinzu-titel">
    <div class="hinzu-kopf">
      <button type="button" class="hinzu-rund" data-hinzu-zurueck aria-label="Zurück zur Auswahl" hidden>←</button>
      <h2 id="hinzu-titel" tabindex="-1">${esc(titel)}</h2>
      <button type="button" class="hinzu-rund" data-hinzu-zu aria-label="Schließen">✕</button>
    </div>
    <div class="hinzu-inhalt" id="hinzu-wahl" ${bearbeiten ? 'hidden' : ''}>
      ${medien.length > 1 ? `<div class="hinzu-medien" role="group" aria-label="Wofür ist der Beitrag?">
        ${medien.map((m) => `<button type="button" data-wahl-medium="${m}" aria-pressed="false">${esc(MEDIEN[m].name)}<span class="klein" data-neue="${m}"></span></button>`).join('')}</div>` : ''}
      <div id="artikel-inhalt" aria-live="polite"></div>
      <h3>Nicht dabei oder ohne Artikel?</h3>
      <div class="art-kacheln">${ohneArtikel.map((k) => `<button type="button" class="art-kachel" data-ohne-artikel="${k}">${symbol(k)}<span>${KACHELN[k].name}</span></button>`).join('')}</div>
      <p class="feldfehler" id="hinzu-fehler" role="alert"></p>
      <div class="aktionen dialog-aktionen">
        <button type="button" class="btn" data-hinzu-zu>Abbrechen</button>
        <button type="button" class="btn btn-primaer" id="hinzu-speichern" disabled>Hinzufügen</button>
      </div>
    </div>
    <div class="hinzu-inhalt" id="hinzu-formular" ${bearbeiten ? '' : 'hidden'}>${formular}</div>
  </dialog>`;

/**
 * Das Fenster bedienen. insFormular(a) füllt das Formular mit einem Artikel, ohneArtikel(kachel) mit einer Art,
 * speichern(a, kategorie, satz) legt einen Artikel als Beitrag an, fertig(anzahl) zeichnet die Seite neu.
 */
export function fensterBinden(el, { kolumne, saetze, heute, insFormular, ohneArtikel, speichern, fertig, abgebrochen, neuLaden }) {
  const d = el.querySelector('#hinzu');
  const wahl = d.querySelector('#hinzu-wahl');
  const formular = d.querySelector('#hinzu-formular');
  const inhalt = d.querySelector('#artikel-inhalt');
  const zurueck = d.querySelector('[data-hinzu-zurueck]');
  const knopf = d.querySelector('#hinzu-speichern');
  const fehler = d.querySelector('#hinzu-fehler');
  let daten = null;
  let filter = {};           // { medium, kategorie } der Spalte, aus der das Fenster geöffnet wurde
  let alleAlten = false;
  let suche = '';
  const gewaehlt = new Map(); // Artikel-Adresse → { an, kategorie }

  // schreibt jemand für beide, zeigt das Fenster immer nur eines, zum Umschalten
  const schalter = [...wahl.querySelectorAll('[data-wahl-medium]')];
  function mediumZeigen() {
    schalter.forEach((b) => b.setAttribute('aria-pressed', b.dataset.wahlMedium === filter.medium));
    wahl.querySelectorAll('[data-ohne-artikel]').forEach((b) => {
      const m = KACHELN[b.dataset.ohneArtikel].medium;
      b.hidden = Boolean(filter.medium && m && m !== filter.medium);
    });
  }

  const direkt = (a, kategorie) => Boolean(a.datum) && kategorie !== 'ausserordentlich' && satzFuer(saetze, a.medium, kategorie) != null;
  const stand = (a) => {
    if (!gewaehlt.has(a.url)) {
      const { kategorie, unsicher, hinweis } = artikelVorschlag(a, kolumne);
      gewaehlt.set(a.url, { kategorie, pruefen: unsicher ? hinweis : '', an: !unsicher && istNeu(a, heute) && direkt(a, kategorie) && (!filter.kategorie || filter.kategorie === kategorie) });
    }
    return gewaehlt.get(a.url);
  };
  const offene = () => (daten?.artikel ?? []).filter((a) => !a.erfasst && (!filter.medium || a.medium === filter.medium));
  const angehakt = () => offene().filter((a) => stand(a).an);

  function zeile(a) {
    const s = stand(a);
    const farbe = { beitrag: 'beitraege', kolumne: 'kolumnen', text: 'texte', meinung: 'meinung' }[s.kategorie] ?? 'andere';
    const arten = a.medium === 'campus-a' ? ['text', 'meinung'] : [
      ...(kolumne.redakteur !== false || s.kategorie === 'beitrag' ? ['beitrag'] : []), ...(kolumne.hat !== false || s.kategorie === 'kolumne' ? ['kolumne'] : [])];
    const geht = direkt(a, s.kategorie);
    const nr = daten.artikel.indexOf(a);
    return `<li class="hinzu-artikel spalte-${farbe}${s.an ? ' an' : ''}">
      ${geht ? `<input type="checkbox" id="hinzu-a-${nr}" data-artikel="${nr}" ${s.an ? 'checked' : ''}>` : '<span></span>'}
      <span class="hinzu-text"><label for="hinzu-a-${nr}">${esc(a.titel)}</label>
        <span class="klein">${a.datum ? formatDatum(a.datum) : 'Datum unbekannt'} · ${artikelLink(a.url, 'ansehen', '', a.medium)}</span>${s.pruefen ? `<span class="klein hinzu-pruefen">${esc(s.pruefen)}</span>` : ''}</span>
      ${geht ? `<select data-art="${nr}" aria-label="Art von ${esc(a.titel)}">
          ${arten.map((k) => `<option value="${k}" ${k === s.kategorie ? 'selected' : ''}>${KACHELN[k].name}</option>`).join('')}
          <option value="andere">Etwas anderes …</option></select>
        <strong class="hinzu-betrag">${esc(formatEuro(satzFuer(saetze, a.medium, s.kategorie)))}</strong>`
        : `<button type="button" class="btn btn-klein" data-eintragen="${nr}" aria-label="${esc(a.titel)} eintragen">Eintragen …</button>`}
    </li>`;
  }

  function knopfZeichnen() {
    const a = angehakt();
    const betrag = a.reduce((s, x) => s + Math.round(satzFuer(saetze, x.medium, stand(x).kategorie) * 100), 0) / 100;
    knopf.disabled = !a.length;
    knopf.textContent = a.length ? `${a.length} hinzufügen · ${formatEuro(betrag)}` : 'Hinzufügen';
  }

  function altenHtml() {
    const q = suche.trim().toLowerCase();
    const alte = offene().filter((a) => !istNeu(a, heute));
    const treffer = q ? alte.filter((a) => a.titel.toLowerCase().includes(q)) : alte;
    // angehakte bleiben immer sichtbar, damit nichts Ungesehenes mitgespeichert wird
    const sichtbar = alte.filter((a) => stand(a).an || (treffer.includes(a) && (alleAlten || q || treffer.indexOf(a) < ALTE_ANFANG)));
    return `${sichtbar.length ? `<ul class="hinzu-liste">${sichtbar.map(zeile).join('')}</ul>` : '<p class="klein">Keine Artikel gefunden.</p>'}
      ${!q && !alleAlten && alte.length > ALTE_ANFANG ? `<button type="button" class="link-knopf" data-alle-alten>Alle ${alte.length} anzeigen</button>` : ''}`;
  }

  function zeichnen(neu = daten) {
    daten = neu;
    if (!daten) {
      inhalt.innerHTML = '<p class="klein" role="status">Artikel werden geladen … Beim ersten Mal kann das bis zu einer Minute dauern.</p>';
    } else if (daten.fehler) {
      inhalt.innerHTML = `<p class="fehlerbox" role="alert">${esc(daten.fehler)}</p><button type="button" class="link-knopf" data-liste-neu>Erneut versuchen</button>`;
    } else if (!daten.verknuepft) {
      inhalt.innerHTML = `<p class="klein">Trag im <a href="#/profil">Profil</a> den Link zu deiner Autor:innen-Seite ein. Dann findet die App deine Artikel von selbst.</p>`;
    } else {
      const offen = offene();
      const frische = offen.filter((a) => istNeu(a, heute));
      const alte = offen.length - frische.length;
      const altenOffen = inhalt.querySelector('.hinzu-alte')?.open ?? false;
      inhalt.innerHTML = `
        ${daten.warnung ? `<p class="hinweisbox">${esc(daten.warnung)}</p>` : ''}
        <h3>Neu diese Woche</h3>
        ${frische.length ? `<ul class="hinzu-liste">${frische.map(zeile).join('')}</ul>` : '<p class="klein">Kein neuer Artikel in den letzten 7 Tagen.</p>'}
        ${alte ? `<details class="aufklapp hinzu-alte" ${altenOffen ? 'open' : ''}><summary>Ältere Artikel (${alte})</summary>
          ${alte >= SUCHE_AB ? `<input type="search" class="hinzu-suche" placeholder="Titel suchen …" aria-label="Ältere Artikel suchen" autocomplete="off" value="${esc(suche)}">` : ''}
          <div data-alte>${altenHtml()}</div></details>` : ''}
        <button type="button" class="link-knopf klein" data-liste-neu>Liste aktualisieren</button>`;
    }
    for (const n of wahl.querySelectorAll('[data-neue]')) {
      const neue = (daten?.artikel ?? []).filter((a) => !a.erfasst && a.medium === n.dataset.neue && istNeu(a, heute)).length;
      n.textContent = neue ? `${neue} neu` : '';
    }
    knopfZeichnen();
  }

  const zeigen = (modus) => {
    wahl.hidden = modus !== 'wahl';
    formular.hidden = modus !== 'formular';
    if (!d.open) d.showModal();
  };
  const titel = (t) => { d.querySelector('#hinzu-titel').textContent = t; };
  const api = {
    zeichnen,
    /** Auswahl mit den Artikeln; aus einer Spalte geöffnet sind nur deren Artikel angehakt */
    wahl(f = {}) {
      filter = { ...f, medium: f.medium ?? schalter[0]?.dataset.wahlMedium };
      gewaehlt.clear();
      suche = '';
      alleAlten = false;
      fehler.textContent = '';
      titel('Beitrag hinzufügen');
      zurueck.hidden = true;
      mediumZeigen();
      zeichnen();
      zeigen('wahl');
      d.querySelector('#hinzu-titel').focus();
    },
    /** Formular zeigen; zurueck: es gibt eine Auswahl, zu der man zurückkann */
    formular(t, { mitZurueck = false } = {}) {
      titel(t);
      zurueck.hidden = !mitZurueck;
      zeigen('formular');
      d.scrollTop = 0;
    },
  };

  inhalt.addEventListener('change', (ev) => {
    const { artikel, art } = ev.target.dataset;
    if (artikel === undefined && art === undefined) return;
    const a = daten.artikel[Number(artikel ?? art)];
    const s = stand(a);
    if (artikel !== undefined) s.an = ev.target.checked;
    else if (ev.target.value === 'andere') {
      ev.target.value = s.kategorie;
      insFormular(a, 'ausserordentlich');
      return;
    } else {
      s.kategorie = ev.target.value;
      s.an = true;
    }
    const id = ev.target.id || null;
    const alt = ev.target.closest('li');
    alt.outerHTML = zeile(a);
    (id ? inhalt.querySelector(`#${id}`) : inhalt.querySelector(`[data-art="${art}"]`))?.focus();
    knopfZeichnen();
  });
  inhalt.addEventListener('input', (ev) => {
    if (!ev.target.matches('.hinzu-suche')) return;
    suche = ev.target.value;
    inhalt.querySelector('[data-alte]').innerHTML = altenHtml();
  });
  d.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.matches('[data-hinzu-zu]')) d.close();
    else if (b === zurueck) {
      titel('Beitrag hinzufügen');
      zurueck.hidden = true;
      zeigen('wahl');
      d.querySelector('#hinzu-titel').focus();
    } else if (b.dataset.wahlMedium) {
      if (b.dataset.wahlMedium === filter.medium) return;
      filter = { medium: b.dataset.wahlMedium };
      gewaehlt.clear();
      suche = '';
      alleAlten = false;
      fehler.textContent = '';
      mediumZeigen();
      zeichnen();
    } else if (b.dataset.ohneArtikel) ohneArtikel(b.dataset.ohneArtikel, filter.medium);
    else if (b.dataset.eintragen !== undefined) insFormular(daten.artikel[Number(b.dataset.eintragen)]);
    else if (b.matches('[data-liste-neu]')) neuLaden();
    else if (b.matches('[data-alle-alten]')) {
      alleAlten = true;
      inhalt.querySelector('[data-alte]').innerHTML = altenHtml();
    }
  });
  d.addEventListener('close', () => d.isConnected && abgebrochen());
  knopf.addEventListener('click', () => mitSperre(knopf, async () => {
    fehler.textContent = '';
    let anzahl = 0;
    for (const a of angehakt()) {
      const { kategorie } = stand(a);
      try {
        await speichern(a, kategorie, satzFuer(saetze, a.medium, kategorie));
        a.erfasst = true; // bis die frische Liste da ist
        anzahl++;
      } catch (e) {
        zeichnen();
        fehler.textContent = `${anzahl ? `${anzahl === 1 ? '1 Beitrag ist' : `${anzahl} Beiträge sind`} gespeichert, ` : ''}„${a.titel}“ aber nicht: ${fehlerText(e)}`
          .replace(/^„(.*)“ aber nicht: /, '„$1“ ist nicht gespeichert: ');
        return;
      }
    }
    fertig(anzahl);
  }));
  return api;
}

/** Neue Artikel der Woche gestrichelt in ihre Spalte schreiben */
export function gefundenZeichnen(el, daten, { kolumne, saetze, heute }) {
  const neu = neueArtikel(daten?.artikel ?? [], kolumne, heute);
  for (const box of el.querySelectorAll('[data-gefunden]')) {
    const { zeigen = [], mehr = 0 } = neu[box.dataset.gefunden] ?? {};
    box.innerHTML = zeigen.length ? `<p class="gefunden-titel">Neu gefunden</p>
      ${zeigen.map(({ a, kategorie, pruefen }) => {
        const nr = daten.artikel.indexOf(a);
        const satz = satzFuer(saetze, a.medium, kategorie);
        const direkt = satz != null && kategorie !== 'ausserordentlich';
        return `<div class="kachel kachel-gefunden">
          <span class="kachel-titel">${artikelLink(a.url, a.titel, 'artikel-titel', a.medium)}</span>
          <span class="kachel-betrag">${direkt ? esc(formatEuro(satz)) : ''}</span>
          <span class="klein kachel-zusatz">${formatDatum(a.datum)}${pruefen ? `<br>${esc(pruefen)}` : ''}</span>
          <span class="kachel-aktionen">
            <button type="button" class="btn btn-klein btn-primaer" ${direkt ? 'data-passt' : 'data-uebernehmen'}="${nr}" aria-label="${esc(a.titel)} hinzufügen">Hinzufügen${direkt ? '' : ' …'}</button>
            ${direkt ? `<button type="button" class="link-knopf" data-uebernehmen="${nr}" aria-label="${esc(a.titel)}: andere Art wählen">Andere Art …</button>` : ''}</span>
        </div>`;
      }).join('')}
      ${mehr ? `<p class="klein gefunden-mehr">${mehr === 1 ? 'Ein weiterer neuer Artikel steht' : `${mehr} weitere neue Artikel stehen`} unter „hinzufügen“.</p>` : ''}` : '';
  }
}
