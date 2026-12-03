<?php
// Redaktion: prüfen, annehmen, zurückgeben, Beträge korrigieren, Kommentare und Rückfragen. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** API-Funktionen: Redaktion: prüfen, annehmen, zurückgeben, Beträge korrigieren, Kommentare und Rückfragen (in der Klasse Honorare) */
trait HonorareRedaktion
{
    public function alleNoten(): array
    {
        return noten_liste($this->db(), brauche($this->ctx, 'redaktion'));
    }

    /**
     * Liste für Redaktion und Admin: am Server gefiltert und seitenweise (auch bei vielen tausend Abrechnungen schnell).
     * $filter: status, medium, monat, suche, sortierung, limit (bis 200), offset
     */
    public function redaktionListe(mixed $filter = []): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        $f = is_array($filter) ? $filter : [];
        $wo = [];
        $p = [];
        if (isset(STATUS_LABEL[$f['status'] ?? ''])) { $wo[] = 'status = ?'; $p[] = $f['status']; }
        if (ist_medium($f['medium'] ?? '')) { $wo[] = 'medium = ?'; $p[] = $f['medium']; }
        if (preg_match('/^\d{4}-\d{2}$/', s($f['monat'] ?? ''))) { $wo[] = 'monat = ?'; $p[] = $f['monat']; }
        if (!empty($f['rueckfrage'])) $wo[] = 'rueckfrage is not null';
        $suche = mb_strtolower(kuerze(tr($f['suche'] ?? ''), 100));
        if ($suche !== '') {
            $wo[] = '(lower(nummer) like ? or lower(autor_json) like ?)';
            array_push($p, "%$suche%", "%$suche%");
        }
        $where = $wo ? 'where ' . implode(' and ', $wo) : '';
        $limit = max(1, min(200, (int) ($f['limit'] ?? 100)));
        $offset = max(0, (int) ($f['offset'] ?? 0));
        // Zähler je Status für das gewählte Medium, „zu prüfen“ je Medium für den Umschalter, Rückfragen und Monate:
        // alles aus einer gruppierten Abfrage (bei der Datenbank auf einem anderen Rechner kostet jede Abfrage eine Runde)
        $medium = ist_medium($f['medium'] ?? '') ? $f['medium'] : null;
        $zaehler = array_fill_keys(array_keys(STATUS_LABEL), 0);
        $zuPruefen = array_fill_keys(MEDIUM_KEYS, 0);
        $rueckfragen = ['offen' => 0, 'beantwortet' => 0];
        $monate = [];
        foreach (zeilen($db, 'select status, medium, rueckfrage, monat, count(*) anzahl from noten group by status, medium, rueckfrage, monat') as $z) {
            $anzahl = (int) $z['anzahl'];
            $monate[$z['monat']] = true;
            if ($z['status'] === 'eingereicht') $zuPruefen[medium_oder($z['medium'])] += $anzahl;
            if ($medium && $z['medium'] !== $medium) continue; // wie der Listenfilter (medium = ?)
            if (isset($zaehler[$z['status']])) $zaehler[$z['status']] += $anzahl;
            if (isset($rueckfragen[$z['rueckfrage'] ?? ''])) $rueckfragen[$z['rueckfrage']] += $anzahl;
        }
        krsort($monate, SORT_STRING);
        // Anzahl und Summe der gefilterten Liste in einer Abfrage
        $gesamt = zeile($db, "select count(*) anzahl, coalesce(sum((select sum(np.betrag_cent) from note_positionen np where np.note_id = noten.id)), 0) summe
            from noten $where", $p);
        return [
            'noten' => noten_liste($db, $n, $where, $p, REDAKTION_SORTIERUNG[$f['sortierung'] ?? ''] ?? 'eingereicht_am asc', "limit $limit offset $offset"),
            'anzahl' => (int) $gesamt['anzahl'],
            'summe' => euro((int) $gesamt['summe']),
            'zaehler' => $zaehler,
            'zu_pruefen_medium' => $zuPruefen,
            'rueckfragen' => $rueckfragen,
            'monate' => array_slice(array_map('strval', array_keys($monate)), 0, 36),
        ];
    }

    /** Zusatzinfos für die Prüfansicht: Jahressumme der Person, Artikel, die schon anderswo abgerechnet sind */
    public function pruefInfo(mixed $noteId = null): array
    {
        $db = $this->db();
        brauche($this->ctx, 'redaktion');
        $x = note_holen($db, $noteId);
        $jahr = substr($x['monat'], 0, 4);
        $imJahr = $x['autor_id'] ? zeile($db, "select count(*) anzahl, coalesce(sum((select sum(betrag_cent) from note_positionen np where np.note_id = n.id)), 0) summe
            from noten n where n.autor_id = ? and n.monat like ? and n.status <> 'abgelehnt'", [$x['autor_id'], "$jahr-%"]) : null;
        $urls = array_values(array_unique(array_filter(array_column($x['positionen'], 'artikel_url'))));
        $doppelt = [];
        if ($urls) {
            $platz = implode(',', array_fill(0, count($urls), '?'));
            foreach (zeilen($db, "select np.artikel_url, n.nummer from note_positionen np join noten n on n.id = np.note_id
                    where np.artikel_url in ($platz) and n.id <> ? and n.status <> 'abgelehnt'", [...$urls, $x['id']]) as $z) {
                $doppelt[$z['artikel_url']] ??= $z['nummer'];
            }
        }
        return [
            'jahr' => $jahr, 'jahr_anzahl' => (int) ($imJahr['anzahl'] ?? 0), 'jahr_summe' => euro((int) ($imJahr['summe'] ?? 0)),
            'doppelt' => (object) $doppelt,
        ];
    }

    public function note(mixed $noteId = null): array
    {
        $n = ich($this->ctx);
        $note = note_holen($this->db(), $noteId);
        pruefe(darf_sehen($n, $note), 'Dafür fehlt dir die Berechtigung.', 403);
        return sicht($n, $note);
    }

    public function annehmen(mixed $noteId = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        return transaktion($db, function () use ($db, $n, $noteId) {
            $x = note_holen($db, $noteId);
            pruefe(in_array($x['status'], ['eingereicht', 'abgelehnt'], true), 'Diese Prämienabrechnung kann nicht angenommen werden.');
            pruefe(!$x['zurueckgeholt_am'], 'Die Autor:in überarbeitet diese Leistungen bereits in einer neuen Prämienabrechnung.');
            q($db, "update noten set status = 'angenommen', ablehnungsgrund = '', entschieden_am = ?, rueckfrage = null where id = ?", [jetzt(), $x['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'angenommen', ['vorher' => $x['status']]);
            $this->log('info', 'abrechnungen', "Angenommen: {$x['nummer']}");
            $note = note_holen($db, $x['id']);
            autor_benachrichtigen($db, $note, 'angenommen', mail_angenommen_autor($db, $note));
            benachrichtigen($db, 'zur_zahlung', mail_angenommen_buchhaltung($db, $note));
            return true;
        });
    }

    public function ablehnen(mixed $noteId = null, mixed $grund = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        pruefe(!leer($grund), 'Bitte eine Begründung für die Ablehnung angeben.');
        $g = kuerze(tr($grund), 1000);
        return transaktion($db, function () use ($db, $n, $noteId, $g) {
            $x = note_holen($db, $noteId);
            pruefe(in_array($x['status'], ['eingereicht', 'angenommen'], true), 'Diese Prämienabrechnung kann nicht abgelehnt werden.');
            q($db, "update noten set status = 'abgelehnt', ablehnungsgrund = ?, entschieden_am = ?, rueckfrage = null where id = ?", [$g, jetzt(), $x['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'abgelehnt', ['vorher' => $x['status'], 'grund' => $g]);
            $this->log('info', 'abrechnungen', "Zurückgegeben: {$x['nummer']} ($g)");
            // die Leistungen gehen sofort zurück an die Autor:in zum Überarbeiten
            zurueck_an_autor($db, ['ablehnungsgrund' => $g] + $x, $n);
            autor_benachrichtigen($db, $x, 'abgelehnt', mail_abgelehnt_autor($db, $x, $g));
            return true;
        });
    }

    public function betragKorrigieren(mixed $noteId = null, mixed $positionId = null, mixed $betrag = null, mixed $vermerk = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        pruefe(!leer($vermerk), 'Ein Vermerk zur Betragskorrektur ist Pflicht.');
        $neuCent = cent($betrag);
        $v = kuerze(tr($vermerk), 500);
        return transaktion($db, function () use ($db, $n, $noteId, $positionId, $neuCent, $v) {
            $x = note_holen($db, $noteId);
            pruefe($x['status'] !== 'bezahlt', 'Bezahlte Prämienabrechnungen können nicht mehr geändert werden.');
            $p = null;
            foreach ($x['positionen'] as $y) if ($y['id'] === $positionId) $p = $y;
            pruefe($p, 'Diese Position gibt es nicht.', 404);
            pruefe(cent($p['betrag']) !== $neuCent, 'Der Betrag ist unverändert.');
            q($db, 'update note_positionen set betrag_cent = ?, betrag_vermerk = ? where note_id = ? and id = ?', [$neuCent, $v, $x['id'], $p['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'betrag_korrigiert', ['position' => $p['titel'], 'alt' => $p['betrag'], 'neu' => euro($neuCent), 'vermerk' => $v]);
            $this->log('info', 'abrechnungen', "Betrag geändert in {$x['nummer']}: " . eur($p['betrag']) . ' → ' . eur(euro($neuCent)));
            return true;
        });
    }

    /** Haken „geprüft“ der Redaktion an einer Leistung setzen oder entfernen */
    public function positionPruefen(mixed $noteId = null, mixed $positionId = null, mixed $geprueft = true): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        $x = note_holen($db, $noteId);
        pruefe($x['status'] !== 'bezahlt', 'Bezahlte Prämienabrechnungen können nicht mehr geändert werden.');
        $r = q($db, 'update note_positionen set geprueft_von = ?, geprueft_am = ? where note_id = ? and id = ?',
            $geprueft === true ? [anzeigename($n), jetzt(), $x['id'], s($positionId)] : [null, null, $x['id'], s($positionId)]);
        pruefe($r->rowCount() === 1 || wert($db, 'select 1 from note_positionen where note_id = ? and id = ?', [$x['id'], s($positionId)]),
            'Diese Leistung gibt es nicht (mehr).', 404);
        return true;
    }

    public function kommentieren(mixed $noteId = null, mixed $text = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        pruefe(!leer($text), 'Der Kommentar ist leer.');
        $x = note_holen($db, $noteId);
        transaktion($db, function () use ($db, $n, $x, $text) {
            q($db, 'insert into kommentare (id, note_id, verfasser_id, verfasser_name, text, am) values (?, ?, ?, ?, ?, ?)',
                [neue_id(), $x['id'], $n['id'], anzeigename($n), kuerze(tr($text), 2000), jetzt()]);
            verlauf_eintragen($db, $x['id'], $n, 'kommentar');
        });
        return true;
    }

    /** Nachrichten zu einer Abrechnung: für die Autor:in und alle, die die Abrechnung sehen dürfen */
    public function nachrichten(mixed $noteId = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $x = note_holen($db, $noteId);
        pruefe(darf_sehen($n, $x), 'Dafür fehlt dir die Berechtigung.', 403);
        return array_map(fn ($z) => [
            'id' => $z['id'], 'von_name' => $z['von_name'], 'von_redaktion' => (bool) $z['von_redaktion'], 'text' => $z['text'],
            'am' => $z['am'], 'ich' => $z['von_id'] === $n['id'],
        ], zeilen($db, 'select * from nachrichten where note_id = ? order by am, id', [$x['id']]));
    }

    /** Redaktion fragt nach, statt gleich zurückzugeben; die Abrechnung bleibt, wie sie ist */
    public function nachfragen(mixed $noteId = null, mixed $text = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        $t = rueckfrage_text($text);
        return transaktion($db, function () use ($db, $n, $noteId, $t) {
            $x = note_holen($db, $noteId);
            pruefe(in_array($x['status'], ['eingereicht', 'angenommen'], true), 'Rückfragen gehen nur, solange die Abrechnung noch nicht bezahlt oder zurückgegeben ist.');
            nachricht_speichern($db, $x['id'], $n, true, $t);
            q($db, "update noten set rueckfrage = 'offen' where id = ?", [$x['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'rueckfrage');
            autor_benachrichtigen($db, $x, 'rueckfrage', mail_rueckfrage_autor($db, $x, $t, anzeigename($n)));
            return true;
        });
    }

    /** Autor:in antwortet; die Redaktion, die gefragt hat, bekommt eine E-Mail */
    public function rueckfrageBeantworten(mixed $noteId = null, mixed $text = null): bool
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $t = rueckfrage_text($text);
        return transaktion($db, function () use ($db, $n, $noteId, $t) {
            $x = note_holen($db, $noteId);
            pruefe($x['autor_id'] === $n['id'], 'Dafür fehlt dir die Berechtigung.', 403);
            pruefe(in_array($x['status'], ['eingereicht', 'angenommen'], true), 'Diese Abrechnung ist schon erledigt.');
            pruefe((int) wert($db, 'select count(*) from nachrichten where note_id = ?', [$x['id']]) > 0, 'Zu dieser Abrechnung gibt es keine Rückfrage.');
            nachricht_speichern($db, $x['id'], $n, false, $t);
            q($db, "update noten set rueckfrage = 'beantwortet' where id = ?", [$x['id']]);
            verlauf_eintragen($db, $x['id'], $n, 'antwort');
            $mail = mail_rueckfrage_antwort($db, $x, $t);
            foreach (zeilen($db, 'select distinct von_id from nachrichten where note_id = ? and von_redaktion = 1', [$x['id']]) as $z) {
                $r = $z['von_id'] ? nutzer_laden($db, $z['von_id']) : null;
                if ($r && $r['aktiv']) {
                    mail_einreihen($db, $r['email'], $mail);
                    push_einreihen($db, $r['id'], $mail['betreff'], '#/redaktion/' . $x['id']);
                }
            }
            return true;
        });
    }

    /** Redaktion: Rückfrage ist geklärt (ohne Annehmen oder Zurückgeben) */
    public function rueckfrageErledigt(mixed $noteId = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'redaktion');
        $x = note_holen($db, $noteId);
        q($db, 'update noten set rueckfrage = null where id = ?', [$x['id']]);
        verlauf_eintragen($db, $x['id'], $n, 'rueckfrage_erledigt');
        return true;
    }

    public function kommentare(mixed $noteId = null): array
    {
        brauche($this->ctx, 'redaktion');
        return zeilen($this->db(), 'select * from kommentare where note_id = ? order by am', [s($noteId)]);
    }

    public function verlaufVon(mixed $noteId = null): array
    {
        brauche($this->ctx, 'redaktion');
        return array_map(fn ($v) => ['details' => json_decode($v['details']) ?? new stdClass()] + $v,
            zeilen($this->db(), 'select * from verlauf where note_id = ? order by am desc', [s($noteId)]));
    }
}
