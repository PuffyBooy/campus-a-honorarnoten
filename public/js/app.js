// Einstieg: Anmeldung, Navigation und Hash-Routing (funktioniert auf GitHub Pages)
import { MODUS } from './modus.js';
import { esc } from './lib/format.js';
import { fehlerText, ladeAnzeige } from './lib/ui.js';
import * as login from './views/login.js';
import * as einrichtung from './views/einrichtung.js';
import * as profil from './views/profil.js';
import * as leistungen from './views/leistungen.js';
import * as noten from './views/noten.js';
import * as redaktion from './views/redaktion.js';
import * as zahlung from './views/zahlung.js';
import * as admin from './views/admin.js';
import * as generator from './views/generator.js';
import * as rechtlichesSeite from './views/rechtliches.js';
import * as registrieren from './views/registrieren.js';
import * as passwortSeite from './views/passwort.js';
import * as neuSeite from './views/neu.js';
import * as redigierenLive from './views/redigieren.js';
import * as zaehlen from './views/zaehlen.js';
import * as melden from './views/melden.js';
import * as hilfe from './views/hilfe.js';
import { tourLaeuft, tourStarten } from './lib/tour.js';
import { sucheOeffnen } from './lib/suche.js';
import { NEUESTE, ungesehen } from './lib/neuigkeiten.js';
import { hinweisKurzHtml, hinweisOffen, zustimmungHtml } from './lib/rechtliches.js';
import { cookieBanner, gewaehlt } from './lib/cookies.js';
import { nachweisHerunterladen } from './lib/nachweise.js';
import { nurAnsehen } from './lib/ansicht.js';
import { vorratLeeren } from './views/redaktion-detail.js';
import { pushAusschalten, swRegistrieren } from './lib/push.js';
import { wechselEnde, wechselStart } from './lib/messung.js';
import { darstellungStarten } from './lib/darstellung.js';

// Demo: Daten im Browser (store.js). Server: Daten über die API (api.js).
const IST_DEMO = MODUS !== 'server';
// beim „Als Person ansehen“ geht in der Demo nur Lesen (auf dem Server sperrt das der Server)
const store = IST_DEMO ? nurAnsehen(await import('./store.js')) : await import('./api.js');
const demoModul = IST_DEMO ? await import('./demo.js') : null;
const demoDaten = demoModul?.demoDaten ?? null;

const main = document.getElementById('app');
const nav = document.getElementById('nav');
const banner = document.getElementById('banner');
let flash = null;

const ROUTEN = [
  { pfad: 'leistungen', view: leistungen, rolle: ['autor'], titel: 'Mein Monat' },
  { pfad: 'noten', view: noten, rolle: ['autor'], titel: 'Meine Abrechnungen' },
  { pfad: 'extern', view: generator, rolle: ['autor'], titel: 'Rechnung an andere' },
  { pfad: 'redaktion', view: redaktion, rolle: ['redaktion', 'admin'], titel: 'Redaktion' },
  { pfad: 'redaktion/:id', view: redaktion, rolle: ['redaktion', 'admin'] },
  // Redigier-Zähler (noch im Test): nur, wenn der Admin ihn eingeschaltet hat
  { pfad: 'redigieren', view: redigierenLive, rolle: ['redaktion', 'admin'], titel: 'Redigier-Übersicht', nur: (n) => n.redigier_zaehler },
  { pfad: 'redigieren/:ansicht', view: redigierenLive, rolle: ['redaktion', 'admin'], nur: (n) => n.redigier_zaehler },
  { pfad: 'zaehlen', view: zaehlen, rolle: ['redigieren'], nur: (n) => n.redigier_zaehler },
  { pfad: 'zaehlen/:aktion', view: zaehlen, rolle: ['redigieren'], nur: (n) => n.redigier_zaehler },
  // vom Lesezeichen „＋1 redigiert“ (kleines Fenster aus dem CMS)
  { pfad: 'melden/:id/:titel', view: melden, rolle: ['redigieren'], nur: (n) => n.redigier_zaehler },
  { pfad: 'melden/:id', view: melden, rolle: ['redigieren'], nur: (n) => n.redigier_zaehler },
  { pfad: 'zahlung', view: zahlung, rolle: ['buchhaltung', 'admin'], titel: 'Buchhaltung' },
  { pfad: 'zahlung/:tab', view: zahlung, rolle: ['buchhaltung', 'admin'] },
  { pfad: 'admin', view: admin, rolle: ['admin'], titel: 'Admin' },
  { pfad: 'admin/:tab', view: admin, rolle: ['admin'] },
  { pfad: 'profil', view: profil, rolle: ['autor', 'redaktion', 'buchhaltung', 'admin'] },
  { pfad: 'neu', view: neuSeite, rolle: ['autor', 'redaktion', 'buchhaltung', 'admin'] },
  { pfad: 'hilfe', view: hilfe, rolle: ['autor', 'redaktion', 'buchhaltung', 'admin', 'redigieren'] },
];

/** „Maria Muster“ -> „MM“ für den runden Knopf zum Profil */
const initialen = (n) => (`${n.vorname?.[0] ?? ''}${n.nachname?.[0] ?? ''}`.toUpperCase() || (n.email?.[0] ?? '?').toUpperCase());

const darf = (nutzer, route) => route.rolle.some((r) => nutzer.rollen.includes(r)) && (!route.nur || Boolean(route.nur(nutzer)));
const kontoEinrichten = (nutzer) => nutzer.muss_passwort_aendern || !store.profilVollstaendig(nutzer);

function aktuellerPfad() {
  const h = location.hash;
  if (!h.startsWith('#/')) return '';
  return decodeURIComponent(h.slice(2)).replace(/\/+$/, '');
}

function finde(pfad) {
  const teile = pfad.split('/');
  for (const route of ROUTEN) {
    const muster = route.pfad.split('/');
    if (muster.length !== teile.length) continue;
    const params = {};
    if (muster.every((m, i) => (m.startsWith(':') ? ((params[m.slice(1)] = teile[i]), true) : m === teile[i]))) {
      return { route, params };
    }
  }
  return null;
}

function startseite(nutzer) {
  const r = nutzer.rollen;
  if (r.includes('redaktion')) return 'redaktion';
  if (r.includes('buchhaltung')) return 'zahlung';
  if (r.includes('admin')) return 'admin';
  return 'leistungen';
}

export function navigate(pfad) {
  if (aktuellerPfad() === pfad) render();
  else location.hash = '#/' + pfad;
}

// Handy: Menü über den Knopf mit den drei Strichen auf- und zuklappen
const menueKnopf = document.getElementById('menue-knopf');
function menueSchliessen() {
  document.body.classList.remove('menue-offen');
  menueKnopf.setAttribute('aria-expanded', 'false');
}
function menueUmschalten() {
  const offen = document.body.classList.toggle('menue-offen');
  menueKnopf.setAttribute('aria-expanded', String(offen));
  document.getElementById('unterleiste-mehr')?.setAttribute('aria-expanded', String(offen));
}
menueKnopf.addEventListener('click', menueUmschalten);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') menueSchliessen(); });

// Datumsfeld: Klick irgendwo ins Feld öffnet den Kalender (nicht nur auf das Symbol)
document.addEventListener('click', (e) => {
  if (e.target.matches?.('input[type="date"]:not([readonly]):not([disabled])')) {
    try { e.target.showPicker(); } catch { /* ältere Browser: Standardverhalten */ }
  }
});

// zuletzt bekannte Zähler im Menü (werden bei jedem Seitenwechsel im Hintergrund aufgefrischt)
let navZaehlerStand = {};
let navLauf = 0;

/** Links im Menü; Zähler: offene Zugangsanfragen (Admin), Rückfragen an mich (Autor:in), Antworten auf Rückfragen (Redaktion) */
function navLinks(nutzer, pfad) {
  const z = navZaehlerStand;
  const ZAEHLER = {
    admin: [z.anfragen, 'offene Zugangsanfragen'],
    noten: [z.rueckfragen, 'Rückfragen der Redaktion – bitte antworten'],
    redaktion: [z.antworten, 'Antworten auf Rückfragen'],
  };
  return ROUTEN.filter((r) => r.titel && darf(nutzer, r)).map((r) => {
    const aktiv = pfad === r.pfad || pfad.startsWith(r.pfad + '/');
    const [anzahl, titel] = ZAEHLER[r.pfad] ?? [];
    const zusatz = anzahl ? ` <span class="zaehler" title="${esc(titel)}">${anzahl}</span>` : '';
    return `<a href="#/${r.pfad}"${aktiv ? ' aria-current="page"' : ''}>${esc(r.titel)}${zusatz}</a>`;
  }).join('');
}

// ---- Handy: Leiste unten mit den wichtigsten Seiten (der Rest steckt unter „Mehr“)
const UNTERLEISTE_REIHENFOLGE = ['leistungen', 'redaktion', 'zahlung', 'admin', 'noten', 'extern', 'redigieren'];
const UNTERLEISTE_TEXT = {
  leistungen: 'Mein Monat', noten: 'Abrechnungen', extern: 'Rechnung', redaktion: 'Redaktion',
  zahlung: 'Buchhaltung', admin: 'Admin', redigieren: 'Redigieren', hilfe: 'Hilfe', profil: 'Profil', mehr: 'Mehr',
};
const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const UNTERLEISTE_SYMBOL = {
  leistungen: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  noten: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>'),
  extern: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M10 14h6M13 11l3 3-3 3"/>'),
  redaktion: svg('<path d="M4 12l5 5L20 6"/>'),
  zahlung: svg('<path d="M17 6.5A7 7 0 1 0 17 17.5M4 10h9M4 14h9"/>'),
  admin: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
  redigieren: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  hilfe: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01"/>'),
  profil: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
  mehr: svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
};
const unterleiste = document.createElement('nav');
unterleiste.className = 'unterleiste';
unterleiste.setAttribute('aria-label', 'Schnellwahl');
unterleiste.addEventListener('click', (ev) => {
  if (ev.target.closest('#unterleiste-mehr')) menueUmschalten();
  else if (ev.target.closest('a')) menueSchliessen();
});

/** Bis zu drei Hauptseiten der Rolle, dann Hilfe (oder „Mehr“, wenn es mehr Seiten gibt) und Profil */
function unterleisteHtml(nutzer, pfad) {
  const seiten = ROUTEN.filter((r) => r.titel && darf(nutzer, r))
    .sort((a, b) => UNTERLEISTE_REIHENFOLGE.indexOf(a.pfad) - UNTERLEISTE_REIHENFOLGE.indexOf(b.pfad));
  const z = navZaehlerStand;
  const zahl = { admin: z.anfragen, noten: z.rueckfragen, redaktion: z.antworten };
  const link = (ziel, aktiv, anzahl = 0) => `<a href="#/${ziel}"${aktiv ? ' aria-current="page"' : ''}>${UNTERLEISTE_SYMBOL[ziel]}
    <span>${esc(UNTERLEISTE_TEXT[ziel])}</span>${anzahl ? `<span class="zaehler">${anzahl}</span>` : ''}</a>`;
  const aktiv = (r) => pfad === r || pfad.startsWith(r + '/');
  const haupt = seiten.slice(0, 3).map((r) => link(r.pfad, aktiv(r.pfad), zahl[r.pfad]));
  const mehrNoetig = seiten.length > 3;
  const mehrZahl = seiten.slice(3).reduce((a, r) => a + (zahl[r.pfad] || 0), 0);
  return haupt.join('')
    + (mehrNoetig
      ? `<button type="button" id="unterleiste-mehr" aria-expanded="false" aria-controls="nav">${UNTERLEISTE_SYMBOL.mehr}
          <span>Mehr</span>${mehrZahl ? `<span class="zaehler">${mehrZahl}</span>` : ''}</button>`
      : link('hilfe', pfad === 'hilfe'))
    + (darf(nutzer, ROUTEN.find((r) => r.pfad === 'profil')) ? link('profil', pfad === 'profil') : '');
}

let navAktuell = null; // Nutzer:in und Pfad des zuletzt gezeichneten Menüs
let navZaehlerAbruf = null; // letzter Abruf der Zähler (die Admin-Seite nimmt denselben, statt nochmal zu fragen)

/** Zähler im Menü neu holen und bei Änderung eintragen – auch nach Aktionen, die nur einen Teil der Seite neu zeichnen */
function zaehlerAuffrischen() {
  if (!navAktuell) return Promise.resolve(null);
  const { nutzer, pfad } = navAktuell;
  const nr = ++navLauf;
  const p = Promise.resolve(store.navZaehler()).catch(() => null);
  navZaehlerAbruf = p;
  p.then((z) => {
    if (!z || nr !== navLauf || JSON.stringify(z) === JSON.stringify(navZaehlerStand)) return;
    navZaehlerStand = z;
    const box = nav.querySelector('.nav-links');
    if (box) box.innerHTML = navLinks(nutzer, pfad);
    if (unterleiste.isConnected) unterleiste.innerHTML = unterleisteHtml(nutzer, pfad);
  });
  return p;
}

async function renderNav(nutzer, pfad) {
  menueSchliessen();
  const mitMenue = Boolean(nutzer && !kontoEinrichten(nutzer));
  document.body.classList.toggle('mit-menue', mitMenue);
  // Leiste unten nur in der normalen App (nicht im kleinen Fenster des Redigier-Zählers)
  const mitLeiste = mitMenue && !document.body.classList.contains('nur-fenster');
  document.body.classList.toggle('mit-unterleiste', mitLeiste);
  if (!mitLeiste) unterleiste.remove();
  if (!mitMenue) {
    navZaehlerStand = {};
    navAktuell = null;
    navZaehlerAbruf = null;
    nav.innerHTML = '';
    return;
  }
  // Zähler (offene Zugangsanfragen, Rückfragen …) kommen im Hintergrund – das Menü wartet nicht darauf
  navAktuell = { nutzer, pfad };
  zaehlerAuffrischen();
  // Abmelden steckt im Profil – wer das Profil nicht öffnen darf, bekommt den Knopf oben
  const profilErlaubt = darf(nutzer, ROUTEN.find((r) => r.pfad === 'profil'));
  nav.innerHTML = `<div class="nav-links">${navLinks(nutzer, pfad)}</div>
    <div class="nav-konto">
      <button type="button" class="nav-suche" id="suche-oeffnen" title="Suchen (Strg + K)" aria-label="Suchen">🔍<span class="nav-suche-text"> Suchen</span></button>
      <a href="#/hilfe" class="nav-suche nav-hilfe" id="hilfe-oeffnen" title="Hilfe und Tour"${pfad === 'hilfe' ? ' aria-current="page"' : ''}>?<span class="nav-suche-text"> Hilfe</span></a>
      <a href="#/profil" class="nav-user"${pfad === 'profil' ? ' aria-current="page"' : ''}
         title="Mein Profil und Abmelden · ${esc(nutzer.email)}"><span class="avatar" aria-hidden="true">${esc(initialen(nutzer))}</span>${esc(nutzer.vorname)} ${esc(nutzer.nachname)}</a>
      ${profilErlaubt ? '' : '<button type="button" class="btn-link" id="abmelden">Abmelden</button>'}
    </div>`;
  nav.querySelector('#abmelden')?.addEventListener('click', abmelden);
  nav.querySelector('#suche-oeffnen').addEventListener('click', () => { menueSchliessen(); sucheOeffnen({ store, nutzer }); });
  if (mitLeiste) {
    unterleiste.innerHTML = unterleisteHtml(nutzer, pfad);
    if (!unterleiste.isConnected) document.body.append(unterleiste);
  }
}

/** Abmelden (Knopf im Profil) */
async function abmelden() {
  await pushAusschalten(store); // dieses Gerät bekommt keine Mitteilungen mehr für dieses Konto
  await Promise.resolve(store.abmelden()).catch(() => {});
  // Adresse ohne Route; genau einmal neu zeichnen (sonst gehen Eingaben verloren)
  history.replaceState(null, '', location.pathname + location.search);
  render();
}

let renderZaehler = 0;

// Impressum/Datenschutz-Angaben ändern sich selten: einmal holen und 5 Minuten behalten (nicht bei jedem Seitenwechsel)
let rechtVorrat = null;
// Nur für angemeldete Seitenwechsel derselben Person – Login, Registrieren usw. holen immer den aktuellen Stand
// (sonst stünde dort nach dem Abmelden noch der alte Betreiber-Hinweis)
function rechtlichesHolen(nutzer) {
  const wer = nutzer?.id ?? null;
  if (!wer || !rechtVorrat || rechtVorrat.wer !== wer || Date.now() - rechtVorrat.zeit > 5 * 60000) {
    const p = Promise.resolve(store.rechtliches()).catch(() => { rechtVorrat = null; return null; });
    rechtVorrat = wer ? { wer, zeit: Date.now(), p } : null;
    return p;
  }
  return rechtVorrat.p;
}

/**
 * Datenschutzerklärung und Hinweis „Betreiber nicht bei campus a angestellt“: nach dem Anmelden oben, bis sie
 * zur Kenntnis genommen wurden (beim Konto einrichten stehen sie im Formular). Ändern sich die Angaben, erneut.
 */
function hinweisBanner(nutzer, recht) {
  document.body.classList.toggle('nur-ansehen', Boolean(nutzer?.ansicht_von));
  if (nutzer?.ansicht_von) {
    banner.innerHTML = `<aside class="ansicht-banner" role="status"><span>👁 Du siehst die App als
      <strong>${esc(`${nutzer.vorname} ${nutzer.nachname}`.trim() || nutzer.email)}</strong> – nur ansehen, ändern ist gesperrt.</span>
      <button type="button" class="btn btn-klein" id="ansicht-ende">Zurück zu meinem Konto</button></aside>`;
    banner.querySelector('#ansicht-ende').addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      await Promise.resolve(store.ansichtBeenden()).catch(() => {});
      nutzerVorrat = null; // wieder das eigene Konto
      // neue Adresse zeichnet über hashchange neu – nur wenn sie gleich bleibt, selbst (sonst doppelt)
      if (location.hash === '#/admin/benutzer') render();
      else location.hash = '#/admin/benutzer';
    });
    return;
  }
  const zeigen = recht && nutzer && !kontoEinrichten(nutzer) && hinweisOffen(nutzer, recht.betreiber);
  const neu = nutzer && !kontoEinrichten(nutzer) && !location.hash.startsWith('#/neu') ? ungesehen(nutzer) : [];
  banner.innerHTML = (neu.length ? `<aside class="neu-banner" role="status"><span>✨ <strong>Neu:</strong>
      <a href="#/neu">${esc(neu[0].titel)}</a></span>
      <button type="button" class="schliessen-knopf" id="neu-weg" aria-label="Hinweis auf Neues ausblenden" title="Ausblenden">✕</button></aside>` : '')
    + (nutzer?.wartung ? `<aside class="wartung-banner" role="status"><span><strong>Wartungsmodus ist an.</strong>
      Nur Admins können die App gerade benutzen.</span> <a class="btn btn-klein" href="#/admin/einstellungen">Ausschalten</a></aside>` : '')
    + (zeigen ? `<aside class="hinweis-betreiber" role="note">${hinweisKurzHtml(recht) || `<span>${zustimmungHtml(recht)}</span>`}
    <button type="button" class="btn btn-klein" id="hinweis-ok">Zur Kenntnis genommen</button></aside>` : '');
  banner.querySelector('#neu-weg')?.addEventListener('click', async (ev) => {
    ev.currentTarget.closest('aside').remove();
    nutzer.neuigkeiten_gesehen = NEUESTE;
    await Promise.resolve(store.neuigkeitenGesehen(NEUESTE)).catch(() => {});
  });
  banner.querySelector('#hinweis-ok')?.addEventListener('click', async (ev) => {
    const knopf = ev.currentTarget;
    knopf.disabled = true;
    try {
      await store.hinweisBestaetigen();
      nutzerVorrat = null; // Anmeldung beim nächsten Seitenwechsel frisch holen (sonst käme der Hinweis kurz wieder)
      knopf.closest('aside').remove(); // nur diesen Hinweis, andere (z. B. „Neu“) bleiben
    } catch (e) {
      knopf.disabled = false;
      alert(fehlerText(e));
    }
  });
}

/**
 * „Wird geladen …“ erst zeigen, wenn das Laden länger dauert: bei schnellen Seitenwechseln und beim Filtern
 * bleibt der bisherige Inhalt stehen, statt kurz zu verschwinden und die Seite springen zu lassen.
 * Liefert eine Funktion, die die Anzeige abbricht.
 */
function ladenSpaeter() {
  const vorher = main.firstElementChild;
  const t = setTimeout(() => { if (main.firstElementChild === vorher) ladeAnzeige(main); }, 400);
  return () => clearTimeout(t);
}

/** Wartungsmodus: Hinweis für alle außer Admins (die sich hier anmelden können); Impressum und Datenschutz bleiben lesbar */
async function wartungSeite(pfad, text) {
  await renderNav(null, pfad);
  banner.innerHTML = '';
  if (pfad === 'impressum' || pfad === 'datenschutz') {
    await rechtlichesSeite.render(main, { store, istDemo: IST_DEMO, seite: pfad, angemeldet: false }).catch(() => {});
    return;
  }
  main.innerHTML = `<section class="karte schmal wartung-seite" role="status">
      <p class="wartung-symbol" aria-hidden="true">🛠</p>
      <h1>Gleich wieder da</h1>
      <p>${esc(text)}</p>
      <p class="aktionen"><button type="button" class="btn btn-primaer" id="nochmal">Erneut versuchen</button>
        <button type="button" class="link-knopf" id="admin-anmelden">Als Admin anmelden</button></p>
    </section>`;
  main.querySelector('#nochmal').addEventListener('click', render);
  main.querySelector('#admin-anmelden').addEventListener('click', () => login.render(main, {
    store, istDemo: IST_DEMO, recht: null, nachAnmeldung: () => { history.replaceState(null, '', location.pathname + location.search); render(); },
  }));
}

// Artikel von campus-a.at / campus-a-college.at kurz nach dem Anmelden im Hintergrund holen (einmal je Konto):
// beim Öffnen von „Mein Monat“ sind sie dann schon da, statt erst die Profilseiten abzufragen
let artikelVorgeladen = null;
function artikelVorladen(nutzer, pfad) {
  if (!nutzer || nutzer.ansicht_von || artikelVorgeladen === nutzer.id || !nutzer.rollen.includes('autor')) return;
  if (!nutzer.profil?.campus_profil && !nutzer.profil?.campus_a_profil) return;
  artikelVorgeladen = nutzer.id;
  if (pfad === 'leistungen') return; // lädt die Seite ohnehin selbst
  const los = () => Promise.resolve(store.meineArtikel({ neu: false })).catch(() => {}); // gleiche Anfrage wie „Mein Monat“
  if (window.requestIdleCallback) requestIdleCallback(los, { timeout: 4000 });
  else setTimeout(los, 1500);
}

let breitenBeobachter = null;
let nutzerVorrat = null; // zuletzt geprüfte Anmeldung (für schnelle Seitenwechsel)

// zuletzt vollständig gezeichnete Seite (für den schnellen Wechsel innerhalb einer Seite, z. B. Redaktion)
let zuletzt = null;

/** Kontext für eine Seite (Ansicht) */
function kontext(treffer, nutzer, lauf, f = null) {
  return {
    store,
    nutzer,
    params: treffer.params,
    navigate,
    flash: f,
    setFlash: (x) => { flash = x; },
    // neu laden heißt: ganze Seite neu zeichnen (nicht den schnellen Wechsel nehmen – sonst ändern Filter nichts)
    neuLaden: () => { zuletzt = null; rechtVorrat = null; return render(); },
    zaehlerNeu: zaehlerAuffrischen,
    zaehlerStand: () => navZaehlerStand,
    navZaehler: () => navZaehlerAbruf ?? Promise.resolve(store.navZaehler()).catch(() => ({})),
    rechtVergessen: () => { rechtVorrat = null; },
    demoDaten,
    istDemo: IST_DEMO,
    istAktuell: () => lauf === renderZaehler,
    abmelden,
  };
}

/** Seitentitel im Browser-Tab aus der Überschrift; bei Seitenwechsel per Link den Fokus auf den Inhalt */
const TITEL_BASIS = document.title;
function seiteAnkuendigen(fokusSetzen = false) {
  const h1 = main.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
  document.title = h1 ? `${h1} – Anerkennungsprämien` : TITEL_BASIS;
  if (fokusSetzen && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
}

/** schnell: nur beim Wechsel der Adresse (hashchange) – alles andere zeichnet die Seite vollständig neu */
async function render({ schnell = false } = {}) {
  const lauf = ++renderZaehler;
  const pfad = aktuellerPfad();
  // „Redigieren live“ als eigenes kleines Fenster: ohne Kopfzeile, Menü und Fußzeile
  document.body.classList.toggle('nur-fenster', pfad === 'redigieren/fenster' || pfad.startsWith('melden/'));
  // Innerhalb derselben Seite wechseln (z. B. zur nächsten Abrechnung in der Redaktion): nur den Teil austauschen
  const t = schnell === true && zuletzt && pfad ? finde(pfad) : null;
  wechselStart(pfad); // Messung für den Systemzustand
  const gewechselt = t && t.route.view === zuletzt.route.view ? t.route.view.wechseln?.(main, kontext(t, zuletzt.nutzer, lauf)) : null;
  if (gewechselt) {
    Promise.resolve(gewechselt).finally(() => { if (lauf === renderZaehler) wechselEnde('schnell'); });
    return;
  }
  zuletzt = null;
  // Breite der Seite (die Redaktion ist breiter) erst umstellen, wenn der neue Inhalt kommt –
  // sonst springt der alte Inhalt kurz in die neue Breite
  const seite = pfad.split('/')[0];
  breitenBeobachter?.disconnect(); // der eines abgebrochenen Seitenwechsels darf die Breite nicht mehr umstellen
  breitenBeobachter = null;
  if (main.dataset.seite !== seite) {
    const beobachter = new MutationObserver(() => { main.dataset.seite = seite; beobachter.disconnect(); });
    beobachter.observe(main, { childList: true });
    breitenBeobachter = beobachter;
  }
  let nutzer;
  try {
    // Seitenwechsel in der App (hashchange): Anmeldung von vorhin nehmen und gleichzeitig im Hintergrund
    // nachprüfen – spart eine Runde zum Server. Hat sich etwas geändert (abgemeldet, Rollen …), neu zeichnen.
    if (schnell === true && nutzerVorrat?.nutzer && Date.now() - nutzerVorrat.zeit < 5 * 60000) {
      nutzer = nutzerVorrat.nutzer;
      const vorher = JSON.stringify(nutzer);
      Promise.resolve(store.aktuellerNutzer()).then((n) => {
        nutzerVorrat = { nutzer: n, zeit: Date.now() };
        if (JSON.stringify(n) !== vorher && lauf === renderZaehler) render();
      }).catch(() => { nutzerVorrat = null; });
    } else {
      nutzer = await store.aktuellerNutzer();
      nutzerVorrat = { nutzer, zeit: Date.now() };
    }
  } catch (e) {
    nutzerVorrat = null;
    if (e.wartung) {
      await wartungSeite(pfad, e.wartung);
      return;
    }
    // Hinweis auf die Einrichtung als Link (z. B. „Bitte zuerst …/einrichten.php öffnen“)
    const text = esc(fehlerText(e)).replace(/(https?:\/\/[^\s<]+einrichten\.php)/, '<a href="$1">$1</a>');
    main.innerHTML = `<section class="karte fehlerbox" role="alert"><h1>Die App ist gerade nicht erreichbar</h1>
      <p>${text}</p><p><button type="button" class="btn" id="nochmal">Erneut versuchen</button></p></section>`;
    main.querySelector('#nochmal').addEventListener('click', render);
    return;
  }
  if (lauf !== renderZaehler) return; // inzwischen wurde neu navigiert
  await renderNav(nutzer, pfad);
  // Impressum und Datenschutz: für alle lesbar, auch ohne Anmeldung
  const recht = await rechtlichesHolen(nutzer);
  if (lauf !== renderZaehler) return;
  hinweisBanner(nutzer, recht);
  if (pfad === 'impressum' || pfad === 'datenschutz') {
    ladeAnzeige(main);
    await rechtlichesSeite.render(main, { store, istDemo: IST_DEMO, seite: pfad, angemeldet: Boolean(nutzer) }).catch((e) => {
      main.innerHTML = `<section class="karte fehlerbox" role="alert"><p>${esc(fehlerText(e))}</p></section>`;
    });
    return;
  }

  // Link aus der Zugangs-Mail: direkt anmelden, Token danach aus der Adresszeile entfernen
  if (pfad.startsWith('link/')) {
    ladeAnzeige(main);
    try {
      await store.linkAnmelden(pfad.slice(5));
      history.replaceState(null, '', location.pathname + location.search);
      render();
    } catch (e) {
      history.replaceState(null, '', location.pathname + location.search);
      main.innerHTML = `<section class="karte schmal"><h1>Anmelden</h1><p class="fehlerbox">${esc(fehlerText(e))}</p>
        <p><a href="#/" class="btn btn-primaer">Zur Anmeldung</a></p></section>`;
    }
    return;
  }
  // Link aus „Passwort vergessen“
  if (pfad.startsWith('passwort/')) {
    passwortSeite.render(main, { store, token: pfad.slice(9), fertig: () => {
      history.replaceState(null, '', location.pathname + location.search);
      render();
    } });
    return;
  }
  // Registrierungslink vom Admin
  if (pfad.startsWith('registrieren/')) {
    ladeAnzeige(main);
    await registrieren.render(main, { store, token: pfad.slice(13), recht, fertig: () => {
      history.replaceState(null, '', location.pathname + location.search);
      render();
    } });
    return;
  }

  if (!nutzer) {
    login.render(main, { store, istDemo: IST_DEMO, recht, nachAnmeldung: (ziel) => {
      // aus dem Lesezeichen „＋1 redigiert“ gekommen: nach dem Anmelden gleich zählen
      const bleiben = /^(melden|zaehlen)(\/|$)/.test(pfad);
      history.replaceState(null, '', ziel ? '#/' + ziel : bleiben ? location.hash : location.pathname + location.search);
      render();
    } });
    return;
  }
  // Erstes Login mit Startpasswort bzw. Konto noch nicht fertig: zuerst Konto einrichten
  // (eigenes Passwort; Autor:innen zusätzlich Adresse, Bankverbindung und Profil-Link)
  if (kontoEinrichten(nutzer)) {
    einrichtung.render(main, {
      store,
      nutzer,
      recht,
      weiter: () => {
        const ziel = startseite(nutzer);
        if (aktuellerPfad() === ziel) render();
        else location.hash = '#/' + ziel;
      },
      abmelden: async () => { await pushAusschalten(store); await Promise.resolve(store.abmelden()).catch(() => {}); render(); },
    });
    return;
  }

  if (!pfad) {
    location.replace('#/' + startseite(nutzer));
    return;
  }

  const treffer = finde(pfad);
  if (!treffer || !darf(nutzer, treffer.route)) {
    main.innerHTML = nutzer.rollen.length
      ? `<section class="karte"><h1>Seite nicht verfügbar</h1>
           <p>Diese Seite gibt es nicht oder du hast keine Berechtigung dafür.</p>
           <p><a href="#/${startseite(nutzer)}">Zur Startseite</a></p></section>`
      : `<section class="karte"><h1>Noch keine Rolle</h1>
           <p>Dein Konto hat noch keine Berechtigung. Bitte wende dich an die Redaktion.</p></section>`;
    return;
  }

  const f = flash;
  flash = null;
  const ladenFertig = ladenSpaeter();
  try {
    await treffer.route.view.render(main, kontext(treffer, nutzer, lauf, f));
    ladenFertig();
    if (lauf === renderZaehler) {
      zuletzt = { route: treffer.route, nutzer };
      wechselEnde();
      artikelVorladen(nutzer, pfad);
      // neues Konto: nach dem Einrichten einmal die geführte Tour (danach über „Hilfe“)
      if (!nutzer.tutorial_gesehen && !nutzer.ansicht_von && !tourLaeuft()) tourStarten({ nutzer, store, automatisch: true });
    }
  } catch (e) {
    console.error(e);
    if (lauf !== renderZaehler) return;
    ladenFertig();
    main.innerHTML = `<section class="karte fehlerbox" role="alert">
      <h1>Fehler</h1><p>${esc(fehlerText(e))}</p>
      <p><a href="#/${startseite(nutzer)}">Zur Startseite</a></p></section>`;
  }
}

async function start() {
  darstellungStarten();
  if (IST_DEMO && !window.crypto?.subtle) {
    main.innerHTML = `<section class="karte fehlerbox"><h1>Nicht unterstützt</h1>
      <p>Bitte die Seite über https (z. B. GitHub Pages) oder <code>npm run dev</code> öffnen –
      nicht direkt als Datei.</p></section>`;
    return;
  }
  document.body.classList.toggle('modus-demo', IST_DEMO);
  await store.initialisieren({ demoDaten, demoAktualisieren: demoModul?.demoKontenAktualisieren });
  swRegistrieren(); // Handy-App: installierbar, Offline-Hinweis, Push-Mitteilungen
  window.addEventListener('hashchange', () => {
    window.scrollTo(0, 0);
    // Fokus lag auf einem Link im Menü/auf der Seite: danach an den Anfang des neuen Inhalts,
    // damit Tastatur und Screenreader nicht im Menü hängen bleiben
    const vonLink = document.activeElement?.closest?.('a, .nav, .kopf') || document.activeElement === document.body;
    Promise.resolve(render({ schnell: true })).then(() => seiteAnkuendigen(vonLink));
  });
  // „Zum Inhalt springen“: der Hash ist hier die Adresse der Seite, deshalb den Fokus selbst setzen
  document.querySelector('.skip')?.addEventListener('click', (ev) => { ev.preventDefault(); main.focus(); });
  // Demo: Änderung in einem anderen Tab -> neu zeichnen, außer man tippt gerade etwas.
  // Auch die Login-Seite: sie zeigt den Betreiber-Hinweis, der im anderen Tab geändert worden sein kann
  window.addEventListener('honorare:extern', () => {
    const fokus = document.activeElement;
    vorratLeeren(); // vorgeladene Abrechnungen der Redaktion sind jetzt vielleicht veraltet
    rechtVorrat = null; // Betreiber-Angaben vielleicht geändert
    if (!fokus?.closest('form')) render();
  });
  // Seite kam aus dem Daten-Vorrat und im Hintergrund hat sich etwas geändert: still neu zeichnen –
  // aber nicht, solange jemand tippt oder ein Dialog offen ist (dann beim nächsten Seitenwechsel)
  let neuTimer;
  window.addEventListener('honorare:daten-neu', () => {
    clearTimeout(neuTimer);
    neuTimer = setTimeout(() => {
      const fokus = document.activeElement;
      if (fokus?.closest('form, [contenteditable]') || document.querySelector('dialog[open]')) return;
      // ungespeicherte Eingaben auf der Seite nicht wegwerfen
      const ungespeichert = Array.from(main.querySelectorAll('input, textarea')).some((x) => (x.type === 'checkbox' || x.type === 'radio'
        ? x.checked !== x.defaultChecked : !['hidden', 'file', 'submit', 'button'].includes(x.type) && x.value !== x.defaultValue));
      if (ungespeichert) return;
      const y = window.scrollY;
      zuletzt = null;
      render({ schnell: true }).then(() => window.scrollTo(0, y)); // Anmeldung aus dem Vorrat, Stelle auf der Seite bleibt
    }, 200);
  });
  // Anmeldung hat sich geändert (z. B. „Ansehen als“): beim nächsten Seitenwechsel frisch holen
  window.addEventListener('honorare:anmeldung-geaendert', () => { nutzerVorrat = null; });
  // Server: Sitzung abgelaufen -> zurück zur Anmeldung
  window.addEventListener('honorare:abgemeldet', () => render());
  // Server: Wartungsmodus wurde eingeschaltet -> Hinweis zeigen
  window.addEventListener('honorare:wartung', () => render());
  // Suche über alles: Strg + K (Mac: ⌘ + K), wenn angemeldet
  document.addEventListener('keydown', async (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'k' || !document.body.classList.contains('mit-menue')) return;
    ev.preventDefault();
    const nutzer = await Promise.resolve(store.aktuellerNutzer()).catch(() => null);
    sucheOeffnen({ store, nutzer });
  });
  // Nachweise zum Redigieren herunterladen – überall, wo sie angezeigt werden
  document.addEventListener('click', async (ev) => {
    const knopf = ev.target.closest('[data-nachweis]');
    if (!knopf) return;
    ev.preventDefault();
    knopf.disabled = true;
    try {
      await nachweisHerunterladen(store, knopf.dataset.nachweis);
    } catch (e) {
      alert(fehlerText(e));
    } finally {
      knopf.disabled = false;
    }
  });
  // Cookies: beim ersten Besuch fragen, über die Fußzeile jederzeit änderbar
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('#cookie-einstellungen, [data-cookie-einstellungen]')) cookieBanner({ details: true });
  });
  window.addEventListener('honorare:cookie-wahl', () => { if (location.hash.startsWith('#/extern')) render(); });
  if (!gewaehlt()) cookieBanner();
  Promise.resolve(render()).then(() => seiteAnkuendigen(false));
}

start();
