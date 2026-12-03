<?php
// Schnittstelle für die App: POST api/<Funktion> mit {"args": [...]}, Antwort {"daten": ...} oder {"fehler": "..."}.
// Auf World4You leitet die .htaccess im Hauptordner api/<Funktion> hierher weiter.
declare(strict_types=1);

$beginn = hrtime(true); // ab hier zählt die Anfrage (auch das Laden des Programms)
require_once __DIR__ . '/lib/app.php';
Messung::start($beginn);
// keine Kompression für die Schnittstelle: sonst hält der Server die Antwort zurück, bis auch die
// Hintergrundarbeit (Mails, Sicherung …) fertig ist – die Antworten sind ohnehin klein
@ini_set('zlib.output_compression', '0');
if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
Messung::phase('start');

const COOKIE = 'hn_sitzung';
const MAX_BODY = 100 * 1024;
const MAX_BODY_PDF = 9 * 1024 * 1024; // pdfMailen: PDF als base64 (bis 6 MB)
const MAX_BODY_NACHWEIS = 7 * 1024 * 1024 + 100 * 1024; // nachweisHochladen: bis 5 MB als base64
const MAX_BODY_KONTOAUSZUG = 9 * 1024 * 1024; // kontoauszugAbgleichen: CAMT-Datei bis 8 MB (als JSON-Text)

const SICHERHEITS_HEADER = [
    'Content-Security-Policy' => "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options' => 'nosniff',
    'X-Frame-Options' => 'DENY',
    'Referrer-Policy' => 'no-referrer',
    'Cache-Control' => 'no-store',
];

function https(): bool
{
    return (($_SERVER['HTTPS'] ?? '') !== '' && ($_SERVER['HTTPS'] ?? '') !== 'off')
        || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https'
        || (int) ($_SERVER['SERVER_PORT'] ?? 0) === 443;
}

function cookie_setzen(?string $wert): void
{
    setcookie(COOKIE, $wert ?? '', [
        'expires' => $wert ? time() + SITZUNG_TAGE * 86400 : 1,
        'path' => '/',
        'secure' => https(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

/** Antwort schicken und die Verbindung schließen, damit Mails danach verschickt werden können */
function antworten(int $status, array $daten): void
{
    $text = json_text($daten);
    http_response_code($status);
    foreach (SICHERHEITS_HEADER as $k => $v) header("$k: $v");
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($text));
    header('Connection: close');
    // Zeiten für den Browser (Entwicklertools → Netzwerk → Timing) und die Messung in der Kommandozentrale
    $st = [];
    foreach (['start' => 'Start', 'datenbank' => 'Datenbank', 'sitzung' => 'Anmeldung', 'funktion' => 'Funktion'] as $k => $titel) {
        if (isset(Messung::$phasen[$k])) $st[] = sprintf('%s;dur=%.1f;desc="%s"', $k, Messung::$phasen[$k], $titel);
    }
    $st[] = sprintf('sql;dur=%.1f;desc="%d SQL-Abfragen"', Messung::$sqlMs, Messung::$sql);
    $st[] = sprintf('gesamt;dur=%.1f', Messung::seitBeginn());
    header('Server-Timing: ' . implode(', ', $st));
    echo $text;
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    } else {
        while (ob_get_level() > 0) ob_end_flush();
        flush();
    }
    Messung::$antwortMs = Messung::seitBeginn();
}

/**
 * Schutz gegen gefälschte Anfragen von fremden Webseiten (CSRF): eigener Header (erzwingt bei fremden
 * Seiten eine CORS-Vorabprüfung, die wir nie erlauben) und – falls vorhanden – Origin muss passen.
 */
function herkunft_ok(): bool
{
    if (($_SERVER['HTTP_X_HONORARE'] ?? '') !== '1') return false;
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin === '') return true;
    $host = parse_url($origin, PHP_URL_HOST);
    $port = parse_url($origin, PHP_URL_PORT);
    return $host && strcasecmp($host . ($port ? ":$port" : ''), $_SERVER['HTTP_HOST'] ?? '') === 0;
}

function api(): array
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') return [405, ['fehler' => 'Nur POST erlaubt.']];
    $name = (string) ($_GET['f'] ?? '');
    // Chrome-Erweiterung „Redigieren mitzählen“: meldet sich mit einem persönlichen Schlüssel statt mit dem Cookie
    // (kommt von einer fremden Herkunft, braucht aber keinen Cookie – kein CSRF möglich)
    $schluessel = (string) ($_SERVER['HTTP_X_HONORARE_SCHLUESSEL'] ?? '');
    $mitSchluessel = $schluessel !== '' && in_array($name, Honorare::MIT_SCHLUESSEL, true);
    if (!($mitSchluessel ? ($_SERVER['HTTP_X_HONORARE'] ?? '') === '1' : herkunft_ok())) return [403, ['fehler' => 'Anfrage abgelehnt.']];
    if (!in_array($name, Honorare::FUNKTIONEN, true)) return [404, ['fehler' => 'Unbekannte Funktion.']];

    $max = match ($name) { 'pdfMailen' => MAX_BODY_PDF, 'nachweisHochladen' => MAX_BODY_NACHWEIS, 'kontoauszugAbgleichen' => MAX_BODY_KONTOAUSZUG, default => MAX_BODY };
    $roh = file_get_contents('php://input', false, null, 0, $max + 1);
    if (strlen((string) $roh) > $max) return [413, ['fehler' => match ($name) {
        'pdfMailen' => 'Das PDF ist zu groß zum Verschicken. Bitte herunterladen.',
        'nachweisHochladen' => 'Die Datei ist zu groß (höchstens 5 MB).',
        'kontoauszugAbgleichen' => 'Der Kontoauszug ist zu groß (höchstens 8 MB). Bitte einen kürzeren Zeitraum exportieren.',
        default => 'Anfrage zu groß.',
    }]];
    $body = $roh === '' || $roh === false ? [] : json_decode($roh, true);
    if (!is_array($body)) return [400, ['fehler' => 'Ungültige Anfrage.']];
    $args = is_array($body['args'] ?? null) ? array_values($body['args']) : [];

    Messung::phase('start'); // Anfrage lesen zählt noch zum Start
    try {
        $db = datenbank();
        Messung::phase('datenbank');
    } catch (Throwable $e) {
        error_log('Anerkennungsprämien: Datenbank: ' . $e->getMessage());
        Fehlerberichte::fehler($e, ['bereich' => 'datenbank']);
        // noch nicht eingerichtet (z. B. World4You: kein SQLite und noch keine MySQL-Zugangsdaten)
        if (!is_array(konfiguration()['datenbank']) && !extension_loaded('pdo_sqlite')) {
            return [503, ['fehler' => 'Die App ist noch nicht eingerichtet. Bitte zuerst ' . aktuelle_adresse() . 'einrichten.php öffnen.']];
        }
        return [503, ['fehler' => 'Keine Verbindung zur Datenbank. Bitte die Zugangsdaten prüfen (' . aktuelle_adresse() . 'einrichten.php).']];
    }
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'unbekannt');
    if ($mitSchluessel) {
        if (!versuch_erlaubt($db, "schluessel:$ip", 600, 900)) return [429, ['fehler' => 'Zu viele Anfragen. Bitte später erneut versuchen.']];
        $token = null;
        $nutzerId = schluessel_pruefen($db, $schluessel);
        if (!$nutzerId) return [401, ['fehler' => 'Der Schlüssel ist ungültig oder wurde zurückgezogen. Bitte im Profil einen neuen erstellen.']];
        $kontext = anfrage_kontext($db, null); // Wartungsmodus und Schalter
        $nutzer = nutzer_laden($db, $nutzerId);
    } else {
        // Sitzung, Konto, Wartungsmodus, „Ansehen als“ … in einer Abfrage
        $token = isset($_COOKIE[COOKIE]) && is_string($_COOKIE[COOKIE]) ? $_COOKIE[COOKIE] : null;
        $kontext = anfrage_kontext($db, $token);
        $nutzerId = $kontext['nutzer_id'];
        $nutzer = nutzer_aus_zeile($kontext['zeile']);
    }
    if ($nutzer && !$nutzer['aktiv']) $nutzer = null;
    if (!$nutzer && !in_array($name, Honorare::OEFFENTLICH, true)) return [401, ['fehler' => 'Bitte melde dich an.', 'abgemeldet' => true]];
    // Wartungsmodus: nur Admins arbeiten weiter, alle anderen sehen den Hinweis
    $wartung = $kontext['wartung'];
    if ($wartung['an'] && !ist_admin($nutzer) && !in_array($name, WARTUNG_ERLAUBT, true)) {
        return [503, ['fehler' => $wartung['text'], 'wartung' => $wartung['text']]];
    }

    // Admin sieht die App gerade als jemand anderes: nur lesen
    $ansichtVon = null;
    if (ist_admin($nutzer) && $token) {
        $als = $kontext['ansicht_als'];
        $ziel = $als ? nutzer_laden($db, (string) $als) : null;
        if ($ziel && $ziel['aktiv'] && !ist_admin($ziel)) {
            $ansichtVon = $nutzer;
            $nutzer = $ziel;
        } elseif ($als) {
            q($db, 'update sitzungen set ansicht_als = null where token_hash = ?', [token_hash($token)]);
        }
    }
    if ($ansichtVon && !in_array($name, Honorare::NUR_ANSEHEN, true)) {
        return [403, ['fehler' => 'Du siehst die App gerade als ' . anzeigename($nutzer) . ' – ändern geht dabei nicht. Oben auf „Zurück zu meinem Konto“.']];
    }
    // Begrenzung von Versuchen (gegen Erraten von Passwörtern und Massenanfragen)
    if ($name === 'anmelden') {
        $email = strtolower(tr($args[0] ?? ''));
        // pro Adresse wird vorab gezählt (auch parallele Anfragen kommen nicht über die Grenze) und nach
        // erfolgreicher Anmeldung zurückgesetzt; pro IP zählen nur Fehlversuche (unten) – sonst sperren sich
        // viele Leute hinter einer IP gegenseitig aus
        if (!versuch_frei($db, "login-ip:$ip", 30, 900) || !versuch_erlaubt($db, "login:$email", 10, 900)) {
            protokoll($db, 'warnung', 'anmeldung', 'Zu viele Anmeldeversuche, vorübergehend gesperrt: ' . kuerze($email, 200));
            return [429, ['fehler' => 'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.']];
        }
    }
    // Passkeys: Herausforderungen sind billig, aber nicht beliebig viele (die Prüfung selbst ist kryptografisch)
    if (in_array($name, ['passkeyAnmeldenStarten', 'passkeyAnmelden'], true) && !versuch_erlaubt($db, "passkey:$ip", 60, 900)) {
        return [429, ['fehler' => 'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.']];
    }
    // Links: gegen Durchprobieren von Tokens
    if (in_array($name, ['linkAnmelden', 'einladungPruefen', 'mitLinkRegistrieren'], true) && !versuch_erlaubt($db, "link:$ip", 30, 900)) {
        protokoll($db, 'warnung', 'anmeldung', 'Zu viele Versuche mit Links (Anmelde- oder Registrierungslink), vorübergehend gesperrt');
        return [429, ['fehler' => 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.']];
    }
    if ($name === 'passwortVergessen' && (!versuch_erlaubt($db, "vergessen:$ip", 10, 3600)
        || !versuch_erlaubt($db, 'vergessen:' . strtolower(tr($args[0] ?? '')), 3, 3600))) {
        return [429, ['fehler' => 'Zu viele Anfragen. Bitte in einer Stunde erneut versuchen.']];
    }
    if ($name === 'passwortNeuSetzen' && !versuch_erlaubt($db, "link:$ip", 30, 900)) {
        return [429, ['fehler' => 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.']];
    }
    if ($name === 'zugangAnfragen' && !versuch_erlaubt($db, "anfrage:$ip", 5, 3600)) {
        return [429, ['fehler' => 'Zu viele Anfragen. Bitte später erneut versuchen.']];
    }
    if (in_array($name, ['passwortAendern', 'erstesPasswortSetzen'], true) && !versuch_erlaubt($db, 'passwort:' . ($nutzer['id'] ?? $ip), 10, 900)) {
        return [429, ['fehler' => 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.']];
    }
    if ($name === 'pdfMailen' && !versuch_erlaubt($db, 'pdfmail:' . ($nutzer['id'] ?? $ip), 20, 900)) {
        return [429, ['fehler' => 'Zu viele E-Mails. Bitte in 15 Minuten erneut versuchen.']];
    }
    if ($name === 'leistungstest' && !versuch_erlaubt($db, 'leistungstest:' . ($nutzer['id'] ?? $ip), 10, 900)) {
        return [429, ['fehler' => 'Bitte höchstens 10 Leistungstests in 15 Minuten.']];
    }
    if ($name === 'testMail' && !versuch_erlaubt($db, 'testmail:' . ($nutzer['id'] ?? $ip), 10, 900)) {
        return [429, ['fehler' => 'Zu viele Test-E-Mails. Bitte in 15 Minuten erneut versuchen.']];
    }

    Messung::phase('sitzung');
    $ctx = new Ctx($db, $nutzer, $nutzerId ? $token : null);
    $ctx->ansichtVon = $ansichtVon;
    $ctx->wartung = $wartung;
    $ctx->redigierZaehler = $kontext['redigier_zaehler'];
    // Beim Aufruf genau so viele Argumente übergeben, wie die Funktion annimmt
    $methode = new ReflectionMethod(Honorare::class, $name);
    try {
        $daten = $methode->invokeArgs(new Honorare($ctx), array_slice($args, 0, $methode->getNumberOfParameters()));
    } catch (Fehler $e) {
        if ($name === 'anmelden' && $e->status === 401) versuch_zaehlen($db, "login-ip:$ip"); // falsches Passwort oder Code
        throw $e;
    }
    // angemeldet: die Fehlversuche dieser Adresse sind erledigt
    Messung::phase('funktion');
    if ($name === 'anmelden' && $ctx->neueSitzung) q($db, 'delete from versuche where schluessel = ?', ['login:' . strtolower(tr($args[0] ?? ''))]);
    if ($ctx->neueSitzung) cookie_setzen($ctx->neueSitzung);
    if ($ctx->sitzungLoeschen) cookie_setzen(null);
    return [200, ['daten' => $daten]];
}

ignore_user_abort(true);
set_time_limit(120);

// Fehlerberichte aus dem Browser: bereinigt an Sentry weiterleiten (siehe lib/fehlerberichte.php)
if (($_GET['f'] ?? '') === 'fehlerbericht') {
    $erlaubt = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && herkunft_ok();
    [$status, $umschlag] = $erlaubt
        ? Fehlerberichte::browserBericht((string) file_get_contents('php://input', false, null, 0, 256 * 1024 + 1))
        : [403, null];
    antworten($status, $status === 200 ? ['daten' => true] : ['fehler' => 'Abgelehnt.']);
    try {
        // höchstens 300 Berichte je IP in 15 Minuten (schont das Kontingent bei Sentry)
        if ($umschlag && versuch_erlaubt(datenbank(), 'fehlerbericht:' . ($_SERVER['REMOTE_ADDR'] ?? ''), 300, 900)) {
            Fehlerberichte::browserSenden($umschlag);
        }
    } catch (Throwable $e) {
        error_log('Prämienabrechnungen: Fehlerbericht weiterleiten: ' . $e->getMessage());
    }
    exit;
}

Fehlerberichte::start('POST /api/' . preg_replace('/[^A-Za-z]/', '', (string) ($_GET['f'] ?? '')));
try {
    [$status, $daten] = api();
} catch (Fehler $e) {
    [$status, $daten] = [$e->status, ['fehler' => $e->getMessage()]];
} catch (Throwable $e) {
    error_log('Prämienabrechnungen: ' . $e);
    Fehlerberichte::fehler($e);
    [$status, $daten] = [500, ['fehler' => 'Interner Fehler. Bitte später erneut versuchen.']];
    try {
        protokoll(datenbank(), 'fehler', 'system', 'Interner Fehler bei ' . kuerze((string) ($_GET['f'] ?? '?'), 50) . ': '
            . $e->getMessage() . ' (' . basename($e->getFile()) . ':' . $e->getLine() . ')');
    } catch (Throwable) {
    }
}
antworten($status, $daten);
$sqlVorHintergrund = [Messung::$sql, Messung::$sqlMs];
try {
    hintergrundarbeit(datenbank());
} catch (Throwable $e) {
    error_log('Prämienabrechnungen: ' . $e->getMessage());
}
try {
    // Messwerte für die Kommandozentrale: je Stunde (Anfragen, Antwortzeit, Fehler) und jede Anfrage mit ihren Phasen
    $db = datenbank();
    messwert_speichern($db, $status, Messung::$antwortMs ?? Messung::seitBeginn());
    anfrage_log_speichern($db, (string) ($_GET['f'] ?? ''), $status, $sqlVorHintergrund);
} catch (Throwable) {
}
// Zeitmessung für Sentry abschließen; verschickt wird ganz am Ende (Fehlerberichte::amEnde)
Fehlerberichte::abschliessen($status);
