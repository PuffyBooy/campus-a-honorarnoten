// Autor:in „Mein Monat“: Leistungen laufend speichern, am Monatsende als Prämienabrechnung einreichen,
// darunter die eingereichten Abrechnungen, die noch unterwegs sind
import {
  KATEGORIE_LABEL, artText, esc, formatBetragPlain, formatDatum, formatEuro, formatMonat, heuteIso, parseBetrag, summe,
} from '../lib/format.js';
import { formatIban } from '../lib/iban.js';
import {
  MEDIEN, MEDIUM_KEYS, STANDARD_MEDIUM, artikelLink, verbundeneMedien, hatArtikel, mediumBadge, mediumName, mediumOder,
} from '../lib/campus.js';
import { KATEGORIEN, satzFuer } from '../lib/honorarsaetze.js';
import { darfRedigieren } from '../lib/konto.js';
import { redigierTitel, zaehlerBinden, zaehlerKarteHtml } from '../lib/redigier-zaehler.js';
import { artikelVorschlag, gezaehltOffen, istSocial, kolumneVon, offeneFragen, redigierenFehlt, standardFuer, standardKategorie, vonFrueher } from '../lib/monat.js';
import { kolumneBinden, kolumneLesen, redakteurLesen } from '../lib/kolumne.js';
import { KACHELN, fensterBinden, fensterHtml, gefundenZeichnen, kachelVon, kachelnHtml, zuletztVereinbart } from './hinzufuegen.js';
import { buendelMerken, gezaehltZeichnen, spaltenHtml } from './monat-spalten.js';
import { bestaetigen, fehlerText, infoHtml, meldung, mitSperre } from '../lib/ui.js';
import { noteKarte, notenAktionen } from './noten.js';
import { mitNummer, nummerAendern } from '../lib/nummer-aendern.js';
import {
  NACHWEISE_PRO_LEISTUNG, NACHWEIS_ACCEPT, NACHWEIS_MAX_MB, nachweisFehler, nachweiseHochladen, nachweiseHtml,
} from '../lib/nachweise.js';

let bearbeiteId = null; // Leistung, die gerade im Formular bearbeitet wird
// zuletzt geladene Artikelliste: gleich wieder zeigen, während sie im Hintergrund neu kommt (kein Springen beim Bestätigen)
let artikelVorrat = null;   // { nutzer, daten }

const euroSumme = (noten) => noten.reduce((s, n) => s + Math.round(n.betrag * 100), 0) / 100;
const anzahlText = (n, eins, mehr) => `${n} ${n === 1 ? eins : mehr}`;

/** Tage bis zum Monatsletzten (0 = heute ist der letzte Tag) */
function tageBisMonatsende(iso) {
  const [j, m, t] = iso.split('-').map(Number);
  return new Date(Date.UTC(j, m, 0)).getUTCDate() - t;
}

function monatsHinweis(heute) {
  const tage = tageBisMonatsende(heute);
  const wann = tage === 0 ? 'Heute ist Monatsende.' : tage <= 3 ? `Noch ${anzahlText(tage, 'Tag', 'Tage')} bis Monatsende.` : '';
  return `<p class="hinweisbox monat-hinweis"><strong>Erst am Monatsende einreichen.</strong>
    Bis dahin ist alles sicher gespeichert und du kannst weiter sammeln und ändern. ${esc(wann)}</p>`;
}

/** Neue Ansicht: Balken, wie weit der Monat ist, und eine Zeile dazu. <progress>, weil es so ohne Inline-Style geht */
function einreichenBalken(heute, zusatz = '') {
  const tage = tageBisMonatsende(heute);
  const tag = Number(heute.slice(8, 10));
  const monat = esc(formatMonat(heute).split(' ')[0]);
  return `<div class="einreichen-monat">
            <progress max="${tag + tage}" value="${tag}" aria-label="Tag ${tag} von ${tag + tage} im ${monat}"></progress>
            <p class="klein" aria-hidden="true"><span>1. ${monat}</span><span>${tag + tage}. ${monat}</span></p>
          </div>
          <p class="klein einreichen-hinweis"><strong>${tage ? `Noch ${esc(anzahlText(tage, 'Tag', 'Tage'))}.` : 'Heute ist Monatsende.'}</strong>
            ${tage === 0 ? 'Bitte jetzt einreichen.' : tage <= 3 ? 'Wenn alles da ist, kannst du einreichen.' : 'Bis Monatsende kannst du weiter sammeln und ändern.'}${zusatz}</p>`;
}

const einreichenSumme = (positionen, attribut = '') => `<p class="einreichen-stand" ${attribut}><strong class="einreichen-summe" data-summe>${esc(formatEuro(summe(positionen)))}</strong>
              <span class="klein" data-anzahl>${esc(anzahlText(positionen.length, 'Beitrag', 'Beiträge'))}</span></p>`;

const satzText = (satz) => (satz != null ? formatBetragPlain(satz) : '');

function satzHinweis(medium, kategorie, saetze) {
  const satz = satzFuer(saetze, medium, kategorie);
  if (kategorie === 'redigieren') return `Wird berechnet: Anzahl × ${formatEuro(satz ?? 0)} pro Text`;
  if (satz == null) return kategorie === 'ausserordentlich' ? 'Betrag laut Vereinbarung mit der Redaktion.' : '';
  return `Standardsatz ${mediumName(medium)}: ${formatEuro(satz)}`;
}

const artikelVermerk = (url, medium) => `Verknüpft mit ${artikelLink(url, 'dem Artikel', '', medium)} ·
  <button type="button" class="link-knopf" id="l-artikel-loesen">Verknüpfung lösen</button>`;

/**
 * Medien, die man im Formular wählen kann: nur die mit Profil-Link. Eine ältere Leistung behält beim
 * Bearbeiten ihr Medium, auch wenn dafür (nicht mehr) ein Link hinterlegt ist.
 */
function waehlbareMedien(nutzer, p) {
  const m = verbundeneMedien(nutzer.profil);
  if (p && !m.includes(mediumOder(p.medium))) m.push(mediumOder(p.medium));
  return m.length ? m : [STANDARD_MEDIUM];
}

const ALS = { beitrag: 'als honorierter Beitrag', kolumne: 'als Kolumne', text: 'als Faktentext', meinung: 'als Meinungstext', dreh: 'als Social-Media-Dreh', schnitt: 'als Social-Media-Schnitt', ausserordentlich: 'als anderer Beitrag' };
const vorschlagHinweis = (v) => (v.hinweis ? `<br><span class="vorschlag${v.kategorie === 'kolumne' ? ' vorschlag-kolumne' : ''}">${esc(v.hinweis)}</span>` : '');

// Filter der Artikelliste (bleiben beim Neuzeichnen erhalten)
const artikelFilter = { medium: '', suche: '', nurOffen: true, alle: false };
const ARTIKEL_ANFANG = 8; // so viele Artikel zuerst, der Rest auf Knopfdruck

function artikelListeHtml(daten, kolumne) {
  const q = artikelFilter.suche.trim().toLowerCase();
  const treffer = daten.artikel.map((a, i) => ({ a, i }))
    .filter(({ a }) => !artikelFilter.medium || a.medium === artikelFilter.medium)
    .filter(({ a }) => !artikelFilter.nurOffen || !a.erfasst)
    .filter(({ a }) => !q || [a.titel, a.ressort, a.kategorie].some((x) => String(x ?? '').toLowerCase().includes(q)));
  if (!treffer.length) {
    return artikelFilter.nurOffen && !q
      ? '<p class="leer-klein">✓ Alle deine Artikel sind schon erfasst.</p>'
      : '<p class="klein">Keine Artikel gefunden.</p>';
  }
  const sichtbar = artikelFilter.alle || q ? treffer : treffer.slice(0, ARTIKEL_ANFANG);
  return `<ul class="artikel-liste">
      ${sichtbar.map(({ a, i }) => `
        <li class="artikel${a.erfasst ? ' erfasst' : ''}">
          <span>
            <strong>${artikelLink(a.url, a.titel, '', a.medium)}</strong><br>
            <span class="klein">${(daten.medien ?? []).length > 1 ? `${mediumBadge(a.medium)} ` : ''}${[a.datum ? formatDatum(a.datum) : 'Datum unbekannt', a.ressort, a.kategorie].filter(Boolean).map(esc).join(' · ')}</span>
            ${a.erfasst ? '' : vorschlagHinweis(artikelVorschlag(a, kolumne))}
          </span>
          ${a.erfasst ? '<span class="badge badge-bezahlt">erfasst</span>' : `<span class="artikel-knoepfe">
            <button type="button" class="btn btn-klein" data-passt="${i}" aria-label="Passt, ${ALS[artikelVorschlag(a, kolumne).kategorie]}: ${esc(a.titel)}">Passt, ${ALS[artikelVorschlag(a, kolumne).kategorie]}</button>
            <button type="button" class="link-knopf" data-uebernehmen="${i}" aria-label="${esc(a.titel)}: andere Art wählen">Andere Art …</button></span>`}
        </li>`).join('')}
    </ul>
    ${sichtbar.length < treffer.length ? `<button type="button" class="btn btn-klein" id="artikel-alle">Alle ${treffer.length} anzeigen</button>` : ''}`;
}

function artikelKarteHtml(daten, kolumne) {
  if (!daten) return '<p class="klein" role="status">Artikel werden geladen … Beim ersten Mal kann das bis zu einer Minute dauern.</p>';
  if (daten.fehler) return `<p class="fehlerbox" role="alert">${esc(daten.fehler)}</p><button type="button" class="link-knopf" id="artikel-neu">Erneut versuchen</button>`;
  if (!daten.verknuepft) {
    return `<p class="klein">Trag im <a href="#/profil">Profil</a> den Link zu deiner Autor:innen-Seite auf campus-a-college.at
      oder campus-a-master.at ein. Dann erscheinen hier alle deine Artikel und du übernimmst sie mit einem Klick.</p>`;
  }
  const offen = daten.artikel.filter((a) => !a.erfasst).length;
  const medien = daten.medien ?? [];
  const seiten = medien.map((m) => MEDIEN[m].seite).join(' und ');
  return `
    ${daten.warnung ? `<p class="hinweisbox">${esc(daten.warnung)}</p>` : ''}
    <p class="klein">${offen ? `<strong>${offen} von ${daten.artikel.length}</strong> Artikeln auf ${esc(seiten)} sind noch nicht erfasst.`
      : `Alle ${daten.artikel.length} Artikel auf ${esc(seiten)} sind erfasst.`}</p>
    ${daten.artikel.length ? `<div class="artikel-filter">
      <label class="sr-only" for="artikel-suche">Artikel suchen</label>
      <input id="artikel-suche" type="search" placeholder="Titel suchen …" autocomplete="off" value="${esc(artikelFilter.suche)}">
      ${medien.length > 1 ? `<label class="sr-only" for="artikel-medium">Medium</label>
      <select id="artikel-medium"><option value="">Beide Medien</option>
        ${medien.map((m) => `<option value="${m}" ${artikelFilter.medium === m ? 'selected' : ''}>${esc(MEDIEN[m].name)}</option>`).join('')}</select>` : ''}
      <label class="check"><input type="checkbox" id="artikel-offen" ${artikelFilter.nurOffen ? 'checked' : ''}> nur noch nicht erfasste</label>
    </div>
    <div id="artikel-treffer">${artikelListeHtml(daten, kolumne)}</div>` : ''}
    <button type="button" class="link-knopf" id="artikel-neu">Liste aktualisieren</button>`;
}

// Titel einer Redigier-Leistung ohne eigene Beschreibung (wird beim Bearbeiten nicht als Beschreibung angezeigt)
const AUTO_REDIGIER_TITEL = /^Redigieren \(\d+ Texte?\)$/;

/** Betrag fürs Redigieren: Anzahl × Satz pro Text */
const redigierBetrag = (anzahl, saetze) => Math.round((Number(anzahl) || 0) * (satzFuer(saetze, 'college', 'redigieren') ?? 0) * 100) / 100;

/**
 * „Wie letzten Monat“: wiederkehrende Leistungen aus den Abrechnungen der letzten drei Monate
 * (je Medium, Kategorie und Art eine, neueste zuerst) – zum schnellen Übernehmen ins Formular.
 */
function wiederkehrende(noten, nutzer) {
  const seit = new Date(Date.now() - 92 * 86400000).toISOString().slice(0, 7);
  const k = kolumneVon(nutzer);
  // Kategorien, die es laut Profil nicht (mehr) gibt, durch die übliche Art ersetzen
  const fehlt = { beitrag: k.redakteur === false, kolumne: k.hat === false };
  const gesehen = new Set();
  const liste = [];
  const sortiert = noten.filter((n) => n.status !== 'abgelehnt' && n.monat >= seit).sort((a, b) => b.eingereicht_am.localeCompare(a.eingereicht_am));
  for (const n of sortiert) {
    for (const p of n.positionen) {
      if (p.kategorie === 'redigieren' && !darfRedigieren(nutzer)) continue;
      if (p.kategorie !== 'redigieren' && !KATEGORIEN[mediumOder(n.medium)].includes(p.kategorie)) continue; // gibt es dort nicht mehr
      if (fehlt[p.kategorie] && standardKategorie(k) === 'ausserordentlich') continue;
      const v = { ...p, medium: mediumOder(n.medium), kategorie: fehlt[p.kategorie] ? standardKategorie(k) : p.kategorie };
      const schluessel = [v.medium, v.kategorie, v.art, v.kolumnenart, v.vereinbart_mit].join('|');
      if (gesehen.has(schluessel)) continue;
      gesehen.add(schluessel);
      liste.push(v);
    }
  }
  return liste.slice(0, 6);
}

const vorlageText = (v) => [KATEGORIE_LABEL[v.kategorie], v.kategorie === 'redigieren' ? `${v.anzahl} Texte` : artText(v) || v.kolumnenart,
  formatEuro(v.betrag_eingereicht ?? v.betrag)].filter(Boolean).join(' · ');

function formularHtml(p, einstellungen, nutzer, { vorlagen = [], imFenster = false } = {}) {
  const saetze = einstellungen.honorarsaetze;
  const kolumne = kolumneVon(nutzer);
  const medien = waehlbareMedien(nutzer, p);
  const medium = p ? mediumOder(p.medium) : medien[0];
  const red = p?.kategorie === 'redigieren';
  // von früher, für campus a master als Kolumne gesammelt: gleich die Art und den Satz von dort vorschlagen
  const frueher = p ? vonFrueher(p) : false;
  const kat = !p || frueher ? standardFuer(medium, kolumne) : p.kategorie;
  // Redigieren nur mit der Rolle vom Admin (oder beim Bearbeiten einer vorhandenen Redigier-Leistung)
  const redigierenMoeglich = darfRedigieren(nutzer) || red;
  const kachel = kachelVon(kat, p ? artText(p) : '', medium);
  const kacheln = [
    kolumne.redakteur !== false || kat === 'beitrag' ? 'beitrag' : '', kolumne.hat !== false || kat === 'kolumne' ? 'kolumne' : '',
    ...(medien.includes('campus-a') ? ['text', 'meinung', 'dreh', 'schnitt'] : []), 'video', 'videoschnitt', redigierenMoeglich ? 'redigieren' : '', 'anderes',
  ].filter((k) => k && (k === 'redigieren' || KACHELN[k].medium !== 'college' || medien.includes('college')));
  return `
    <form id="l-form" novalidate>
      ${!p && vorlagen.length ? `<div class="wiederholen" aria-label="Wie letzten Monat">
        <span class="klein">Schnell wie letzten Monat:</span>
        ${vorlagen.map((v, i) => `<button type="button" class="vorlage" data-wiederholen="${i}" title="Übernehmen – nur noch Titel und Datum eintragen">
          ${new Set(vorlagen.map((x) => x.medium)).size > 1 ? mediumBadge(v.medium) : ''} ${esc(vorlageText(v))}</button>`).join('')}
      </div>` : ''}
      <div id="l-medium-bereich">
      ${medien.length > 1 ? `
      <fieldset class="medium-wahl">
        <legend>Für</legend>
        ${medien.map((m) => `
        <label class="radio"><input type="radio" name="medium" value="${m}" ${m === medium ? 'checked' : ''}>
          <span><strong>${esc(MEDIEN[m].name)}</strong></span></label>`).join('')}
      </fieldset>` : `<input type="hidden" name="medium" value="${esc(medium)}">`}
      </div>
      ${kachelnHtml(kacheln, kachel, medium)}
      <input type="hidden" name="kategorie" value="${esc(kat)}">
      <p class="medium-fest" id="l-redigieren-medium" ${red && medien.length < 2 ? '' : 'hidden'}>Für ${mediumBadge('college')}
        <span class="klein">Redigieren gibt es nur bei campus a college.</span></p>
      <div class="feld" id="l-anzahl-feld" ${red ? '' : 'hidden'}>
        <label for="l-anzahl">Anzahl redigierter Texte <span class="pflicht" aria-hidden="true">*</span></label>
        <input id="l-anzahl" name="anzahl" type="number" inputmode="numeric" min="1" max="1000" step="1" value="${red ? esc(p.anzahl) : ''}">
        <p class="feldfehler" data-fehler="anzahl"></p>
      </div>
      <div class="feld" id="l-nachweis-feld" ${red ? '' : 'hidden'}>
        <label for="l-nachweis">Nachweis <span class="optional">(optional)</span></label>
        <div id="l-nachweise">${nachweiseHtml(p, { loeschen: true })}</div>
        <input id="l-nachweis" name="nachweis" type="file" multiple accept="${NACHWEIS_ACCEPT}">
        <p class="hinweis">z. B. ein PDF oder Word-Dokument, in dem steht, was du redigiert hast.
          Bis ${NACHWEIS_MAX_MB} MB je Datei, höchstens ${NACHWEISE_PRO_LEISTUNG} Dateien.</p>
        <p class="feldfehler" data-fehler="nachweis"></p>
      </div>
      <div class="feld">
        <label for="l-titel"><span id="l-titel-label">${red ? 'Beschreibung' : 'Titel des Beitrags'}</span>
          <span class="pflicht" aria-hidden="true" ${red ? 'hidden' : ''}>*</span><span class="optional" ${red ? '' : 'hidden'}>(optional)</span></label>
        <input id="l-titel" name="titel" maxlength="200" value="${esc(red && AUTO_REDIGIER_TITEL.test(p.titel) ? '' : p?.titel)}"
               placeholder="${red ? 'z. B. Redigieren September' : ''}">
        <p class="feldfehler" data-fehler="titel"></p>
        <input type="hidden" name="artikel_url" value="${esc(p?.artikel_url)}">
        <p class="klein" id="l-artikel" ${p?.artikel_url ? '' : 'hidden'}>${p?.artikel_url ? artikelVermerk(p.artikel_url, medium) : ''}</p>
      </div>
      <div class="zeile">
        <div class="feld" id="l-art-feld" ${kachel === 'anderes' ? '' : 'hidden'}>
          <label for="l-art">Welche Art? <span class="pflicht" aria-hidden="true">*</span></label>
          <input id="l-art" name="art" maxlength="100" autocomplete="off" placeholder="z. B. Reportage, Fotostrecke"
                 value="${esc(p ? artText(p) : '')}">
          <p class="feldfehler" data-fehler="art"></p>
        </div>
        <div class="feld" id="l-kolumnenart-feld" ${kat === 'kolumne' ? '' : 'hidden'}>
          <label for="l-kolumnenart">Art der Kolumne <span class="optional">(optional)</span></label>
          <input id="l-kolumnenart" name="kolumnenart" maxlength="100" autocomplete="off" value="${esc(p?.kolumnenart)}">
          <p class="feldfehler" data-fehler="kolumnenart"></p>
        </div>
        <div class="feld">
          <label for="l-datum"><span id="l-datum-label">${red ? 'Redigiert bis' : istSocial(kat) ? 'Datum' : 'Veröffentlichung'}</span> <span class="pflicht" aria-hidden="true">*</span></label>
          <input id="l-datum" name="veroeffentlichung" type="date" required value="${esc(p?.veroeffentlichung ?? heuteIso())}">
          <p class="feldfehler" data-fehler="veroeffentlichung"></p>
        </div>
      </div>
      <div class="zeile">
        <div class="feld">
          <label for="l-betrag">Betrag in EUR <span class="pflicht" aria-hidden="true">*</span></label>
          <input id="l-betrag" name="betrag" inputmode="decimal" autocomplete="off" placeholder="15,00" required ${red ? 'readonly' : ''}
                 value="${p && !frueher ? esc(formatBetragPlain(p.betrag)) : esc(satzText(satzFuer(saetze, medium, kat)))}" aria-describedby="l-satz-hinweis">
          <p class="hinweis" id="l-satz-hinweis">${esc(satzHinweis(red ? 'college' : medium, kat, saetze))}</p>
          <p class="feldfehler" data-fehler="betrag"></p>
        </div>
        <div class="feld" id="l-vereinbart-feld" ${kat === 'ausserordentlich' ? '' : 'hidden'}>
          <label for="l-vereinbart">Vereinbart mit <span class="pflicht" aria-hidden="true">*</span></label>
          <input id="l-vereinbart" name="vereinbart_mit" maxlength="100" placeholder="Name aus der Redaktion" value="${esc(p?.vereinbart_mit)}">
          <p class="hinweis" id="l-vereinbart-hinweis"></p>
          <p class="feldfehler" data-fehler="vereinbart_mit"></p>
        </div>
      </div>
      <details class="aufklapp" ${p?.ausgabe || p?.notiz ? 'open' : ''}>
        <summary>Ausgabe und Notiz (optional)</summary>
        <div class="feld">
          <label for="l-ausgabe">Ausgabe</label>
          <input id="l-ausgabe" name="ausgabe" maxlength="100" placeholder="z. B. Ausgabe 3/2026" value="${esc(p?.ausgabe)}">
        </div>
        <div class="feld">
          <label for="l-notiz">Notiz an die Redaktion</label>
          <textarea id="l-notiz" name="notiz" rows="2" maxlength="1000">${esc(p?.notiz)}</textarea>
        </div>
      </details>
      <p class="feldfehler" data-fehler="formular" role="alert"></p>
      <div class="aktionen">
        <button class="btn btn-primaer" type="submit" id="l-speichern">${p ? 'Änderung speichern' : 'Hinzufügen'}</button>
        ${p || imFenster ? '<button class="btn" type="button" id="l-abbrechen">Abbrechen</button>' : ''}
      </div>
    </form>`;
}

export async function render(el, { store, nutzer, navigate, setFlash, neuLaden, istAktuell }) {
  const mitZaehler = darfRedigieren(nutzer) && nutzer.redigier_zaehler;
  const [liste, meineNoten, naechste, einstellungen, zeiten, zaehlStand] = await Promise.all([
    store.meineLeistungen(), store.meineNoten(), store.naechsteNummer(), store.einstellungen(),
    Promise.resolve(store.ablaufZeiten()).catch(() => null),
    mitZaehler ? Promise.resolve(store.redigierStand()).catch(() => null) : null,
  ]);
  if (!istAktuell()) return;
  const heute = heuteIso();
  const diesenMonat = meineNoten.filter((n) => n.monat === heute.slice(0, 7));
  // noch nicht bezahlt: eingereicht, angenommen oder abgelehnt und noch nicht überarbeitet
  const unterwegs = meineNoten.filter((n) => ['eingereicht', 'angenommen'].includes(n.status) || (n.status === 'abgelehnt' && !n.zurueckgeholt_am));
  const ausgezahlt = meineNoten.filter((n) => n.status === 'bezahlt' && n.monat.startsWith(heute.slice(0, 4)));
  const bearbeite = liste.find((p) => p.id === bearbeiteId) ?? null;
  const vorlagen = wiederkehrende(meineNoten, nutzer);
  if (!bearbeite) bearbeiteId = null;
  // campus a master und campus a college werden getrennt abgerechnet: eine Karte pro Medium
  const gruppen = MEDIUM_KEYS.map((m) => ({ medium: m, positionen: liste.filter((p) => mediumOder(p.medium) === m) }))
    .filter((g) => g.positionen.length);

  const tage = tageBisMonatsende(heute);
  // Schritt 2 hervorheben, sobald das Monatsende naht und etwas gesammelt ist
  const einreichenJetzt = liste.length > 0 && tage <= 3;
  const artikelVerknuepft = Boolean(nutzer.profil?.campus_profil || nutzer.profil?.campus_a_profil);
  const handOffen = Boolean(bearbeite) || !artikelVerknuepft;
  const spalten = nutzer.ansicht !== 'klassisch'; // neue Ansicht mit drei Spalten (Standard) oder die frühere Liste
  const kolumne = kolumneVon(nutzer);
  const medienListe = waehlbareMedien(nutzer);
  const mitMedium = gruppen.length > 1 || verbundeneMedien(nutzer.profil).length > 1;
  const zaehlerHtml = zaehlStand ? zaehlerKarteHtml(zaehlStand, { uebernehmen: !spalten }) : '';
  if (artikelVorrat?.nutzer !== nutzer.id) artikelVorrat = null;

  const kopf = `
    <div class="kopfzeile">
      <h1>Mein Monat <span class="h1-zusatz">${esc(formatMonat(heute))}</span></h1>
      <div class="kopf-knoepfe">
        ${nutzer.ansicht_von ? '' : `<button type="button" class="btn" id="ansicht-wechseln">${spalten ? 'Zur alten Ansicht' : 'Zur neuen Ansicht'}</button>`}
        <a href="#/noten" class="btn nur-breit">Meine Abrechnungen</a>
        ${spalten ? '<button type="button" class="btn btn-primaer" id="hinzu-knopf">＋ Beitrag hinzufügen</button>' : ''}
      </div>
    </div>`;

  const artikelKarte = `
        <section class="karte" id="artikel-karte">
          <h2>Beitrag hinzufügen</h2>
          ${artikelVerknuepft ? `<p class="klein karte-intro">Deine veröffentlichten Artikel. Die App schlägt vor, was es ist, du bestätigst nur noch.
            Übernommen wird mit Titel, Datum und Standardsatz.</p>` : ''}
          <div id="artikel-inhalt" aria-live="polite">${artikelKarteHtml(artikelVorrat?.daten ?? null, kolumne)}</div>
          <details class="hand-erfassen" id="hand-erfassen" ${handOffen ? 'open' : ''}>
            <summary>${bearbeite ? 'Beitrag bearbeiten' : artikelVerknuepft ? 'Anderen Beitrag von Hand erfassen' : 'Beitrag erfassen'}
              <span class="klein">${bearbeite ? esc(bearbeite.titel) : `z. B. ${medienListe.length && !medienListe.includes('college') ? 'Social-Media-Dreh, Schnitt' : 'Video, Schnitt'}${darfRedigieren(nutzer) ? ', Redigieren' : ''}`}</span></summary>
            ${formularHtml(bearbeite, einstellungen, nutzer, { vorlagen })}
          </details>
        </section>`;

  const monatsName = esc(formatMonat(heute).split(' ')[0]);
  const abrechnungenHtml = `<div id="abrechnungen">
        ${spalten && gruppen.length ? `<div class="karte einreichen-karte${einreichenJetzt ? ' farbig' : ''}">
          ${gruppen.length > 1 ? `<h2>Noch nicht eingereicht</h2>
          <div class="einreichen-kopf">
            ${einreichenSumme(liste, 'data-gesamt')}
            <button type="button" class="btn einreichen-knopf" data-beide>Beide einreichen …</button>
          </div>
          ${einreichenBalken(heute, ' Es werden zwei getrennte Abrechnungen.')}` : ''}` : ''}
        ${!spalten && gruppen.length > 1 ? `<section class="karte beide-einreichen">
          <p><strong>Beide auf einmal einreichen?</strong><br>
            <span class="klein">Es werden zwei getrennte Abrechnungen – eine für ${gruppen.map((g) => esc(mediumName(g.medium))).join(', eine für ')}.</span></p>
          <button type="button" class="btn btn-primaer btn-breit" data-beide>Beide einreichen …</button>
        </section>` : ''}
        ${gruppen.length ? gruppen.map(({ medium, positionen }, i) => {
          const schon = diesenMonat.filter((n) => mediumOder(n.medium) === medium);
          return `
        <section class="${spalten ? 'einreichen-teil' : 'karte abschicken'}" data-medium="${esc(medium)}">
          ${spalten ? `${gruppen.length > 1 ? '' : `<h2>${mitMedium ? `${mediumBadge(medium)} ` : ''}Noch nicht eingereicht</h2>`}
          <div class="einreichen-kopf">
            ${gruppen.length > 1 ? `<h3>${mediumBadge(medium)}</h3>` : ''}
            ${einreichenSumme(positionen)}
            ${gruppen.length > 1 ? `<button type="button" class="btn" data-abschicken>Nur ${esc(mediumName(medium))} einreichen …</button>`
              : `<button type="button" class="btn einreichen-knopf" data-abschicken>${monatsName} einreichen …</button>`}
          </div>
          ${gruppen.length > 1 ? '' : einreichenBalken(heute)}
          ${schon.length ? `<p class="klein einreichen-hinweis">Diesen Monat schon eingereicht: ${schon.map((n) => `<strong>${esc(n.nummer)}</strong>`).join(', ')}.</p>` : ''}
          <details class="aufklapp einreichen-mehr"><summary>Beiträge auswählen, Nummer und Konto</summary><div class="einreichen-wahl">`
            : `<h2>${mediumBadge(medium)} Gesammelt, noch nicht eingereicht</h2>`}
          <p class="klein karte-intro">Ohne Häkchen bleibt ein Beitrag für später liegen.</p>
          <ul class="positionen">
            ${positionen.map((p) => `
              <li class="position${p.id === bearbeiteId ? ' in-bearbeitung' : ''}">
                <label class="position-wahl">
                  <input type="checkbox" name="pos" value="${esc(p.id)}" checked aria-label="${esc(p.titel)} abrechnen">
                  <span>
                    <strong>${esc(p.titel)}</strong><br>
                    ${p.zurueck_nummer ? `<span class="zurueck-hinweis">Zurück aus ${esc(p.zurueck_nummer)} zum Überarbeiten${
                      p.zurueck_grund ? `: „${esc(p.zurueck_grund)}“` : ''}</span><br>` : ''}
                    <span class="klein">${[KATEGORIE_LABEL[p.kategorie], artText(p), formatDatum(p.veroeffentlichung)].filter(Boolean).map(esc).join(' · ')}
                      ${p.vereinbart_mit ? ` · vereinbart mit ${esc(p.vereinbart_mit)}` : ''}
                      ${hatArtikel(p.artikel_url) ? ` · ${artikelLink(p.artikel_url, 'Artikel ansehen', '', medium)}` : ''}</span>
                    ${nachweiseHtml(p)}
                  </span>
                </label>
                <span class="position-betrag">${esc(formatEuro(p.betrag))}</span>
                <span class="position-aktionen">
                  <button type="button" class="link-knopf" data-bearbeiten="${esc(p.id)}">Bearbeiten</button>
                  <button type="button" class="link-knopf link-gefahr" data-loeschen="${esc(p.id)}"
                          aria-label="${esc(p.titel)} löschen">Löschen</button>
                </span>
              </li>`).join('')}
          </ul>
          <p class="summenzeile">Zum Einreichen ausgewählt: <strong data-summe>${esc(formatEuro(summe(positionen)))}</strong></p>
          ${spalten ? '' : `<h3>Monat einreichen · ${esc(mediumName(medium))}</h3>
          ${monatsHinweis(heute)}`}
          ${schon.length && !spalten ? `<p class="hinweisbox">Diesen Monat schon eingereicht: ${schon.map((n) => `<strong>${esc(n.nummer)}</strong>`).join(', ')}</p>` : ''}
          <dl class="angaben kompakt">
            <dt>Nummer</dt><dd><span class="nummer">${esc(mitNummer(naechste.nummer, naechste.laufendeNummer + i))}</span>
              ${i ? `<br><span class="klein">nach ${esc(gruppen.slice(0, i).map((g) => mediumName(g.medium)).join(', '))}</span>` : ''}
              <button type="button" class="link-knopf klein" data-nummer title="Wenn du vor der App schon Abrechnungen geschrieben hast">ändern</button>
              ${infoHtml('Die Nummer steht auf deiner Abrechnung. Sie zählt automatisch weiter. Ändern musst du sie nur, wenn du vor der App schon Abrechnungen mit eigenen Nummern geschrieben hast.')}</dd>
            <dt>An</dt><dd>${esc(einstellungen.empfaenger.name)}</dd>
            <dt>Überweisung an</dt><dd>${esc(nutzer.profil.kontoinhaber)}<br><span class="mono">${esc(formatIban(nutzer.profil.iban))}</span></dd>
          </dl>
          ${spalten ? '</div></details>' : `<button type="button" class="btn btn-primaer btn-breit" data-abschicken>${monatsName} einreichen …</button>`}
        </section>`;
        }).join('') : spalten ? '' : `<section class="karte leer-karte"><h2>Noch nichts gesammelt</h2>
          <p class="klein">${artikelVerknuepft ? 'Übernimm einen deiner Artikel oder erfasse einen Beitrag von Hand.' : 'Erfasse deinen ersten Beitrag mit dem Formular.'}
            Gesammelte Beiträge erscheinen hier, und am Monatsende reichst du sie mit einem Klick ein.</p></section>`}
        ${spalten && gruppen.length ? '</div>' : ''}
      </div>`;

  const unterwegsHtml = unterwegs.length ? `
    <section class="unterwegs">
      <div class="kopfzeile"><h2>Eingereicht, noch nicht bezahlt</h2><a href="#/noten" class="klein">Alle Abrechnungen</a></div>
      <ul class="liste" id="unterwegs">${unterwegs.map((n) => noteKarte(n, { kompakt: true, zeiten })).join('')}</ul>
    </section>` : '';

  // Kolumnen haben immer einen Artikel und stehen darum nicht dabei (im Formular gibt es sie weiter)
  const college = medienListe.includes('college');
  const ohneArtikel = [
    ...(college && kolumne.redakteur !== false ? ['beitrag'] : []), ...(medienListe.includes('campus-a') ? ['text', 'meinung', 'dreh', 'schnitt'] : []),
    ...(college ? ['video', 'videoschnitt', ...(darfRedigieren(nutzer) ? ['redigieren'] : [])] : []), 'anderes'];
  const fenster = spalten ? fensterHtml({
    titel: bearbeite ? 'Beitrag bearbeiten' : 'Beitrag hinzufügen', bearbeiten: Boolean(bearbeite), ohneArtikel, medien: medienListe,
    formular: formularHtml(bearbeite, einstellungen, nutzer, { imFenster: true }),
  }) : '';

  el.innerHTML = spalten ? `${kopf}
    ${zaehlerHtml}
    ${spaltenHtml({ liste, noten: meineNoten, nutzer, heute, bearbeiteId, zaehlStand, saetze: einstellungen.honorarsaetze })}
    ${abrechnungenHtml}
    ${unterwegsHtml}
    ${fenster}` : `${kopf}
    <p class="seiten-intro">Hier sammelst du, was du diesen Monat geschrieben hast. Am Monatsende reichst du alles
      einmal als Abrechnung ein. Die Redaktion prüft sie, danach wird überwiesen.</p>
    <ol class="ablauf" aria-label="So läuft es ab">
      <li class="${einreichenJetzt ? 'erledigt' : 'aktiv'}"${einreichenJetzt ? '' : ' aria-current="step"'}>
        <span class="ablauf-titel">Beiträge sammeln</span>
        <strong>${esc(formatEuro(summe(liste)))}</strong>
        <span class="klein">${esc(anzahlText(liste.length, 'Beitrag', 'Beiträge'))} gespeichert${gruppen.length > 1
          ? ` (${gruppen.map((g) => `${g.positionen.length} ${mediumName(g.medium)}`).map(esc).join(', ')})` : ''}</span></li>
      <li class="${einreichenJetzt ? 'aktiv' : ''}"${einreichenJetzt ? ' aria-current="step"' : ''}>
        <span class="ablauf-titel">Monat einreichen</span>
        <strong>${tage === 0 ? 'heute' : esc(anzahlText(tage, 'Tag', 'Tage'))}</strong>
        <span class="klein">${tage === 0 ? 'Heute ist Monatsende' : 'bis Monatsende'}</span></li>
      <li${unterwegs.length ? ' class="laeuft"' : ''}>
        <span class="ablauf-titel">Prüfung und Auszahlung</span>
        <strong>${esc(formatEuro(euroSumme(unterwegs)))}</strong>
        <span class="klein">${unterwegs.length ? `${esc(anzahlText(unterwegs.length, 'Abrechnung', 'Abrechnungen'))} unterwegs` : 'nichts unterwegs'}</span></li>
      <li>
        <span class="ablauf-titel">Bezahlt ${esc(heute.slice(0, 4))}</span>
        <strong>${esc(formatEuro(euroSumme(ausgezahlt)))}</strong>
        <a class="klein" href="#/noten">alle Abrechnungen</a></li>
    </ol>
    ${zaehlerHtml}

    <div class="spalten mein-monat${gruppen.length ? ' gesammelt-zuerst' : ''}">
      <div>${artikelKarte}
      </div>
      ${abrechnungenHtml}
    </div>
    ${unterwegsHtml}`;
  el.querySelector('#ansicht-wechseln')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget, async () => {
    try {
      await store.monatEinstellen({ ansicht: spalten ? 'klassisch' : 'spalten' });
      meldung(spalten ? 'Alte Ansicht eingeschaltet. Zurück geht es an derselben Stelle.' : 'Neue Ansicht eingeschaltet.');
      neuLaden();
    } catch (e) {
      meldung(fehlerText(e), 'fehler');
    }
  }));
  const frage = el.querySelector('#kolumne-frage');
  if (frage) {
    kolumneBinden(frage);
    const zeigen = (name, t) => { const f = frage.querySelector(`[data-fehler="${name}"]`); if (f) f.textContent = t; };
    frage.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      frage.querySelectorAll('[data-fehler]').forEach((f) => { f.textContent = ''; });
      const offen = offeneFragen(kolumne);
      const redakteur = redakteurLesen(frage);
      const { wert, fehler: f } = kolumneLesen(frage);
      if (offen.redakteur && redakteur === undefined) f.redakteur = 'Bitte Ja oder Nein wählen.';
      if (offen.kolumne && !wert && !f.kolumne_anzahl) f.kolumne_hat = 'Bitte Ja oder Nein wählen.';
      if (Object.keys(f).length) {
        Object.entries(f).forEach(([n, t]) => zeigen(n, t));
        return;
      }
      await mitSperre(frage.querySelector('[type=submit]'), async () => {
        try {
          await store.monatEinstellen({ ...(offen.redakteur ? { redakteur } : {}), ...(offen.kolumne ? { kolumne: wert } : {}) });
          meldung('Gespeichert. Ändern kannst du es jederzeit im Profil.', 'erfolg');
          neuLaden();
        } catch (e) {
          zeigen('formular', fehlerText(e));
        }
      });
    });
  }
  notenAktionen(el.querySelector('#unterwegs'), unterwegs, { store, neuLaden, navigate });

  // ---- Formular: in der neuen Ansicht im Fenster „Beitrag hinzufügen“, in der alten im Aufklapper „von Hand erfassen“
  const form = el.querySelector('#l-form');
  const saetze = einstellungen.honorarsaetze ?? {};
  const hinzu = spalten ? fensterBinden(el, {
    kolumne, saetze, heute,
    insFormular: (a, kategorie) => { neuesFormular(); artikelInsFormular(a, kategorie); },
    ohneArtikel: (k, medium) => { neuesFormular(); kachelWaehlen(k, medium); zumFormular(form.titel); },
    speichern: artikelSpeichern,
    fertig: (n) => { meldung(n === 1 ? 'Beitrag hinzugefügt.' : `${n} Beiträge hinzugefügt.`, 'erfolg'); neuLaden(); },
    abgebrochen: () => { if (bearbeiteId) { bearbeiteId = null; neuLaden(); } },
    neuLaden: () => artikelLaden(true),
  }) : null;
  let ausWahl = false; // Formular aus der Auswahl geöffnet: „Zurück“ führt wieder dorthin
  const zumFormular = (feld) => {
    if (hinzu) {
      hinzu.formular(bearbeite ? 'Beitrag bearbeiten' : 'Beitrag hinzufügen', { mitZurueck: ausWahl });
      feld.focus({ preventScroll: true });
      return;
    }
    const handErfassen = el.querySelector('#hand-erfassen');
    handErfassen.open = true;
    handErfassen.scrollIntoView({ behavior: 'smooth', block: 'start' });
    feld.focus({ preventScroll: true });
  };
  const fehler = (name, t) => { const e = form.querySelector(`[data-fehler="${name}"]`); if (e) e.textContent = t || ''; };
  form.addEventListener('input', (ev) => ev.target.name && fehler(ev.target.name, ''));
  // Medium oder Art gewechselt: Betrag vorschlagen, solange er nicht selbst geändert wurde
  const zuletzt = zuletztVereinbart(liste, meineNoten);
  let vorschlag = satzText(satzFuer(saetze, form.medium.value, form.kategorie.value)); // zuletzt von der App eingetragener Betrag
  let vorherKat = form.kategorie.value;
  const knopfText = () => {
    if (bearbeite) return;
    const betrag = parseBetrag(form.betrag.value);
    el.querySelector('#l-speichern').textContent = betrag ? `${formatEuro(betrag)} hinzufügen` : 'Hinzufügen';
  };
  form.addEventListener('input', knopfText);
  const zweiMedien = form.medium.type !== 'hidden';
  const auswahlAnpassen = () => {
    // jedes Medium hat eigene Arten: die anderen ausblenden, und was es dort nicht gibt, durch die übliche Art ersetzen
    // Wer nur für campus a master schreibt und trotzdem redigiert, wählt das in der alten Ansicht hier, sonst in der Spalte
    form.querySelectorAll('[data-fuer]').forEach((r) => {
      const redigieren = r.querySelector('input').value === 'redigieren' && !zweiMedien && (!hinzu || form.kategorie.value === 'redigieren');
      r.hidden = r.dataset.fuer !== form.medium.value && !redigieren;
    });
    if ((zweiMedien || form.kategorie.value !== 'redigieren') && !KATEGORIEN[form.medium.value].includes(form.kategorie.value)) {
      form.kategorie.value = standardFuer(form.medium.value, kolumne);
    }
    const kat = form.kategorie.value;
    const red = kat === 'redigieren';
    const kachel = kachelVon(kat, form.art.value, form.medium.value);
    form.kachel.value = kachel;
    // Redigieren gilt immer für campus a college
    const medium = red ? 'college' : form.medium.value;
    el.querySelector('#l-vereinbart-feld').hidden = kat !== 'ausserordentlich';
    el.querySelector('#l-art-feld').hidden = kachel !== 'anderes';
    el.querySelector('#l-kolumnenart-feld').hidden = kat !== 'kolumne';
    el.querySelector('#l-anzahl-feld').hidden = !red;
    el.querySelector('#l-nachweis-feld').hidden = !red;
    el.querySelector('#l-redigieren-medium').hidden = !red || zweiMedien;
    el.querySelector('#l-titel-label').textContent = red ? 'Beschreibung' : 'Titel des Beitrags';
    el.querySelector('label[for=l-titel] .pflicht').hidden = red;
    el.querySelector('label[for=l-titel] .optional').hidden = !red;
    form.titel.placeholder = red ? 'z. B. Redigieren September' : istSocial(kat) ? 'z. B. Reel vom Schulball' : '';
    el.querySelector('#l-datum-label').textContent = red ? 'Redigiert bis' : istSocial(kat) ? 'Datum' : 'Veröffentlichung';
    el.querySelector('#l-satz-hinweis').textContent = satzHinweis(medium, kat, saetze);
    form.betrag.readOnly = red;
    if ((red || istSocial(kat)) && form.artikel_url.value) artikelSetzen(''); // dazu gibt es keinen Artikel
    if (red) {
      form.betrag.value = satzText(redigierBetrag(form.anzahl.value, saetze));
      vorschlag = form.betrag.value;
      vorherKat = kat;
      knopfText();
      return;
    }
    // andere Beiträge haben keinen Standardsatz: vorschlagen, was beim letzten Mal ausgemacht war
    const satz = satzFuer(saetze, medium, kat);
    const letzter = kat === 'ausserordentlich' && satz == null && !bearbeite ? zuletzt.betrag(kachel) : null;
    const bisher = form.betrag.value.trim();
    const ohneSatzVorher = vorherKat !== kat && (vorherKat === 'redigieren' || satzFuer(saetze, medium, vorherKat) == null);
    if (!bisher || bisher === vorschlag || ohneSatzVorher) {
      vorschlag = satzText(satz ?? letzter);
      form.betrag.value = vorschlag;
    }
    if (letzter != null) el.querySelector('#l-satz-hinweis').textContent = `Beim letzten Mal (${KACHELN[kachel].name}): ${formatEuro(letzter)}`;
    if (kat === 'ausserordentlich' && !bearbeite && zuletzt.mit && !form.vereinbart_mit.value.trim()) {
      form.vereinbart_mit.value = zuletzt.mit;
      el.querySelector('#l-vereinbart-hinweis').textContent = 'Wie beim letzten Mal. Bitte prüfen.';
    }
    vorherKat = kat;
    knopfText();
  };
  /** Kachel gewählt: Kategorie und, bei anderen Beiträgen, gleich die Art */
  const kachelWaehlen = (k, medium = null) => {
    if (medium && zweiMedien) form.medium.value = medium;
    if (KACHELN[k].medium && zweiMedien) form.medium.value = KACHELN[k].medium;
    const bisher = kachelVon('ausserordentlich', form.art.value, form.medium.value);
    form.kategorie.value = KACHELN[k].kategorie;
    form.art.value = KACHELN[k].art || (k === 'anderes' && bisher === 'anderes' ? form.art.value : '');
    auswahlAnpassen();
  };
  /** Leeres Formular: Angefangenes von vorhin nicht mitnehmen */
  function neuesFormular() {
    form.reset();
    artikelSetzen('');
    form.kategorie.value = standardFuer(form.medium.value, kolumne);
    form.betrag.value = '';
    el.querySelector('#l-vereinbart-hinweis').textContent = '';
    form.querySelectorAll('[data-fehler]').forEach((f) => { f.textContent = ''; });
    ausWahl = !el.querySelector('#hinzu-wahl').hidden && el.querySelector('#hinzu').open;
    auswahlAnpassen();
  }
  if (!bearbeite) auswahlAnpassen();
  form.anzahl.addEventListener('input', () => {
    if (form.kategorie.value === 'redigieren') form.betrag.value = satzText(redigierBetrag(form.anzahl.value, saetze));
    knopfText();
  });
  form.addEventListener('change', (ev) => {
    if (ev.target.name === 'kachel') kachelWaehlen(ev.target.value);
    if (ev.target.name === 'medium') {
      // Drehen und Schneiden gibt es bei beiden Medien, aber als verschiedene Kategorien
      const gleich = Object.entries({ video: 'dreh', videoschnitt: 'schnitt' }).find(([college, master]) => (form.medium.value === 'campus-a'
        ? kachelVon(form.kategorie.value, form.art.value) === college : form.kategorie.value === master));
      if (gleich) kachelWaehlen(gleich[form.medium.value === 'campus-a' ? 1 : 0]);
      else auswahlAnpassen();
      // ein verknüpfter Artikel gehört zu einem Medium – passt er nicht mehr, Verknüpfung lösen
      if (form.artikel_url.value && artikelMedium !== form.medium.value) artikelSetzen('');
    }
  });
  el.querySelector('#l-abbrechen')?.addEventListener('click', () => {
    if (hinzu) el.querySelector('#hinzu').close();
    else { bearbeiteId = null; neuLaden(); }
  });

  // ---- Redigier-Zähler: gezählte Texte seit der letzten Abrechnung als Redigier-Leistung ins Formular übernehmen
  const zaehlerKarte = el.querySelector('#zaehler');
  const zaehlungUebernehmen = (st) => {
    if (hinzu) neuesFormular();
    form.kategorie.value = 'redigieren';
    auswahlAnpassen();
    form.anzahl.value = st.anzahl;
    form.veroeffentlichung.value = heuteIso(); // gezählt bis heute – ab morgen zählt der Zähler für die nächste Abrechnung
    form.betrag.value = satzText(redigierBetrag(st.anzahl, saetze));
    knopfText();
    if (!form.titel.value.trim()) form.titel.value = redigierTitel(st);
    fehler('anzahl', '');
    zumFormular(form.anzahl);
    meldung(`${st.anzahl} gezählte Texte übernommen – bitte prüfen und speichern.`);
  };
  const zaehler = zaehlerKarte ? zaehlerBinden(zaehlerKarte, {
    store, stand: zaehlStand, nutzerId: nutzer.id, uebernehmen: zaehlungUebernehmen,
    geaendert: (st) => spalten && gezaehltZeichnen(el, st, liste, nutzer),
  }) : null;
  // Kategorie Redigieren gewählt und noch keine Anzahl: gezählte Texte vorschlagen
  form.addEventListener('change', (ev) => {
    if (ev.target.name !== 'kachel' || ev.target.value !== 'redigieren' || form.anzahl.value || !zaehler?.stand().anzahl) return;
    form.anzahl.value = zaehler.stand().anzahl;
    form.betrag.value = satzText(redigierBetrag(form.anzahl.value, saetze));
    knopfText();
  });

  // ---- „Wie letzten Monat“: Kategorie, Art, Betrag usw. übernehmen; Titel und Datum sind neu
  el.querySelector('.wiederholen')?.addEventListener('click', (ev) => {
    const v = vorlagen[ev.target.closest('[data-wiederholen]')?.dataset.wiederholen];
    if (!v) return;
    form.kategorie.value = v.kategorie;
    if (form.medium.type !== 'hidden' || form.medium.value === v.medium) form.medium.value = v.medium;
    form.art.value = v.art ? artText(v) : '';
    auswahlAnpassen();
    artikelSetzen('');
    form.kolumnenart.value = v.kolumnenart ?? '';
    form.vereinbart_mit.value = v.vereinbart_mit ?? '';
    if (v.kategorie === 'redigieren') {
      form.anzahl.value = v.anzahl;
      form.betrag.value = satzText(redigierBetrag(v.anzahl, saetze));
    } else {
      form.betrag.value = formatBetragPlain(v.betrag_eingereicht ?? v.betrag);
    }
    knopfText();
    form.titel.value = '';
    form.veroeffentlichung.value = heuteIso();
    form.titel.focus();
    meldung('Übernommen – jetzt Titel und Datum eintragen.');
  });

  // ---- Nachweise (nur Redigieren): Dateien prüfen, sobald gewählt; vorhandene entfernen
  const nachweisDateien = () => Array.from(form.nachweis.files ?? []);
  const vorhandeneNachweise = () => el.querySelectorAll('#l-nachweise [data-nachweis]').length;
  const nachweiseFehler = () => nachweisDateien().map(nachweisFehler).find(Boolean)
    || (vorhandeneNachweise() + nachweisDateien().length > NACHWEISE_PRO_LEISTUNG
      ? `Höchstens ${NACHWEISE_PRO_LEISTUNG} Nachweise pro Beitrag.` : '');
  form.nachweis.addEventListener('change', () => fehler('nachweis', nachweiseFehler()));
  el.querySelector('#l-nachweise').addEventListener('click', async (ev) => {
    const knopf = ev.target.closest('[data-nachweis-loeschen]');
    if (!knopf || !confirm('Nachweis entfernen?')) return;
    await mitSperre(knopf, async () => {
      try {
        await store.nachweisLoeschen(knopf.dataset.nachweisLoeschen);
        knopf.closest('li').remove();
        meldung('Nachweis entfernt.');
      } catch (e) {
        meldung(fehlerText(e), 'fehler');
      }
    });
  });

  // ---- Artikel von campus-a-college.at und campus-a-master.at
  const artikelAnzeige = el.querySelector('#l-artikel');
  let artikelMedium = bearbeite ? mediumOder(bearbeite.medium) : null;
  function artikelSetzen(url, medium = form.medium.value) {
    form.artikel_url.value = url;
    artikelMedium = url ? medium : null;
    artikelAnzeige.hidden = !url;
    artikelAnzeige.innerHTML = url ? artikelVermerk(url, medium) : '';
  }
  artikelAnzeige.addEventListener('click', (ev) => {
    if (ev.target.closest('#l-artikel-loesen')) artikelSetzen('');
  });

  /** Artikel ohne Umweg über das Formular speichern, zum Standardsatz */
  async function artikelSpeichern(a, kategorie, satz) {
    await store.leistungSpeichern({
      kategorie, medium: a.medium, titel: a.titel, artikel_url: a.url, veroeffentlichung: a.datum, betrag: satz,
    });
  }
  async function direktUebernehmen(a, kategorie, satz) {
    try {
      await artikelSpeichern(a, kategorie, satz);
      a.erfasst = true; // bis die frische Liste da ist
      meldung(`„${a.titel}“ ist ${ALS[kategorie]} gespeichert.`, 'erfolg');
      neuLaden();
    } catch (e) {
      meldung(fehlerText(e), 'fehler');
    }
  }
  function artikelInsFormular(a, kategorie = artikelVorschlag(a, kolumne).kategorie) {
    form.medium.value = a.medium;
    form.kategorie.value = kategorie;
    auswahlAnpassen();
    form.titel.value = a.titel;
    if (a.datum) form.veroeffentlichung.value = a.datum;
    artikelSetzen(a.url, a.medium);
    ['titel', 'veroeffentlichung', 'formular'].forEach((n) => fehler(n, ''));
    zumFormular(form.titel);
  }
  /** „Passt“, „Hinzufügen“ und „Andere Art …“ bei einem Artikel; liefert false, wenn etwas anderes angeklickt wurde */
  function artikelKlick(ev) {
    const passt = ev.target.closest('[data-passt]');
    const knopf = passt ?? ev.target.closest('[data-uebernehmen]');
    const a = knopf && artikelDaten?.artikel?.[Number(knopf.dataset.passt ?? knopf.dataset.uebernehmen)];
    if (!a) return false;
    const { kategorie } = artikelVorschlag(a, kolumne);
    const satz = satzFuer(saetze, a.medium, kategorie);
    if (passt && a.datum && satz != null && kategorie !== 'ausserordentlich') {
      mitSperre(passt, () => direktUebernehmen(a, kategorie, satz));
      return true;
    }
    if (hinzu) neuesFormular();
    artikelInsFormular(a);
    if (!hinzu) meldung(passt ? 'Hier fehlt noch etwas, z. B. Datum, Art oder Betrag. Bitte ergänzen und speichern.' : 'Artikel übernommen – bitte prüfen und speichern.');
    return true;
  }

  const artikelInhalt = el.querySelector('#artikel-inhalt');
  let artikelDaten = null;
  const artikelZeichnen = () => {
    if (hinzu) {
      hinzu.zeichnen(artikelDaten);
      gefundenZeichnen(el, artikelDaten, { kolumne, saetze, heute });
    } else artikelInhalt.innerHTML = artikelKarteHtml(artikelDaten, kolumne);
  };
  const artikelLaden = async (neu = false) => {
    artikelDaten = neu ? null : artikelVorrat?.daten ?? null;
    artikelZeichnen();
    try {
      artikelDaten = await store.meineArtikel({ neu });
      artikelVorrat = { nutzer: nutzer.id, daten: artikelDaten };
    } catch (e) {
      artikelDaten = { fehler: fehlerText(e) };
    }
    if (!istAktuell()) return;
    artikelZeichnen();
  };
  if (!hinzu) {
    // Suche und Filter: nur die Liste neu zeichnen, damit das Suchfeld den Fokus behält
    const filterAnwenden = () => {
      const ziel = artikelInhalt.querySelector('#artikel-treffer');
      if (ziel && artikelDaten?.artikel) ziel.innerHTML = artikelListeHtml(artikelDaten, kolumne);
    };
    artikelInhalt.addEventListener('input', (ev) => {
      if (ev.target.id === 'artikel-suche') { artikelFilter.suche = ev.target.value; filterAnwenden(); }
    });
    artikelInhalt.addEventListener('change', (ev) => {
      if (ev.target.id === 'artikel-medium') { artikelFilter.medium = ev.target.value; filterAnwenden(); }
      if (ev.target.id === 'artikel-offen') { artikelFilter.nurOffen = ev.target.checked; filterAnwenden(); }
    });
    artikelInhalt.addEventListener('click', (ev) => {
      if (ev.target.closest('#artikel-neu')) artikelLaden(true);
      else if (ev.target.closest('#artikel-alle')) {
        artikelFilter.alle = true;
        filterAnwenden();
      } else artikelKlick(ev);
    });
  }
  artikelLaden();

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ['titel', 'art', 'anzahl', 'veroeffentlichung', 'betrag', 'vereinbart_mit', 'nachweis', 'formular'].forEach((n) => fehler(n, ''));
    const red = form.kategorie.value === 'redigieren';
    const betrag = parseBetrag(form.betrag.value);
    const anzahl = Number(form.anzahl.value);
    const f = {};
    if (red && !(Number.isInteger(anzahl) && anzahl >= 1 && anzahl <= 1000)) f.anzahl = 'Bitte die Anzahl der Texte angeben (1 bis 1000).';
    if (red && nachweiseFehler()) f.nachweis = nachweiseFehler();
    if (!red && !form.titel.value.trim()) f.titel = 'Bitte den Titel angeben.';
    if (!form.veroeffentlichung.value) f.veroeffentlichung = 'Bitte Datum wählen.';
    if (!red && !betrag) f.betrag = 'Bitte einen Betrag wie 15 oder 15,50 eingeben.';
    if (form.kategorie.value === 'ausserordentlich' && !form.art.value.trim()) f.art = 'Bitte kurz angeben, was es ist.';
    if (form.kategorie.value === 'ausserordentlich' && !form.vereinbart_mit.value.trim()) {
      f.vereinbart_mit = 'Mit wem aus der Redaktion wurde das vereinbart?';
    }
    if (Object.keys(f).length) {
      Object.entries(f).forEach(([n, t]) => fehler(n, t));
      form.elements[Object.keys(f)[0]].focus();
      return;
    }
    const knopf = form.querySelector('button[type=submit]');
    knopf.disabled = true;
    try {
      const positionId = await store.leistungSpeichern({
        id: bearbeiteId ?? undefined,
        medium: form.medium.value, kategorie: form.kategorie.value, art: form.art.value, anzahl: red ? anzahl : undefined, kolumnenart: form.kolumnenart.value, titel: form.titel.value,
        artikel_url: form.artikel_url.value,
        veroeffentlichung: form.veroeffentlichung.value, betrag, vereinbart_mit: form.vereinbart_mit.value,
        ausgabe: form.ausgabe.value, notiz: form.notiz.value,
      });
      if (red && nachweisDateien().length) {
        try {
          await nachweiseHochladen(store, positionId, nachweisDateien());
        } catch (e) {
          // Leistung ist gespeichert – zum Nachreichen offen lassen
          meldung(`Beitrag gespeichert, aber der Nachweis fehlt: ${fehlerText(e)}`, 'fehler');
          bearbeiteId = positionId;
          neuLaden();
          return;
        }
      }
      meldung(bearbeiteId ? 'Änderung gespeichert.' : 'Beitrag gespeichert.', 'erfolg');
      bearbeiteId = null;
      neuLaden();
    } catch (e) {
      fehler('formular', fehlerText(e));
      knopf.disabled = false;
    }
  });

  // ---- Listen (eine pro Medium)
  const abrechnungen = el.querySelector('#abrechnungen');
  const gewaehlt = (karte) => Array.from(karte.querySelectorAll('input[name=pos]:checked'), (i) => i.value);
  abrechnungen.addEventListener('change', (ev) => {
    const karte = ev.target.closest('[data-medium]');
    if (!karte) return;
    const ids = gewaehlt(karte);
    karte.querySelectorAll('[data-summe]').forEach((s) => { s.textContent = formatEuro(summe(liste.filter((p) => ids.includes(p.id)))); });
    const anzahl = karte.querySelector('[data-anzahl]');
    if (anzahl) anzahl.textContent = anzahlText(ids.length, 'Beitrag', 'Beiträge');
    karte.querySelector('[data-abschicken]').disabled = !ids.length;
    // neue Ansicht mit beiden Medien: gemeinsame Summe; „Beide“ geht nur, wenn bei beiden etwas ausgewählt ist
    const gesamt = abrechnungen.querySelector('[data-gesamt]');
    if (!gesamt) return;
    const alle = gewaehlt(abrechnungen);
    gesamt.querySelector('[data-summe]').textContent = formatEuro(summe(liste.filter((p) => alle.includes(p.id))));
    gesamt.querySelector('[data-anzahl]').textContent = anzahlText(alle.length, 'Beitrag', 'Beiträge');
    abrechnungen.querySelector('[data-beide]').disabled = Array.from(abrechnungen.querySelectorAll('[data-medium]')).some((k) => !gewaehlt(k).length);
  });
  // Spalten: hinzufügen (Formular mit passender Kategorie) und Bündel merken; Bearbeiten und Löschen wie in der Liste
  const spaltenBox = el.querySelector('#monat-spalten');
  spaltenBox?.addEventListener('toggle', (ev) => ev.target.matches('[data-buendel]') && buendelMerken(ev.target), true);
  spaltenBox?.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-gezaehlt-hinzu]')) {
      const st = zaehler?.stand() ?? zaehlStand;
      zaehlungUebernehmen({ ...st, ...gezaehltOffen(st, liste) });
      return;
    }
    const neu = ev.target.closest('[data-neu]');
    if (!neu) {
      if (!artikelKlick(ev)) listenKlick(ev);
      return;
    }
    const { neu: kategorie, neuMedium: medium } = neu.dataset;
    // honorierte Beiträge, Kolumnen und Texte haben meist einen Artikel: zuerst die Auswahl. Alles andere gleich ins Formular.
    if (['beitrag', 'kolumne', 'text', 'meinung'].includes(kategorie) && artikelVerknuepft) {
      hinzu.wahl({ medium, kategorie });
      return;
    }
    neuesFormular();
    kachelWaehlen(kategorie !== 'ausserordentlich' ? kategorie : medium === 'campus-a' ? 'dreh' : 'video', medium);
    zumFormular(form.titel);
  });
  el.querySelector('#hinzu-knopf')?.addEventListener('click', () => hinzu.wahl());
  if (spalten && bearbeite) zumFormular(form.titel);
  abrechnungen.addEventListener('click', listenKlick);
  /** Vor dem Einreichen nachfragen, wenn das Redigieren fehlt; false = zuerst das Redigieren eintragen */
  async function redigierenGeklaert(karten) {
    const ids = karten.flatMap((k) => gewaehlt(k));
    const stand = zaehler?.stand() ?? zaehlStand;
    const fehlt = redigierenFehlt({
      redigiert: darfRedigieren(nutzer), medien: karten.map((k) => k.dataset.medium), auswahl: liste.filter((p) => ids.includes(p.id)),
      liste, noten: meineNoten, gezaehlt: stand?.anzahl, heute,
    });
    if (!fehlt) return true;
    const mitnehmen = await bestaetigen({
      titel: 'Ohne Redigieren einreichen?',
      html: `<p>${{
        liegt: 'Du hast Redigieren gesammelt, aber nicht ausgewählt. Es bleibt sonst für eine spätere Abrechnung liegen.',
        gezaehlt: `Dein Redigier-Zähler steht bei <strong>${esc(anzahlText(fehlt.anzahl, 'Text', 'Texten'))}</strong>, in dieser Abrechnung ist aber kein Redigieren dabei.`,
        nichts: 'In dieser Abrechnung ist kein Redigieren dabei. Hast du diesen Monat etwas redigiert?',
      }[fehlt.art]}</p>`,
      ja: fehlt.art === 'liegt' ? 'Redigieren mit einreichen' : 'Redigieren eintragen',
      nein: 'Ohne Redigieren weiter',
    });
    if (!mitnehmen) return true;
    if (fehlt.art === 'liegt') {
      const red = liste.filter((p) => p.kategorie === 'redigieren').map((p) => p.id);
      abrechnungen.querySelectorAll('[name=pos]').forEach((c) => {
        if (!red.includes(c.value)) return;
        c.checked = true;
        c.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return true;
    }
    if (fehlt.art === 'gezaehlt') {
      zaehlungUebernehmen(stand);
    } else {
      if (hinzu) neuesFormular();
      kachelWaehlen('redigieren');
      zumFormular(form.anzahl);
    }
    return false;
  }
  async function listenKlick(ev) {
    const b = ev.target.closest('[data-bearbeiten]');
    const l = ev.target.closest('[data-loeschen]');
    const a = ev.target.closest('[data-abschicken]');
    const beide = ev.target.closest('[data-beide]');
    if (ev.target.closest('[data-nummer]')) {
      if (await nummerAendern(store, naechste)) neuLaden();
    } else if (b) {
      bearbeiteId = b.dataset.bearbeiten;
      neuLaden();
    } else if (l) {
      const p = liste.find((x) => x.id === l.dataset.loeschen);
      if (!confirm(`„${p.titel}“ wirklich löschen?`)) return;
      try {
        await store.leistungLoeschen(p.id);
        meldung('Beitrag gelöscht.');
      } catch (e) {
        meldung(fehlerText(e), 'fehler');
      }
      if (bearbeiteId === p.id) bearbeiteId = null;
      neuLaden();
    } else if (beide) {
      const karten = Array.from(abrechnungen.querySelectorAll('section[data-medium]'));
      if (!await redigierenGeklaert(karten)) return;
      // je Medium die ausgewählten Leistungen; Medien ohne Auswahl bleiben liegen
      const teile = karten
        .map((karte) => ({ medium: karte.dataset.medium, ids: gewaehlt(karte) }))
        .filter((t) => t.ids.length)
        .map((t) => ({ ...t, auswahl: liste.filter((p) => t.ids.includes(p.id)) }));
      if (teile.length < 2) {
        meldung('Bitte bei beiden Medien mindestens einen Beitrag auswählen – oder einzeln einreichen.', 'fehler');
        return;
      }
      const tage = tageBisMonatsende(heute);
      const ok = await bestaetigen({
        titel: 'Beide Abrechnungen einreichen?',
        html: `${teile.map((t, i) => `
          <h3>${mediumBadge(t.medium)} <span class="nummer">${esc(mitNummer(naechste.nummer, naechste.laufendeNummer + i))}</span>
            · ${esc(anzahlText(t.auswahl.length, 'Beitrag', 'Beiträge'))}</h3>
          <ul class="dialog-liste">${t.auswahl.map((p) => `<li><span>${esc(p.titel)}<br><span class="klein">${
            esc([KATEGORIE_LABEL[p.kategorie], formatDatum(p.veroeffentlichung)].join(' · '))}</span></span>
            <span class="mono">${esc(formatEuro(p.betrag))}</span></li>`).join('')}</ul>
          <p class="summenzeile">${esc(mediumName(t.medium))}: <strong>${esc(formatEuro(summe(t.auswahl)))}</strong></p>`).join('')}
          <p class="summenzeile">Zusammen: <strong>${esc(formatEuro(summe(teile.flatMap((t) => t.auswahl))))}</strong></p>
          ${tage > 3 ? `<p class="hinweisbox">Es sind noch ${esc(anzahlText(tage, 'Tag', 'Tage'))} bis Monatsende. Beiträge, die danach dazukommen, brauchen eine eigene Abrechnung.</p>` : ''}
          <p class="klein">Es entstehen zwei Abrechnungen ${esc(formatMonat(heute))} mit eigenen Nummern. Bis die Redaktion sie annimmt, kannst du sie noch zurückziehen und ändern.</p>`,
        ja: 'Beide einreichen',
      });
      if (!ok) return;
      await mitSperre(beide, async () => {
        const nummern = [];
        for (const t of teile) {
          try {
            nummern.push((await store.abrechnungAbschicken(t.ids)).nummer);
          } catch (e) {
            // die erste ist vielleicht schon eingereicht – das sagen, statt es zu verschweigen
            meldung(nummern.length ? `${nummern[0]} ist eingereicht, ${mediumName(t.medium)} aber nicht: ${fehlerText(e)}` : fehlerText(e), 'fehler');
            if (nummern.length) { bearbeiteId = null; neuLaden(); }
            return;
          }
        }
        bearbeiteId = null;
        setFlash({ neu: nummern });
        navigate('noten');
      });
    } else if (a) {
      const karte = a.closest('[data-medium]');
      const medium = karte.dataset.medium;
      if (!await redigierenGeklaert([karte])) return;
      const ids = gewaehlt(karte);
      const auswahl = liste.filter((p) => ids.includes(p.id));
      const schon = diesenMonat.some((n) => mediumOder(n.medium) === medium);
      const tage = tageBisMonatsende(heute);
      const ok = await bestaetigen({
        titel: `Abrechnung ${mediumName(medium)} einreichen?`,
        html: `
          <dl class="angaben kompakt"><dt>Nummer</dt><dd class="nummer">${esc(naechste.nummer)}</dd>
            <dt>Monat</dt><dd>${esc(formatMonat(heute))}</dd></dl>
          <ul class="dialog-liste">${auswahl.map((p) => `<li><span>${esc(p.titel)}<br><span class="klein">${
            esc([KATEGORIE_LABEL[p.kategorie], formatDatum(p.veroeffentlichung)].join(' · '))}</span></span>
            <span class="mono">${esc(formatEuro(p.betrag))}</span></li>`).join('')}</ul>
          <p class="summenzeile">Gesamt: <strong>${esc(formatEuro(summe(auswahl)))}</strong></p>
          ${tage > 3 ? `<p class="hinweisbox">Es sind noch ${esc(anzahlText(tage, 'Tag', 'Tage'))} bis Monatsende. Beiträge, die danach dazukommen, brauchen eine eigene Abrechnung.</p>` : ''}
          ${schon ? `<p class="hinweisbox">Du hast diesen Monat schon eine Abrechnung für ${esc(mediumName(medium))} eingereicht.</p>` : ''}
          <p class="klein">Bis die Redaktion sie annimmt, kannst du sie noch zurückziehen und ändern.</p>`,
        ja: 'Jetzt einreichen',
      });
      if (!ok) return;
      await mitSperre(a, async () => {
        try {
          const note = await store.abrechnungAbschicken(ids);
          bearbeiteId = null;
          setFlash({ neu: note.nummer });
          navigate('noten');
        } catch (e) {
          meldung(fehlerText(e), 'fehler');
        }
      });
    }
  }
}
