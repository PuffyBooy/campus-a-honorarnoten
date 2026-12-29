// „Hilfe“: Tour starten und die wichtigsten Abläufe zum Nachlesen – passend zu den eigenen Rollen
import { esc } from '../lib/format.js';
import { tourAnleitung, tourStarten } from '../lib/tour.js';

const FRAGEN = [
  ['Was ist der Unterschied zwischen Beitrag und Abrechnung?', 'Ein Beitrag ist eine einzelne Sache, für die du eine Prämie bekommst: ein Artikel, eine Kolumne oder Redigieren. '
    + 'Deine Beiträge sammelst du in „Mein Monat“. Am Monatsende reichst du sie gemeinsam als eine Abrechnung ein, getrennt für campus a college und campus a master.'],
  ['Honorierter Beitrag, Kolumne oder Außerordentliche Anerkennungsprämie?', 'Honorierte Beiträge sind deine normalen Artikel, 4 im Monat, und es gibt sie nur für Redakteur:innen. '
    + 'Eine Kolumne hast du nur, wenn sie mit der Redaktion ausgemacht ist. Ob und wie oft, stellst du im Profil ein. Beides gibt es zum Standardsatz. Die Außerordentliche Anerkennungsprämie ist für '
    + 'Sonderleistungen wie ein Video, einen Schnitt oder eine unregelmäßige Kolumne, und zwar nur, wenn du sie vorher mit jemandem aus der Redaktion vereinbart hast.'],
  ['Was gibt es bei campus a master?', 'Dort bekommst du für jeden Text etwas, ohne fixe Anzahl im Monat. Für Faktentexte und Meinungstexte gelten verschiedene Beträge, die App liest von der Webseite ab, was es ist. Dazu kommen Social-Media-Drehs und Social-Media-Schnitte mit eigenem Satz, die du unter „Andere Beiträge“ eingibst. '
    + 'Honorierte Beiträge, Kolumnen und Redigieren gibt es nur bei campus a college.'],
  ['Woher weiß die App, was eine Kolumne ist?', 'Sie liest den Tag „Kolumne“, der auf der Webseite unter dem Text steht. Fehlt er, hilft der Name deiner Kolumne im Titel. '
    + 'Du bestätigst den Vorschlag oder wählst eine andere Art.'],
  ['Wo sind meine älteren Artikel?', 'In den Spalten stehen nur Artikel aus den letzten 7 Tagen, höchstens zwei je Spalte. Alle anderen findest du über „Beitrag hinzufügen“ unter „Ältere Artikel“.'],
  ['Ich möchte „Mein Monat“ wie früher.', 'Oben in „Mein Monat“ auf „Zur alten Ansicht“ tippen. Zurück geht es an derselben Stelle.'],
  ['Wann bekomme ich mein Geld?', 'Nachdem die Redaktion deine Abrechnung angenommen hat, überweist die Buchhaltung in der Woche darauf. '
    + 'Den Stand siehst du in „Meine Abrechnungen“.'],
  ['Wie melde ich mich ab?', 'In „Mein Profil“ oben rechts auf „Abmelden“. Ins Profil kommst du über deinen Namen oben, am Handy über „Profil“ unten.'],
  ['Ich habe mein Passwort vergessen.', 'Auf der Anmeldeseite „Passwort vergessen?“ – du bekommst einen Link per E-Mail.'],
  ['Wo ändere ich Adresse, Bankverbindung oder Profil-Link?', 'Oben rechts auf deinen Namen → Mein Profil. Am Handy unten auf „Profil“.'],
  ['Ich habe mich bei einer eingereichten Abrechnung vertan.', 'Solange die Redaktion sie noch nicht angenommen hat: in „Meine Abrechnungen“ zurückziehen, ändern und neu einreichen.'],
  ['Wie bekomme ich Mitteilungen aufs Handy?', 'Mein Profil → „Handy-App und Push-Mitteilungen“: App installieren und Mitteilungen einschalten.'],
  ['Wen frage ich bei Problemen?', 'Die Redaktion oder den Admin der App – oder per Rückfrage direkt an der Abrechnung.'],
];

export async function render(el, { store, nutzer }) {
  const anleitung = tourAnleitung(nutzer);
  el.innerHTML = `
    <div class="kopfzeile"><h1>Hilfe</h1></div>
    <p class="seiten-intro">Eine kurze Tour durch die App, die wichtigsten Abläufe zum Nachlesen und Antworten auf häufige Fragen.</p>
    <section class="karte hilfe-start">
      <h2>Geführte Tour</h2>
      <p>In einer Minute durch die wichtigsten Stellen der App – passend zu deinen Aufgaben. Die Tour zeigt dir jede Stelle direkt auf der Seite.</p>
      <p><button type="button" class="btn btn-primaer" id="tour-starten">Tour starten</button></p>
    </section>
    <section class="karte">
      <h2>So funktioniert’s</h2>
      <ol class="hilfe-schritte">${anleitung.map((s) => `
        <li><strong>${esc(s.titel)}</strong><br>${esc(s.text)}${s.route ? ` <a href="#/${esc(s.route)}" class="klein">Hingehen →</a>` : ''}</li>`).join('')}
      </ol>
    </section>
    <section class="karte">
      <h2>Häufige Fragen</h2>
      ${FRAGEN.map(([f, a]) => `<details class="aufklapp"><summary>${esc(f)}</summary><p>${esc(a)}</p></details>`).join('')}
      <p class="klein">Mehr zu Datenschutz und Betreiber: <a href="#/datenschutz">Datenschutzerklärung</a> · <a href="#/impressum">Impressum</a></p>
    </section>`;
  el.querySelector('#tour-starten').addEventListener('click', () => tourStarten({ nutzer, store }));
}
