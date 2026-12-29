<?php
// Konten: Nutzer:innen laden, Rechte prüfen, Einstellungen, Links, Zwei-Faktor, Konten anlegen. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

function profil_link_fehler(string $m): string
{
    return 'Bitte den Link zu deinem Profil auf ' . MEDIEN[$m]['seite'] . ' einfügen, z. B. ' . MEDIEN[$m]['basis'] . '/profil/…';
}

function anzeigename(array $n): string
{
    return trim($n['vorname'] . ' ' . $n['nachname']) ?: $n['email'];
}

function nutzer_aus_zeile(?array $z): ?array
{
    if (!$z) return null;
    return [
        'id' => $z['id'],
        'email' => $z['email'],
        'vorname' => $z['vorname'],
        'nachname' => $z['nachname'],
        'rollen' => json_decode($z['rollen'], true) ?: [],
        'aktiv' => (bool) $z['aktiv'],
        'muss_passwort_aendern' => (bool) $z['muss_passwort_aendern'],
        'profil' => [
            'strasse' => $z['strasse'], 'plz_ort' => $z['plz_ort'], 'kontoinhaber' => $z['kontoinhaber'], 'iban' => $z['iban'], 'bic' => $z['bic'],
            'campus_profil' => $z['campus_profil'] ?? '', 'campus_a_profil' => $z['campus_a_profil'] ?? '',
        ],
        'erstellt_am' => $z['erstellt_am'],
        'letzter_login' => $z['letzter_login'],
        'hinweis_bestaetigt_am' => $z['hinweis_bestaetigt_am'] ?? null,
        'zwei_faktor' => !empty($z['zwei_faktor']),
        'neuigkeiten_gesehen' => $z['neuigkeiten_gesehen'] ?? null,
        'tutorial_gesehen' => $z['tutorial_gesehen'] ?? null,
        // Redakteur:innen haben honorierte Beiträge, manche schreiben nur eine Kolumne; null = noch nicht gefragt
        'redakteur' => isset($z['ist_redakteur']) ? (bool) $z['ist_redakteur'] : null,
        // eigene Kolumne: hat = null, solange nicht gefragt wurde; takt „woche“ = eine pro Woche, sonst anzahl pro Monat
        'kolumne' => [
            'hat' => isset($z['hat_kolumne']) ? (bool) $z['hat_kolumne'] : null, 'name' => $z['kolumne_name'] ?? '',
            'takt' => $z['kolumne_takt'] ?? 'monat', 'anzahl' => (int) ($z['kolumne_anzahl'] ?? 4),
        ],
        'ansicht' => $z['ansicht'] ?? 'spalten',
        'nummer_basis' => $z['nummer_basis'] ?? null,
        'benachrichtigungen' => (object) (json_decode($z['benachrichtigungen'] ?? '{}', true) ?: []),
    ];
}

/** „Mein Monat“: drei Spalten oder die frühere Liste */
const ANSICHTEN = ['spalten', 'klassisch'];

/** Angaben zur eigenen Kolumne prüfen: ['hat' => bool, 'name', 'takt' => 'monat'|'woche', 'anzahl' => 1–31] */
function kolumne_pruefen(mixed $k): array
{
    pruefe(is_array($k) && is_bool($k['hat'] ?? null), 'Bitte angeben, ob du eine Kolumne schreibst.');
    if (!$k['hat']) return ['hat' => false, 'name' => '', 'takt' => 'monat', 'anzahl' => 4];
    $takt = $k['takt'] ?? 'monat';
    pruefe(in_array($takt, ['monat', 'woche'], true), 'Bitte angeben, wie oft deine Kolumne erscheint.');
    $anzahl = $takt === 'woche' ? 4 : filter_var($k['anzahl'] ?? 4, FILTER_VALIDATE_INT);
    pruefe($anzahl !== false && $anzahl >= 1 && $anzahl <= 31, 'Bitte angeben, wie viele Kolumnen im Monat ausgemacht sind (1 bis 31).');
    return ['hat' => true, 'name' => kuerze(tr($k['name'] ?? ''), 100), 'takt' => $takt, 'anzahl' => $anzahl];
}

/**
 * Kolumne speichern. Wer bisher nicht gefragt wurde und „keine“ antwortet, hat seine Beiträge nur als „Kolumne“
 * gesammelt, weil es nichts anderes gab: die noch nicht eingereichten werden zu honorierten Beiträgen (nur bei
 * Redakteur:innen, sonst bleibt die Art, wie sie ist).
 */
function kolumne_speichern(PDO $db, array $n, array $k): void
{
    transaktion($db, function () use ($db, $n, $k) {
        q($db, 'update nutzer set hat_kolumne = ?, kolumne_name = ?, kolumne_takt = ?, kolumne_anzahl = ? where id = ?',
            [$k['hat'] ? 1 : 0, $k['name'], $k['takt'], $k['anzahl'], $n['id']]);
        if ($n['kolumne']['hat'] === null && !$k['hat'] && $n['redakteur'] !== false) {
            q($db, "update positionen set kategorie = 'beitrag', kolumnenart = '' where autor_id = ? and kategorie = 'kolumne' and medium <> 'campus-a'", [$n['id']]);
        }
    });
}

/** „Bist du Redakteur:in?“ aus den Angaben speichern (nur, wenn dabei); liefert das Konto mit der neuen Angabe */
function redakteur_speichern(PDO $db, array $n, array $d): array
{
    if (!array_key_exists('redakteur', $d)) return $n;
    q($db, 'update nutzer set ist_redakteur = ? where id = ?', [$d['redakteur'] ? 1 : 0, $n['id']]);
    return ['redakteur' => $d['redakteur']] + $n;
}

function redakteur_pruefen(array $d): void
{
    pruefe(!array_key_exists('redakteur', $d) || is_bool($d['redakteur']), 'Bitte angeben, ob du Redakteur:in bist.');
}

function nutzer_laden(PDO $db, string $id): ?array
{
    return nutzer_aus_zeile(zeile($db, 'select * from nutzer where id = ?', [$id]));
}

function hat(array $n, string $rolle): bool
{
    return in_array($rolle, $n['rollen'], true) || ($rolle !== 'autor' && in_array('admin', $n['rollen'], true));
}

function ich(Ctx $ctx): array
{
    pruefe($ctx->nutzer, 'Bitte melde dich an.', 401);
    // Solange das Startpasswort gilt, ist nur das Festlegen eines eigenen Passworts erlaubt
    pruefe(!$ctx->nutzer['muss_passwort_aendern'] || $ctx->erlaubtMitStartpasswort, 'Bitte lege zuerst ein eigenes Passwort fest.', 403);
    return $ctx->nutzer;
}

function brauche(Ctx $ctx, string $rolle): array
{
    $n = ich($ctx);
    pruefe(hat($n, $rolle), 'Dafür fehlt dir die Berechtigung.', 403);
    // Autor:innen müssen zuerst ihr Konto einrichten (Adresse, Bankverbindung, Profil-Link)
    if ($rolle === 'autor') pruefe(konto_fertig($n), KONTO_FEHLT, 403);
    return $n;
}

function einstellungen_laden(PDO $db): array
{
    $e = ['empfaenger' => STANDARD_EMPFAENGER, 'datenschutzKontakt' => '', 'honorarsaetze' => standard_saetze(), 'betreiber' => BETREIBER_STANDARD];
    foreach (zeilen($db, 'select * from einstellungen') as $z) {
        // „auftraggeber“: früheres SEPA-Konto, „mail“: eigene Einstellungen (mit Passwort, nie an den Browser),
        // „zahlungskonto“: nur für Buchhaltung und Admin (eigene Funktion)
        // „vapid“: privater Schlüssel für Push-Mitteilungen
        if (in_array($z['schluessel'], ['auftraggeber', 'mail', 'zahlungskonto', 'wartung', 'warnmail', 'erinnerung_monat', 'vapid'], true)) continue;
        $e[$z['schluessel']] = json_decode($z['wert'], true);
    }
    $e['honorarsaetze'] = saetze_normalisieren($e['honorarsaetze']); // ältere Sätze ohne Medium gelten für beide
    $e['betreiber'] = array_merge(BETREIBER_STANDARD, array_intersect_key(is_array($e['betreiber']) ? $e['betreiber'] : [], BETREIBER_STANDARD));
    $e['rueckgabe_vorlagen'] = vorlagen_normalisieren($e['rueckgabe_vorlagen'] ?? null);
    $e['erinnerung_tage'] = max(0, min(31, (int) ($e['erinnerung_tage'] ?? ERINNERUNG_TAGE)));
    $e['redigier_zaehler'] = ($e['redigier_zaehler'] ?? false) === true;
    $e['begruessung'] = is_string($e['begruessung'] ?? null) ? $e['begruessung'] : '';
    return $e;
}

/**
 * Angaben zum Betreiber prüfen. Ändern sich Name, Anschrift, Hoster oder „nicht angestellt“, gilt ein neuer
 * Stand – dann müssen alle den Hinweis noch einmal zur Kenntnis nehmen.
 */
function betreiber_pruefen(array $alt, mixed $neu): array
{
    if (!is_array($neu)) return $alt;
    $b = [
        'name' => kuerze(tr($neu['name'] ?? ''), 150),
        'anschrift' => kuerze(trim(str_replace("\r", '', s($neu['anschrift'] ?? ''))), 300),
        'email' => strtolower(tr($neu['email'] ?? '')),
        'telefon' => kuerze(tr($neu['telefon'] ?? ''), 50),
        'extern' => (bool) ($neu['extern'] ?? true),
        'hoster' => kuerze(tr($neu['hoster'] ?? '') ?: STANDARD_HOSTER, 300),
        'zusatz_impressum' => kuerze(trim(str_replace("\r", '', s($neu['zusatz_impressum'] ?? ''))), 5000),
        'zusatz_datenschutz' => kuerze(trim(str_replace("\r", '', s($neu['zusatz_datenschutz'] ?? ''))), 5000),
    ];
    pruefe($b['email'] === '' || ist_email($b['email']), 'Bitte eine gültige E-Mail-Adresse des Betreibers angeben.');
    $wichtig = ['name', 'anschrift', 'extern', 'hoster'];
    $geaendert = array_filter($wichtig, fn ($k) => $b[$k] !== $alt[$k]);
    $b['stand'] = $geaendert || $alt['stand'] === '' ? jetzt() : $alt['stand'];
    return $b;
}

/** Zwei-Faktor für dieses Konto eingeschaltet? */
function zwei_faktor_aktiv(PDO $db, string $nutzerId): bool
{
    return (string) wert($db, 'select zwei_faktor from nutzer where id = ?', [$nutzerId]) !== '';
}

/** Code aus der App (jeder nur einmal) oder ein Ersatz-Code (wird danach gestrichen) */
function zwei_faktor_code_ok(PDO $db, array $z, string $code): bool
{
    $schritt = totp_pruefen((string) $z['zwei_faktor'], $code);
    if ($schritt !== null && $schritt > (int) $z['zwei_faktor_schritt']) {
        q($db, 'update nutzer set zwei_faktor_schritt = ? where id = ?', [$schritt, $z['id']]);
        return true;
    }
    $codes = json_decode((string) $z['zwei_faktor_codes'], true) ?: [];
    $h = hash('sha256', strtolower(trim($code)));
    if (!in_array($h, $codes, true)) return false;
    q($db, 'update nutzer set zwei_faktor_codes = ? where id = ?', [json_text(array_values(array_diff($codes, [$h]))), $z['id']]);
    protokoll($db, 'warnung', 'anmeldung', 'Mit Ersatz-Code angemeldet (' . (count($codes) - 1) . ' übrig)', nutzer_aus_zeile($z));
    return true;
}

const LINK_ANMELDEN_TAGE = 7;

const PASSWORT_LINK = 'passwort-vergessen'; // Merkmal der Links aus „Passwort vergessen“

const LINK_TAGE = [1, 3, 7, 14, 30]; // wählbare Gültigkeit der Registrierungslinks

const LINK_ROLLEN = ['autor', 'redigieren', 'redaktion', 'buchhaltung']; // Admin nie per Link

/** Neuer Link; gespeichert wird nur der Hash, der Token steht danach nirgends mehr */
function link_erstellen(PDO $db, string $art, array $w): string
{
    $token = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
    q($db, 'insert into links (id, token_hash, art, nutzer_id, rollen, max_nutzungen, gueltig_bis, notiz, erstellt_von, erstellt_am)
            values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        neue_id(), token_hash($token), $art, $w['nutzer_id'] ?? null, json_text($w['rollen'] ?? []), $w['max'] ?? null,
        zeit_iso(time() + ($w['sekunden'] ?? $w['tage'] * 86400)), $w['notiz'] ?? '', $w['von'] ?? '', jetzt(),
    ]);
    return $token;
}

/** Der Link, wenn er (noch) gilt – sonst eine verständliche Meldung */
function link_pruefen(PDO $db, mixed $token, string $art): array
{
    $t = s($token);
    $l = $t !== '' && strlen($t) <= 100 ? zeile($db, 'select * from links where token_hash = ? and art = ?', [token_hash($t), $art]) : null;
    pruefe($l, 'Dieser Link ist ungültig. Bitte prüfe, ob er vollständig kopiert wurde.', 404);
    $verbraucht = $l['max_nutzungen'] !== null && (int) $l['nutzungen'] >= (int) $l['max_nutzungen'];
    if ($art === 'anmelden') {
        pruefe(!$l['widerrufen_am'] && !$verbraucht, 'Dieser Anmeldelink wurde schon verwendet. Bitte melde dich mit E-Mail und Passwort an.', 410);
        pruefe(strtotime($l['gueltig_bis']) >= time(), 'Dieser Anmeldelink ist abgelaufen. Bitte melde dich mit E-Mail und Startpasswort an.', 410);
    } else {
        pruefe(!$l['widerrufen_am'], 'Dieser Registrierungslink wurde zurückgezogen. Bitte frag nach einem neuen.', 410);
        pruefe(strtotime($l['gueltig_bis']) >= time(), 'Dieser Registrierungslink ist abgelaufen. Bitte frag nach einem neuen.', 410);
        pruefe(!$verbraucht, 'Dieser Registrierungslink wurde schon so oft verwendet wie erlaubt. Bitte frag nach einem neuen.', 410);
    }
    return $l;
}

function anmeldelinks_widerrufen(PDO $db, string $nutzerId): void
{
    q($db, "update links set widerrufen_am = ? where nutzer_id = ? and art = 'anmelden' and widerrufen_am is null", [jetzt(), $nutzerId]);
}

/** Info an alte und neue Adresse, dass die E-Mail-Adresse geändert wurde (Schutz vor unbemerkter Übernahme) */
function email_geaendert_melden(PDO $db, string $vorname, string $alt, string $neu): bool
{
    if (!mail_einstellungen($db)['aktiv']) return false;
    foreach ([$alt, $neu] as $an) mail_einreihen($db, $an, mail_email_geaendert($db, $vorname, $alt, $neu));
    return true;
}

/** Persönliche Nachricht des Admins für die Zugangs- oder Einladungsmail (höchstens 2000 Zeichen) */
function persoenliche_nachricht(mixed $text): string
{
    $t = trim(str_replace("\r\n", "\n", is_string($text) ? $text : ''));
    pruefe(mb_strlen($t) <= 2000, 'Die Nachricht ist zu lang (höchstens 2000 Zeichen).');
    return $t;
}

function zugang_melden(PDO $db, array $z, bool $neu = true): array
{
    // Link zum direkten Anmelden (einmal, 7 Tage); ältere Links dieses Kontos gelten nicht mehr
    anmeldelinks_widerrufen($db, $z['id']);
    $z['link'] = app_link($db, 'link/' . link_erstellen($db, 'anmelden', ['nutzer_id' => $z['id'], 'max' => 1, 'tage' => LINK_ANMELDEN_TAGE]));
    $e = mail_einstellungen($db);
    $z['mail'] = $e['aktiv'] && $e['zugangsdaten'];
    if ($z['mail']) $z['mail_id'] = mail_einreihen($db, $z['email'], mail_zugang($db, $z, $neu));
    return $z;
}

function noch_ein_admin(PDO $db, string $ohne): bool
{
    foreach (zeilen($db, 'select rollen from nutzer where id <> ? and aktiv = 1', [$ohne]) as $z) {
        if (in_array('admin', json_decode($z['rollen'], true) ?: [], true)) return true;
    }
    return false;
}

function konto_einfuegen(PDO $db, string $vorname, string $nachname, string $email, array $rollen, string $hash): string
{
    $id = neue_id();
    q($db, 'insert into nutzer (id, email, vorname, nachname, rollen, aktiv, muss_passwort_aendern, passwort, kontoinhaber, erstellt_am)
            values (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)',
        [$id, $email, kuerze(tr($vorname), 100), kuerze(tr($nachname), 100), json_text($rollen), $hash,
            kuerze(tr(tr($vorname) . ' ' . tr($nachname)), 70), jetzt()]);
    return $id;
}

/** Für Kommandozeile und Einrichtung: erstes Admin-Konto anlegen */
function admin_anlegen(PDO $db, string $email, string $vorname = '', string $nachname = ''): array
{
    $email = strtolower(tr($email));
    pruefe(ist_email($email), 'Bitte eine gültige E-Mail-Adresse angeben.');
    pruefe(!wert($db, 'select 1 from nutzer where email = ?', [$email]), 'Für diese E-Mail-Adresse gibt es schon ein Konto.');
    $passwort = startpasswort();
    konto_einfuegen($db, $vorname ?: 'Admin', $nachname, $email, ['admin'], passwort_hash($passwort));
    return ['email' => $email, 'passwort' => $passwort];
}

