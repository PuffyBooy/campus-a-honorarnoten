// Buchhaltung: angenommene Prämienabrechnungen nach Kalenderwoche. Pro Woche alle als ein PDF
// herunterladen oder an sich selbst mailen, SEPA-Datei für die Sammelüberweisung, Woche als bezahlt markieren.
// Dazu jede Abrechnung einzeln (PDF/Word) oder alle als eigene Dateien in einen Ordner, und den Kontoauszug
// einlesen: passende Überweisungen werden mit dem Buchungsdatum als bezahlt markiert.
import { esc, formatDatum, formatEuro, formatMonat, heuteIso, vollerName } from '../lib/format.js';
import { kalenderwoche, nachWoche, wocheText } from '../lib/woche.js';
import { base64, honorarnotenPdfBytes, honorarnotenPdfHerunterladen } from '../lib/beleg.js';
import { downloadText } from '../lib/csv.js';
import { sepaXml } from '../lib/sepa.js';
import { bestaetigen, fehlerText, meldung, mitSperre } from '../lib/ui.js';
import { mediumBadge, mediumName } from '../lib/campus.js';
import { abrechnungDatei, einzelnSpeichern, ladenFragen, zielWaehlen } from '../lib/ablage.js';
import { downloadBlob } from '../lib/csv.js';

const WOCHEN_ZURUECK = 12; // so viele Wochen zeigt der Reiter „Bezahlt“

// Gruppiert wird nach der Woche, in der die Redaktion die Prämienabrechnung angenommen hat
const angenommenAm = (n) => n.entschieden_am ?? n.eingereicht_am;
const summe = (noten) => noten.reduce((s, n) => s + Math.round(n.betrag * 100), 0) / 100;
const anzahl = (noten) => `${noten.length} ${noten.length === 1 ? 'Abrechnung' : 'Abrechnungen'}`;
const kw = (w) => `${w.jahr}_KW${String(w.kw).padStart(2, '0')}`;
const pdfName = (w) => `Praemienabrechnungen_${kw(w)}.pdf`;
const sepaName = (w) => `Sammelueberweisung_${kw(w)}.xml`;
const SEPA_FORMAT = 'pain.001.001.09'; // aktuelles SEPA-Regelwerk, nehmen österreichische Banken an

function wochenKarte({ woche, noten }, bezahlt) {
  return `
    <section class="karte woche" data-woche="${esc(woche.schluessel)}">
      <div class="woche-kopf">
        <h2>${esc(wocheText(woche))}</h2>
        <p class="woche-summe">${esc(anzahl(noten))} · <strong>${esc(formatEuro(summe(noten)))}</strong></p>
      </div>
      <table class="tabelle">
        <thead><tr><th>Nummer</th><th>Name</th>${bezahlt ? '<th>Bezahlt am</th>' : ''}<th class="rechts">Betrag</th><th><span class="offscreen">Herunterladen</span></th></tr></thead>
        <tbody>${noten.map((n) => `
          <tr>
            <td data-label="Nummer" class="nummer">${esc(n.nummer)}</td>
            <td data-label="Name"><span>${esc(vollerName(n.autor))}<br>${mediumBadge(n.medium)}</span></td>
            ${bezahlt ? `<td data-label="Bezahlt am">${esc(formatDatum(n.bezahlt_am))}</td>` : ''}
            <td data-label="Betrag" class="rechts">${esc(formatEuro(n.betrag))}</td>
            <td data-label="Datei" class="zeile-laden"><button type="button" class="btn btn-klein" data-datei="pdf" data-id="${esc(n.id)}"
                title="${esc(n.nummer)} als PDF">⬇ PDF</button><button type="button" class="btn btn-klein" data-datei="word"
                data-id="${esc(n.id)}" title="${esc(n.nummer)} als Word-Datei">⬇ Word</button></td>
          </tr>`).join('')}</tbody>
      </table>
      <div class="aktionen">
        <button type="button" class="btn" data-pdf>PDF herunterladen</button>
        <button type="button" class="btn" data-mailen>PDF an mich mailen</button>
        <button type="button" class="btn" data-ordner title="Jede Abrechnung als eigene Datei">Einzeln in Ordner</button>
        ${bezahlt ? '' : `<button type="button" class="btn" data-sepa>SEPA-Datei</button>
        <button type="button" class="btn btn-erfolg" data-bezahlt>Woche als bezahlt markieren</button>`}
      </div>
    </section>`;
}

/** PDF erstellen und als Anhang an die eigene Adresse schicken */
async function pdfMailen(store, noten, dateiname, titel) {
  const bytes = await honorarnotenPdfBytes(noten);
  const r = await store.pdfMailen(dateiname, base64(bytes), titel);
  meldung(`PDF an ${r.an} geschickt.`, 'erfolg');
}

/** Ergebnis des Kontoauszugs: passende Überweisungen zum Markieren, dazu was nicht passt */
function kontoauszugHtml(r, dateiname) {
  const offen = r.treffer.filter((t) => t.status === 'angenommen');
  const passend = offen.filter((t) => t.passt);
  const abweichend = offen.filter((t) => !t.passt);
  const schon = r.treffer.filter((t) => t.status === 'bezahlt');
  const sammel = r.ohne.some((o) => o.sammel);
  return `
    <div class="kopfzeile"><h2>Kontoauszug: ${esc(dateiname)}</h2>
      <button type="button" class="btn btn-klein" data-ka-schliessen>Schließen</button></div>
    <p class="klein">${r.buchungen} Buchungen, davon ${r.abgaenge} Überweisungen vom Konto.</p>
    ${passend.length ? `<form id="ka-form">
      <h3>Passt: ${passend.length} ${passend.length === 1 ? 'Prämienabrechnung' : 'Prämienabrechnungen'}</h3>
      <p class="tipp">Nummer und Betrag stimmen. Markiert wird mit dem Buchungsdatum aus dem Kontoauszug.</p>
      <table class="tabelle"><thead><tr><th><span class="offscreen">Auswählen</span></th><th>Nummer</th><th>Empfänger:in</th><th>Gebucht</th><th class="rechts">Betrag</th></tr></thead>
        <tbody>${passend.map((t) => `<tr>
          <td><input type="checkbox" name="note" value="${esc(t.note_id)}" data-datum="${esc(t.datum)}" checked aria-label="${esc(t.nummer)} als bezahlt markieren"></td>
          <td data-label="Nummer" class="nummer">${esc(t.nummer)}</td>
          <td data-label="Empfänger:in">${esc(t.name || '–')}</td>
          <td data-label="Gebucht">${esc(t.datum ? formatDatum(t.datum) : '–')}</td>
          <td data-label="Betrag" class="rechts">${esc(formatEuro(t.betrag))}</td></tr>`).join('')}</tbody></table>
      <button type="submit" class="btn btn-erfolg abstand-oben">Ausgewählte als bezahlt markieren</button>
    </form>` : '<p class="hinweisbox">Keine Überweisung passt zu einer offenen Prämienabrechnung.</p>'}
    ${abweichend.length ? `<h3>Betrag weicht ab – bitte prüfen</h3>
      <ul>${abweichend.map((t) => `<li><span class="nummer">${esc(t.nummer)}</span>: überwiesen ${esc(formatEuro(t.betrag))},
        Abrechnung ${esc(formatEuro(t.betrag_note))}${t.datum ? ` (gebucht ${esc(formatDatum(t.datum))})` : ''}</li>`).join('')}</ul>` : ''}
    ${schon.length ? `<p class="klein">Schon als bezahlt markiert: ${schon.map((t) => esc(t.nummer)).join(', ')}.</p>` : ''}
    ${r.ohne.length ? `<details><summary>${r.ohne.length} ${r.ohne.length === 1 ? 'Überweisung' : 'Überweisungen'} ohne passende Prämienabrechnung</summary>
      ${sammel ? '<p class="hinweisbox">Darunter ist eine Sammelbuchung ohne Einzelposten. Im Online-Banking beim Export die Einzelposten mitnehmen (z. B. „CAMT.054“ oder „mit Details“), dann lassen sich die einzelnen Abrechnungen zuordnen.</p>' : ''}
      <ul class="klein">${r.ohne.slice(0, 50).map((o) => `<li>${esc(o.datum ? formatDatum(o.datum) : '–')} · ${esc(formatEuro(o.betrag))} · ${esc(o.name || '')} ${esc(o.text)}</li>`).join('')}</ul>
    </details>` : ''}`;
}

/** Datei wählen, beim Server abgleichen, Ergebnis zeigen; markieren gruppiert nach Buchungsdatum */
function kontoauszugBinden(inhalt, { store, neuLaden }) {
  const box = inhalt.querySelector('#ka-ergebnis');
  const eingabe = inhalt.querySelector('#ka-datei');
  if (!box || !eingabe) return;
  inhalt.querySelector('#ka-waehlen').addEventListener('click', () => eingabe.click());
  eingabe.addEventListener('change', async () => {
    const datei = eingabe.files[0];
    eingabe.value = '';
    if (!datei) return;
    box.hidden = false;
    box.innerHTML = '<p class="laden">Kontoauszug wird gelesen …</p>';
    let r;
    try {
      r = await store.kontoauszugAbgleichen(await datei.text());
    } catch (e) {
      box.innerHTML = `<p class="fehlerbox">${esc(fehlerText(e))}</p>`;
      return;
    }
    box.innerHTML = kontoauszugHtml(r, datei.name);
    box.querySelector('h2')?.setAttribute('tabindex', '-1');
    box.querySelector('h2')?.focus();
    box.querySelector('[data-ka-schliessen]').addEventListener('click', () => { box.hidden = true; box.innerHTML = ''; });
    box.querySelector('#ka-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const gewaehlt = [...ev.currentTarget.querySelectorAll('input[name=note]:checked')];
      if (!gewaehlt.length) { meldung('Bitte mindestens eine Prämienabrechnung auswählen.', 'fehler'); return; }
      const nachDatum = new Map();
      for (const c of gewaehlt) {
        const d = c.dataset.datum && c.dataset.datum <= heuteIso() ? c.dataset.datum : heuteIso();
        nachDatum.set(d, [...(nachDatum.get(d) ?? []), c.value]);
      }
      mitSperre(ev.currentTarget.querySelector('button[type=submit]'), async () => {
        let fertig = 0;
        try {
          for (const [datum, ids] of nachDatum) {
            await store.alleAlsBezahltMarkieren(ids, datum);
            fertig += ids.length;
          }
          meldung(`${fertig} ${fertig === 1 ? 'Prämienabrechnung' : 'Prämienabrechnungen'} als bezahlt markiert.`, 'erfolg');
        } catch (e) {
          meldung(`${fertig ? `${fertig} markiert, dann: ` : ''}${fehlerText(e)}`, 'fehler');
        }
        await neuLaden();
      });
    });
  });
}

/** SEPA-Datei (pain.001) für die Noten einer Woche: Ausführungsdatum abfragen, dann herunterladen */
async function sepaDatei(konto, g, { nutzer }) {
  if (!konto.iban) {
    meldung(nutzer.rollen.includes('admin')
      ? 'Zuerst das Zahlungskonto eintragen: Admin → Einstellungen.'
      : 'Es ist noch kein Zahlungskonto eingetragen. Bitte den Admin, es unter Admin → Einstellungen einzutragen.', 'fehler');
    return;
  }
  const datum = await bestaetigen({
    titel: `SEPA-Datei ${wocheText(g.woche)}`,
    html: `<p>${esc(anzahl(g.noten))} über <strong>${esc(formatEuro(summe(g.noten)))}</strong> von
      <strong>${esc(konto.name)}</strong>. Die Datei im Online-Banking (z. B. George, ELBA) als Sammelauftrag hochladen und dort freigeben.</p>
      <p class="klein">Format ${esc(SEPA_FORMAT)}. Danach hier „Woche als bezahlt markieren“.</p>`,
    eingabe: { label: 'Ausführungsdatum', wert: heuteIso(), typ: 'date' },
    ja: 'SEPA-Datei herunterladen',
  });
  if (!datum) return;
  const xml = sepaXml({
    auftraggeber: konto,
    ausfuehrung: datum,
    format: SEPA_FORMAT,
    nachrichtId: `PRAEMIEN-${kw(g.woche)}-${Date.now().toString(36)}`,
    zahlungen: g.noten.map((n) => ({
      referenz: n.nummer, name: n.zahlung?.kontoinhaber || vollerName(n.autor), iban: n.zahlung?.iban, bic: n.zahlung?.bic ?? '',
      betrag: n.betrag, zweck: `Anerkennungspraemie ${n.nummer} ${mediumName(n.medium)} ${formatMonat(n.monat)}`,
    })),
  });
  downloadText(sepaName(g.woche), xml, 'application/xml;charset=utf-8');
  meldung('SEPA-Datei heruntergeladen.', 'erfolg');
}

async function anzeigen(inhalt, ctx, bezahlt) {
  const { store, neuLaden, istAktuell } = ctx;
  const jahr = heuteIso().slice(0, 4);
  let noten, imJahr, konto;
  try {
    [noten, imJahr, konto] = await Promise.all([
      bezahlt ? store.bezahlteNotenSeit(kalenderwoche(Date.now() - WOCHEN_ZURUECK * 7 * 86400000).montag) : store.offeneZahlungen(),
      bezahlt ? null : store.ausgezahltImJahr(), // nur Summe und Anzahl, nicht alle Abrechnungen des Jahres
      bezahlt ? {} : store.zahlungskonto(), // Bezahlt-Reiter zeigt beides nicht
    ]);
  } catch (e) {
    inhalt.innerHTML = `<p class="fehlerbox">${esc(fehlerText(e))}</p>`;
    return;
  }
  if (!istAktuell()) return;
  const offen = bezahlt ? [] : noten;
  const wochen = nachWoche(noten, angenommenAm);
  if (bezahlt) wochen.reverse(); // bezahlt: neueste Woche zuerst, offen: älteste zuerst

  inhalt.innerHTML = `
    ${bezahlt ? '' : `<section class="kennzahlen" aria-label="Überblick">
      <div class="kennzahl kennzahl-marke"><span class="kennzahl-titel">Offen zur Zahlung</span>
        <strong>${esc(formatEuro(summe(offen)))}</strong><span class="klein">${esc(anzahl(offen))}</span></div>
      <div class="kennzahl"><span class="kennzahl-titel">${esc(jahr)} ausgezahlt</span>
        <strong>${esc(formatEuro(imJahr.summe))}</strong><span class="klein">${imJahr.anzahl} ${imJahr.anzahl === 1 ? 'Abrechnung' : 'Abrechnungen'}</span></div>
      <div class="kennzahl"><span class="kennzahl-titel">Zahlungskonto</span>
        ${konto.iban ? `<strong class="kennzahl-text">${esc(konto.name)}</strong><span class="klein mono">…${esc(konto.iban.slice(-4))}</span>`
          : '<span class="klein">Noch nicht eingetragen (Admin → Einstellungen). Nötig für die SEPA-Datei.</span>'}</div>
    </section>
    <section class="karte kontoauszug">
      <h2>Kontoauszug einlesen</h2>
      <p>Den Kontoauszug aus dem Online-Banking (George, ELBA …) als <strong>CAMT-Datei</strong> (XML, z. B. „CAMT.053“)
        herunterladen und hier auswählen. Die App findet die Überweisungen zu den Prämienabrechnungen und markiert sie
        mit dem Buchungsdatum als bezahlt. Vorher siehst du, was passt.</p>
      <button type="button" class="btn" id="ka-waehlen">Kontoauszug auswählen …</button>
      <input type="file" id="ka-datei" accept=".xml,application/xml,text/xml" hidden>
      <div id="ka-ergebnis" class="abstand-oben" aria-live="polite" hidden></div>
    </section>`}
    ${wochen.length ? `
      <div class="kopfzeile">
        <p class="tipp">${bezahlt
          ? `Bezahlte Abrechnungen der letzten ${WOCHEN_ZURUECK} Wochen, nach der Woche, in der sie angenommen wurden.`
          : 'Die Woche zeigt, wann die Redaktion angenommen hat. Überwiesen wird in der Woche danach.'}</p>
        <span class="aktionen eng">${wochen.length > 1 ? `<button type="button" class="btn btn-klein" id="z-alle-pdf">Alle ${esc(anzahl(noten))} als ein PDF</button>` : ''}
          <button type="button" class="btn btn-klein" id="z-alle-ordner" title="Jede Abrechnung als eigene Datei, geordnet nach Woche und Person">Alle einzeln in Ordner</button></span>
      </div>
      ${wochen.map((g) => wochenKarte(g, bezahlt)).join('')}`
    : `<section class="karte"><p>${bezahlt ? `In den letzten ${WOCHEN_ZURUECK} Wochen wurde nichts bezahlt.` : 'Keine offenen Abrechnungen. 🎉'}</p></section>`}`;

  if (!bezahlt) kontoauszugBinden(inhalt, ctx);
  const pdfFehler = (e) => { console.error(e); meldung(`PDF konnte nicht erstellt werden: ${fehlerText(e)}`, 'fehler'); };
  inhalt.querySelector('#z-alle-pdf')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget,
    () => honorarnotenPdfHerunterladen(noten, `Praemienabrechnungen_${bezahlt ? 'bezahlt' : 'offen'}_${heuteIso()}.pdf`).catch(pdfFehler)));

  // Alle (oder eine Woche) als eigene Dateien: Ordner „KW/Person“
  const inOrdner = async (knopf, liste, name) => {
    const wahl = await ladenFragen(liste.length);
    if (!wahl) return;
    let ziel;
    try {
      ziel = await zielWaehlen(name);
    } catch (e) {
      meldung(fehlerText(e), 'fehler');
      return;
    }
    if (!ziel) return;
    const text = knopf.textContent;
    await mitSperre(knopf, async () => {
      try {
        const dateien = await einzelnSpeichern(store, ziel, liste, wahl,
          (n) => `${kw(kalenderwoche(angenommenAm(n)))}/${n.autor.nachname} ${n.autor.vorname}`,
          (i, gesamt) => { knopf.textContent = `${i} / ${gesamt} …`; });
        meldung(`${dateien} ${dateien === 1 ? 'Datei' : 'Dateien'} ${ziel.art === 'ordner' ? 'im gewählten Ordner gespeichert' : 'als ZIP heruntergeladen'}.`, 'erfolg');
      } catch (e) {
        meldung(fehlerText(e), 'fehler');
      } finally {
        knopf.textContent = text;
      }
    });
  };
  inhalt.querySelector('#z-alle-ordner')?.addEventListener('click', (ev) => inOrdner(ev.currentTarget, noten,
    `Prämienabrechnungen ${bezahlt ? 'bezahlt' : 'offen'} ${heuteIso()}`));

  const nachId = new Map(noten.map((n) => [n.id, n]));
  const nachSchluessel = new Map(wochen.map((g) => [g.woche.schluessel, g]));
  inhalt.addEventListener('click', (ev) => {
    const knopf = ev.target.closest('button');
    const einzeln = knopf?.dataset.datei && nachId.get(knopf.dataset.id);
    if (einzeln) {
      mitSperre(knopf, async () => {
        try {
          const d = await abrechnungDatei(einzeln, knopf.dataset.datei);
          downloadBlob(d.name, d.blob);
        } catch (e) {
          meldung(fehlerText(e), 'fehler');
        }
      });
      return;
    }
    const karte = knopf?.closest('.woche');
    const g = karte && nachSchluessel.get(karte.dataset.woche);
    if (!g) return;

    if ('pdf' in knopf.dataset) {
      mitSperre(knopf, () => honorarnotenPdfHerunterladen(g.noten, pdfName(g.woche)).catch(pdfFehler));
    } else if ('ordner' in knopf.dataset) {
      inOrdner(knopf, g.noten, `Prämienabrechnungen ${kw(g.woche)}`);
    } else if ('mailen' in knopf.dataset) {
      mitSperre(knopf, () => pdfMailen(store, g.noten, pdfName(g.woche), `Prämienabrechnungen ${wocheText(g.woche)}`)
        .catch((e) => meldung(fehlerText(e), 'fehler')));
    } else if ('sepa' in knopf.dataset) {
      sepaDatei(konto, g, ctx).catch((e) => meldung(`SEPA-Datei: ${fehlerText(e)}`, 'fehler'));
    } else if ('bezahlt' in knopf.dataset) {
      if (!confirm(`${wocheText(g.woche)}: ${anzahl(g.noten)} über ${formatEuro(summe(g.noten))} `
        + `mit heutigem Datum (${formatDatum(heuteIso())}) als bezahlt markieren?`)) return;
      mitSperre(knopf, async () => {
        try {
          await store.alleAlsBezahltMarkieren(g.noten.map((n) => n.id), heuteIso());
          meldung(`KW ${g.woche.kw}: ${anzahl(g.noten)} als bezahlt markiert.`, 'erfolg');
          await neuLaden();
        } catch (e) {
          meldung(fehlerText(e), 'fehler');
        }
      });
    }
  });
}

export async function render(el, ctx) {
  const tab = ctx.params.tab === 'bezahlt' ? 'bezahlt' : 'offen';
  // erst laden, dann in einem Stück austauschen (kein leerer Zwischenstand beim Reiterwechsel)
  const inhalt = document.createElement('div');
  inhalt.id = 'z-inhalt';
  await anzeigen(inhalt, ctx, tab === 'bezahlt');
  if (!ctx.istAktuell()) return;
  el.innerHTML = `
    <h1>Buchhaltung</h1>
    <p class="seiten-intro">Angenommene Abrechnungen, gesammelt nach Kalenderwoche. Pro Woche: PDF und SEPA-Datei holen,
      im Online-Banking überweisen und die Woche als bezahlt markieren.</p>
    <nav class="reiter" aria-label="Ansicht">
      <a href="#/zahlung"${tab === 'offen' ? ' aria-current="page"' : ''}>Offen</a>
      <a href="#/zahlung/bezahlt"${tab === 'bezahlt' ? ' aria-current="page"' : ''}>Bezahlt</a>
    </nav>
    <div id="z-inhalt"></div>`;
  el.querySelector('#z-inhalt').replaceWith(inhalt);
}
