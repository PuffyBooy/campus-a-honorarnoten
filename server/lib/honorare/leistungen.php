<?php
// Autor:innen: Leistungen sammeln, Nachweise, Nummern, Prämienabrechnungen einreichen und zurückholen. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** API-Funktionen: Autor:innen: Leistungen sammeln, Nachweise, Nummern, Prämienabrechnungen einreichen und zurückholen (in der Klasse Honorare) */
trait HonorareLeistungen
{
    public function meineLeistungen(): array
    {
        $n = brauche($this->ctx, 'autor');
        return nachweise_anhaengen($this->db(), array_map(
            fn ($p) => position_aus_zeile($p + ['betrag_eingereicht_cent' => $p['betrag_cent'], 'betrag_vermerk' => '']),
            zeilen($this->db(), 'select * from positionen where autor_id = ? order by veroeffentlichung, erstellt_am', [$n['id']]),
        ));
    }

    /** Liefert die Id der Leistung (für Nachweise zu einer neuen Leistung) */
    public function leistungSpeichern(mixed $daten = []): string
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $d = is_array($daten) ? $daten : [];
        $kat = $d['kategorie'] ?? null;
        $istKolumne = $kat === 'kolumne';
        // Redigieren (nur campus a college): Anzahl der Texte × Satz pro Text
        $istRedigieren = $kat === 'redigieren';
        $anzahl = $istRedigieren ? zahl($d['anzahl'] ?? null) : 0.0;
        $p = [
            'kategorie' => $kat,
            'art' => $kat === 'ausserordentlich' ? art_normalisieren($d['art'] ?? '') : '',
            'kolumnenart' => $istKolumne ? art_normalisieren($d['kolumnenart'] ?? '') : '',
            'titel' => kuerze(tr($d['titel'] ?? '') ?: ($istRedigieren && $anzahl !== null ? 'Redigieren (' . text_anzahl($anzahl) . ')' : ''), 200),
            // Drehs und Schnitte stehen nicht als Artikel auf der Webseite
            'artikel_url' => $istRedigieren || in_array($kat, ['dreh', 'schnitt'], true) ? '' : artikel_adresse($d['artikel_url'] ?? ''),
            // ohne Angabe: das (erste) Medium mit Profil-Link
            'medium' => $istRedigieren ? 'college' : ($d['medium'] ?? (verbundene_medien($n['profil'])[0] ?? 'college')),
            'veroeffentlichung' => s($d['veroeffentlichung'] ?? ''),
            'ausgabe' => kuerze(tr($d['ausgabe'] ?? ''), 100),
            'vereinbart_mit' => $kat === 'ausserordentlich' ? kuerze(tr($d['vereinbart_mit'] ?? ''), 100) : '',
            'notiz' => kuerze(tr($d['notiz'] ?? ''), 1000),
        ];
        pruefe(is_string($kat) && isset(KATEGORIE_LABEL[$kat]), 'Bitte wählen, was für ein Beitrag es ist.');
        if ($istRedigieren) {
            pruefe(darf_redigieren($n), 'Redigieren ist für dein Konto nicht freigeschaltet. Bitte wende dich an den Admin.', 403);
            pruefe($anzahl !== null && floor($anzahl) === $anzahl && $anzahl >= 1 && $anzahl <= 1000, 'Bitte die Anzahl der redigierten Texte angeben (1 bis 1000).');
        }
        $anzahl = (int) $anzahl;
        pruefe(!leer($p['titel']), 'Bitte den Titel des Beitrags angeben.');
        if ($kat === 'ausserordentlich') pruefe(!leer($p['art']), 'Bitte die Art der Anerkennungsprämie angeben.');
        pruefe(ist_medium($p['medium']), 'Bitte wählen, ob für campus a college oder campus a master.');
        pruefe($istRedigieren || in_array($kat, SATZ_KATEGORIEN[$p['medium']], true), $p['medium'] === 'campus-a'
            ? 'Honorierte Beiträge und Kolumnen gibt es nur bei campus a college. Bitte eine andere Art wählen.'
            : '„' . KATEGORIE_LABEL[$kat] . '“ gibt es nur bei campus a master. Bitte eine andere Art wählen.');
        // nur Medien mit Profil-Link (Redigieren: Rolle vom Admin, immer campus a college); eine ältere Leistung darf ihr Medium behalten
        $id = isset($d['id']) && $d['id'] !== '' && $d['id'] !== null ? s($d['id']) : null;
        $bisher = $id ? wert($db, 'select medium from positionen where id = ? and autor_id = ?', [$id, $n['id']]) : false;
        pruefe($istRedigieren || in_array($p['medium'], verbundene_medien($n['profil']), true) || $bisher === $p['medium'], nicht_verbunden($p['medium']));
        if ($p['artikel_url'] !== '') {
            pruefe(medium_von_artikel($p['artikel_url']) === $p['medium'],
                'Der Link zum Artikel ist ungültig (erwartet: ein Artikel auf ' . MEDIEN[$p['medium']]['seite'] . ').');
            pruefe(!isset(verwendete_artikel($db, $n['id'], $id)[$p['artikel_url']]), ARTIKEL_DOPPELT);
        }
        pruefe(ist_datum($p['veroeffentlichung']), 'Bitte das Datum der Veröffentlichung angeben.');
        if ($kat === 'ausserordentlich') pruefe(!leer($p['vereinbart_mit']), 'Bitte angeben, mit wem aus der Redaktion die Anerkennungsprämie vereinbart wurde.');
        // Redigieren: Betrag rechnet der Server aus (Anzahl × eingestellter Satz pro Text)
        $betragCent = $istRedigieren ? $anzahl * cent(einstellungen_laden($db)['honorarsaetze']['college']['redigieren']) : cent($d['betrag'] ?? null);
        $werte = [$kat, $p['art'], $p['kolumnenart'], $p['titel'], $p['veroeffentlichung'], $p['ausgabe'], $p['vereinbart_mit'], $p['notiz'],
            $betragCent, $p['artikel_url'], $p['medium'], $anzahl];
        if ($id) {
            $r = q($db, 'update positionen set kategorie = ?, art = ?, kolumnenart = ?, titel = ?, veroeffentlichung = ?, ausgabe = ?,
                    vereinbart_mit = ?, notiz = ?, betrag_cent = ?, artikel_url = ?, medium = ?, anzahl = ?, geaendert_am = ? where id = ? and autor_id = ?',
                [...$werte, jetzt(), $id, $n['id']]);
            pruefe($r->rowCount() === 1, 'Diese Leistung gibt es nicht (mehr).', 404);
            // nicht mehr Redigieren: Nachweise gehören nicht mehr dazu
            if (!$istRedigieren) q($db, 'delete from nachweise where position_id = ?', [$id]);
            return $id;
        }
        pruefe((int) wert($db, 'select count(*) from positionen where autor_id = ?', [$n['id']]) < 500, 'Zu viele gespeicherte Leistungen.');
        $id = neue_id();
        q($db, 'insert into positionen (id, autor_id, kategorie, art, kolumnenart, titel, veroeffentlichung, ausgabe, vereinbart_mit,
                notiz, betrag_cent, artikel_url, medium, anzahl, erstellt_am) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $n['id'], ...$werte, jetzt()]);
        return $id;
    }

    public function leistungLoeschen(mixed $pid = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $r = q($db, 'delete from positionen where id = ? and autor_id = ?', [s($pid), $n['id']]);
        pruefe($r->rowCount() === 1, 'Diese Leistung gibt es nicht (mehr).', 404);
        q($db, 'delete from nachweise where position_id = ?', [s($pid)]);
        return true;
    }

    /** Datei an eine gespeicherte (noch nicht abgeschickte) Leistung „Redigieren“ hängen; $inhalt als base64 */
    public function nachweisHochladen(mixed $positionId = null, mixed $name = null, mixed $inhalt = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $p = zeile($db, 'select id, kategorie from positionen where id = ? and autor_id = ?', [s($positionId), $n['id']]);
        pruefe($p, 'Diese Leistung gibt es nicht (mehr) oder sie ist schon abgeschickt.', 404);
        pruefe($p['kategorie'] === 'redigieren', 'Nachweise gibt es nur beim Redigieren.');
        $name = nachweis_name($name);
        pruefe($name !== null, 'Diese Datei geht nicht. Erlaubt sind PDF, Word (doc, docx), odt, rtf, txt, Excel (xls, xlsx), ods, png und jpg.');
        $daten = base64_decode(s($inhalt), true);
        pruefe($daten !== false && $daten !== '', 'Die Datei ist leer oder beschädigt.');
        pruefe(strlen($daten) <= NACHWEIS_MAX_BYTES, 'Die Datei ist zu groß (höchstens 5 MB).', 413);
        pruefe((int) wert($db, 'select count(*) from nachweise where position_id = ?', [$p['id']]) < NACHWEISE_PRO_LEISTUNG,
            'Höchstens ' . NACHWEISE_PRO_LEISTUNG . ' Nachweise pro Leistung.');
        $id = neue_id();
        q($db, 'insert into nachweise (id, position_id, autor_id, name, typ, groesse, inhalt, erstellt_am) values (?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $p['id'], $n['id'], $name, NACHWEIS_TYPEN[strtolower(pathinfo($name, PATHINFO_EXTENSION))], strlen($daten), base64_encode($daten), jetzt()]);
        return ['id' => $id, 'name' => $name, 'groesse' => strlen($daten)];
    }

    /** Nachweis entfernen – nur solange die Leistung noch nicht abgeschickt ist */
    public function nachweisLoeschen(mixed $id = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $r = q($db, 'delete from nachweise where id = ? and autor_id = ? and position_id in (select id from positionen where autor_id = ?)',
            [s($id), $n['id'], $n['id']]);
        pruefe($r->rowCount() === 1, 'Diesen Nachweis gibt es nicht (mehr) oder die Leistung ist schon abgeschickt.', 404);
        return true;
    }

    /** Nachweis herunterladen: die Autor:in selbst, sonst wer die Abrechnung sehen darf (Redaktion, Buchhaltung, Admin) */
    public function nachweisLaden(mixed $id = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $z = zeile($db, 'select * from nachweise where id = ?', [s($id)]);
        pruefe($z, 'Diesen Nachweis gibt es nicht (mehr).', 404);
        if ($z['autor_id'] !== $n['id']) {
            $noteId = wert($db, 'select note_id from note_positionen where id = ?', [$z['position_id']]);
            pruefe($noteId && darf_sehen($n, note_holen($db, $noteId)), 'Dafür fehlt dir die Berechtigung.', 403);
        }
        return ['name' => $z['name'], 'typ' => $z['typ'], 'inhalt' => $z['inhalt']];
    }

    /** Alle Artikel der Autor:in auf beiden Seiten (je nach Profilen), neueste zuerst, mit Vermerk „schon erfasst“ */
    public function meineArtikel(mixed $optionen = []): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $neu = is_array($optionen) && !empty($optionen['neu']);
        $medien = verbundene_medien($n['profil']);
        if (!$medien) return ['verknuepft' => false, 'artikel' => []];
        $alle = [];
        $nichtErreichbar = [];
        foreach ($medien as $m) {
            try {
                $alle = [...$alle, ...artikel_von_profil($db, $n['profil'][PROFIL_FELD[$m]], $m, $this->ctx->holen, $neu)];
            } catch (Throwable $e) {
                $nichtErreichbar[] = MEDIEN[$m]['seite'];
            }
        }
        pruefe(count($nichtErreichbar) < count($medien),
            implode(' und ', $nichtErreichbar) . (count($nichtErreichbar) > 1 ? ' sind' : ' ist') . ' gerade nicht erreichbar. Bitte später erneut versuchen.', 502);
        $verwendet = verwendete_artikel($db, $n['id']);
        usort($alle, fn ($x, $y) => strcmp($y['datum'], $x['datum']));
        return [
            'verknuepft' => true,
            'medien' => $medien,
            'warnung' => $nichtErreichbar ? implode(' und ', $nichtErreichbar) . ' ist gerade nicht erreichbar, diese Artikel fehlen.' : '',
            'artikel' => array_map(fn ($a) => $a + ['erfasst' => isset($verwendet[$a['url']])], $alle),
        ];
    }

    public function naechsteNummer(): array
    {
        return naechste_nummer($this->db(), brauche($this->ctx, 'autor'));
    }

    /** Nummer der zuletzt geschriebenen Prämienabrechnung dieses Jahres (z. B. vor der App) – ab da wird weitergezählt */
    public function nummerFestlegen(mixed $letzte = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $letzte = filter_var($letzte, FILTER_VALIDATE_INT);
        pruefe($letzte !== false && $letzte >= 0 && $letzte <= 999, 'Bitte eine Zahl zwischen 0 und 999 eingeben.');
        $jahr = (int) substr(heute_iso(), 0, 4);
        $inApp = (int) wert($db, 'select coalesce(max(laufende_nummer), 0) from noten where autor_id = ? and jahr = ?', [$n['id'], $jahr]);
        pruefe($letzte >= $inApp, "Du hast $jahr in der App schon die Nummer $inApp eingereicht – kleiner geht nicht, sonst gäbe es Nummern doppelt.");
        q($db, 'update nutzer set nummer_basis = ? where id = ?', [$letzte ? "$jahr:$letzte" : null, $n['id']]);
        protokoll($db, 'info', 'konto', "Nummerierung: letzte Prämienabrechnung $jahr ist Nr. $letzte", $n);
        return naechste_nummer($db, nutzer_laden($db, $n['id']), $jahr);
    }

    public function notenDiesenMonat(): array
    {
        $n = brauche($this->ctx, 'autor');
        return noten_liste($this->db(), $n, 'where autor_id = ? and monat = ?', [$n['id'], substr(heute_iso(), 0, 7)]);
    }

    public function abrechnungAbschicken(mixed $positionIds = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        pruefe(is_array($positionIds) && $positionIds && count($positionIds) <= 200, 'Bitte mindestens eine Leistung auswählen.');
        $ids = array_map('s', array_values($positionIds));
        return transaktion($db, function () use ($db, $n, $ids) {
            $platz = implode(',', array_fill(0, count($ids), '?'));
            $positionen = zeilen($db, "select * from positionen where autor_id = ? and id in ($platz) order by veroeffentlichung, erstellt_am", [$n['id'], ...$ids]);
            pruefe(count($positionen) === count(array_unique($ids)) && count($ids) === count(array_unique($ids)), 'Einige Leistungen gibt es nicht mehr. Bitte Seite neu laden.');
            // campus a master und campus a college bekommen getrennte Prämienabrechnungen
            $medium = medium_oder($positionen[0]['medium']);
            foreach ($positionen as $p) pruefe(medium_oder($p['medium']) === $medium, 'Leistungen für campus a master und campus a college bitte getrennt abschicken.');
            $nr = naechste_nummer($db, $n);
            $e = einstellungen_laden($db);
            $noteId = neue_id();
            q($db, "insert into noten (id, nummer, jahr, laufende_nummer, monat, medium, autor_id, status, eingereicht_am,
                    autor_json, zahlung_json, empfaenger_json) values (?, ?, ?, ?, ?, ?, ?, 'eingereicht', ?, ?, ?, ?)", [
                $noteId, $nr['nummer'], $nr['jahr'], $nr['laufendeNummer'], substr(heute_iso(), 0, 7), $medium, $n['id'], jetzt(),
                json_text(['vorname' => $n['vorname'], 'nachname' => $n['nachname'], 'email' => $n['email'], 'strasse' => $n['profil']['strasse'], 'plz_ort' => $n['profil']['plz_ort']]),
                json_text(['kontoinhaber' => $n['profil']['kontoinhaber'], 'iban' => $n['profil']['iban'], 'bic' => $n['profil']['bic']]),
                json_text($e['empfaenger']),
            ]);
            $einf = $db->prepare('insert into note_positionen (id, note_id, reihenfolge, kategorie, art, kolumnenart, titel, veroeffentlichung,
                    ausgabe, vereinbart_mit, notiz, betrag_cent, betrag_eingereicht_cent, artikel_url, medium, anzahl)
                    values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            foreach ($positionen as $i => $p) {
                $einf->execute([$p['id'], $noteId, $i, $p['kategorie'], $p['art'], $p['kolumnenart'], $p['titel'], $p['veroeffentlichung'], $p['ausgabe'],
                    $p['vereinbart_mit'], $p['notiz'], $p['betrag_cent'], $p['betrag_cent'], $p['artikel_url'], $medium, (int) ($p['anzahl'] ?? 0)]);
            }
            q($db, "delete from positionen where autor_id = ? and id in ($platz)", [$n['id'], ...$ids]);
            $summe = array_sum(array_column($positionen, 'betrag_cent'));
            verlauf_eintragen($db, $noteId, $n, 'eingereicht', ['betrag' => euro((int) $summe), 'positionen' => count($positionen), 'medium' => medium_name($medium)]);
            $this->log('info', 'abrechnungen', "Eingereicht: {$nr['nummer']} (" . eur(euro((int) $summe)) . ')');
            $note = note_holen($db, $noteId);
            benachrichtigen($db, 'neue_note', mail_eingereicht_redaktion($db, $note), $n['id']);
            autor_benachrichtigen($db, $note, 'eingang', mail_eingereicht_autor($db, $note));
            return sicht($n, $note);
        });
    }

    public function meineNoten(): array
    {
        $n = brauche($this->ctx, 'autor');
        return noten_liste($this->db(), $n, 'where autor_id = ?', [$n['id']]);
    }

    /** Ältere abgelehnte Noten (vor der automatischen Rückgabe): Leistungen selbst zurückholen */
    public function leistungenZurueckholen(mixed $noteId = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        return transaktion($db, function () use ($db, $n, $noteId) {
            $note = note_holen($db, $noteId);
            pruefe($note['autor_id'] === $n['id'], 'Dafür fehlt dir die Berechtigung.', 403);
            pruefe($note['status'] === 'abgelehnt', 'Nur abgelehnte Prämienabrechnungen können überarbeitet werden.');
            pruefe(!$note['zurueckgeholt_am'], 'Die Leistungen wurden bereits zurückgeholt.');
            zurueck_an_autor($db, $note, $n);
            return true;
        });
    }

    /**
     * Abgeschickte Prämienabrechnung zurückziehen, solange die Redaktion sie noch nicht angenommen hat: die Leistungen
     * kommen zurück zu den gespeicherten Leistungen, die Abrechnung verschwindet (Vermerk im Löschprotokoll).
     */
    public function abrechnungZurueckziehen(mixed $noteId = null): bool
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        return transaktion($db, function () use ($db, $n, $noteId) {
            $note = note_holen($db, $noteId);
            pruefe($note['autor_id'] === $n['id'], 'Dafür fehlt dir die Berechtigung.', 403);
            pruefe($note['status'] === 'eingereicht', 'Diese Prämienabrechnung wurde schon geprüft und kann nicht mehr zurückgezogen werden. Bitte schreib der Redaktion.');
            zurueck_an_autor($db, ['ablehnungsgrund' => ''] + $note, $n);
            q($db, 'delete from noten where id = ?', [$note['id']]);
            nachweise_aufraeumen($db);
            q($db, 'insert into loeschprotokoll (id, nummer, geloescht_von, am) values (?, ?, ?, ?)',
                [neue_id(), $note['nummer'], anzeigename($n) . ' (zurückgezogen)', jetzt()]);
            $this->log('info', 'abrechnungen', "Zurückgezogen: {$note['nummer']}");
            return true;
        });
    }
}
