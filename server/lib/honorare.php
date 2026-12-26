<?php
// Geschäftslogik des Servers: alle Regeln und Rechte werden hier geprüft – im Browser lässt sich nichts umgehen.
// Die API-Funktionen der Klasse Honorare stehen nach Bereichen in lib/honorare/*.php (je ein Trait),
// dort auch die Helfer für Konten (nutzer.php) und Prämienabrechnungen (noten.php).
declare(strict_types=1);

const STANDARD_EMPFAENGER = [
    'name' => 'campus a Medien GmbH',
    'strasse' => 'Stiftgasse 6/1/2',
    'plz_ort' => '1070 Wien',
    'uid' => 'ATU81242718',
];
const STANDARD_HOSTER = 'World4You Internet Services GmbH, Wolfgang-Pauli-Straße 2, BT3, 4020 Linz, Österreich';
// Wer die App betreibt (Impressum, Datenschutz, Hinweis „nicht bei campus a angestellt“) – wie public/js/lib/rechtliches.js
const BETREIBER_STANDARD = [
    'name' => '', 'anschrift' => '', 'email' => '', 'telefon' => '', 'extern' => true, 'hoster' => STANDARD_HOSTER,
    'zusatz_impressum' => '', 'zusatz_datenschutz' => '', 'stand' => '',
];
const PDF_MAX = 6 * 1024 * 1024; // größere PDFs bitte herunterladen statt mailen
const ARTIKEL_DOPPELT = 'Dieser Artikel ist schon als Leistung gespeichert oder abgerechnet.';
const ZUSTIMMUNG_FEHLT = 'Bitte bestätige, dass du die Datenschutzerklärung und den Hinweis zum Betreiber gelesen hast.';

/** Kontext einer Anfrage */
final class Ctx
{
    public ?string $neueSitzung = null;
    public bool $sitzungLoeschen = false;
    public bool $erlaubtMitStartpasswort = false;
    /** Admin, der die App gerade als $nutzer ansieht (nur lesen), sonst null */
    public ?array $ansichtVon = null;
    /** Wartungsmodus und Schalter, schon beim Prüfen der Anmeldung mitgelesen (null = bei Bedarf selbst laden) */
    public ?array $wartung = null;
    public ?bool $redigierZaehler = null;
    /** @var callable|null Ersatz für den Abruf von campus-a-college.at (Tests) */
    public $holen = null;

    public function __construct(public PDO $db, public ?array $nutzer = null, public ?string $token = null)
    {
    }
}

require_once __DIR__ . '/honorare/nutzer.php';
require_once __DIR__ . '/honorare/noten.php';
require_once __DIR__ . '/honorare/zahlung.php';
require_once __DIR__ . '/honorare/server.php';
require_once __DIR__ . '/honorare/redigieren.php';
require_once __DIR__ . '/honorare/sitzung.php';
require_once __DIR__ . '/honorare/konto.php';
require_once __DIR__ . '/honorare/leistungen.php';
require_once __DIR__ . '/honorare/redaktion.php';
require_once __DIR__ . '/honorare/admin.php';

// ================================================================== API-Funktionen
// Jede Funktion bekommt den Kontext und die Argumente aus dem Browser.

final class Honorare
{
    /** Alle Funktionen, die der Browser aufrufen darf */
    public const FUNKTIONEN = [
        'aktuellerNutzer', 'anmelden', 'abmelden', 'zugangAnfragen', 'erstesPasswortSetzen', 'passwortAendern',
        'profilSpeichern', 'einstellungen', 'meineLeistungen', 'leistungSpeichern', 'leistungLoeschen', 'nachweisHochladen', 'nachweisLoeschen', 'nachweisLaden', 'meineArtikel',
        'naechsteNummer', 'nummerFestlegen', 'redigiertZaehlen', 'redigiertRueckgaengig', 'redigierStand', 'redigiertMelden', 'redigierUebersicht', 'redigierNachtragen',
        'redigierSchluessel', 'redigierSchluesselErstellen', 'redigierSchluesselWiderrufen', 'begruessungSpeichern', 'tutorialGesehen', 'monatEinstellen', 'mailStatus', 'ping', 'anfrageAnalyse', 'pushSchluessel', 'pushAbonnieren', 'pushAbmelden', 'pushAbholen', 'pushTest', 'notenDiesenMonat', 'abrechnungAbschicken', 'meineNoten', 'leistungenZurueckholen', 'abrechnungZurueckziehen',
        'alleNoten', 'redaktionListe', 'pruefInfo', 'ausgezahltImJahr', 'note', 'annehmen', 'ablehnen', 'betragKorrigieren', 'positionPruefen', 'kommentieren', 'kommentare', 'verlaufVon',
        'nachrichten', 'nachfragen', 'rueckfrageBeantworten', 'rueckfrageErledigt', 'navZaehler', 'ablaufZeiten', 'neuigkeitenGesehen', 'serverStatus', 'leistungstest', 'serverAktion', 'funktionstest', 'sicherungZurueckspielen', 'ansichtStarten', 'ansichtBeenden',
        'offeneZahlungen', 'zahlungsavis', 'zahlungskonto', 'zahlungskontoSpeichern', 'pdfMailen', 'bezahlteNoten', 'bezahlteNotenSeit', 'alsBezahltMarkieren', 'alleAlsBezahltMarkieren', 'kontoauszugAbgleichen',
        'anfragen', 'offeneAnfragenAnzahl', 'anfrageFreischalten', 'anfrageAblehnen', 'nutzerAnlegen', 'nutzerListe',
        'rollenSetzen', 'nutzerAktivSetzen', 'passwortZuruecksetzen', 'emailAendern', 'nutzerLoeschen', 'noteLoeschen',
        'loeschprotokoll', 'einstellungenSpeichern', 'statistik', 'exportieren',
        'mailEinstellungen', 'mailEinstellungenSpeichern', 'testMail', 'wartung', 'wartungSetzen', 'zweiFaktorStarten', 'zweiFaktorEinschalten', 'zweiFaktorAusschalten', 'zweiFaktorZuruecksetzen',
        'passkeyAnmeldenStarten', 'passkeyAnmelden', 'passkeys', 'passkeyRegistrierenStarten', 'passkeyRegistrieren', 'passkeyLoeschen', 'passwortVergessen', 'passwortNeuSetzen', 'linkAnmelden', 'einladungPruefen', 'mitLinkRegistrieren',
        'registrierungslinkErstellen', 'registrierungslinks', 'registrierungslinkWiderrufen',
        'dashboard', 'protokoll', 'sicherungen', 'jetztSichern', 'sicherungHerunterladen', 'rechtliches', 'hinweisBestaetigen', 'benachrichtigungenSpeichern',
    ];

    /** „Als Person ansehen“: nur diese Funktionen (lesen) – alles andere ist gesperrt (lib/ansicht.js) */
    public const NUR_ANSEHEN = ['redigierStand', 'redigierUebersicht', 'aktuellerNutzer', 'abmelden', 'ansichtBeenden', 'einstellungen', 'rechtliches', 'navZaehler', 'ablaufZeiten',
        'meineLeistungen', 'meineArtikel', 'naechsteNummer', 'notenDiesenMonat', 'meineNoten', 'note', 'nachrichten', 'nachweisLaden',
        'zahlungsavis', 'alleNoten', 'redaktionListe', 'pruefInfo', 'ausgezahltImJahr', 'kommentare', 'verlaufVon',
        'offeneZahlungen', 'bezahlteNoten', 'bezahlteNotenSeit', 'zahlungskonto'];

    /** ohne Anmeldung erlaubt (Impressum und Datenschutz müssen für alle lesbar sein) */
    /** Diese Funktionen gehen auch mit persönlichem Schlüssel statt Anmeldung (Chrome-Erweiterung) */
    public const MIT_SCHLUESSEL = ['redigiertMelden', 'redigierStand'];

    public const OEFFENTLICH = ['aktuellerNutzer', 'anmelden', 'abmelden', 'zugangAnfragen', 'rechtliches', 'passkeyAnmeldenStarten', 'passkeyAnmelden',
        'linkAnmelden', 'einladungPruefen', 'mitLinkRegistrieren', 'passwortVergessen', 'passwortNeuSetzen'];

    use HonorareSitzung;
    use HonorareKonto;
    use HonorareLeistungen;
    use HonorareRedaktion;
    use HonorareRedigieren;
    use HonorareZahlung;
    use HonorareAdmin;
    use HonorareServer;

    public function __construct(private Ctx $ctx)
    {
    }

    /** Eintrag ins Protokoll, mit der angemeldeten Person */
    private function log(string $stufe, string $bereich, string $text, ?array $wer = null): void
    {
        protokoll($this->db(), $stufe, $bereich, $text, $wer ?? $this->ctx->nutzer);
    }

    private function db(): PDO
    {
        return $this->ctx->db;
    }
}
