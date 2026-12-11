<?php
// Redigieren mitzählen (Knopf, Chrome-Erweiterung, Übersicht für die Redaktion). Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/**
 * Je Person die letzte Abrechnung mit Redigieren (zurückgegebene zählen nicht): eingereicht am, abgerechnet bis,
 * Anzahl Texte. „bis“ ist das Ende des Tages „Redigiert bis“ der Redigier-Beiträge (Wiener Zeit) – wer am 6. für
 * alles bis zum 30. abrechnet, hat die Texte vom 1. bis 6. noch offen. Liegt das Datum nach dem Einreichen, gilt
 * der Zeitpunkt des Einreichens. $nutzerId: nur diese Person, sonst alle. Eine Abfrage.
 * @return array<string, array{am: string, bis: string, anzahl: int}>
 */
function redigier_abrechnungen(PDO $db, ?string $nutzerId = null): array
{
    $nur = $nutzerId === null ? '' : 'and n.autor_id = ?';
    $zeilen = zeilen($db, "select n.autor_id, n.eingereicht_am am, max(np.veroeffentlichung) datum, coalesce(sum(np.anzahl), 0) anzahl
        from noten n join note_positionen np on np.note_id = n.id and np.kategorie = 'redigieren'
        where n.status <> 'abgelehnt' $nur group by n.id, n.autor_id, n.eingereicht_am", $nutzerId === null ? [] : [$nutzerId]);
    $je = [];
    foreach ($zeilen as $z) {
        $alt = $je[$z['autor_id']] ?? null;
        if ($alt && $alt['am'] >= $z['am']) continue;
        $bis = (string) $z['am'];
        if (ist_datum((string) $z['datum'])) {
            $ende = (new DateTimeImmutable($z['datum'] . ' 23:59:59.999', new DateTimeZone('Europe/Vienna')))
                ->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
            if ($ende < $bis) $bis = $ende;
        }
        $je[$z['autor_id']] = ['am' => (string) $z['am'], 'bis' => $bis, 'datum' => (string) $z['datum'], 'anzahl' => (int) $z['anzahl']];
    }
    return $je;
}

/** Bis wann die Person zuletzt abgerechnet hat (siehe redigier_abrechnungen), sonst null */
function redigier_letzte_abrechnung(PDO $db, string $nutzerId): ?string
{
    return redigier_abrechnungen($db, $nutzerId)[$nutzerId]['bis'] ?? null;
}

/**
 * Mein Stand seit der letzten Abrechnung mit Redigieren (nicht seit Monatsbeginn – manche rechnen mehrere Monate
 * auf einmal ab): Anzahl, heute, die letzten Einträge, Betrag (Anzahl × Satz), ab wann gezählt wird.
 */
function redigier_stand(PDO $db, array $n): array
{
    $satz = (float) (einstellungen_laden($db)['honorarsaetze']['college']['redigieren'] ?? SATZ_STANDARD['redigieren']);
    $abr = redigier_abrechnungen($db, $n['id'])[$n['id']] ?? null;
    $seit = $abr['bis'] ?? null;
    $ab = $seit ?? '';
    // anzahl je Eintrag: 1 beim Zählen, bei Nachträgen vom Admin auch mehr oder weniger (abziehen)
    $z = zeile($db, 'select coalesce(sum(anzahl), 0) anzahl, min(erstellt_am) erster, coalesce(sum(case when erstellt_am >= ? then anzahl else 0 end), 0) heute
        from redigier_eintraege where nutzer_id = ? and erstellt_am > ?', [zeit_iso(strtotime('today')), $n['id'], $ab]);
    $anzahl = (int) $z['anzahl'];
    $letzte = zeilen($db, 'select titel, artikel_id, quelle, anzahl, kommentar, nachgetragen_von, erstellt_am from redigier_eintraege where nutzer_id = ? and erstellt_am > ? order by erstellt_am desc limit 8',
        [$n['id'], $ab]);
    return ['monat' => substr(heute_iso(), 0, 7), 'seit' => $seit, 'abgerechnet_bis' => $abr['datum'] ?? null, 'abgerechnet_am' => $abr['am'] ?? null, 'erster' => $z['erster'], 'anzahl' => $anzahl, 'heute' => (int) $z['heute'],
        'satz' => $satz, 'betrag' => round($anzahl * $satz, 2), 'letzte' => $letzte];
}

/**
 * Übersicht für die Redaktion, pro Person (alle mit Redigier-Berechtigung):
 * - offen: gezählt seit der letzten eingereichten Abrechnung mit Redigieren (manche rechnen mehrere Monate auf einmal ab,
 *   z. B. am 3. für drei Monate) – zurückgegebene Abrechnungen zählen nicht als abgerechnet
 * - anzahl: im gewählten Monat gezählt; dazu Summe und die letzten 12 Monate.
 * Feste Anzahl an Abfragen, egal wie viele Personen.
 */
function redigier_uebersicht(PDO $db, string $monat): array
{
    $satz = (float) (einstellungen_laden($db)['honorarsaetze']['college']['redigieren'] ?? SATZ_STANDARD['redigieren']);
    // je Person die letzte Abrechnung mit Redigieren und bis wann sie reicht
    $letzte = redigier_abrechnungen($db);
    // Grenzen als kleine Tabelle in die Abfrage (eine Abfrage, egal wie viele Personen)
    $grenzen = $letzte ? implode(' union all ', array_fill(0, count($letzte), 'select ? autor_id, ? bis')) : "select '' autor_id, '' bis";
    $werte = [];
    foreach ($letzte as $id => $l) array_push($werte, $id, $l['bis']);
    $offen = [];
    foreach (zeilen($db, "select e.nutzer_id, sum(e.anzahl) anzahl, max(e.erstellt_am) zuletzt, sum(case when e.quelle = 'erweiterung' then 1 else 0 end) automatisch,
            sum(case when e.quelle = 'nachtrag' then e.anzahl else 0 end) nachgetragen
            from redigier_eintraege e left join ($grenzen) l on l.autor_id = e.nutzer_id
            where l.bis is null or e.erstellt_am > l.bis group by e.nutzer_id", $werte) as $z) $offen[$z['nutzer_id']] = $z;
    $gezaehlt = [];
    foreach (zeilen($db, 'select nutzer_id, sum(anzahl) anzahl from redigier_eintraege where monat = ? group by nutzer_id', [$monat]) as $z) {
        $gezaehlt[$z['nutzer_id']] = (int) $z['anzahl'];
    }
    $personen = [];
    foreach (zeilen($db, 'select * from nutzer where aktiv = 1') as $z) {
        $n = nutzer_aus_zeile($z);
        if (!darf_redigieren($n) && !isset($offen[$n['id']]) && !isset($gezaehlt[$n['id']])) continue;
        $o = $offen[$n['id']] ?? null;
        $anzahl = $gezaehlt[$n['id']] ?? 0;
        $offenAnzahl = (int) ($o['anzahl'] ?? 0);
        $personen[] = ['nutzer_id' => $n['id'], 'name' => anzeigename($n),
            'offen' => $offenAnzahl, 'offen_betrag' => round($offenAnzahl * $satz, 2), 'automatisch' => (int) ($o['automatisch'] ?? 0),
            'nachgetragen' => (int) ($o['nachgetragen'] ?? 0),
            'zuletzt' => $o['zuletzt'] ?? null,
            'letzte_abrechnung' => isset($letzte[$n['id']]) ? ['am' => $letzte[$n['id']]['am'], 'bis' => $letzte[$n['id']]['datum'], 'anzahl' => $letzte[$n['id']]['anzahl']] : null,
            'anzahl' => $anzahl, 'betrag' => round($anzahl * $satz, 2)];
    }
    usort($personen, fn ($a, $b) => $b['offen'] <=> $a['offen'] ?: $b['anzahl'] <=> $a['anzahl'] ?: strcmp($a['name'], $b['name']));
    // Verlauf: 12 Monate bis zum gewählten
    $monate = [];
    $t = strtotime($monat . '-01');
    for ($i = 11; $i >= 0; $i--) $monate[] = date('Y-m', strtotime("-$i month", $t));
    $proMonat = [];
    foreach (zeilen($db, 'select monat, sum(anzahl) anzahl, count(distinct nutzer_id) personen from redigier_eintraege where monat >= ? and monat <= ? group by monat',
        [$monate[0], $monat]) as $z) $proMonat[$z['monat']] = $z;
    $verlauf = array_map(fn ($m) => ['monat' => $m, 'anzahl' => (int) ($proMonat[$m]['anzahl'] ?? 0), 'personen' => (int) ($proMonat[$m]['personen'] ?? 0)], $monate);
    $summe = array_sum(array_column($personen, 'anzahl'));
    $summeOffen = array_sum(array_column($personen, 'offen'));
    // manuelle Nachträge der Admins (die letzten 20), damit nachvollziehbar bleibt, wer was warum geändert hat
    $nachtraege = zeilen($db, "select e.id, e.nutzer_id, e.monat, e.anzahl, e.kommentar, e.nachgetragen_von von, e.erstellt_am am, n.vorname, n.nachname, n.email
        from redigier_eintraege e left join nutzer n on n.id = e.nutzer_id where e.quelle = 'nachtrag' order by e.erstellt_am desc limit 20");
    $nachtraege = array_map(fn ($z) => ['id' => $z['id'], 'nutzer_id' => $z['nutzer_id'],
        'name' => trim(($z['vorname'] ?? '') . ' ' . ($z['nachname'] ?? '')) ?: ($z['email'] ?? ''),
        'monat' => $z['monat'], 'anzahl' => (int) $z['anzahl'], 'kommentar' => $z['kommentar'], 'von' => $z['von'], 'am' => $z['am']], $nachtraege);
    return ['monat' => $monat, 'satz' => $satz, 'personen' => $personen, 'nachtraege' => $nachtraege,
        'summe' => ['anzahl' => $summe, 'betrag' => round($summe * $satz, 2)],
        'offen' => ['anzahl' => $summeOffen, 'betrag' => round($summeOffen * $satz, 2)],
        'verlauf' => $verlauf, 'stand' => jetzt()];
}

/** API-Funktionen: Redigieren mitzählen (Knopf, Chrome-Erweiterung, Übersicht für die Redaktion) (in der Klasse Honorare) */
trait HonorareRedigieren
{
    /** Nur mit Berechtigung „Redigieren“ und wenn der Admin den Zähler eingeschaltet hat */
    private function redigierer(): array
    {
        $n = ich($this->ctx);
        pruefe(einstellungen_laden($this->db())['redigier_zaehler'], 'Der Redigier-Zähler ist noch nicht eingeschaltet (Admin → Einstellungen).', 403);
        pruefe(darf_redigieren($n), 'Redigieren ist für dein Konto nicht freigeschaltet.', 403);
        return $n;
    }

    /** Einen redigierten Text dazuzählen (Knopf in „Mein Monat“ oder Kurzbefehl am Handy) */
    /**
     * Einen Text zählen. $vorgang: Kennung vom Gerät (zufällig) – wird ein Klick nach einem Verbindungsabbruch
     * nochmal geschickt, zählt er trotzdem nur einmal.
     */
    public function redigiertZaehlen(mixed $quelle = 'knopf', mixed $vorgang = null): array
    {
        $db = $this->db();
        $n = $this->redigierer();
        $id = neue_id();
        if ($vorgang !== null) {
            pruefe(is_string($vorgang) && preg_match('/^[A-Za-z0-9_-]{8,34}$/', $vorgang), 'Ungültige Kennung.');
            $id = 'k_' . $vorgang;
            if (wert($db, 'select 1 from redigier_eintraege where id = ?', [$id])) return redigier_stand($db, $n);
        }
        try {
            q($db, 'insert into redigier_eintraege (id, nutzer_id, monat, quelle, erstellt_am) values (?, ?, ?, ?, ?)',
                [$id, $n['id'], substr(heute_iso(), 0, 7), in_array($quelle, ['knopf', 'kurzbefehl'], true) ? $quelle : 'knopf', jetzt()]);
        } catch (PDOException $e) {
            // derselbe Vorgang kam gleichzeitig zweimal an: zählt einmal
            if ($vorgang === null || !wert($db, 'select 1 from redigier_eintraege where id = ?', [$id])) throw $e;
        }
        return redigier_stand($db, $n);
    }

    /** Den zuletzt gezählten Text wieder abziehen (vertippt) – nur, was noch nicht abgerechnet ist */
    public function redigiertRueckgaengig(): array
    {
        $db = $this->db();
        $n = $this->redigierer();
        // Nachträge vom Admin nimmt nur der Admin zurück
        $id = wert($db, "select id from redigier_eintraege where nutzer_id = ? and erstellt_am > ? and quelle <> 'nachtrag' order by erstellt_am desc limit 1",
            [$n['id'], redigier_letzte_abrechnung($db, $n['id']) ?? '']);
        pruefe($id, 'Seit der letzten Abrechnung ist noch nichts gezählt.');
        q($db, 'delete from redigier_eintraege where id = ?', [$id]);
        return redigier_stand($db, $n);
    }

    public function redigierStand(): array
    {
        return redigier_stand($this->db(), $this->redigierer());
    }

    /** Von der Chrome-Erweiterung: dieser Artikel wurde redigiert – jeder Artikel zählt pro Monat einmal */
    public function redigiertMelden(mixed $artikelId = null, mixed $titel = ''): array
    {
        $db = $this->db();
        $n = $this->redigierer();
        $id = s($artikelId);
        pruefe(preg_match('/^[A-Za-z0-9_-]{1,40}$/', $id) === 1, 'Ungültige Artikel-Nummer.');
        $monat = substr(heute_iso(), 0, 7);
        $neu = !wert($db, 'select 1 from redigier_eintraege where nutzer_id = ? and monat = ? and artikel_id = ?', [$n['id'], $monat, $id]);
        if ($neu) {
            try {
                q($db, 'insert into redigier_eintraege (id, nutzer_id, monat, artikel_id, titel, quelle, erstellt_am) values (?, ?, ?, ?, ?, ?, ?)',
                    [neue_id(), $n['id'], $monat, $id, kuerze(tr($titel), 300), 'erweiterung', jetzt()]);
            } catch (PDOException) {
                $neu = false; // gleichzeitig schon gezählt
            }
        }
        return ['neu' => $neu] + redigier_stand($db, $n);
    }

    /** Für die Redaktion: wie viel diesen (oder einen anderen) Monat schon redigiert wurde, pro Person, und der Verlauf */
    public function redigierUebersicht(mixed $monat = null): array
    {
        $db = $this->db();
        brauche($this->ctx, 'redaktion');
        pruefe(einstellungen_laden($db)['redigier_zaehler'], 'Der Redigier-Zähler ist noch nicht eingeschaltet (Admin → Einstellungen).', 403);
        $m = s($monat) ?: substr(heute_iso(), 0, 7);
        pruefe(preg_match('/^20\d{2}-(0[1-9]|1[0-2])$/', $m) === 1, 'Ungültiger Monat.');
        return redigier_uebersicht($db, $m) + ['darf_nachtragen' => ist_admin(ich($this->ctx))];
    }

    /**
     * Nur Admins: bei einer Person Texte nachtragen (vergessen zu zählen) oder abziehen (falsch gezählt) – mit
     * Pflicht-Kommentar. Bleibt als eigener Eintrag sichtbar (wer, wann, warum) und zählt ab jetzt als offen;
     * $monat ist der Monat, in dem redigiert wurde (für den Verlauf).
     */
    public function redigierNachtragen(mixed $nutzerId = null, mixed $anzahl = null, mixed $kommentar = '', mixed $monat = null): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        pruefe(einstellungen_laden($db)['redigier_zaehler'], 'Der Redigier-Zähler ist noch nicht eingeschaltet (Admin → Einstellungen).', 403);
        $person = zeile($db, 'select * from nutzer where id = ?', [s($nutzerId)]);
        pruefe($person, 'Diese Person gibt es nicht.');
        $person = nutzer_aus_zeile($person);
        pruefe(is_int($anzahl) || (is_string($anzahl) && preg_match('/^[+-]?\d{1,3}$/', $anzahl)), 'Bitte eine ganze Zahl angeben (z. B. 3 oder -2).');
        $anzahl = (int) $anzahl;
        pruefe($anzahl !== 0 && abs($anzahl) <= 500, 'Bitte eine Anzahl zwischen -500 und 500 angeben, nicht 0.');
        $text = kuerze(tr($kommentar), 500);
        pruefe(mb_strlen($text) >= 3, 'Bitte im Kommentar kurz angeben, was falsch war.');
        $jetzt = substr(heute_iso(), 0, 7);
        $m = s($monat) ?: $jetzt;
        pruefe(preg_match('/^20\d{2}-(0[1-9]|1[0-2])$/', $m) === 1 && $m <= $jetzt, 'Ungültiger Monat.');
        if ($anzahl < 0) {
            $offen = (int) wert($db, 'select coalesce(sum(anzahl), 0) from redigier_eintraege where nutzer_id = ? and erstellt_am > ?',
                [$person['id'], redigier_letzte_abrechnung($db, $person['id']) ?? '']);
            pruefe($offen + $anzahl >= 0, "Bei {$person['vorname']} sind nur $offen " . ($offen === 1 ? 'Text' : 'Texte') . ' offen – mehr lässt sich nicht abziehen.');
            $imMonat = (int) wert($db, 'select coalesce(sum(anzahl), 0) from redigier_eintraege where nutzer_id = ? and monat = ?', [$person['id'], $m]);
            pruefe($imMonat + $anzahl >= 0, "Im gewählten Monat sind nur $imMonat " . ($imMonat === 1 ? 'Text' : 'Texte') . ' gezählt.');
        }
        q($db, 'insert into redigier_eintraege (id, nutzer_id, monat, quelle, anzahl, kommentar, nachgetragen_von, erstellt_am) values (?, ?, ?, ?, ?, ?, ?, ?)',
            [neue_id(), $person['id'], $m, 'nachtrag', $anzahl, $text, anzeigename($admin), jetzt()]);
        $this->log('info', 'redigieren', sprintf('Redigier-Zähler bei %s: %+d (%s) – %s', anzeigename($person), $anzahl, $m, $text));
        return redigier_uebersicht($db, $m) + ['darf_nachtragen' => true];
    }

    /** Persönlicher Schlüssel für die Chrome-Erweiterung: gibt es einen, wann zuletzt benutzt? */
    public function redigierSchluessel(): array
    {
        $n = $this->redigierer();
        $z = zeile($this->db(), "select erstellt_am, zuletzt_am from api_schluessel where nutzer_id = ? and zweck = 'redigieren'", [$n['id']]);
        return ['vorhanden' => (bool) $z, 'erstellt_am' => $z['erstellt_am'] ?? null, 'zuletzt_am' => $z['zuletzt_am'] ?? null];
    }

    /** Neuen Schlüssel erstellen (der alte gilt dann nicht mehr) – wird nur jetzt einmal angezeigt */
    public function redigierSchluesselErstellen(): array
    {
        $db = $this->db();
        $n = $this->redigierer();
        $schluessel = 'hn_' . rtrim(strtr(base64_encode(random_bytes(30)), '+/', '-_'), '=');
        transaktion($db, function () use ($db, $n, $schluessel) {
            q($db, "delete from api_schluessel where nutzer_id = ? and zweck = 'redigieren'", [$n['id']]);
            q($db, 'insert into api_schluessel (id, nutzer_id, hash, zweck, erstellt_am) values (?, ?, ?, ?, ?)',
                [neue_id(), $n['id'], token_hash($schluessel), 'redigieren', jetzt()]);
        });
        $this->log('info', 'konto', 'Schlüssel für die Chrome-Erweiterung erstellt');
        return ['schluessel' => $schluessel, 'adresse' => aktuelle_adresse()];
    }

    public function redigierSchluesselWiderrufen(): bool
    {
        $n = ich($this->ctx);
        q($this->db(), "delete from api_schluessel where nutzer_id = ? and zweck = 'redigieren'", [$n['id']]);
        return true;
    }
}
