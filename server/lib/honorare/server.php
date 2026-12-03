<?php
// Admin → Server: Übersicht, Protokoll, Sicherungen, Kommandozentrale, Messungen. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

function protokoll_aus_zeile(array $z): array
{
    return ['id' => (int) $z['id'], 'zeit' => $z['zeit'], 'stufe' => $z['stufe'], 'bereich' => $z['bereich'], 'text' => $z['text'], 'wer' => $z['wer'], 'ip' => $z['ip']];
}

/** Sicherungen im Ordner daten/backups, neueste zuerst */
function sicherungen_liste(): array
{
    $liste = [];
    foreach (glob(daten_ordner() . '/backups/honorarnoten-*.sql*') ?: [] as $f) {
        $liste[] = ['name' => basename($f), 'groesse' => (int) filesize($f), 'zeit' => zeit_iso((int) filemtime($f))];
    }
    usort($liste, fn ($a, $b) => strcmp($b['zeit'], $a['zeit']) ?: strcmp($b['name'], $a['name']));
    return $liste;
}

function sicherung_pfad(string $name): ?string
{
    if (!preg_match('/^honorarnoten-[\d-]+\.(sqlite|sql)$/', $name)) return null;
    $pfad = daten_ordner() . '/backups/' . $name;
    return is_file($pfad) ? $pfad : null;
}

/** API-Funktionen: Admin → Server: Übersicht, Protokoll, Sicherungen, Kommandozentrale, Messungen (in der Klasse Honorare) */
trait HonorareServer
{
    public function serverStatus(): array
    {
        brauche($this->ctx, 'admin');
        return server_status($this->db(), function_exists('https') && https());
    }

    public function leistungstest(): array
    {
        brauche($this->ctx, 'admin');
        $r = leistungstest($this->db());
        $this->log('info', 'system', 'Leistungstest: ' . implode(', ', array_map(fn ($e) => $e['titel'] . ' ' . ($e['ms'] ?? '–') . ' ms', $r['ergebnisse'])));
        return $r;
    }

    /** Der ganze Ablauf mit Testkonten – wird danach vollständig zurückgenommen */
    public function funktionstest(): array
    {
        brauche($this->ctx, 'admin');
        $r = funktionstest($this->db());
        $fehler = array_values(array_filter($r['schritte'], fn ($s) => $s['stufe'] === 'fehler'));
        $this->log($r['ok'] ? 'info' : 'fehler', 'system', $r['ok'] ? 'Funktionstest: alles in Ordnung'
            : 'Funktionstest fehlgeschlagen bei „' . $fehler[0]['titel'] . '“: ' . $fehler[0]['text']);
        return $r;
    }

    /** Sicherung zurückspielen (vorher wird der jetzige Stand gesichert); danach müssen sich alle neu anmelden */
    public function sicherungZurueckspielen(mixed $name = null, mixed $bestaetigung = null): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        pruefe(s($bestaetigung) === 'WIEDERHERSTELLEN', 'Zur Bestätigung bitte WIEDERHERSTELLEN eintippen.');
        $datei = sicherung_pfad(s($name));
        pruefe($datei, 'Diese Sicherung gibt es nicht (mehr).', 404);
        pruefe(str_ends_with($datei, ist_mysql($db) ? '.sql' : '.sqlite'), 'Diese Sicherung passt nicht zur Datenbank (SQLite und MySQL lassen sich nicht mischen).');
        $vorher = sichern($db, daten_ordner() . '/backups/honorarnoten-' . date('Y-m-d-His') . '.sqlite');
        try {
            sicherung_einspielen($db, $datei);
        } catch (Throwable $e) {
            protokoll(datenbank(true), 'fehler', 'sicherung', 'Zurückspielen von ' . basename($datei) . ' fehlgeschlagen: ' . $e->getMessage()
                . ' – der Stand davor liegt in ' . basename($vorher), $admin);
            throw new Fehler('Das Zurückspielen ist fehlgeschlagen: ' . $e->getMessage() . ' Der Stand davor ist gesichert (' . basename($vorher) . ').', 500);
        }
        protokoll(datenbank(true), 'warnung', 'sicherung', 'Sicherung zurückgespielt: ' . basename($datei) . ' (Stand davor gesichert als ' . basename($vorher) . ')', $admin);
        return ['vorher' => basename($vorher)];
    }

    /** Wartungsaktionen der Kommandozentrale; liefert eine kurze Meldung */
    public function serverAktion(mixed $aktion = null): string
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $meldung = match (s($aktion)) {
            'mails_senden' => mails_verschicken($db, 50) . ' E-Mails verschickt.',
            'mails_wiederholen' => q($db, 'update mails set versuche = 0, gesperrt_bis = 0 where gesendet_am is null and versuche >= 5')->rowCount()
                . ' fehlgeschlagene E-Mails werden neu versucht.',
            'aufraeumen' => (function () use ($db) { aufraeumen($db); return 'Abgelaufene Sitzungen, alte Protokolleinträge, Messwerte und Abrechnungen nach Ablauf der Aufbewahrungsfrist entfernt.'; })(),
            'artikel_neu' => q($db, 'delete from artikel_listen')->rowCount() . ' gespeicherte Artikellisten verworfen – sie werden beim nächsten Öffnen neu geholt.',
            'sitzungen_beenden' => q($db, 'delete from sitzungen where token_hash <> ?', [token_hash((string) $this->ctx->token)])->rowCount()
                . ' Sitzungen beendet – alle außer dir müssen sich neu anmelden.',
            default => throw new Fehler('Unbekannte Aktion.'),
        };
        $this->log('warnung', 'system', 'Kommandozentrale: ' . $meldung, $admin);
        return $meldung;
    }

    /** Für die Messung im Browser: eine Anfrage mit allem drum und dran (Datenbank, Anmeldung), aber ohne Arbeit */
    public function ping(): array
    {
        ich($this->ctx);
        return ['zeit' => jetzt()];
    }

    /** Engpass-Suche: alle Anfragen der letzten Stunden nach Phasen, Funktionen und Hintergrundarbeit */
    public function anfrageAnalyse(mixed $stunden = 24): array
    {
        brauche($this->ctx, 'admin');
        return anfrage_analyse($this->db(), max(1, min(24 * 7, (int) $stunden)));
    }

    public function dashboard(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $seit = zeit_iso(time() - 7 * 86400);
        $summe = fn ($where) => "(select coalesce(sum(np.betrag_cent), 0) from note_positionen np join noten n on n.id = np.note_id where $where)";
        // alle Zahlen in einer Abfrage (bei der Datenbank auf einem anderen Rechner kostet jede Abfrage eine Runde)
        $z = zeile($db, "select
            (select count(*) from noten where status = 'eingereicht') zu_pruefen,
            (select count(*) from noten where status = 'angenommen') zur_zahlung,
            {$summe("n.status = 'angenommen'")} zur_zahlung_summe,
            {$summe("n.status = 'bezahlt' and n.bezahlt_am >= ?")} bezahlt_jahr,
            (select count(*) from anfragen where status = 'offen') anfragen,
            (select count(*) from nutzer where aktiv = 1) konten,
            (select count(*) from positionen) entwuerfe,
            (select count(*) from protokoll where stufe = 'warnung' and zeit >= ?) warnungen,
            (select count(*) from protokoll where stufe = 'fehler' and zeit >= ?) fehler,
            (select count(*) from mails where gesendet_am is null and versuche < 5) mail_offen,
            (select count(*) from mails where gesendet_am is null and versuche >= 5) mail_fehlgeschlagen",
            [substr(heute_iso(), 0, 4) . '-01-01', $seit, $seit]);
        $sicherungen = sicherungen_liste();
        $mysql = ist_mysql($db);
        $e = mail_einstellungen($db);
        $version = @file_get_contents(__DIR__ . '/../version.txt');
        return [
            'zahlen' => [
                'zu_pruefen' => (int) $z['zu_pruefen'], 'zur_zahlung' => (int) $z['zur_zahlung'], 'zur_zahlung_summe' => euro((int) $z['zur_zahlung_summe']),
                'bezahlt_jahr' => euro((int) $z['bezahlt_jahr']),
                'anfragen' => (int) $z['anfragen'], 'konten' => (int) $z['konten'], 'entwuerfe' => (int) $z['entwuerfe'],
                'warnungen' => (int) $z['warnungen'], 'fehler' => (int) $z['fehler'],
            ],
            'system' => [
                'datenbank' => ($mysql ? 'MySQL/MariaDB ' : 'SQLite ') . $db->getAttribute(PDO::ATTR_SERVER_VERSION),
                'php' => PHP_VERSION,
                'version' => $version !== false ? trim($version) : '',
                'mail' => [
                    'aktiv' => $e['aktiv'],
                    'offen' => (int) $z['mail_offen'],
                    'fehlgeschlagen' => (int) $z['mail_fehlgeschlagen'],
                ],
                'sicherungen' => count($sicherungen),
                'letzte_sicherung' => $sicherungen[0] ?? null,
            ],
            'aktivitaet' => array_map('protokoll_aus_zeile', zeilen($db, 'select * from protokoll order by zeit desc, id desc limit 12')),
        ];
    }

    /** Protokoll mit Filtern; „vor“: Zeitpunkt des letzten geladenen Eintrags (zum Weiterblättern) */
    public function protokoll(mixed $filter = []): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $f = is_array($filter) ? $filter : [];
        $wo = [];
        $p = [];
        if (in_array($f['stufe'] ?? '', PROTOKOLL_STUFEN, true)) { $wo[] = 'stufe = ?'; $p[] = $f['stufe']; }
        if (isset(PROTOKOLL_BEREICHE[$f['bereich'] ?? ''])) { $wo[] = 'bereich = ?'; $p[] = $f['bereich']; }
        $suche = kuerze(tr($f['suche'] ?? ''), 100);
        if ($suche !== '') {
            $wo[] = '(lower(text) like ? or lower(wer) like ?)';
            $like = '%' . mb_strtolower($suche) . '%';
            array_push($p, $like, $like);
        }
        $filterWo = $wo;
        $filterP = $p;
        // weiterblättern nach Zeit und ID – mehrere Einträge können dieselbe Zeit haben
        if (is_string($f['vor'] ?? null) && $f['vor'] !== '') {
            if (is_int($f['vor_id'] ?? null)) { $wo[] = '(zeit < ? or (zeit = ? and id < ?))'; array_push($p, $f['vor'], $f['vor'], $f['vor_id']); }
            else { $wo[] = 'zeit < ?'; $p[] = $f['vor']; }
        }
        $where = $wo ? 'where ' . implode(' and ', $wo) : '';
        $zeilen = zeilen($db, "select * from protokoll $where order by zeit desc, id desc limit 101", $p);
        // Anzahl je Stufe (mit Bereich und Suche, ohne Stufe)
        $ohneStufe = array_values(array_filter($filterWo, fn ($w) => $w !== 'stufe = ?'));
        $ohneStufeP = in_array('stufe = ?', $filterWo, true) ? array_slice($filterP, 1) : $filterP;
        $zaehler = ['alle' => 0] + array_fill_keys(PROTOKOLL_STUFEN, 0);
        foreach (zeilen($db, 'select stufe, count(*) anzahl from protokoll ' . ($ohneStufe ? 'where ' . implode(' and ', $ohneStufe) : '') . ' group by stufe', $ohneStufeP) as $z) {
            $zaehler[$z['stufe']] = (int) $z['anzahl'];
            $zaehler['alle'] += (int) $z['anzahl'];
        }
        return [
            'eintraege' => array_map('protokoll_aus_zeile', array_slice($zeilen, 0, 100)),
            'mehr' => count($zeilen) > 100,
            'zaehler' => $zaehler,
            'bereiche' => PROTOKOLL_BEREICHE,
        ];
    }

    public function sicherungen(): array
    {
        brauche($this->ctx, 'admin');
        return ['liste' => sicherungen_liste(), 'tage' => (int) konfiguration()['backup_tage']];
    }

    public function jetztSichern(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        pruefe(konfiguration()['datenbank'] !== ':memory:', 'Sicherungen sind hier nicht möglich.');
        try {
            $ziel = sichern($db, daten_ordner() . '/backups/honorarnoten-' . date('Y-m-d-His') . '.sqlite');
        } catch (Throwable $e) {
            $this->log('fehler', 'sicherung', 'Sicherung fehlgeschlagen: ' . $e->getMessage());
            throw new Fehler('Die Sicherung ist fehlgeschlagen: ' . $e->getMessage(), 500);
        }
        $this->log('info', 'sicherung', 'Sicherung von Hand erstellt: ' . basename($ziel) . ' (' . groesse_text((int) filesize($ziel)) . ')');
        return sicherungen_liste()[0];
    }

    /** Sicherung als base64 (zum Herunterladen im Browser) – enthält alle Daten, auch IBANs */
    public function sicherungHerunterladen(mixed $name = null): array
    {
        brauche($this->ctx, 'admin');
        $datei = sicherung_pfad(s($name));
        pruefe($datei, 'Diese Sicherung gibt es nicht (mehr).', 404);
        pruefe(filesize($datei) <= 30 * 1024 * 1024, 'Die Sicherung ist zu groß zum Herunterladen über die App. Bitte per SSH oder FTP holen (Ordner app/daten/backups).', 413);
        $this->log('warnung', 'sicherung', 'Sicherung heruntergeladen: ' . basename($datei));
        return ['name' => basename($datei), 'inhalt' => base64_encode((string) file_get_contents($datei))];
    }
}
