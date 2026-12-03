<?php
// Buchhaltung: offene und bezahlte Prämienabrechnungen, Kontoauszug, Zahlungskonto, Zahlungsavis, PDF mailen. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

function zahlungskonto_laden(PDO $db): array
{
    $k = json_decode((string) wert($db, "select wert from einstellungen where schluessel = 'zahlungskonto'"), true);
    $leer = ['name' => '', 'iban' => '', 'bic' => ''];
    return array_merge($leer, is_array($k) ? array_intersect_key($k, $leer) : []);
}

/** API-Funktionen: Buchhaltung: offene und bezahlte Prämienabrechnungen, Kontoauszug, Zahlungskonto, Zahlungsavis, PDF mailen (in der Klasse Honorare) */
trait HonorareZahlung
{
    /** Summe und Anzahl der im laufenden Jahr bezahlten Prämienabrechnungen (ohne die ganzen Abrechnungen zu laden) */
    public function ausgezahltImJahr(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'buchhaltung');
        $seit = substr(heute_iso(), 0, 4) . '-01-01';
        return [
            'anzahl' => (int) wert($db, "select count(*) from noten where status = 'bezahlt' and bezahlt_am >= ?", [$seit]),
            'summe' => euro((int) wert($db, "select coalesce(sum(np.betrag_cent), 0) from note_positionen np join noten n on n.id = np.note_id
                where n.status = 'bezahlt' and n.bezahlt_am >= ?", [$seit])),
        ];
    }

    public function offeneZahlungen(): array
    {
        return noten_liste($this->db(), brauche($this->ctx, 'buchhaltung'), "where status = 'angenommen'", [], 'entschieden_am');
    }

    public function bezahlteNoten(mixed $monat = null): array
    {
        $n = brauche($this->ctx, 'buchhaltung');
        pruefe(preg_match('/^\d{4}-\d{2}$/', s($monat)), 'Ungültiger Monat.');
        return noten_liste($this->db(), $n, "where status = 'bezahlt' and bezahlt_am like ?", [s($monat) . '-%'], 'bezahlt_am, nummer');
    }

    /** Bezahlte Noten ab einem Zahlungsdatum ("JJJJ-MM-TT"), z. B. für die letzten Wochen */
    public function bezahlteNotenSeit(mixed $datum = null): array
    {
        $n = brauche($this->ctx, 'buchhaltung');
        pruefe(preg_match('/^\d{4}-\d{2}-\d{2}$/', s($datum)), 'Ungültiges Datum.');
        return noten_liste($this->db(), $n, "where status = 'bezahlt' and bezahlt_am >= ?", [s($datum)], 'bezahlt_am, nummer');
    }

    /**
     * Kontoauszug (CAMT, z. B. aus George oder ELBA) abgleichen: welche Überweisungen gehören zu welchen
     * Prämienabrechnungen? Ändert nichts – markiert wird danach mit alleAlsBezahltMarkieren (Buchungsdatum).
     */
    public function kontoauszugAbgleichen(mixed $inhalt = null): array
    {
        $db = $this->db();
        brauche($this->ctx, 'buchhaltung');
        $buchungen = kontoauszug_lesen(s($inhalt));
        // offene und im letzten Jahr bezahlte (die werden als „schon bezahlt“ angezeigt)
        $noten = array_map(fn ($z) => ['betrag' => euro((int) $z['cent'])] + $z, zeilen($db, "select n.id, n.nummer, n.status,
                coalesce((select sum(np.betrag_cent) from note_positionen np where np.note_id = n.id), 0) cent
            from noten n where n.status = 'angenommen' or (n.status = 'bezahlt' and n.bezahlt_am >= ?)
            order by n.status, n.nummer", [date('Y-m-d', time() - 400 * 86400)]));
        $r = kontoauszug_abgleichen($buchungen, $noten);
        $this->log('info', 'zahlung', sprintf('Kontoauszug abgeglichen: %d Buchungen, %d passende Prämienabrechnungen',
            count($buchungen), count(array_filter($r['treffer'], fn ($t) => $t['passt'] && $t['status'] === 'angenommen'))));
        return ['buchungen' => count($buchungen), 'abgaenge' => count(array_filter($buchungen, fn ($b) => $b['abgang']))] + $r;
    }

    public function alsBezahltMarkieren(mixed $noteId = null, mixed $datum = null): array
    {
        return $this->alleAlsBezahltMarkieren([$noteId], $datum)[0];
    }

    /** Mehrere Noten auf einmal als bezahlt markieren (z. B. eine ganze Woche): alle oder keine */
    public function alleAlsBezahltMarkieren(mixed $noteIds = null, mixed $datum = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'buchhaltung');
        $d = s($datum);
        pruefe(ist_datum($d) && $d <= heute_iso(), 'Bitte ein gültiges Zahlungsdatum angeben (nicht in der Zukunft).');
        pruefe(is_array($noteIds) && $noteIds && count($noteIds) <= 500, 'Bitte mindestens eine Prämienabrechnung auswählen.');
        return transaktion($db, fn () => array_map(function ($noteId) use ($db, $n, $d) {
            $x = note_holen($db, $noteId);
            pruefe($x['status'] === 'angenommen', $x['nummer'] . ': Nur angenommene Prämienabrechnungen können als bezahlt markiert werden.');
            // eine offene Rückfrage ist mit der Zahlung erledigt (wie bei Annehmen/Zurückgeben)
            q($db, "update noten set status = 'bezahlt', bezahlt_am = ?, rueckfrage = null where id = ?", [$d, $x['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'bezahlt', ['datum' => $d]);
            $this->log('info', 'zahlung', "Als bezahlt markiert: {$x['nummer']} ($d)");
            $note = note_holen($db, $x['id']);
            autor_benachrichtigen($db, $note, 'bezahlt', mail_bezahlt_autor($db, $note, $d));
            return sicht($n, $note);
        }, array_values($noteIds)));
    }

    /** Zahlungsavis (PDF, base64) einer bezahlten Abrechnung – für die Autor:in selbst und die Buchhaltung */
    public function zahlungsavis(mixed $noteId = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $note = note_holen($db, $noteId);
        pruefe($note['autor_id'] === $n['id'] || hat($n, 'buchhaltung'), 'Dafür fehlt dir die Berechtigung.', 403);
        pruefe($note['status'] === 'bezahlt', 'Ein Zahlungsavis gibt es erst, wenn die Prämienabrechnung bezahlt ist.');
        return ['name' => zahlungsavis_name($note), 'inhalt' => base64_encode(zahlungsavis_pdf($note, (string) $note['bezahlt_am']))];
    }

    /** Konto, von dem die Sammelüberweisung (SEPA) abgeht – nur Buchhaltung und Admin */
    public function zahlungskonto(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'buchhaltung');
        return zahlungskonto_laden($db);
    }

    public function zahlungskontoSpeichern(mixed $daten = []): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $d = is_array($daten) ? $daten : [];
        $konto = ['name' => kuerze(tr($d['name'] ?? ''), 70), 'iban' => iban_normalisieren($d['iban'] ?? ''), 'bic' => bic_normalisieren($d['bic'] ?? '')];
        // ganz leer = Konto entfernen
        if ($konto['iban'] !== '' || $konto['name'] !== '' || $konto['bic'] !== '') {
            pruefe($konto['name'] !== '', 'Bitte den Namen des Kontoinhabers angeben.');
            pruefe(iban_fehler($konto['iban']) === null, 'IBAN des Zahlungskontos: ' . iban_fehler($konto['iban']));
            pruefe(bic_gueltig($konto['bic']), 'Der BIC des Zahlungskontos ist ungültig.');
        }
        upsert($db, 'einstellungen', ['schluessel' => 'zahlungskonto', 'wert' => json_text($konto)], ['schluessel']);
        $this->log('warnung', 'einstellungen', 'Zahlungskonto geändert: ' . ($konto['iban'] !== '' ? $konto['name'] . ', IBAN …' . substr($konto['iban'], -4) : 'entfernt'));
        return zahlungskonto_laden($db);
    }

    /** PDF (im Browser erstellt) als Anhang an die eigene E-Mail-Adresse schicken */
    public function pdfMailen(mixed $dateiname = null, mixed $inhalt = null, mixed $titel = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'buchhaltung');
        $e = mail_einstellungen($db);
        pruefe($e['aktiv'], 'Der E-Mail-Versand ist nicht eingerichtet (Admin → E-Mail).');
        $name = s($dateiname);
        pruefe(preg_match('/^[\w.-]{1,100}\.pdf$/', $name) === 1, 'Ungültiger Dateiname.');
        $pdf = base64_decode(s($inhalt), true);
        pruefe($pdf !== false && str_starts_with($pdf, '%PDF-'), 'Die Datei ist kein PDF.');
        pruefe(strlen($pdf) <= PDF_MAX, 'Das PDF ist zu groß zum Verschicken. Bitte herunterladen.', 413);
        try {
            mail_sofort($e, $n['email'], mail_pdf($db, $n['vorname'], kuerze(tr($titel), 200) ?: $name, $name), [[$name, 'application/pdf', $pdf]]);
        } catch (Throwable $f) {
            $this->log('fehler', 'mail', 'PDF-Mail nicht verschickt: ' . $f->getMessage());
            throw new Fehler('E-Mail konnte nicht verschickt werden: ' . $f->getMessage(), 502);
        }
        $this->log('info', 'zahlung', "PDF per E-Mail an sich geschickt: $name");
        return ['an' => $n['email']];
    }
}
