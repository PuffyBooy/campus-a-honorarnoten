<?php
// Passkeys (WebAuthn): Anmelden mit Fingerabdruck, Gesicht oder PIN des Geräts statt Passwort.
// Ohne Zusatzpakete: kleiner CBOR-Leser, COSE-Schlüssel → PEM, Prüfung der Signatur mit OpenSSL.
// Es wird keine Bescheinigung des Herstellers verlangt (attestation „none“) – das reicht für eine Anmeldung,
// bei der die Person ihren eigenen Passkey anlegt, während sie schon angemeldet ist.
declare(strict_types=1);

const PASSKEY_HERAUSFORDERUNG_SEKUNDEN = 300;
const COSE_ES256 = -7;
const COSE_RS256 = -257;

function b64url_kodieren(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function b64url_dekodieren(string $text): string
{
    if (!preg_match('/^[A-Za-z0-9_-]*$/', $text)) throw new Fehler('Ungültige Antwort des Geräts.');
    $b = base64_decode(strtr($text, '-_', '+/') . str_repeat('=', (4 - strlen($text) % 4) % 4), true);
    if ($b === false) throw new Fehler('Ungültige Antwort des Geräts.');
    return $b;
}

// ------------------------------------------------------------------ CBOR (nur was WebAuthn braucht)

/** Liest ein CBOR-Element ab $pos; $pos zeigt danach hinter das Element */
function cbor_lesen(string $d, int &$pos, int $tiefe = 0): mixed
{
    if ($tiefe > 16 || $pos >= strlen($d)) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
    $b = ord($d[$pos++]);
    $typ = $b >> 5;
    $info = $b & 0x1f;
    if ($info < 24) {
        $wert = $info;
    } elseif ($info <= 27) {
        $laenge = 1 << ($info - 24);
        if ($pos + $laenge > strlen($d)) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
        $wert = 0;
        for ($i = 0; $i < $laenge; $i++) $wert = ($wert << 8) | ord($d[$pos + $i]);
        $pos += $laenge;
    } else {
        throw new Fehler('Ungültige Antwort des Geräts (CBOR-Länge).');
    }
    switch ($typ) {
        case 0: return $wert;
        case 1: return -1 - $wert;
        case 2:
        case 3:
            if ($wert < 0 || $pos + $wert > strlen($d)) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
            $s = substr($d, $pos, $wert);
            $pos += $wert;
            return $s;
        case 4:
            if ($wert > 1000) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
            $a = [];
            for ($i = 0; $i < $wert; $i++) $a[] = cbor_lesen($d, $pos, $tiefe + 1);
            return $a;
        case 5:
            if ($wert > 1000) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
            $m = [];
            for ($i = 0; $i < $wert; $i++) {
                $k = cbor_lesen($d, $pos, $tiefe + 1);
                if (!is_int($k) && !is_string($k)) throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
                $m[$k] = cbor_lesen($d, $pos, $tiefe + 1);
            }
            return $m;
        case 6: return cbor_lesen($d, $pos, $tiefe + 1); // Tag: Inhalt nehmen
        case 7:
            return match ($info) { 20 => false, 21 => true, 22, 23 => null, default => throw new Fehler('Ungültige Antwort des Geräts (CBOR).') };
    }
    throw new Fehler('Ungültige Antwort des Geräts (CBOR).');
}

function cbor_dekodieren(string $d): mixed
{
    $pos = 0;
    return cbor_lesen($d, $pos);
}

// ------------------------------------------------------------------ Schlüssel

/** DER-Länge */
function der_laenge(int $n): string
{
    if ($n < 0x80) return chr($n);
    $b = ltrim(pack('N', $n), "\0");
    return chr(0x80 | strlen($b)) . $b;
}

function der(int $tag, string $inhalt): string
{
    return chr($tag) . der_laenge(strlen($inhalt)) . $inhalt;
}

function der_ganzzahl(string $bytes): string
{
    $bytes = ltrim($bytes, "\0");
    if ($bytes === '' || ord($bytes[0]) & 0x80) $bytes = "\0" . $bytes;
    return der(0x02, $bytes);
}

/** COSE-Schlüssel (aus der Registrierung) als PEM; liefert [pem, alg] */
function cose_zu_pem(array $k): array
{
    $alg = $k[3] ?? null;
    if ($alg === COSE_ES256 && ($k[1] ?? null) === 2 && ($k[-1] ?? null) === 1) {
        $x = $k[-2] ?? '';
        $y = $k[-3] ?? '';
        if (!is_string($x) || !is_string($y) || strlen($x) !== 32 || strlen($y) !== 32) throw new Fehler('Dieser Passkey wird nicht unterstützt.');
        // SubjectPublicKeyInfo: id-ecPublicKey + prime256v1
        $algId = der(0x30, der(0x06, "\x2a\x86\x48\xce\x3d\x02\x01") . der(0x06, "\x2a\x86\x48\xce\x3d\x03\x01\x07"));
        $spki = der(0x30, $algId . der(0x03, "\0\x04" . $x . $y));
    } elseif ($alg === COSE_RS256 && ($k[1] ?? null) === 3) {
        $n = $k[-1] ?? '';
        $e = $k[-2] ?? '';
        if (!is_string($n) || !is_string($e) || strlen($n) < 256) throw new Fehler('Dieser Passkey wird nicht unterstützt.');
        $algId = der(0x30, der(0x06, "\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01") . "\x05\x00");
        $spki = der(0x30, $algId . der(0x03, "\0" . der(0x30, der_ganzzahl($n) . der_ganzzahl($e))));
    } else {
        throw new Fehler('Dieser Passkey wird nicht unterstützt (nur ES256 und RS256).');
    }
    $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n";
    if (!openssl_pkey_get_public($pem)) throw new Fehler('Der Schlüssel des Passkeys ist ungültig.');
    return [$pem, $alg];
}

// ------------------------------------------------------------------ Prüfen

/** Domain für Passkeys: der Rechnername der App (ohne Port) */
function passkey_rp_id(): string
{
    $host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    if (!preg_match('/^[a-z0-9.-]+(:\d+)?$/', $host)) throw new Fehler('Passkeys gehen hier nicht (unbekannte Adresse).');
    return preg_replace('/:\d+$/', '', $host);
}

/** clientDataJSON prüfen: Art, Herausforderung und Herkunft (muss genau diese App sein) */
function passkey_client_daten(string $json, string $art, string $herausforderung): void
{
    $c = json_decode($json, true);
    if (!is_array($c)) throw new Fehler('Ungültige Antwort des Geräts.');
    if (($c['type'] ?? '') !== $art) throw new Fehler('Ungültige Antwort des Geräts (Art).');
    if (!hash_equals($herausforderung, (string) ($c['challenge'] ?? ''))) throw new Fehler('Die Anfrage ist abgelaufen. Bitte noch einmal versuchen.');
    $origin = (string) ($c['origin'] ?? '');
    $host = strtolower((string) parse_url($origin, PHP_URL_HOST));
    $port = parse_url($origin, PHP_URL_PORT);
    $schema = parse_url($origin, PHP_URL_SCHEME);
    $lokal = in_array($host, ['localhost', '127.0.0.1'], true);
    if (($schema !== 'https' && !($lokal && $schema === 'http'))
        || strcasecmp($host . ($port ? ":$port" : ''), (string) ($_SERVER['HTTP_HOST'] ?? '')) !== 0) {
        throw new Fehler('Der Passkey gehört zu einer anderen Adresse.');
    }
}

/** authenticatorData zerlegen; prüft die Domain und dass die Person am Gerät bestätigt hat */
function passkey_auth_daten(string $d, bool $mitSchluessel): array
{
    if (strlen($d) < 37) throw new Fehler('Ungültige Antwort des Geräts.');
    if (!hash_equals(hash('sha256', passkey_rp_id(), true), substr($d, 0, 32))) throw new Fehler('Der Passkey gehört zu einer anderen Adresse.');
    $flags = ord($d[32]);
    if (!($flags & 0x01)) throw new Fehler('Bitte am Gerät bestätigen.');
    if (!($flags & 0x04)) throw new Fehler('Bitte am Gerät mit Fingerabdruck, Gesicht oder PIN bestätigen.');
    $r = ['zaehler' => unpack('N', substr($d, 33, 4))[1], 'flags' => $flags];
    if ($mitSchluessel) {
        if (!($flags & 0x40) || strlen($d) < 55) throw new Fehler('Ungültige Antwort des Geräts (Schlüssel fehlt).');
        $laenge = unpack('n', substr($d, 53, 2))[1];
        if ($laenge < 16 || $laenge > 1023 || strlen($d) < 55 + $laenge) throw new Fehler('Ungültige Antwort des Geräts.');
        $r['id'] = substr($d, 55, $laenge);
        $pos = 55 + $laenge;
        $r['schluessel'] = cbor_lesen($d, $pos);
        if (!is_array($r['schluessel'])) throw new Fehler('Ungültige Antwort des Geräts.');
    }
    return $r;
}

/** Neue Herausforderung (zufällig, einmal gültig, 5 Minuten) */
function passkey_herausforderung(PDO $db, string $zweck, ?string $nutzerId): string
{
    $h = b64url_kodieren(random_bytes(32));
    q($db, 'delete from passkey_herausforderungen where laeuft_ab < ?', [time()]);
    q($db, 'insert into passkey_herausforderungen (hash, zweck, nutzer_id, laeuft_ab) values (?, ?, ?, ?)',
        [token_hash($h), $zweck, $nutzerId, time() + PASSKEY_HERAUSFORDERUNG_SEKUNDEN]);
    return $h;
}

/** Herausforderung aus der Antwort nehmen und verbrauchen; liefert sie zurück (oder Fehler) */
function passkey_herausforderung_einloesen(PDO $db, string $clientJson, string $zweck, ?string $nutzerId): string
{
    $h = (string) (json_decode($clientJson, true)['challenge'] ?? '');
    $z = $h !== '' ? zeile($db, 'select * from passkey_herausforderungen where hash = ?', [token_hash($h)]) : null;
    if ($z) q($db, 'delete from passkey_herausforderungen where hash = ?', [token_hash($h)]);
    if (!$z || $z['zweck'] !== $zweck || (int) $z['laeuft_ab'] < time() || ($nutzerId !== null && $z['nutzer_id'] !== $nutzerId)) {
        throw new Fehler('Die Anfrage ist abgelaufen. Bitte noch einmal versuchen.');
    }
    return $h;
}

/** Registrierung prüfen; liefert ['id' (b64url), 'pem', 'alg', 'zaehler'] */
function passkey_registrierung_pruefen(PDO $db, array $antwort, string $nutzerId): array
{
    $clientJson = b64url_dekodieren((string) ($antwort['clientDataJSON'] ?? ''));
    $h = passkey_herausforderung_einloesen($db, $clientJson, 'registrieren', $nutzerId);
    passkey_client_daten($clientJson, 'webauthn.create', $h);
    $att = cbor_dekodieren(b64url_dekodieren((string) ($antwort['attestationObject'] ?? '')));
    if (!is_array($att) || !is_string($att['authData'] ?? null)) throw new Fehler('Ungültige Antwort des Geräts.');
    $a = passkey_auth_daten($att['authData'], true);
    [$pem, $alg] = cose_zu_pem($a['schluessel']);
    return ['id' => b64url_kodieren($a['id']), 'pem' => $pem, 'alg' => $alg, 'zaehler' => $a['zaehler']];
}

/** Anmeldung prüfen; liefert die Zeile aus passkeys (mit nutzer_id) */
function passkey_anmeldung_pruefen(PDO $db, array $antwort): array
{
    $clientJson = b64url_dekodieren((string) ($antwort['clientDataJSON'] ?? ''));
    $h = passkey_herausforderung_einloesen($db, $clientJson, 'anmelden', null);
    passkey_client_daten($clientJson, 'webauthn.get', $h);
    $id = (string) ($antwort['id'] ?? '');
    $p = strlen($id) <= 1400 ? zeile($db, 'select * from passkeys where id = ?', [$id]) : null;
    if (!$p) throw new Fehler('Diesen Passkey kennt die App nicht (mehr). Bitte mit Passwort anmelden.', 401);
    $authDaten = b64url_dekodieren((string) ($antwort['authenticatorData'] ?? ''));
    $a = passkey_auth_daten($authDaten, false);
    $signatur = b64url_dekodieren((string) ($antwort['signature'] ?? ''));
    $ok = openssl_verify($authDaten . hash('sha256', $clientJson, true), $signatur, $p['schluessel'], OPENSSL_ALGO_SHA256);
    if ($ok !== 1) throw new Fehler('Der Passkey konnte nicht bestätigt werden.', 401);
    // Zähler: muss steigen, wenn das Gerät einen führt (sonst wurde der Schlüssel vielleicht kopiert)
    if (($a['zaehler'] > 0 || (int) $p['zaehler'] > 0) && $a['zaehler'] <= (int) $p['zaehler']) {
        throw new Fehler('Dieser Passkey wurde abgelehnt (Zähler). Bitte mit Passwort anmelden und den Passkey neu anlegen.', 401);
    }
    $p['neuer_zaehler'] = $a['zaehler'];
    return $p;
}
