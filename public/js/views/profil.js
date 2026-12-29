// Profil: Name, Adresse und Bankverbindung einmal speichern – wird für jede Prämienabrechnung übernommen
import { ROLLEN_LABEL, esc, formatZeitpunkt } from '../lib/format.js';
import { formatIban, ibanFehler, bicIstGueltig } from '../lib/iban.js';
import { MEDIEN, MEDIUM_KEYS, PROFIL_FELD, profilIdAusLink, profilLink } from '../lib/campus.js';
import { kolumneBinden, kolumneFelderHtml, kolumneLesen, nurMaster, redakteurFelderHtml, redakteurLesen } from '../lib/kolumne.js';
import { kolumneVon } from '../lib/monat.js';
import { fehlerText, meldung, mitSperre } from '../lib/ui.js';
import { bekommt, verfuegbareBenachrichtigungen } from '../lib/benachrichtigungen.js';
import { downloadBlob } from '../lib/csv.js';
import { nummerAendern } from '../lib/nummer-aendern.js';
import {
  installierenStarten, istInstalliert, istIos, kannInstallieren, pushAbo, pushAusschalten, pushEinschalten, pushMoeglich,
} from '../lib/push.js';
import qrcode from '../../vendor/qrcode-generator.mjs';
import { darfRedigieren } from '../lib/konto.js';
import { erweiterungKarte } from '../lib/erweiterung.js';
import { darstellung, darstellungSetzen } from '../lib/darstellung.js';
import { geraetName, passkeyAnlegen, passkeyFehler, passkeyMoeglich } from '../lib/passkey.js';

function feld(name, label, wert, { typ = 'text', pflicht = true, attrs = '' } = {}) {
  return `
    <div class="feld">
      <label for="p-${name}">${esc(label)}${pflicht ? ' <span class="pflicht" aria-hidden="true">*</span>' : ' <span class="optional">(optional)</span>'}</label>
      <input id="p-${name}" name="${name}" type="${typ}" value="${esc(wert)}" ${pflicht ? 'required' : ''} ${attrs}>
      <p class="feldfehler" id="pe-${name}"></p>
    </div>`;
}

export async function render(el, { store, nutzer, navigate, neuLaden, abmelden }) {
  const p = nutzer.profil;
  const istAutor = nutzer.rollen.includes('autor');
  const vollstaendig = store.profilVollstaendig(nutzer);
  const [e, naechste] = await Promise.all([
    store.einstellungen(), istAutor && vollstaendig ? store.naechsteNummer() : null,
  ]);
  const kontakt = e.datenschutzKontakt;

  el.innerHTML = `
    <div class="kopfzeile"><h1>Mein Profil</h1>
      <button type="button" class="btn" id="profil-abmelden">Abmelden</button></div>
    <p class="seiten-intro">Deine Angaben für die Abrechnung, Anmeldung und Benachrichtigungen.</p>
    ${istAutor && !vollstaendig ? `<p class="hinweisbox" role="status">Bitte Adresse, Bankverbindung und mindestens einen Profil-Link ergänzen.</p>` : ''}
    <div class="spalten">
      <form class="karte" id="profil-form" novalidate>
        <fieldset>
          <legend>Persönliche Daten</legend>
          <div class="zeile">
            ${feld('vorname', 'Vorname', nutzer.vorname, { attrs: 'autocomplete="given-name" maxlength="100"' })}
            ${feld('nachname', 'Nachname', nutzer.nachname, { attrs: 'autocomplete="family-name" maxlength="100"' })}
          </div>
          ${feld('email', 'E-Mail', nutzer.email, { typ: 'email', attrs: 'autocomplete="email" inputmode="email"' })}
          ${istAutor ? `
          ${feld('strasse', 'Straße und Hausnummer', p.strasse, { attrs: 'autocomplete="address-line1" maxlength="150"' })}
          ${feld('plz_ort', 'PLZ und Ort', p.plz_ort, { attrs: 'autocomplete="postal-code" maxlength="100" placeholder="1010 Wien"' })}` : ''}
        </fieldset>
        ${istAutor ? `
        <fieldset>
          <legend>Bankverbindung</legend>
          ${feld('kontoinhaber', 'Kontoinhaber:in', p.kontoinhaber, { attrs: 'autocomplete="name" maxlength="70"' })}
          ${feld('iban', 'IBAN', formatIban(p.iban), { attrs: 'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="42" placeholder="AT.. .... .... .... ...."' })}
          ${feld('bic', 'BIC', p.bic, { pflicht: false, attrs: 'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="11"' })}
        </fieldset>
        <fieldset>
          <legend>Profil auf der Webseite</legend>
          <p class="hinweis">Mindestens einen Link angeben. „Mein Monat“ zeigt dann alle deine Artikel zum Übernehmen an.</p>
          ${MEDIUM_KEYS.map((m) => feld(PROFIL_FELD[m], `${MEDIEN[m].seite} (${MEDIEN[m].name})`, profilLink(p[PROFIL_FELD[m]], m), {
            typ: 'url',
            pflicht: false,
            attrs: `autocomplete="off" spellcheck="false" maxlength="200" placeholder="${esc(MEDIEN[m].basis)}/profil/…"`,
          })).join('')}
        </fieldset>
        <fieldset id="p-kolumne" data-nur-college>
          <legend>Was du schreibst</legend>
          <p class="hinweis">Danach richtet sich, welche Spalten „Mein Monat“ zeigt.</p>
          ${redakteurFelderHtml(nutzer.redakteur ?? null)}
          ${kolumneFelderHtml(kolumneVon(nutzer))}
        </fieldset>
        <aside class="datenschutz" aria-label="Datenschutzhinweis">
          <strong>Datenschutz:</strong> Adresse und Bankverbindung sieht nur die Buchhaltung, sie dienen nur der Auszahlung. Mehr in der <a href="#/datenschutz">Datenschutzerklärung</a>.
          ${kontakt ? `Fragen, Auskunft oder Löschung: <a href="mailto:${esc(kontakt)}">${esc(kontakt)}</a>.` : ''}
        </aside>` : ''}
        <p class="feldfehler" id="pe-formular" role="alert"></p>
        <button class="btn btn-primaer" type="submit">Profil speichern</button>
      </form>

      <div>
        <section class="karte">
          <h2>Meine Rollen</h2>
          <p>${nutzer.rollen.map((r) => `<span class="badge badge-rolle">${esc(ROLLEN_LABEL[r])}</span>`).join(' ') || '–'}</p>
        </section>
        <fieldset class="karte darstellung-wahl" id="darstellung">
          <legend><h2>Darstellung</h2></legend>
          ${[['auto', 'Wie am Gerät'], ['hell', 'Hell'], ['dunkel', 'Dunkel']].map(([w, t]) => `
            <label class="check"><input type="radio" name="darstellung" value="${w}" ${darstellung() === w ? 'checked' : ''}> ${t}</label>`).join('')}
          <p class="tipp">Gilt nur in diesem Browser.</p>
        </fieldset>
        ${naechste ? `<section class="karte">
          <h2>Nummerierung</h2>
          <p>Deine nächste Abrechnung: <strong class="nummer">${esc(naechste.nummer)}</strong></p>
          <p class="tipp">Schon vor der App Abrechnungen geschrieben, z. B. bis Nummer 6? Dann hier 6 eintragen – die nächste bekommt die 7.</p>
          <button type="button" class="btn" id="p-nummer">Nummer ändern</button>
        </section>` : ''}
        ${verfuegbareBenachrichtigungen(nutzer).length ? `
        <form class="karte" id="mail-form">
          <h2>E-Mail-Benachrichtigungen</h2>
          <p class="tipp">An ${esc(nutzer.email)}. Wähle aus, worüber du per E-Mail informiert werden willst.</p>
          ${verfuegbareBenachrichtigungen(nutzer).map((b) => `
            <label class="check bestaetigen"><input type="checkbox" name="${esc(b.typ)}" ${bekommt(nutzer, b.typ) ? 'checked' : ''}> ${esc(b.text)}</label>`).join('')}
          <p><button class="btn abstand-oben" type="submit">Auswahl speichern</button></p>
        </form>` : ''}
        ${darfRedigieren(nutzer) && nutzer.redigier_zaehler && !nutzer.ansicht_von
          ? '<section class="karte" id="ew-karte" aria-live="polite"><h2>Automatisch zählen</h2><p class="laden">…</p></section>' : ''}
        <section class="karte" id="app-karte" aria-live="polite"><h2>Handy-App und Push-Mitteilungen</h2><p class="laden">…</p></section>
        <form class="karte" id="pw-form" novalidate>
          <h2>Passwort ändern</h2>
          <input type="text" name="username" value="${esc(nutzer.email)}" autocomplete="username" hidden>
          <label for="pw-alt">Bisheriges Passwort</label>
          <input id="pw-alt" name="alt" type="password" autocomplete="current-password" required>
          <label for="pw-neu">Neues Passwort (mind. 8 Zeichen)</label>
          <input id="pw-neu" name="neu" type="password" autocomplete="new-password" minlength="8" required>
          <p class="feldfehler" role="alert"></p>
          <button class="btn" type="submit">Passwort ändern</button>
        </form>
        <section class="karte" id="pk-karte" aria-live="polite"><h2>Passkeys</h2><p class="laden">…</p></section>
        <section class="karte" id="zf-karte">
          <h2>Zwei-Faktor-Anmeldung ${nutzer.zwei_faktor ? '<span class="badge badge-bezahlt">Eingeschaltet</span>' : ''}</h2>
          ${nutzer.zwei_faktor ? `
          <p>Beim Anmelden fragen wir nach dem Passwort zusätzlich nach einem Code aus deiner Authenticator-App.</p>
          <form id="zf-aus" novalidate>
            <label for="zf-pw">Zum Ausschalten: dein Passwort</label>
            <input id="zf-pw" name="passwort" type="password" autocomplete="current-password" required>
            <p class="feldfehler" role="alert"></p>
            <button class="btn btn-gefahr" type="submit">Zwei-Faktor ausschalten</button>
          </form>` : `
          <p>Freiwillig, aber sicherer: Beim Anmelden brauchst du dann zusätzlich einen Code aus einer App am Handy
            (z. B. Google Authenticator, Microsoft Authenticator oder Aegis).</p>
          <div id="zf-schritte"><button class="btn" type="button" id="zf-start">Zwei-Faktor einrichten</button></div>`}
        </section>
      </div>
    </div>`;

  el.querySelector('#profil-abmelden').addEventListener('click', (ev) => mitSperre(ev.currentTarget, abmelden));
  el.querySelector('#darstellung').addEventListener('change', (ev) => darstellungSetzen(ev.target.value));
  el.querySelector('#p-nummer')?.addEventListener('click', async () => { if (await nummerAendern(store, naechste)) neuLaden(); });

  appKarte(el.querySelector('#app-karte'), { store });
  if (el.querySelector('#ew-karte')) erweiterungKarte(el.querySelector('#ew-karte'), { store });

  const form = el.querySelector('#profil-form');
  const setFehler = (name, t) => {
    const e = el.querySelector(`#pe-${name}`);
    if (e) e.textContent = t || '';
    form.elements[name]?.setAttribute?.('aria-invalid', t ? 'true' : 'false');
  };
  form.addEventListener('input', (ev) => ev.target.name && setFehler(ev.target.name, ''));

  if (istAutor) {
    kolumneBinden(form);
    form.iban.addEventListener('blur', () => {
      if (!form.iban.value.trim()) return;
      const f = ibanFehler(form.iban.value);
      setFehler('iban', f);
      if (!f) form.iban.value = formatIban(form.iban.value);
    });
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setFehler('formular', '');
    const f = {};
    const fragen = istAutor && !nurMaster(form);
    const kolumne = fragen ? kolumneLesen(form) : null;
    const redakteur = fragen ? redakteurLesen(form) : undefined;
    for (const n of ['vorname', 'nachname', 'strasse', 'plz_ort', 'kontoinhaber']) {
      if (form.elements[n] && !form.elements[n].value.trim()) f[n] = 'Bitte ausfüllen.';
    }
    if (istAutor) {
      const ibanF = ibanFehler(form.iban.value);
      if (ibanF) f.iban = ibanF;
      if (!bicIstGueltig(form.bic.value)) f.bic = 'Der BIC hat 8 oder 11 Zeichen, z. B. BKAUATWW.';
      for (const m of MEDIUM_KEYS) {
        if (profilIdAusLink(form.elements[PROFIL_FELD[m]].value, m) === null) {
          f[PROFIL_FELD[m]] = `Bitte den Link von deiner Profilseite auf ${MEDIEN[m].seite} kopieren, z. B. ${MEDIEN[m].basis}/profil/ae10…`;
        }
      }
      if (!MEDIUM_KEYS.some((m) => form.elements[PROFIL_FELD[m]].value.trim())) {
        f[PROFIL_FELD.college] = 'Bitte mindestens einen Profil-Link angeben (campus-a-college.at oder campus-a-master.at).';
      }
      Object.assign(f, kolumne?.fehler);
    }
    if (Object.keys(f).length) {
      Object.entries(f).forEach(([n, t]) => setFehler(n, t));
      form.elements[Object.keys(f)[0]].focus();
      return;
    }
    await mitSperre(form.querySelector('[type=submit]'), async () => {
      try {
        await store.profilSpeichern({
          vorname: form.vorname.value, nachname: form.nachname.value, email: form.email.value,
          strasse: form.strasse?.value ?? p.strasse, plz_ort: form.plz_ort?.value ?? p.plz_ort,
          kontoinhaber: form.kontoinhaber?.value ?? p.kontoinhaber, iban: form.iban?.value ?? p.iban,
          bic: form.bic?.value ?? p.bic,
          ...Object.fromEntries(MEDIUM_KEYS.map((m) => [PROFIL_FELD[m], form.elements[PROFIL_FELD[m]]?.value])),
          ...(redakteur === undefined ? {} : { redakteur }),
          ...(kolumne?.wert ? { kolumne: kolumne.wert } : {}),
        });
        meldung('Profil gespeichert.', 'erfolg');
        if (istAutor && !vollstaendig) navigate('leistungen');
        else neuLaden();
      } catch (e) {
        setFehler('formular', fehlerText(e));
      }
    });
  });

  const pwForm = el.querySelector('#pw-form');
  const mailForm = el.querySelector('#mail-form');
  mailForm?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const wahl = Object.fromEntries(verfuegbareBenachrichtigungen(nutzer).map((b) => [b.typ, mailForm.elements[b.typ].checked]));
    mitSperre(mailForm.querySelector('button'), async () => {
      try {
        await store.benachrichtigungenSpeichern(wahl);
        meldung('Auswahl gespeichert.', 'erfolg');
        await neuLaden();
      } catch (e) {
        meldung(fehlerText(e), 'fehler');
      }
    });
  });

  zweiFaktor(el, { store, neuLaden });
  passkeyKarte(el.querySelector('#pk-karte'), { store });

  pwForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fehler = pwForm.querySelector('.feldfehler');
    fehler.textContent = '';
    await mitSperre(pwForm.querySelector('[type=submit]'), async () => {
      try {
        await store.passwortAendern(pwForm.alt.value, pwForm.neu.value);
        pwForm.reset();
        meldung('Passwort geändert.', 'erfolg');
      } catch (e) {
        fehler.textContent = fehlerText(e);
      }
    });
  });
}

/** Passkeys: anmelden mit Fingerabdruck, Gesicht oder PIN statt Passwort */
async function passkeyKarte(box, { store }, liste = null) {
  try {
    liste ??= await store.passkeys();
  } catch (e) {
    box.innerHTML = `<h2>Passkeys</h2><p class="fehlerbox">${esc(fehlerText(e))}</p>`;
    return;
  }
  if (!box.isConnected) return;
  const moeglich = passkeyMoeglich();
  box.innerHTML = `<h2>Passkeys</h2>
    <p>Mit einem Passkey meldest du dich mit Fingerabdruck, Gesicht oder der PIN deines Geräts an – ohne Passwort und
      ohne Code aus der Authenticator-App. Passkeys lassen sich nicht auf gefälschten Seiten abfangen.</p>
    ${liste.length ? `<ul class="passkey-liste">${liste.map((p) => `<li data-id="${esc(p.id)}">
      <span><strong>${esc(p.name)}</strong><br><span class="klein">angelegt ${esc(formatZeitpunkt(p.erstellt_am))}${p.zuletzt_am
        ? ` · zuletzt benutzt ${esc(formatZeitpunkt(p.zuletzt_am))}` : ''}</span></span>
      <button type="button" class="btn btn-klein btn-gefahr" data-loeschen aria-label="Passkey ${esc(p.name)} löschen">Löschen</button></li>`).join('')}</ul>`
      : '<p class="klein">Noch kein Passkey angelegt.</p>'}
    ${moeglich ? `<form id="pk-form" class="abstand-oben">
        <label for="pk-name">Name für diesen Passkey</label>
        <input id="pk-name" name="name" maxlength="60" value="${esc(geraetName())}">
        <button type="submit" class="btn abstand-oben">Passkey auf diesem Gerät anlegen</button>
      </form>` : '<p class="hinweisbox">Dieser Browser kann keine Passkeys (oder die Seite läuft ohne https).</p>'}`;
  box.querySelector('#pk-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    mitSperre(ev.currentTarget.querySelector('button'), async () => {
      try {
        const neu = await passkeyAnlegen(store, ev.currentTarget.name.value);
        meldung('Passkey angelegt. Beim nächsten Anmelden einfach „Mit Passkey anmelden“ wählen.', 'erfolg');
        passkeyKarte(box, { store }, neu);
      } catch (e) {
        meldung(passkeyFehler(e) ?? fehlerText(e), 'fehler');
      }
    });
  });
  box.querySelectorAll('[data-loeschen]').forEach((k) => k.addEventListener('click', () => mitSperre(k, async () => {
    if (!confirm('Diesen Passkey löschen? Auf dem Gerät bleibt er gespeichert, funktioniert hier aber nicht mehr – du kannst ihn dort auch löschen.')) return;
    try {
      passkeyKarte(box, { store }, await store.passkeyLoeschen(k.closest('li').dataset.id));
    } catch (e) {
      meldung(fehlerText(e), 'fehler');
    }
  })));
}

/** Zwei-Faktor im Profil: QR-Code zeigen, mit erstem Code bestätigen, Ersatz-Codes einmal anzeigen; Ausschalten mit Passwort */
function zweiFaktor(el, { store, neuLaden }) {
  const schritte = el.querySelector('#zf-schritte');
  el.querySelector('#zf-start')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget, async () => {
    let r;
    try {
      r = await store.zweiFaktorStarten();
    } catch (e) {
      meldung(fehlerText(e), 'fehler');
      return;
    }
    const qr = qrcode(0, 'M');
    qr.addData(r.uri);
    qr.make();
    schritte.innerHTML = `
      <ol class="zf-liste">
        <li>Scanne den QR-Code mit deiner Authenticator-App.
          <div class="zf-qr">${qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true, alt: 'QR-Code für die Authenticator-App' })}</div>
          <details class="aufklapp"><summary>Kein Scannen möglich? Schlüssel abtippen</summary>
            <p><code class="zf-schluessel">${esc(r.geheimnis.match(/.{1,4}/g).join(' '))}</code></p></details></li>
        <li><form id="zf-an" novalidate>
          <label for="zf-code">Code aus der App</label>
          <input id="zf-code" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="7" required>
          <p class="feldfehler" role="alert"></p>
          <div class="aktionen"><button class="btn btn-primaer" type="submit">Einschalten</button>
            <button class="btn" type="button" id="zf-abbrechen">Abbrechen</button></div>
        </form></li>
      </ol>`;
    const form = schritte.querySelector('#zf-an');
    form.code.focus();
    schritte.querySelector('#zf-abbrechen').addEventListener('click', neuLaden);
    form.addEventListener('submit', (e2) => {
      e2.preventDefault();
      const fehler = form.querySelector('.feldfehler');
      fehler.textContent = '';
      mitSperre(form.querySelector('[type=submit]'), async () => {
        try {
          const { ersatzcodes } = await store.zweiFaktorEinschalten(form.code.value);
          schritte.innerHTML = `
            <p class="erfolgbox" role="status"><strong>Zwei-Faktor ist eingeschaltet.</strong> Auf anderen Geräten wurdest du abgemeldet.</p>
            <p><strong>Deine Ersatz-Codes</strong> – falls das Handy verloren geht. Jeder gilt einmal.
              Bitte jetzt speichern oder ausdrucken: Sie werden nur dieses eine Mal angezeigt.</p>
            <ul class="zf-codes">${ersatzcodes.map((c) => `<li><code>${esc(c)}</code></li>`).join('')}</ul>
            <div class="aktionen"><button class="btn" type="button" id="zf-laden">Codes herunterladen</button>
              <button class="btn btn-primaer" type="button" id="zf-fertig">Fertig</button></div>`;
          schritte.querySelector('#zf-laden').addEventListener('click', () => downloadBlob('ersatz-codes-campus-a-praemien.txt',
            new Blob([`Ersatz-Codes für die Anerkennungsprämien (campus a master / campus a college)\nJeder Code gilt einmal.\n\n${ersatzcodes.join('\n')}\n`], { type: 'text/plain' })));
          schritte.querySelector('#zf-fertig').addEventListener('click', neuLaden);
        } catch (e) {
          fehler.textContent = fehlerText(e);
          form.code.select();
        }
      });
    });
  }));

  const aus = el.querySelector('#zf-aus');
  aus?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fehler = aus.querySelector('.feldfehler');
    fehler.textContent = '';
    mitSperre(aus.querySelector('[type=submit]'), async () => {
      try {
        await store.zweiFaktorAusschalten(aus.passwort.value);
        meldung('Zwei-Faktor-Anmeldung ausgeschaltet.', 'erfolg');
        await neuLaden();
      } catch (e) {
        fehler.textContent = fehlerText(e);
      }
    });
  });
}

/** Karte „Handy-App“: als App installieren und Push-Mitteilungen auf diesem Gerät */
async function appKarte(box, { store }) {
  const abo = await pushAbo().catch(() => null);
  if (!box.isConnected) return;
  const installiert = istInstalliert();
  const install = installiert ? '<p>✓ Läuft als installierte App.</p>'
    : kannInstallieren() ? `<p>Die App aufs Handy oder den Computer holen – mit eigenem Symbol, ohne Browserleiste.</p>
        <p><button type="button" class="btn" id="app-installieren">📲 Als App installieren</button></p>`
      : istIos() ? `<p><strong>iPhone/iPad:</strong> In Safari unten auf <strong>Teilen</strong> (□↑) tippen, dann
        <strong>„Zum Home-Bildschirm“</strong>. Danach die App vom Home-Bildschirm öffnen.</p>`
        : `<p>Im Browser-Menü <strong>„App installieren“</strong> bzw. <strong>„Zum Startbildschirm hinzufügen“</strong> wählen
          (Chrome, Edge, Samsung Internet; Android und Computer).</p>`;
  let push;
  if (!pushMoeglich()) {
    push = istIos() && !installiert
      ? '<p class="klein">Auf dem iPhone kommen Push-Mitteilungen erst, wenn die App installiert ist (siehe oben, ab iOS 16.4).</p>'
      : '<p class="klein">Dieser Browser kann keine Push-Mitteilungen empfangen.</p>';
  } else if (abo) {
    push = `<p><span class="badge badge-bezahlt">Eingeschaltet</span> Dieses Gerät bekommt Mitteilungen.</p>
      <p class="aktionen"><button type="button" class="btn" id="push-test">Probe schicken</button>
        <button type="button" class="btn" id="push-aus">Ausschalten</button></p>`;
  } else {
    push = `<p>Rückfragen, Annahme, Zahlung … sofort als Mitteilung auf diesem Gerät – wie die E-Mails oben ausgewählt.</p>
      <p><button type="button" class="btn btn-primaer" id="push-an">🔔 Push-Mitteilungen einschalten</button></p>`;
  }
  box.innerHTML = `<h2>Handy-App und Push-Mitteilungen</h2>${install}<h3>Push-Mitteilungen auf diesem Gerät</h3>${push}
    <p class="tipp">Inhalte gehen nicht über den Push-Dienst von Google/Apple – das Gerät holt sie sich mit deiner Anmeldung
      direkt bei der App. Beim Abmelden wird das Gerät ausgetragen.</p>`;
  const neu = () => appKarte(box, { store });
  // Chrome meldet erst etwas später, dass die App installiert werden kann
  if (!installiert && !kannInstallieren()) window.addEventListener('honorare:installierbar', () => { if (box.isConnected) neu(); }, { once: true });
  const fehler = (e) => meldung(fehlerText(e), 'fehler');
  box.querySelector('#app-installieren')?.addEventListener('click', async () => { if (await installierenStarten()) meldung('App installiert.', 'erfolg'); neu(); });
  box.querySelector('#push-an')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget, async () => {
    try { await pushEinschalten(store); meldung('Push-Mitteilungen sind eingeschaltet.', 'erfolg'); neu(); } catch (e) { fehler(e); }
  }));
  box.querySelector('#push-aus')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget, async () => {
    await pushAusschalten(store);
    meldung('Push-Mitteilungen auf diesem Gerät ausgeschaltet.', 'erfolg');
    neu();
  }));
  box.querySelector('#push-test')?.addEventListener('click', (ev) => mitSperre(ev.currentTarget, async () => {
    try {
      // das Gerät könnte beim Server fehlen (z. B. nach dem Zurückspielen einer Sicherung) – vorsorglich neu eintragen
      await pushEinschalten(store);
      await store.pushTest();
      meldung('Probe ist unterwegs – gleich sollte eine Mitteilung erscheinen.', 'erfolg');
    } catch (e) { fehler(e); }
  }));
}
