<?php
// Fehlerberichte an Sentry (sentry.io, Daten in der EU/Frankfurt): Fehler mit Stacktrace, Zeitmessung jeder Anfrage
// (Tracing) und wichtige Protokolleinträge (Logs). Ohne Fremdbibliothek – das offizielle PHP-SDK bräuchte Composer,
// den es auf dem Webspace nicht gibt. Die Daten gehen erst NACH der Antwort an den Browser weg (kostet keine Wartezeit).
//
// Datenschutz: keine Benutzerdaten, keine Cookies, keine Header, keine Anfrage-Inhalte, keine Funktionsargumente.
// E-Mail-Adressen und IBANs werden aus allen Texten entfernt. Die Berichte aus dem Browser laufen über den eigenen
// Server (api/fehlerbericht), so sieht Sentry nie die IP-Adressen der Nutzer:innen.
//
// Einschalten (eins davon):
//   - GitHub → Settings → Secrets and variables → Actions → Variables: SENTRY_DSN_SERVER, SENTRY_DSN_BROWSER
//     (das Paket schreibt sie in app/fehlerberichte-konfig.php und public/js/lib/fehlerberichte-konfig.js)
//   - von Hand in app/konfig.php: 'sentry_dsn' => '…', 'sentry_dsn_browser' => '…'
//   - Umgebungsvariablen SENTRY_DSN, SENTRY_DSN_BROWSER (Entwicklung)
// Weitere Schlüssel: sentry_umgebung (Standard „production“), sentry_stichprobe (Anteil der Anfragen mit Zeitmessung, 0–1)
declare(strict_types=1);

final class Fehlerberichte
{
    /** Art der Einträge, die aus dem Browser weitergeleitet werden (keine Bildschirmaufnahmen, keine Anhänge) */
    private const BROWSER_ARTEN = ['event', 'transaction', 'span', 'log', 'client_report', 'session', 'sessions', 'trace_metric'];
    private const MAX_BROWSER = 256 * 1024;

    private static bool $gestartet = false;
    private static ?array $ziel = null;      // ['url', 'schluessel', 'dsn']
    private static string $traceId = '';
    private static string $spanId = '';
    private static ?string $elternSpan = null;
    private static bool $mitZeitmessung = false;
    private static float $stichprobe = 1.0;
    private static float $beginn = 0;
    private static string $name = '';
    private static array $umschlaege = [];   // fertige Umschläge (Envelopes) zum Verschicken
    private static array $logs = [];
    private static bool $abgeschlossen = false;

    /** Einstellungen: aus konfiguration() bzw. Umgebungsvariablen */
    public static function einstellungen(): array
    {
        $k = function_exists('konfiguration') ? konfiguration() : [];
        $wert = fn (string $schluessel, string $env) => trim((string) (getenv($env) ?: ($k[$schluessel] ?? '')));
        $stichprobe = getenv('SENTRY_STICHPROBE') !== false ? getenv('SENTRY_STICHPROBE') : ($k['sentry_stichprobe'] ?? 1.0);
        return [
            'dsn' => $wert('sentry_dsn', 'SENTRY_DSN'),
            'dsn_browser' => $wert('sentry_dsn_browser', 'SENTRY_DSN_BROWSER'),
            'umgebung' => $wert('sentry_umgebung', 'SENTRY_UMGEBUNG') ?: 'production',
            'stichprobe' => max(0.0, min(1.0, (float) $stichprobe)),
        ];
    }

    public static function an(): bool
    {
        return self::$ziel !== null;
    }

    /** DSN https://SCHLUESSEL@HOST/PROJEKT -> Adresse für die Umschläge */
    public static function ziel(string $dsn): ?array
    {
        $t = parse_url($dsn);
        if (!$t || ($t['scheme'] ?? '') !== 'https' || empty($t['user']) || empty($t['host'])) return null;
        $projekt = trim((string) ($t['path'] ?? ''), '/');
        if (!preg_match('/^\d+$/', $projekt)) return null;
        $host = $t['host'] . (isset($t['port']) ? ':' . $t['port'] : '');
        return ['url' => "https://$host/api/$projekt/envelope/", 'schluessel' => $t['user'], 'dsn' => $dsn];
    }

    public static function version(): string
    {
        static $v = null;
        return $v ??= trim((string) @file_get_contents(dirname(__DIR__) . '/version.txt')) ?: 'entwicklung';
    }

    /**
     * Für eine Anfrage einschalten (nichts passiert, wenn kein DSN eingetragen ist). Übernimmt die Spur (Trace)
     * aus dem Browser (Header sentry-trace), damit Browser- und Server-Teil in Sentry zusammenhängen.
     */
    public static function start(string $name): void
    {
        if (self::$gestartet) return;
        self::$gestartet = true;
        $e = self::einstellungen();
        self::$ziel = $e['dsn'] !== '' ? self::ziel($e['dsn']) : null;
        if (!self::$ziel) return;
        self::$name = $name;
        self::$beginn = (float) ($_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true));
        self::$stichprobe = $e['stichprobe'];
        self::$spanId = bin2hex(random_bytes(8));
        $kopf = (string) ($_SERVER['HTTP_SENTRY_TRACE'] ?? '');
        if (preg_match('/^([0-9a-f]{32})-([0-9a-f]{16})(?:-([01]))?$/', trim($kopf), $m)) {
            self::$traceId = $m[1];
            self::$elternSpan = $m[2];
            self::$mitZeitmessung = isset($m[3]) && $m[3] !== '' ? $m[3] === '1' : self::zufall() < self::$stichprobe;
        } else {
            self::$traceId = bin2hex(random_bytes(16));
            self::$mitZeitmessung = self::zufall() < self::$stichprobe;
        }
        set_error_handler([self::class, 'phpWarnung'], E_WARNING | E_NOTICE | E_USER_WARNING | E_USER_NOTICE | E_DEPRECATED | E_USER_DEPRECATED);
        register_shutdown_function([self::class, 'amEnde']);
    }

    private static function zufall(): float
    {
        return random_int(0, PHP_INT_MAX - 1) / PHP_INT_MAX;
    }

    /** Ein Fehler (Ausnahme) – mit Stacktrace und den Zeilen Programmcode drumherum, ohne Funktionsargumente */
    public static function fehler(Throwable $e, array $tags = []): void
    {
        if (!self::an()) return;
        $werte = [];
        for ($x = $e, $i = 0; $x && $i < 5; $x = $x->getPrevious(), $i++) {
            array_unshift($werte, [
                'type' => get_class($x),
                'value' => self::sauber($x->getMessage()),
                'stacktrace' => ['frames' => self::rahmen($x->getFile(), $x->getLine(), $x->getTrace())],
                'mechanism' => ['type' => 'generic', 'handled' => true],
            ]);
        }
        self::ereignis(['level' => 'error', 'exception' => ['values' => $werte], 'tags' => $tags]);
    }

    /** PHP-Absturz (Fatal Error): wird erst am Ende bemerkt */
    private static function absturz(array $f): void
    {
        self::ereignis([
            'level' => 'fatal',
            'exception' => ['values' => [[
                'type' => 'FatalError',
                'value' => self::sauber((string) $f['message']),
                'stacktrace' => ['frames' => self::rahmen((string) $f['file'], (int) $f['line'], [])],
                'mechanism' => ['type' => 'php.shutdown', 'handled' => false],
            ]]],
        ]);
    }

    private static function ereignis(array $daten): void
    {
        $id = bin2hex(random_bytes(16));
        $ereignis = $daten + [
            'event_id' => $id,
            'timestamp' => microtime(true),
            'platform' => 'php',
            'logger' => 'php',
            'release' => self::version(),
            'environment' => self::einstellungen()['umgebung'],
            'transaction' => self::$name,
            'contexts' => [
                'trace' => array_filter(['trace_id' => self::$traceId, 'span_id' => self::$spanId, 'parent_span_id' => self::$elternSpan]),
                'runtime' => ['name' => 'php', 'version' => PHP_VERSION],
            ],
            'sdk' => ['name' => 'anerkennung.php', 'version' => '1.0.0'],
        ];
        $ereignis['tags'] = ($daten['tags'] ?? []) + ['funktion' => self::$name];
        self::$umschlaege[] = self::umschlag($id, [[['type' => 'event'], $ereignis]]);
    }

    /** Stacktrace für Sentry: älteste Stelle zuerst; Dateinamen wie im Repository (server/lib/…) */
    private static function rahmen(string $datei, int $zeile, array $trace): array
    {
        $rahmen = [];
        foreach (array_slice($trace, 0, 50) as $t) {
            $rahmen[] = self::stelle($datei, $zeile, (isset($t['class']) ? $t['class'] . ($t['type'] ?? '::') : '') . ($t['function'] ?? ''));
            $datei = (string) ($t['file'] ?? '');
            $zeile = (int) ($t['line'] ?? 0);
        }
        $rahmen[] = self::stelle($datei, $zeile, '{main}');
        return array_reverse($rahmen);
    }

    private static function stelle(string $datei, int $zeile, string $funktion): array
    {
        $wurzel = dirname(__DIR__) . DIRECTORY_SEPARATOR;
        $eigen = $datei !== '' && str_starts_with($datei, $wurzel);
        $r = [
            'filename' => $eigen ? 'server/' . str_replace(DIRECTORY_SEPARATOR, '/', substr($datei, strlen($wurzel))) : ($datei ?: '[intern]'),
            'function' => $funktion,
            'lineno' => $zeile,
            'in_app' => $eigen,
        ];
        // Programmcode um die Stelle (nur eigene Dateien; enthält keine Daten der Nutzer:innen)
        if ($eigen && $zeile > 0 && is_file($datei) && filesize($datei) < 512 * 1024) {
            $zeilen = file($datei, FILE_IGNORE_NEW_LINES) ?: [];
            if (isset($zeilen[$zeile - 1])) {
                $r['context_line'] = $zeilen[$zeile - 1];
                $r['pre_context'] = array_slice($zeilen, max(0, $zeile - 6), min(5, $zeile - 1));
                $r['post_context'] = array_slice($zeilen, $zeile, 5);
            }
        }
        return $r;
    }

    /** Protokolleintrag als Log in Sentry (zusätzlich zum Protokoll in der App) */
    public static function log(string $stufe, string $text, array $merkmale = []): void
    {
        if (!self::an() || count(self::$logs) >= 100) return;
        $attribute = ['sentry.environment' => self::einstellungen()['umgebung'], 'sentry.release' => self::version(), 'funktion' => self::$name] + $merkmale;
        self::$logs[] = [
            'timestamp' => microtime(true),
            'trace_id' => self::$traceId,
            'span_id' => self::$spanId,
            'level' => match ($stufe) { 'fehler', 'error' => 'error', 'warnung', 'warn' => 'warn', 'debug' => 'debug', default => 'info' },
            'body' => self::sauber($text),
            'attributes' => array_map(fn ($v) => is_int($v) ? ['value' => $v, 'type' => 'integer'] : ['value' => self::sauber((string) $v), 'type' => 'string'],
                array_filter($attribute, fn ($v) => $v !== null && $v !== '')),
        ];
    }

    /** PHP-Warnungen (z. B. „Undefined array key“) als Log – die normale Behandlung läuft trotzdem weiter */
    public static function phpWarnung(int $nr, string $text, string $datei = '', int $zeile = 0): bool
    {
        if (!(error_reporting() & $nr)) return false; // mit @ unterdrückt
        $wurzel = dirname(__DIR__) . DIRECTORY_SEPARATOR;
        $ort = (str_starts_with($datei, $wurzel) ? 'server/' . substr($datei, strlen($wurzel)) : basename($datei)) . ":$zeile";
        self::log(in_array($nr, [E_DEPRECATED, E_USER_DEPRECATED], true) ? 'info' : 'warn', "PHP: $text ($ort)", ['php.fehlernummer' => $nr]);
        return false;
    }

    /**
     * Zeitmessung der Anfrage abschließen: die Phasen aus Messung (Start, Datenbank, Anmeldung, Funktion) und
     * die Arbeiten nach der Antwort (Mails, Sicherung …) als Abschnitte (Spans).
     */
    public static function abschliessen(int $status): void
    {
        if (!self::an() || self::$abgeschlossen) return;
        self::$abgeschlossen = true;
        if (!self::$mitZeitmessung) return;
        $ende = microtime(true);
        $spans = [];
        $t = self::$beginn;
        $ops = ['start' => ['php.start', 'Programm laden, Anfrage lesen'], 'datenbank' => ['db.connect', 'Datenbank öffnen'],
            'sitzung' => ['auth', 'Anmeldung prüfen'], 'funktion' => ['function', self::$name]];
        foreach (Messung::$phasen as $phase => $ms) {
            [$op, $text] = $ops[$phase] ?? ['function', $phase];
            $spans[] = self::span($op, $text, $t, $t + $ms / 1000);
            $t += $ms / 1000;
        }
        if (Messung::$antwortMs !== null) $t = self::$beginn + Messung::$antwortMs / 1000;
        foreach (Messung::$hintergrund as $aufgabe => $ms) {
            $spans[] = self::span('task', "Hintergrund: $aufgabe", $t, $t + $ms / 1000);
            $t += $ms / 1000;
        }
        $id = bin2hex(random_bytes(16));
        $transaktion = [
            'type' => 'transaction',
            'event_id' => $id,
            'transaction' => self::$name,
            'transaction_info' => ['source' => 'route'],
            'start_timestamp' => self::$beginn,
            'timestamp' => $ende,
            'platform' => 'php',
            'release' => self::version(),
            'environment' => self::einstellungen()['umgebung'],
            'tags' => ['funktion' => self::$name, 'http.status_code' => (string) $status],
            'contexts' => [
                'trace' => array_filter([
                    'trace_id' => self::$traceId, 'span_id' => self::$spanId, 'parent_span_id' => self::$elternSpan,
                    'op' => 'http.server', 'status' => self::spanStatus($status), 'origin' => 'manual',
                    'data' => [
                        'http.response.status_code' => $status,
                        'db.sql.anzahl' => Messung::$sql,
                        'db.sql.ms' => round(Messung::$sqlMs, 1),
                        'antwort.ms' => Messung::$antwortMs !== null ? round(Messung::$antwortMs, 1) : null,
                    ],
                ]),
                'runtime' => ['name' => 'php', 'version' => PHP_VERSION],
            ],
            'spans' => $spans,
            'sdk' => ['name' => 'anerkennung.php', 'version' => '1.0.0'],
        ];
        self::$umschlaege[] = self::umschlag($id, [[['type' => 'transaction'], $transaktion]]);
    }

    private static function span(string $op, string $text, float $von, float $bis): array
    {
        return ['trace_id' => self::$traceId, 'parent_span_id' => self::$spanId, 'span_id' => bin2hex(random_bytes(8)),
            'op' => $op, 'description' => $text, 'start_timestamp' => $von, 'timestamp' => max($von, $bis), 'status' => 'ok', 'origin' => 'manual'];
    }

    public static function spanStatus(int $status): string
    {
        return match (true) {
            $status < 400 => 'ok',
            $status === 400 => 'invalid_argument',
            $status === 401 => 'unauthenticated',
            $status === 403 => 'permission_denied',
            $status === 404 => 'not_found',
            $status === 409 => 'already_exists',
            $status === 413 => 'failed_precondition',
            $status === 429 => 'resource_exhausted',
            $status === 503 => 'unavailable',
            $status >= 500 => 'internal_error',
            default => 'unknown_error',
        };
    }

    private static function umschlag(?string $id, array $eintraege): string
    {
        $kopf = array_filter([
            'event_id' => $id,
            'sent_at' => gmdate('Y-m-d\TH:i:s\Z'),
            'dsn' => self::$ziel['dsn'],
            'trace' => [
                'trace_id' => self::$traceId, 'public_key' => self::$ziel['schluessel'], 'release' => self::version(),
                'environment' => self::einstellungen()['umgebung'], 'transaction' => self::$name,
                'sample_rate' => (string) self::$stichprobe, 'sampled' => self::$mitZeitmessung ? 'true' : 'false',
            ],
        ]);
        $teile = [self::json($kopf)];
        foreach ($eintraege as [$k, $inhalt]) {
            $teile[] = self::json($k);
            $teile[] = self::json($inhalt);
        }
        return implode("\n", $teile) . "\n";
    }

    private static function json(mixed $x): string
    {
        return json_encode($x, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PRESERVE_ZERO_FRACTION) ?: '{}';
    }

    /** Am Ende jeder Anfrage (auch nach einem Absturz): abschließen und alles verschicken */
    public static function amEnde(): void
    {
        $f = error_get_last();
        if ($f && in_array($f['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_RECOVERABLE_ERROR], true)) {
            self::absturz($f);
            self::abschliessen(500);
        }
        self::senden();
    }

    /** Alles Gesammelte an Sentry schicken (gleichzeitig, höchstens 3 Sekunden) */
    public static function senden(): void
    {
        if (!self::an()) return;
        if (self::$logs) {
            $logs = self::$logs;
            self::$logs = [];
            self::$umschlaege[] = self::umschlag(null, [[
                ['type' => 'log', 'item_count' => count($logs), 'content_type' => 'application/vnd.sentry.items.log+json'],
                ['items' => $logs],
            ]]);
        }
        $umschlaege = self::$umschlaege;
        self::$umschlaege = [];
        if ($umschlaege) self::verschicken(self::$ziel, $umschlaege);
    }

    /** @param string[] $umschlaege */
    private static function verschicken(array $ziel, array $umschlaege): void
    {
        $kopf = [
            'Content-Type: application/x-sentry-envelope',
            'X-Sentry-Auth: Sentry sentry_version=7, sentry_client=anerkennung.php/1.0.0, sentry_key=' . $ziel['schluessel'],
        ];
        if (getenv('HONORARE_FEHLERBERICHTE_DATEI')) { // für die Tests: in eine Datei statt ins Netz
            foreach ($umschlaege as $u) file_put_contents((string) getenv('HONORARE_FEHLERBERICHTE_DATEI'), self::json(['url' => $ziel['url'], 'umschlag' => $u]) . "\n", FILE_APPEND | LOCK_EX);
            return;
        }
        try {
            if (!function_exists('curl_multi_init')) {
                foreach ($umschlaege as $u) {
                    @file_get_contents($ziel['url'], false, stream_context_create(['http' => [
                        'method' => 'POST', 'header' => implode("\r\n", $kopf), 'content' => $u, 'timeout' => 3, 'ignore_errors' => true,
                    ]]));
                }
                return;
            }
            $multi = curl_multi_init();
            $griffe = [];
            foreach ($umschlaege as $u) {
                $c = curl_init($ziel['url']);
                curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $u, CURLOPT_HTTPHEADER => $kopf,
                    CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 3, CURLOPT_CONNECTTIMEOUT => 2]);
                curl_multi_add_handle($multi, $c);
                $griffe[] = $c;
            }
            do {
                $lauf = curl_multi_exec($multi, $aktiv);
                if ($aktiv) curl_multi_select($multi, 0.5);
            } while ($aktiv && $lauf === CURLM_OK);
            foreach ($griffe as $c) {
                $code = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
                if ($code >= 400 || $code === 0) error_log("Prämienabrechnungen: Sentry antwortet $code " . curl_error($c));
                curl_multi_remove_handle($multi, $c);
            }
            curl_multi_close($multi);
        } catch (Throwable $e) {
            error_log('Prämienabrechnungen: Sentry: ' . $e->getMessage());
        }
    }

    /** E-Mail-Adressen, IBANs und Werte in Datenbank-Fehlermeldungen entfernen */
    public static function sauber(string $text): string
    {
        $text = preg_replace('/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/u', '[E-Mail]', $text) ?? '';
        $text = preg_replace('/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/', '[IBAN]', $text) ?? '';
        // z. B. „Duplicate entry 'Maria Muster' for key …“
        $text = preg_replace("/\b(entry|value|values|Wert) '[^']*'/i", "$1 '…'", $text) ?? '';
        return mb_substr($text, 0, 8192);
    }

    /**
     * Berichte aus dem Browser weiterleiten (api/fehlerbericht). Der Browser schickt sie an den eigenen Server,
     * nicht direkt an Sentry: so bleiben die IP-Adressen hier und die Inhaltssicherheitsregeln (CSP) unverändert.
     * Nur bekannte Arten, ohne Benutzerdaten; E-Mail-Adressen und IBANs entfernt.
     * @return array{0: int, 1: ?string} HTTP-Status für den Browser und der bereinigte Umschlag (oder null)
     */
    public static function browserBericht(string $roh): array
    {
        $ziel = self::ziel(self::einstellungen()['dsn_browser']);
        if (!$ziel) return [404, null];
        if ($roh === '' || strlen($roh) > self::MAX_BROWSER) return [413, null];
        $zeilen = explode("\n", rtrim($roh, "\n"));
        $kopf = json_decode((string) array_shift($zeilen), true);
        if (!is_array($kopf)) return [400, null];
        $kopf['dsn'] = $ziel['dsn'];
        if (isset($kopf['trace']) && is_array($kopf['trace'])) {
            $kopf['trace']['public_key'] = $ziel['schluessel'];
            unset($kopf['trace']['user_id'], $kopf['trace']['user_segment']);
        }
        $teile = [self::json($kopf)];
        while ($zeilen) {
            $art = json_decode((string) array_shift($zeilen), true);
            $inhalt = array_shift($zeilen);
            if (!is_array($art) || $inhalt === null) return [400, null];
            if (isset($art['length'])) return [400, null]; // Anhänge (binär) gibt es hier nicht
            if (!in_array($art['type'] ?? '', self::BROWSER_ARTEN, true)) continue;
            $daten = json_decode($inhalt, true);
            if (!is_array($daten)) return [400, null];
            if (in_array($art['type'], ['event', 'transaction'], true)) {
                unset($daten['user'], $daten['request']['cookies'], $daten['request']['headers'], $daten['request']['data'], $daten['request']['query_string']);
            }
            $teile[] = self::json($art);
            $teile[] = self::sauber_json(self::json($daten));
        }
        return [200, count($teile) > 1 ? implode("\n", $teile) . "\n" : null];
    }

    /** bereinigten Browser-Bericht an das Sentry-Projekt des Browsers schicken */
    public static function browserSenden(string $umschlag): void
    {
        $ziel = self::ziel(self::einstellungen()['dsn_browser']);
        if ($ziel) self::verschicken($ziel, [$umschlag]);
    }

    /** wie sauber(), aber für JSON-Text (lässt die Struktur heil) */
    private static function sauber_json(string $json): string
    {
        $json = preg_replace('/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/u', '[E-Mail]', $json) ?? '{}';
        return preg_replace('/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/', '[IBAN]', $json) ?? '{}';
    }

    /** nur für die Tests */
    public static function zuruecksetzen(): void
    {
        self::$gestartet = self::$abgeschlossen = false;
        self::$ziel = null;
        self::$umschlaege = self::$logs = [];
    }
}
