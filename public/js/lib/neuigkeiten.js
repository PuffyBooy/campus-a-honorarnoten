// „Was ist neu?“: Änderungen der App in einfachen Worten, neueste zuerst. Jeder Punkt kann auf Rollen beschränkt sein.
// Neue Einträge oben anfügen (id = Datum, bei mehreren am Tag mit Buchstaben).
export const NEUIGKEITEN = [
  {
    id: '2026-12-30', datum: '2026-12-30', titel: 'Einreichen und Redigier-Zähler übersichtlicher',
    punkte: [
      ['autor', 'Alles zum Einreichen steht jetzt in einem Feld. Schreibst du für campus a college und campus a master, siehst du dort die gemeinsame Summe und reichst beides auf einmal oder einzeln ein.'],
      ['autor', 'Ein Balken zeigt, wie weit der Monat ist. In den letzten Tagen wird das Feld farbig, dann ist Zeit zum Einreichen. Möglich ist es jederzeit.'],
      ['redigieren', 'Der Redigier-Zähler steht in „Mein Monat“ jetzt ganz oben. Eine ausgefüllte Reihe im Stapel sind zehn Texte.'],
    ],
  },
  {
    id: '2026-12-29d', datum: '2026-12-29', titel: 'campus a master: Faktentexte und Meinungstexte',
    punkte: [
      ['autor', 'Bei campus a master gibt es für Faktentexte und Meinungstexte jetzt verschiedene Beträge. Die App liest von der Webseite ab, was es ist, du bestätigst nur noch.'],
      ['autor', 'Hast du dort heute schon einen Meinungstext gesammelt, tipp bitte auf „Bearbeiten“ und wähl „Meinungstext“.'],
      ['admin', 'Die Sätze stehen unter Einstellungen → Prämiensätze: 30 € pro Faktentext und 15 € pro Meinungstext.'],
    ],
  },
  {
    id: '2026-12-29c', datum: '2026-12-29', titel: 'Beitrag hinzufügen: einfacher und schöner',
    punkte: [
      ['autor', 'Neue Artikel der letzten 7 Tage stehen gestrichelt gleich in der passenden Spalte. Ein Tipp auf „Hinzufügen“ genügt.'],
      ['autor', 'Alles andere fügst du in einem Fenster hinzu: Artikel anhaken, auch ältere, oder Video, Schnitt und Ähnliches antippen.'],
      ['autor', 'Bei Videos und Ähnlichem schlägt die App vor, was beim letzten Mal ausgemacht war. Bitte prüfe Betrag und Person vor dem Hinzufügen.'],
    ],
  },
  {
    id: '2026-12-29b', datum: '2026-12-29', titel: 'campus a master: Texte und Social Media',
    punkte: [
      ['autor', 'Für campus a master bekommst du für jeden Text denselben Betrag, ohne fixe Anzahl im Monat. Social-Media-Drehs und -Schnitte gibst du unter „Andere Beiträge“ ein. Honorierte Beiträge und Kolumnen gibt es nur bei campus a college.'],
      ['autor', 'Hast du für campus a master schon Kolumnen oder honorierte Beiträge gesammelt, tipp dort bitte auf „Bearbeiten“ und speichere einmal. Dann gilt der neue Satz.'],
      ['admin', 'Die Sätze für campus a master stehen unter Einstellungen → Prämiensätze: 30 € pro Text, 20 € pro Social-Media-Dreh und 30 € pro Social-Media-Schnitt.'],
    ],
  },
  {
    id: '2026-12-29a', datum: '2026-12-29', titel: 'campus a heißt jetzt campus a master',
    punkte: [
      ['', 'In der App, in E-Mails und in den Abrechnungen steht jetzt „campus a master“. Deine Beiträge, Abrechnungen und Prämiensätze bleiben, wie sie sind.'],
      ['autor', 'Die Artikel kommen jetzt von campus-a-master.at. Dein Profil-Link gilt weiter, du musst nichts ändern.'],
    ],
  },
  {
    id: '2026-12-26c', datum: '2026-12-26', titel: 'Redaktion: nach Art gruppiert prüfen',
    punkte: [
      ['redaktion', 'Die Beiträge einer Abrechnung stehen jetzt in Gruppen: Honorierte Beiträge, Kolumnen und Andere, jede mit Summe und Prüfstand.'],
      ['redaktion', 'Hinweise siehst du nur noch dort, wo etwas fehlt oder nicht passt. Oben steht, wie viele Beiträge auffällig sind.'],
      ['redaktion', 'Mit „Unauffällige abhaken“ hakst du in einer Gruppe alles Unauffällige auf einmal ab. Den Rest siehst du dir einzeln an.'],
    ],
  },
  {
    id: '2026-12-26b', datum: '2026-12-26', titel: '„Mein Monat“: klarer gezählt',
    punkte: [
      ['autor', 'Eine Kolumne, die du nur ab und zu schreibst, etwa einen Autotest, gibst du unter „Andere Beiträge“ ein. Sie zählt nicht zu deinen regelmäßigen Kolumnen.'],
      ['autor', 'Andere Beiträge sind nach Kategorie sortiert, sobald es zwei gleiche gibt, zum Beispiel alle Videos unter „Video“.'],
      ['autor', 'Schon eingereichte Beiträge stehen in jeder Spalte zugeklappt für sich und zählen nicht mehr in die Summe darunter.'],
      ['autor', 'Honorierte Beiträge siehst du nur, wenn du Redakteur:in bist. Das gibst du einmal in „Mein Monat“ oder im Profil an.'],
      ['redigieren', 'Was im Redigier-Zähler steht, aber noch nicht hinzugefügt ist, siehst du gestrichelt bei den anderen Beiträgen, mit der Summe, die es damit wäre.'],
      ['redigieren', 'Fehlt beim Einreichen das Redigieren, fragt die App vorher nach. Du kannst es gleich eintragen oder ohne weitermachen.'],
    ],
  },
  {
    id: '2026-12-26a', datum: '2026-12-26', titel: '„Mein Monat“ in drei Spalten',
    punkte: [
      ['autor', 'Honorierte Beiträge, Kolumnen und Andere Beiträge stehen jetzt getrennt nebeneinander. Du siehst sofort, wie viele du schon hast und wie viele noch fehlen. Viele andere Beiträge, etwa Videos, sind nach Art gebündelt.'],
      ['autor', 'Neu ist die Art „Honorierter Beitrag“ für deine normalen Artikel. Ob du eine Kolumne schreibst und wie oft, gibst du einmal in „Mein Monat“ oder im Profil an.'],
      ['autor', 'Bei deinen Artikeln erkennt die App den Tag „Kolumne“ und schlägt die Art vor. Mit „Passt“ ist der Artikel gespeichert.'],
      ['autor', 'Lieber wie bisher? Mit „Zur alten Ansicht“ oben in „Mein Monat“ wechselst du jederzeit hin und her.'],
      ['admin', 'Unter Einstellungen → Prämiensätze gibt es einen eigenen Satz für honorierte Beiträge. Bis du ihn änderst, gilt der bisherige Satz für Kolumnen.'],
      ['redigieren', 'Der Redigier-Zähler ist fertig und heißt nicht mehr „Test“.'],
    ],
  },
  {
    id: '2026-12-11a', datum: '2026-12-11', titel: 'Redigier-Zähler: „Redigiert bis“ und Nachträge von Hand', nur: 'redigier_zaehler',
    punkte: [
      ['redigieren', 'Beim Beitrag „Redigieren“ heißt das Datum jetzt „Redigiert bis“. Rechnest du z. B. am 6. alles bis zum 30. ab, zählen die Texte ab dem 1. schon für die nächste Abrechnung.'],
      ['redaktion', 'Die Redigier-Übersicht zeigt bei jeder Person, bis wann abgerechnet ist. Was danach gezählt wurde, bleibt offen – auch wenn die Abrechnung erst später eingereicht wurde.'],
      ['admin', 'Falsch gezählt? In der Redigier-Übersicht unter „Von Hand nachtragen“ Texte nachtragen oder abziehen – mit Grund. Jeder Nachtrag bleibt mit Name, Zeit und Grund sichtbar.'],
    ],
  },
  {
    id: '2026-12-04a', datum: '2026-12-04', titel: 'Redigier-Zähler: zählt seit der letzten Abrechnung', nur: 'redigier_zaehler',
    punkte: [
      ['redaktion', 'Je Person zählt die Redigier-Übersicht jetzt alles seit der letzten eingereichten Abrechnung mit Redigieren – nicht mehr nur den Monat. Wer am 3. für drei Monate abrechnet, steht danach wieder bei null.'],
      ['redaktion', 'Aufgeräumtes Design: klare Spalten, Datum der letzten Abrechnung bei jeder Person, Monatsauswahl direkt beim Verlauf.'],
      ['redigieren', 'Dein Zähler in „Mein Monat“ zählt jetzt auch seit deiner letzten Abrechnung mit Redigieren statt nur den Monat. Rechnest du mehrere Monate auf einmal ab, übernimmt „Als Beitrag übernehmen“ alles mit passendem Titel (z. B. „Redigieren September bis Dezember“). Nach dem Einreichen beginnt er wieder bei 0.'],
    ],
  },
  {
    id: '2026-12-03d', datum: '2026-12-03', titel: 'Kontoauszug einlesen',
    punkte: [
      ['buchhaltung', 'Unter Zahlung → Offen den Kontoauszug als CAMT.053-Datei aus dem Online-Banking wählen. Überweisungen mit der Nummer einer Prämienabrechnung im Verwendungszweck werden erkannt und lassen sich mit dem Buchungsdatum als bezahlt markieren.'],
    ],
  },
  {
    id: '2026-12-03c', datum: '2026-12-03', titel: 'Anmelden mit Passkey',
    punkte: [
      ['', 'Unter Mein Profil → „Passkeys“ einen Passkey anlegen. Danach meldest du dich mit Fingerabdruck, Gesicht oder der PIN deines Geräts an – ohne Passwort und ohne Code aus der Authenticator-App.'],
    ],
  },
  {
    id: '2026-12-03b', datum: '2026-12-03', titel: 'Besser mit Tastatur und Screenreader',
    punkte: [
      ['', 'Der Fokus ist beim Arbeiten mit der Tastatur deutlich sichtbar, „Zum Inhalt springen“ funktioniert und nach einem Seitenwechsel geht es direkt beim Inhalt weiter.'],
      ['', 'Der Browser-Tab zeigt den Namen der Seite. Wer am Gerät „Bewegung reduzieren“ eingestellt hat, sieht keine Animationen mehr.'],
    ],
  },
  {
    id: '2026-12-03a', datum: '2026-12-03', titel: 'Dunkelmodus',
    punkte: [
      ['', 'Die App wird dunkel, wenn dein Gerät auf dunkel eingestellt ist. Unter Mein Profil → „Darstellung“ kannst du auch fest „Hell“ oder „Dunkel“ wählen.'],
    ],
  },
  {
    id: '2026-11-26a', datum: '2026-11-26', titel: 'Hilfe und geführte Tour',
    punkte: [
      ['', 'Oben im Menü gibt es jetzt „Hilfe“: eine geführte Tour durch die App, kurze Anleitungen für deine Aufgaben und häufige Fragen.'],
      ['', 'Neue Konten bekommen die Tour nach dem ersten Einrichten automatisch.'],
      ['admin', 'Beim Anlegen, Einladen und Freischalten kannst du eine persönliche Nachricht in die E-Mail schreiben – und sie als Standard für alle neuen Konten merken.'],
    ],
  },
  {
    id: '2026-11-04b', datum: '2026-11-04', titel: 'Redigier-Zähler: mehr Wege zum automatischen Zählen', nur: 'redigier_zaehler',
    punkte: [
      ['redigieren', 'Mein Profil → „Automatisch zählen“: Lesezeichen „＋1 redigiert“ für jeden Browser (auch Safari und iPhone), die Chrome-Erweiterung oder ein persönlicher Schlüssel für Claude, Kurzbefehle und eigene Programme.'],
      ['redigieren', 'Kein Klick geht verloren: Der Zähler merkt sich jeden Klick sofort im Gerät und schickt ihn nach – auch wenn du die Seite gleich verlässt oder kein Netz hast.'],
    ],
  },
  {
    // nur, wo der Admin den Zähler eingeschaltet hat
    id: '2026-11-04a', datum: '2026-11-04', titel: 'Redigieren mitzählen', nur: 'redigier_zaehler',
    punkte: [
      ['redigieren', 'In „Mein Monat“: nach jedem redigierten Text auf „＋1 redigiert“ tippen – der Stapel wächst mit. Am Monatsende mit einem Klick als Leistung übernehmen.'],
      ['redigieren', 'Am Handy: Seite „Zähler“ mit großem Knopf; in der installierten App beim langen Drücken aufs Symbol „＋1 redigiert“.'],
      ['redaktion', 'Neue Seite „Redigieren live“: wie viele Texte diesen Monat schon redigiert wurden, je Person, mit Verlauf über 12 Monate – auch als kleines eigenes Fenster.'],
    ],
  },
  {
    id: '2026-10-30c', datum: '2026-10-30', titel: 'Schneller: Seitenwechsel, Start und Einladen',
    punkte: [
      ['', 'Seitenwechsel brauchen nur noch eine Runde zum Server statt zwei bis drei; die App startet schneller (alle Programmdateien auf einmal).'],
      ['admin', 'Einladen und Personen anlegen warten nicht mehr auf den Mailserver – das Ergebnis der E-Mail erscheint ein paar Sekunden später.'],
      ['admin', 'Kommandozentrale: Engpass-Analyse jeder Anfrage (wo die Zeit hängt), Browser-Messung (Netz, Server, Seitenwechsel) und ein erweiterter Leistungstest.'],
    ],
  },
  {
    id: '2026-10-30b', datum: '2026-10-30', titel: 'Handy-App mit Push-Mitteilungen',
    punkte: [
      ['', 'Die App lässt sich jetzt aufs Handy oder den Computer installieren – mit eigenem Symbol, ohne Browserleiste (Mein Profil → Handy-App).'],
      ['', 'Push-Mitteilungen: Rückfragen, Annahme, Zahlung und neue Abrechnungen sofort auf dem Gerät – dieselbe Auswahl wie bei den E-Mails.'],
    ],
  },
  {
    id: '2026-10-30a', datum: '2026-10-30', titel: 'Jahresübersicht als PDF',
    punkte: [
      ['autor', 'In „Meine Abrechnungen“: alle Abrechnungen eines Jahres mit Summen als PDF – z. B. für Steuer oder Beihilfe.'],
    ],
  },
  {
    id: '2026-10-29e', datum: '2026-10-29', titel: 'Nummer der Prämienabrechnung selbst festlegen',
    punkte: [
      ['autor', 'Schon vor der App Prämienabrechnungen geschrieben? Unter „Mein Profil → Nummerierung“ (oder „ändern“ neben der Nummer) die letzte Nummer eintragen – die App zählt von dort weiter.'],
    ],
  },
  {
    id: '2026-10-29d', datum: '2026-10-29', titel: 'Buchhaltung: Abrechnungen einzeln herunterladen',
    punkte: [
      ['buchhaltung', 'Bei jeder Abrechnung „⬇ PDF“ und „⬇ Word“ – einzeln herunterladen.'],
      ['buchhaltung', '„Einzeln in Ordner“ pro Woche oder für alle: jede Abrechnung als eigene Datei – direkt in einen Ordner (Chrome, Edge) oder als ZIP, geordnet nach Woche und Person, auf Wunsch mit den Nachweisen.'],
    ],
  },
  {
    id: '2026-10-29c', datum: '2026-10-29', titel: 'Redaktion: schneller von Abrechnung zu Abrechnung',
    punkte: [
      ['redaktion', 'Der Wechsel zwischen Abrechnungen geht jetzt ohne Neuladen: Liste und Filter bleiben stehen, die nächste Abrechnung ist schon vorgeladen.'],
    ],
  },
  {
    id: '2026-10-29b', datum: '2026-10-29', titel: 'campus a und campus a college auf einmal einreichen',
    punkte: [
      ['autor', 'Wer für beide schreibt: in „Mein Monat“ mit „Beide einreichen …“ beide Prämienabrechnungen mit einem Klick abschicken.'],
    ],
  },
  {
    id: '2026-10-29', datum: '2026-10-29', titel: 'Schneller erfassen, besser finden',
    punkte: [
      ['autor', '„Wie letzten Monat“ in Mein Monat: wiederkehrende Leistungen mit einem Klick übernehmen – nur noch Titel und Datum eintragen.'],
      ['autor', 'Bei eingereichten Abrechnungen steht, bis wann die Überweisung ungefähr kommt.'],
      [null, 'Suche über alles: oben auf 🔍 oder Strg + K (Mac: ⌘ + K).'],
      [null, '„Was ist neu?“ – genau diese Seite.'],
      ['admin', 'Kommandozentrale: Funktionstest spielt den ganzen Ablauf durch und nimmt danach alles zurück.'],
      ['admin', 'Benutzer → „Ansehen als“ und Daten → Sicherung „Zurückspielen …“.'],
    ],
  },
  {
    id: '2026-10-28', datum: '2026-10-28', titel: 'Rückfragen, Nachweise und mehr Sicherheit',
    punkte: [
      ['redaktion', 'Nachfragen statt zurückgeben: kleiner Chat mit der Autor:in (Taste F in der Prüfansicht).'],
      ['autor', 'Rückfragen der Redaktion direkt in „Meine Abrechnungen“ beantworten.'],
      ['autor', 'Beim Redigieren einen Nachweis anhängen (PDF, Word …).'],
      ['autor', 'Zahlungsavis als PDF, wenn die Prämie überwiesen ist.'],
      ['autor', 'Erinnerung per E-Mail kurz vor Monatsende, wenn noch etwas nicht eingereicht ist.'],
      [null, 'Passwort vergessen? Link per E-Mail auf der Anmeldeseite.'],
      [null, 'Freiwillige Zwei-Faktor-Anmeldung im Profil.'],
      ['redaktion', 'Umschalter campus a / campus a college, Tastenkürzel und Vorlagen für Rückgabegründe.'],
      ['admin', 'Wartungsmodus, Warn-Mail bei Problemen und die Kommandozentrale für den Server.'],
    ],
  },
];

const passt = (rolle, rollen) => !rolle || rollen.includes(rolle) || (rolle !== 'autor' && rollen.includes('admin'));

/** Einträge mit den Punkten, die für dieses Konto gelten */
export function neuigkeitenFuer(nutzer) {
  return NEUIGKEITEN.filter((e) => !e.nur || nutzer[e.nur]).map((e) => ({ ...e, punkte: e.punkte.filter(([r]) => passt(r, nutzer.rollen)).map(([, t]) => t) }))
    .filter((e) => e.punkte.length);
}

/** Noch nicht gesehene Einträge (neue Konten sehen nur, was nach ihrer Anmeldung neu ist) */
export function ungesehen(nutzer) {
  const seit = nutzer.neuigkeiten_gesehen ?? String(nutzer.erstellt_am ?? '').slice(0, 10);
  return neuigkeitenFuer(nutzer).filter((e) => e.id > seit);
}

export const NEUESTE = NEUIGKEITEN[0].id;
