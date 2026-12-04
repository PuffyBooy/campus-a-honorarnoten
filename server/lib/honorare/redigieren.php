<?php
// Redigieren mitzählen (Knopf, Chrome-Erweiterung, Übersicht für die Redaktion). Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** Wann die Person zuletzt eine Abrechnung mit Redigieren eingereicht hat (zurückgegebene zählen nicht), sonst null */
function redigier_letzte_abrechnung(PDO $db, string $nutzerId): ?string
{
    $am = wert($db, "select max(n.eingereicht_am) from noten n where n.autor_id = ? and n.status <> 'abgelehnt'
        and exists (select 1 from note_positionen np where np.note_id = n.id and np.kategorie = 'redigieren')", [$nutzerId]);
    return $am ? (string) $am : null;
}

/**
 * Mein Stand seit der letzten Abrechnung mit Redigieren (nicht seit Monatsbeginn – manche rechnen mehrere Monate
 * auf einmal ab): Anzahl, heute, die letzten Einträge, Betrag (Anzahl × Satz), ab wann gezählt wird.
 */
function redigier_stand(PDO $db, array $n): array
{
    $satz = (float) (einstellungen_laden($db)['honorarsaetze']['college']['redigieren'] ?? SATZ_STANDARD['redigieren']);
    $seit = redigier_letzte_abrechnung($db, $n['id']);
    $ab = $seit ?? '';
    $z = zeile($db, 'select count(*) anzahl, min(erstellt_am) erster, sum(case when erstellt_am >= ? then 1 else 0 end) heute
        from redigier_eintraege where nutzer_id = ? and erstellt_am > ?', [zeit_iso(strtotime('today')), $n['id'], $ab]);
    $anzahl = (int) $z['anzahl'];
    $letzte = zeilen($db, 'select titel, artikel_id, quelle, erstellt_am from redigier_eintraege where nutzer_id = ? and erstellt_am > ? order by erstellt_am desc limit 8',
        [$n['id'], $ab]);
    return ['monat' => substr(heute_iso(), 0, 7), 'seit' => $seit, 'erster' => $z['erster'], 'anzahl' => $anzahl, 'heute' => (int) $z['heute'],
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
    // je Person die letzte Abrechnung mit Redigieren (Zeitpunkt der Einreichung)
    $letzte_sql = "select n.autor_id, max(n.eingereicht_am) bis from noten n
            where n.status <> 'abgelehnt' and exists (select 1 from note_positionen np where np.note_id = n.id and np.kategorie = 'redigieren')
            group by n.autor_id";
    $letzte = [];
    foreach (zeilen($db, "select n.autor_id, n.eingereicht_am bis, coalesce(sum(np.anzahl), 0) anzahl
            from noten n join note_positionen np on np.note_id = n.id and np.kategorie = 'redigieren'
            join ($letzte_sql) l on l.autor_id = n.autor_id and l.bis = n.eingereicht_am
            where n.status <> 'abgelehnt' group by n.autor_id, n.eingereicht_am") as $z) {
        $letzte[$z['autor_id']] = ['am' => $z['bis'], 'anzahl' => (int) $z['anzahl']];
    }
    $offen = [];
    foreach (zeilen($db, "select e.nutzer_id, count(*) anzahl, max(e.erstellt_am) zuletzt, sum(case when e.quelle = 'erweiterung' then 1 else 0 end) automatisch
            from redigier_eintraege e left join ($letzte_sql) l on l.autor_id = e.nutzer_id
            where l.bis is null or e.erstellt_am > l.bis group by e.nutzer_id") as $z) $offen[$z['nutzer_id']] = $z;
    $gezaehlt = [];
    foreach (zeilen($db, 'select nutzer_id, count(*) anzahl from redigier_eintraege where monat = ? group by nutzer_id', [$monat]) as $z) {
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
            'zuletzt' => $o['zuletzt'] ?? null, 'letzte_abrechnung' => $letzte[$n['id']] ?? null,
            'anzahl' => $anzahl, 'betrag' => round($anzahl * $satz, 2)];
    }
    usort($personen, fn ($a, $b) => $b['offen'] <=> $a['offen'] ?: $b['anzahl'] <=> $a['anzahl'] ?: strcmp($a['name'], $b['name']));
    // Verlauf: 12 Monate bis zum gewählten
    $monate = [];
    $t = strtotime($monat . '-01');
    for ($i = 11; $i >= 0; $i--) $monate[] = date('Y-m', strtotime("-$i month", $t));
    $proMonat = [];
    foreach (zeilen($db, 'select monat, count(*) anzahl, count(distinct nutzer_id) personen from redigier_eintraege where monat >= ? and monat <= ? group by monat',
        [$monate[0], $monat]) as $z) $proMonat[$z['monat']] = $z;
    $verlauf = array_map(fn ($m) => ['monat' => $m, 'anzahl' => (int) ($proMonat[$m]['anzahl'] ?? 0), 'personen' => (int) ($proMonat[$m]['personen'] ?? 0)], $monate);
    $summe = array_sum(array_column($personen, 'anzahl'));
    $summeOffen = array_sum(array_column($personen, 'offen'));
    return ['monat' => $monat, 'satz' => $satz, 'personen' => $personen,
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
        $id = wert($db, 'select id from redigier_eintraege where nutzer_id = ? and erstellt_am > ? order by erstellt_am desc limit 1',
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
        return redigier_uebersicht($db, $m);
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
