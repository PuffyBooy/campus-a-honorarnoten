<?php
// Passwörter (bcrypt über password_hash) und Sitzungen (Cookie, in der Datenbank nur als Hash gespeichert)
declare(strict_types=1);

const SITZUNG_TAGE = 14;
// Hash eines Zufallspassworts: auch bei unbekannter E-Mail wird gleich lange gerechnet
const BLIND_HASH = '$2y$11$JETGkf.YVVpnTJTBCmUEdO/Hbt55VXYnpvHijO7HnRFldax6oNVli';

function passwort_hash(string $passwort): string
{
    return password_hash($passwort, PASSWORD_BCRYPT, ['cost' => 11]);
}

function passwort_passt(?string $gespeichert, string $passwort): bool
{
    return password_verify($passwort, $gespeichert ?: BLIND_HASH) && (bool) $gespeichert;
}

/** Gut lesbares Startpasswort ohne verwechselbare Zeichen (0/O, 1/l/I) */
function startpasswort(int $laenge = 10): string
{
    $zeichen = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $p = '';
    for ($i = 0; $i < $laenge; $i++) $p .= $zeichen[random_int(0, strlen($zeichen) - 1)];
    return $p;
}

function token_hash(string $token): string
{
    return hash('sha256', $token);
}

function zeit_iso(int $sekunden): string
{
    return (new DateTimeImmutable('@' . $sekunden))->format('Y-m-d\TH:i:s.000\Z');
}

function sitzung_erstellen(PDO $db, string $nutzerId): string
{
    $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    q($db, 'insert into sitzungen (token_hash, nutzer_id, erstellt_am, laeuft_ab) values (?, ?, ?, ?)',
        [token_hash($token), $nutzerId, jetzt(), zeit_iso(time() + SITZUNG_TAGE * 86400)]);
    return $token;
}

/**
 * Alles, was jede Anfrage braucht, in EINER Abfrage: Sitzung, Konto, „Ansehen als“, Wartungsmodus und den Schalter
 * für den Redigier-Zähler. Bei der Datenbank auf einem anderen Rechner (World4You) spart das pro Anfrage
 * mehrere Runden übers Netz. Liefert ['nutzer_id', 'zeile' (Konto), 'ansicht_als', 'wartung', 'redigier_zaehler'].
 * Eine abgelaufene Sitzung wird gelöscht, sonst höchstens einmal pro Stunde verlängert.
 */
function anfrage_kontext(PDO $db, ?string $token): array
{
    $h = $token && strlen($token) <= 100 ? token_hash($token) : '';
    $z = zeile($db, "select s.laeuft_ab sitzung_laeuft_ab, s.ansicht_als sitzung_ansicht_als, n.*,
            (select wert from einstellungen where schluessel = 'wartung') einstellung_wartung,
            (select wert from einstellungen where schluessel = 'redigier_zaehler') einstellung_redigier_zaehler
        from (select 1 eins) e left join sitzungen s on s.token_hash = ? left join nutzer n on n.id = s.nutzer_id", [$h]);
    $k = [
        'nutzer_id' => null, 'zeile' => null, 'ansicht_als' => null,
        'wartung' => wartung_aus_wert($z['einstellung_wartung'] ?? null),
        'redigier_zaehler' => json_decode((string) ($z['einstellung_redigier_zaehler'] ?? ''), true) === true,
    ];
    if (!$h || empty($z['id'])) return $k;
    $ablauf = strtotime($z['sitzung_laeuft_ab']);
    if ($ablauf < time()) {
        q($db, 'delete from sitzungen where token_hash = ?', [$h]);
        return $k;
    }
    $neu = time() + SITZUNG_TAGE * 86400;
    if ($neu - $ablauf > 3600) q($db, 'update sitzungen set laeuft_ab = ? where token_hash = ?', [zeit_iso($neu), $h]);
    $ansicht = $z['sitzung_ansicht_als'] ?: null;
    unset($z['sitzung_laeuft_ab'], $z['sitzung_ansicht_als'], $z['einstellung_wartung'], $z['einstellung_redigier_zaehler']);
    return ['nutzer_id' => $z['id'], 'zeile' => $z, 'ansicht_als' => $ansicht] + $k;
}

/** Persönlicher Schlüssel (z. B. für die Chrome-Erweiterung): liefert die Konto-ID oder null */
function schluessel_pruefen(PDO $db, string $schluessel): ?string
{
    if (strlen($schluessel) < 20 || strlen($schluessel) > 100) return null;
    $z = zeile($db, 'select id, nutzer_id, zuletzt_am from api_schluessel where hash = ?', [token_hash($schluessel)]);
    if (!$z) return null;
    if (!$z['zuletzt_am'] || $z['zuletzt_am'] < zeit_iso(time() - 300)) q($db, 'update api_schluessel set zuletzt_am = ? where id = ?', [jetzt(), $z['id']]);
    return $z['nutzer_id'];
}

function sitzung_beenden(PDO $db, ?string $token): void
{
    if ($token) q($db, 'delete from sitzungen where token_hash = ?', [token_hash($token)]);
}

function alle_sitzungen_beenden(PDO $db, string $nutzerId, ?string $ausserToken = null): void
{
    if ($ausserToken) {
        q($db, 'delete from sitzungen where nutzer_id = ? and token_hash <> ?', [$nutzerId, token_hash($ausserToken)]);
    } else {
        q($db, 'delete from sitzungen where nutzer_id = ?', [$nutzerId]);
    }
}

/** Aufräumen: abgelaufene Sitzungen und alte Zählungen von Versuchen */
function aufraeumen(PDO $db): void
{
    q($db, 'delete from sitzungen where laeuft_ab < ?', [jetzt()]);
    q($db, 'delete from versuche where zeit < ?', [time() - 3 * 3600]);
    q($db, 'delete from passkey_herausforderungen where laeuft_ab < ?', [time()]);
    protokoll_aufraeumen($db);
    nachweise_aufraeumen($db);
    messwerte_aufraeumen($db);
    push_aufraeumen($db);
    anfrage_log_aufraeumen($db);
    alte_abrechnungen_loeschen($db);
}

/** Nur nachsehen, ob noch Versuche frei sind (ohne zu zählen) */
function versuch_frei(PDO $db, string $schluessel, int $max, int $fensterSekunden): bool
{
    return (int) wert($db, 'select count(*) from versuche where schluessel = ? and zeit >= ?', [$schluessel, time() - $fensterSekunden]) < $max;
}

function versuch_zaehlen(PDO $db, string $schluessel): void
{
    q($db, 'insert into versuche (schluessel, zeit) values (?, ?)', [$schluessel, time()]);
}

/** Begrenzung von Versuchen: true, wenn noch erlaubt (und zählt den Versuch) */
function versuch_erlaubt(PDO $db, string $schluessel, int $max, int $fensterSekunden): bool
{
    $seit = time() - $fensterSekunden;
    $anzahl = (int) wert($db, 'select count(*) from versuche where schluessel = ? and zeit >= ?', [$schluessel, $seit]);
    if ($anzahl >= $max) return false;
    q($db, 'insert into versuche (schluessel, zeit) values (?, ?)', [$schluessel, time()]);
    return true;
}
