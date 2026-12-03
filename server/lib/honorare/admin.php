<?php
// Admin: Zugangsanfragen, Konten, Registrierungslinks, Prämienabrechnungen löschen, Einstellungen, E-Mail, Wartung. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** API-Funktionen: Admin: Zugangsanfragen, Konten, Registrierungslinks, Prämienabrechnungen löschen, Einstellungen, E-Mail, Wartung (in der Klasse Honorare) */
trait HonorareAdmin
{
    public function wartung(): array
    {
        brauche($this->ctx, 'admin');
        return wartung_laden($this->db());
    }

    /** Wartungsmodus ein/aus: solange er an ist, kommen nur Admins in die App */
    public function wartungSetzen(mixed $an = false, mixed $text = ''): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $an = $an === true;
        $text = kuerze(tr($text), 500);
        upsert($db, 'einstellungen', ['schluessel' => 'wartung', 'wert' => json_text(
            ['an' => $an, 'text' => $text, 'seit' => $an ? jetzt() : null, 'von' => $an ? anzeigename($admin) : ''])], ['schluessel']);
        $this->log('warnung', 'einstellungen', $an ? 'Wartungsmodus eingeschaltet' : 'Wartungsmodus ausgeschaltet');
        return wartung_laden($db);
    }

    /** Stand einer gerade eingereihten Mail (Zugang, Einladung): unterwegs, gesendet oder fehler (mit Meldung) */
    public function mailStatus(mixed $id = null): array
    {
        brauche($this->ctx, 'admin');
        $m = zeile($this->db(), 'select gesendet_am, versuche, fehler from mails where id = ?', [s($id)]);
        if (!$m) return ['status' => 'unbekannt', 'fehler' => ''];
        if ($m['gesendet_am']) return ['status' => 'gesendet', 'fehler' => ''];
        return (int) $m['versuche'] > 0 ? ['status' => 'fehler', 'fehler' => (string) $m['fehler']] : ['status' => 'unterwegs', 'fehler' => ''];
    }

    public function anfragen(): array
    {
        brauche($this->ctx, 'admin');
        return zeilen($this->db(), 'select * from anfragen order by am desc limit 300');
    }

    public function offeneAnfragenAnzahl(): int
    {
        $n = ich($this->ctx);
        if (!hat($n, 'admin')) return 0;
        return (int) wert($this->db(), "select count(*) from anfragen where status = 'offen'");
    }

    public function anfrageFreischalten(mixed $anfrageId = null, mixed $rollen = ['autor'], mixed $nachricht = ''): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $nachricht = persoenliche_nachricht($nachricht);
        $r = rollen_normalisieren($rollen);
        pruefe($r, 'Bitte mindestens eine Rolle wählen.');
        $passwort = startpasswort();
        $hash = passwort_hash($passwort);
        return transaktion($db, function () use ($db, $admin, $anfrageId, $r, $passwort, $hash, $nachricht) {
            $a = zeile($db, 'select * from anfragen where id = ?', [s($anfrageId)]);
            pruefe($a, 'Diese Anfrage gibt es nicht (mehr).', 404);
            pruefe($a['status'] === 'offen', 'Diese Anfrage wurde bereits bearbeitet.');
            pruefe(!wert($db, 'select 1 from nutzer where email = ?', [$a['email']]), 'Für diese E-Mail-Adresse gibt es schon ein Konto.');
            $id = konto_einfuegen($db, $a['vorname'], $a['nachname'], $a['email'], $r, $hash);
            q($db, "update anfragen set status = 'freigeschaltet', bearbeitet_am = ?, bearbeitet_von = ? where id = ?", [jetzt(), anzeigename($admin), $a['id']]);
            $this->log('info', 'konten', "Zugangsanfrage freigeschaltet: {$a['vorname']} {$a['nachname']} ({$a['email']})");
            return zugang_melden($db, ['id' => $id, 'email' => $a['email'], 'vorname' => $a['vorname'], 'passwort' => $passwort,
                'nachricht' => $nachricht, 'von' => anzeigename($admin)]);
        });
    }

    public function anfrageAblehnen(mixed $anfrageId = null): bool
    {
        $admin = brauche($this->ctx, 'admin');
        $r = q($this->db(), "update anfragen set status = 'abgelehnt', bearbeitet_am = ?, bearbeitet_von = ? where id = ? and status = 'offen'",
            [jetzt(), anzeigename($admin), s($anfrageId)]);
        pruefe($r->rowCount() === 1, 'Diese Anfrage wurde bereits bearbeitet.');
        $this->log('info', 'konten', 'Zugangsanfrage abgelehnt');
        return true;
    }

    public function nutzerAnlegen(mixed $daten = []): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $d = is_array($daten) ? $daten : [];
        $nachricht = persoenliche_nachricht($d['nachricht'] ?? '');
        $email = strtolower(tr($d['email'] ?? ''));
        pruefe(!leer($d['vorname'] ?? '') && !leer($d['nachname'] ?? ''), 'Bitte Vor- und Nachnamen angeben.');
        pruefe(ist_email($email), 'Bitte eine gültige E-Mail-Adresse angeben.');
        $r = rollen_normalisieren($d['rollen'] ?? []);
        pruefe($r, 'Bitte mindestens eine Rolle wählen.');
        $passwort = startpasswort();
        $hash = passwort_hash($passwort);
        return transaktion($db, function () use ($db, $d, $email, $r, $passwort, $hash, $nachricht, $admin) {
            pruefe(!wert($db, 'select 1 from nutzer where email = ?', [$email]), 'Für diese E-Mail-Adresse gibt es schon ein Konto.');
            $id = konto_einfuegen($db, s($d['vorname']), s($d['nachname']), $email, $r, $hash);
            q($db, "update anfragen set status = 'freigeschaltet', bearbeitet_am = ? where email = ? and status = 'offen'", [jetzt(), $email]);
            $this->log('info', 'konten', 'Konto angelegt: ' . tr($d['vorname']) . ' ' . tr($d['nachname']) . " ($email), Rollen: " . implode(', ', $r));
            return zugang_melden($db, ['id' => $id, 'email' => $email, 'vorname' => tr($d['vorname']), 'passwort' => $passwort,
                'nachricht' => $nachricht, 'von' => anzeigename($admin)]);
        });
    }

    /** Standard-Nachricht für die Mails an neue Konten (vorausgefüllt beim Anlegen, Einladen und Freischalten) */
    public function begruessungSpeichern(mixed $text = ''): string
    {
        brauche($this->ctx, 'admin');
        $t = persoenliche_nachricht($text);
        upsert($this->db(), 'einstellungen', ['schluessel' => 'begruessung', 'wert' => json_text($t)], ['schluessel']);
        $this->log('info', 'einstellungen', $t === '' ? 'Standard-Nachricht für neue Konten gelöscht' : 'Standard-Nachricht für neue Konten gespeichert');
        return $t;
    }

    public function nutzerListe(): array
    {
        brauche($this->ctx, 'admin');
        return array_map('nutzer_aus_zeile', zeilen($this->db(), 'select * from nutzer order by lower(nachname), lower(vorname)'));
    }

    public function rollenSetzen(mixed $uid = null, mixed $rollen = []): bool
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $r = rollen_normalisieren($rollen);
        return transaktion($db, function () use ($db, $uid, $r) {
            $n = nutzer_laden($db, s($uid));
            pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
            if (!in_array('admin', $r, true)) pruefe(noch_ein_admin($db, $n['id']), 'Es muss mindestens ein aktives Admin-Konto geben.');
            q($db, 'update nutzer set rollen = ? where id = ?', [json_text($r), $n['id']]);
            $this->log('info', 'konten', 'Rollen von ' . anzeigename($n) . ': ' . (implode(', ', $r) ?: 'keine'));
            return true;
        });
    }

    public function nutzerAktivSetzen(mixed $uid = null, mixed $aktiv = false): bool
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        return transaktion($db, function () use ($db, $admin, $uid, $aktiv) {
            $n = nutzer_laden($db, s($uid));
            pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
            pruefe($aktiv || $n['id'] !== $admin['id'], 'Du kannst dein eigenes Konto nicht deaktivieren.');
            if (!$aktiv && in_array('admin', $n['rollen'], true)) pruefe(noch_ein_admin($db, $n['id']), 'Es muss mindestens ein aktives Admin-Konto geben.');
            q($db, 'update nutzer set aktiv = ? where id = ?', [$aktiv ? 1 : 0, $n['id']]);
            if (!$aktiv) alle_sitzungen_beenden($db, $n['id']);
            $this->log('info', 'konten', ($aktiv ? 'Konto aktiviert: ' : 'Konto deaktiviert: ') . anzeigename($n));
            return true;
        });
    }

    public function passwortZuruecksetzen(mixed $uid = null): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $n = nutzer_laden($db, s($uid));
        pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
        $passwort = startpasswort();
        q($db, 'update nutzer set passwort = ?, muss_passwort_aendern = 1 where id = ?', [passwort_hash($passwort), $n['id']]);
        alle_sitzungen_beenden($db, $n['id'], $n['id'] === $this->ctx->nutzer['id'] ? $this->ctx->token : null);
        $this->log('info', 'konten', 'Passwort zurückgesetzt: ' . anzeigename($n));
        return zugang_melden($db, ['id' => $n['id'], 'email' => $n['email'], 'vorname' => $n['vorname'], 'passwort' => $passwort], false);
    }

    /** E-Mail-Adresse eines Kontos ändern (z. B. Tippfehler). Alte und neue Adresse bekommen eine Info-Mail. */
    public function emailAendern(mixed $uid = null, mixed $email = null): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $n = nutzer_laden($db, s($uid));
        pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
        $neu = strtolower(tr($email));
        pruefe(ist_email($neu) && strlen($neu) <= 200, 'Bitte eine gültige E-Mail-Adresse angeben.');
        pruefe($neu !== $n['email'], 'Das ist schon die E-Mail-Adresse dieses Kontos.');
        pruefe(!wert($db, 'select 1 from nutzer where email = ? and id <> ?', [$neu, $n['id']]), 'Diese E-Mail-Adresse wird schon verwendet.');
        q($db, 'update nutzer set email = ? where id = ?', [$neu, $n['id']]);
        $this->log('info', 'konten', 'E-Mail von ' . anzeigename($n) . " geändert: {$n['email']} → $neu");
        return ['email' => $neu, 'mail' => email_geaendert_melden($db, $n['vorname'], $n['email'], $neu)];
    }

    public function nutzerLoeschen(mixed $uid = null): bool
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        return transaktion($db, function () use ($db, $admin, $uid) {
            $n = nutzer_laden($db, s($uid));
            pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
            pruefe($n['id'] !== $admin['id'], 'Du kannst dein eigenes Konto nicht löschen.');
            if (in_array('admin', $n['rollen'], true)) pruefe(noch_ein_admin($db, $n['id']), 'Es muss mindestens ein aktives Admin-Konto geben.');
            // abgeschickte Prämienabrechnungen bleiben als Buchhaltungsbelege erhalten (autor_id wird leer)
            q($db, 'delete from nutzer where id = ?', [$n['id']]);
            nachweise_aufraeumen($db);
            $this->log('warnung', 'konten', 'Konto gelöscht: ' . anzeigename($n) . " ({$n['email']})");
            return true;
        });
    }

    public function noteLoeschen(mixed $noteId = null): bool
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        return transaktion($db, function () use ($db, $admin, $noteId) {
            $x = note_holen($db, $noteId);
            q($db, 'delete from noten where id = ?', [$x['id']]);
            nachweise_aufraeumen($db);
            q($db, 'insert into loeschprotokoll (id, nummer, geloescht_von, am) values (?, ?, ?, ?)', [neue_id(), $x['nummer'], anzeigename($admin), jetzt()]);
            $this->log('warnung', 'abrechnungen', "Prämienabrechnung gelöscht: {$x['nummer']}");
            return true;
        });
    }

    public function loeschprotokoll(): array
    {
        brauche($this->ctx, 'admin');
        return zeilen($this->db(), 'select * from loeschprotokoll order by am desc');
    }

    public function einstellungenSpeichern(mixed $daten = []): bool
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $d = is_array($daten) ? $daten : [];
        $e = is_array($d['empfaenger'] ?? null) ? $d['empfaenger'] : [];
        pruefe(!leer($e['name'] ?? ''), 'Bitte den Namen des Rechnungsempfängers angeben.');
        $kontakt = tr($d['datenschutzKontakt'] ?? '');
        pruefe($kontakt === '' || ist_email($kontakt), 'Bitte eine gültige E-Mail-Adresse für Datenschutzanfragen angeben.');
        $saetze = saetze_normalisieren($d['honorarsaetze'] ?? einstellungen_laden($db)['honorarsaetze']);
        $betreiber = betreiber_pruefen(einstellungen_laden($db)['betreiber'], $d['betreiber'] ?? null);
        $vorlagen = array_key_exists('rueckgabe_vorlagen', $d) ? vorlagen_normalisieren($d['rueckgabe_vorlagen']) : einstellungen_laden($db)['rueckgabe_vorlagen'];
        $erinnerung = einstellungen_laden($db)['erinnerung_tage'];
        if (array_key_exists('erinnerung_tage', $d)) {
            $erinnerung = filter_var($d['erinnerung_tage'], FILTER_VALIDATE_INT);
            pruefe($erinnerung !== false && $erinnerung >= 0 && $erinnerung <= 31, 'Erinnerung: bitte 0 bis 31 Tage vor Monatsende angeben (0 = aus).');
        }
        // Redigier-Zähler: erst zum Testen, auf dem echten Server ausgeschaltet, bis der Admin ihn einschaltet
        $zaehler = array_key_exists('redigier_zaehler', $d) ? $d['redigier_zaehler'] === true : einstellungen_laden($db)['redigier_zaehler'];
        $speichere = fn ($schluessel, $wert) => upsert($db, 'einstellungen', ['schluessel' => $schluessel, 'wert' => json_text($wert)], ['schluessel']);
        transaktion($db, function () use ($speichere, $e, $kontakt, $saetze, $betreiber, $vorlagen, $erinnerung, $zaehler) {
            $speichere('erinnerung_tage', $erinnerung);
            $speichere('redigier_zaehler', $zaehler);
            $speichere('betreiber', $betreiber);
            $speichere('rueckgabe_vorlagen', $vorlagen);
            $speichere('empfaenger', [
                'name' => kuerze(tr($e['name']), 150), 'strasse' => kuerze(tr($e['strasse'] ?? ''), 150),
                'plz_ort' => kuerze(tr($e['plz_ort'] ?? ''), 100), 'uid' => kuerze(tr($e['uid'] ?? ''), 30),
            ]);
            $speichere('datenschutzKontakt', $kontakt);
            $speichere('honorarsaetze', $saetze);
        });
        $this->log('info', 'einstellungen', 'Einstellungen gespeichert');
        return true;
    }

    public function statistik(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        // in einer Abfrage statt sieben
        $zaehle = fn ($s) => "(select count(*) from noten where status = '$s') $s";
        $z = zeile($db, "select (select count(*) from nutzer) nutzer, (select count(*) from anfragen where status = 'offen') anfragen,
            (select count(*) from positionen) entwuerfe, {$zaehle('eingereicht')}, {$zaehle('angenommen')}, {$zaehle('abgelehnt')}, {$zaehle('bezahlt')}");
        return array_map('intval', $z);
    }

    /** Datenexport als JSON (ohne Passwörter, Sitzungen und Mail-Zugangsdaten) – enthält IBANs, vertraulich! */
    public function exportieren(): string
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $alle = fn ($t) => zeilen($db, "select * from $t");
        return json_text([
            'exportiert_am' => jetzt(),
            'nutzer' => array_map(function ($n) { unset($n['passwort'], $n['zwei_faktor'], $n['zwei_faktor_neu'], $n['zwei_faktor_codes'], $n['zwei_faktor_schritt']); return $n; }, $alle('nutzer')),
            'anfragen' => $alle('anfragen'),
            'positionen' => $alle('positionen'),
            'noten' => $alle('noten'),
            'note_positionen' => $alle('note_positionen'),
            'kommentare' => $alle('kommentare'),
            'verlauf' => $alle('verlauf'),
            'loeschprotokoll' => $alle('loeschprotokoll'),
            'einstellungen' => zeilen($db, "select * from einstellungen where schluessel not in ('mail', 'vapid')"),
        ], JSON_PRETTY_PRINT);
    }

    public function mailEinstellungen(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $e = mail_einstellungen_sicht($db);
        if ($e['adresse'] === '') $e['adresse_vorschlag'] = aktuelle_adresse();
        $w = zeile($db, "select coalesce(sum(case when gesendet_am is null and versuche < 5 then 1 else 0 end), 0) offen,
            coalesce(sum(case when gesendet_am is null and versuche >= 5 then 1 else 0 end), 0) fehlgeschlagen,
            coalesce(sum(case when gesendet_am is not null then 1 else 0 end), 0) gesendet,
            (select fehler from mails where fehler <> '' order by erstellt_am desc limit 1) letzter_fehler from mails");
        $e['warteschlange'] = [
            'offen' => (int) $w['offen'], 'fehlgeschlagen' => (int) $w['fehlgeschlagen'], 'gesendet' => (int) $w['gesendet'],
            'letzter_fehler' => (string) ($w['letzter_fehler'] ?? ''),
        ];
        return $e;
    }

    public function mailEinstellungenSpeichern(mixed $daten = []): bool
    {
        brauche($this->ctx, 'admin');
        mail_einstellungen_speichern($this->db(), is_array($daten) ? $daten : []);
        $this->log('info', 'einstellungen', 'E-Mail-Einstellungen gespeichert');
        return true;
    }

    /** Admin: für jemanden, der Handy und Ersatz-Codes verloren hat */
    public function zweiFaktorZuruecksetzen(mixed $uid = null): bool
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $n = nutzer_laden($db, s($uid));
        pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
        q($db, 'update nutzer set zwei_faktor = null, zwei_faktor_neu = null, zwei_faktor_codes = null where id = ?', [$n['id']]);
        mail_einreihen($db, $n['email'], mail_zwei_faktor($db, $n['vorname'], false));
        $this->log('warnung', 'konten', 'Zwei-Faktor-Anmeldung zurückgesetzt: ' . anzeigename($n));
        return true;
    }

    public function registrierungslinkErstellen(mixed $daten = []): array
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $d = is_array($daten) ? $daten : [];
        $tage = (int) ($d['tage'] ?? 7);
        pruefe(in_array($tage, LINK_TAGE, true), 'Bitte eine Gültigkeit wählen.');
        $max = ($d['max'] ?? null) === null || $d['max'] === '' ? null : (int) $d['max'];
        pruefe($max === null || ($max >= 1 && $max <= 500), 'Bitte angeben, wie oft der Link verwendet werden darf (1 bis 500 oder unbegrenzt).');
        $rollen = array_values(array_intersect(rollen_normalisieren($d['rollen'] ?? ['autor']), LINK_ROLLEN));
        pruefe($rollen, 'Bitte mindestens eine Rolle wählen.');
        $an = strtolower(tr($d['email'] ?? ''));
        pruefe($an === '' || ist_email($an), 'Bitte eine gültige E-Mail-Adresse angeben oder das Feld leer lassen.');
        $link = app_link($db, 'registrieren/' . link_erstellen($db, 'registrieren', [
            'rollen' => $rollen, 'max' => $max, 'tage' => $tage, 'notiz' => kuerze(tr($d['notiz'] ?? '') ?: $an, 200), 'von' => anzeigename($admin),
        ]));
        $mail = $an !== '' && mail_einstellungen($db)['aktiv'];
        // gleich verschicken, damit der Admin sieht, ob es geklappt hat
        // geht gleich nach der Antwort hinaus; das Ergebnis fragt die Seite mit mailStatus ab
        $nachricht = persoenliche_nachricht($d['nachricht'] ?? '');
        $mailId = $mail ? mail_einreihen($db, $an, mail_einladung($db, $link, $tage, $admin, $nachricht)) : null;
        $this->log('info', 'konten', "Registrierungslink erstellt: $tage Tage, " . ($max === null ? 'beliebig oft' : "{$max}×") . ($an !== '' ? ", an $an" : ''));
        return ['link' => $link, 'mail' => $mail, 'mail_id' => $mailId, 'email' => $an, 'tage' => $tage, 'max' => $max];
    }

    public function registrierungslinks(): array
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        return array_map(fn ($l) => [
            'id' => $l['id'], 'rollen' => json_decode($l['rollen'], true) ?: [], 'max' => $l['max_nutzungen'] === null ? null : (int) $l['max_nutzungen'],
            'nutzungen' => (int) $l['nutzungen'], 'gueltig_bis' => $l['gueltig_bis'], 'notiz' => $l['notiz'], 'erstellt_von' => $l['erstellt_von'],
            'erstellt_am' => $l['erstellt_am'], 'widerrufen_am' => $l['widerrufen_am'],
            'aktiv' => !$l['widerrufen_am'] && strtotime($l['gueltig_bis']) >= time()
                && ($l['max_nutzungen'] === null || (int) $l['nutzungen'] < (int) $l['max_nutzungen']),
        ], zeilen($db, "select * from links where art = 'registrieren' order by erstellt_am desc limit 50"));
    }

    public function registrierungslinkWiderrufen(mixed $id = null): bool
    {
        $db = $this->db();
        brauche($this->ctx, 'admin');
        $r = q($db, "update links set widerrufen_am = ? where id = ? and art = 'registrieren' and widerrufen_am is null", [jetzt(), s($id)]);
        pruefe($r->rowCount() === 1, 'Diesen Link gibt es nicht (mehr) oder er ist schon zurückgezogen.', 404);
        $this->log('info', 'konten', 'Registrierungslink zurückgezogen');
        return true;
    }

    /** Test-E-Mail sofort an die eigene Adresse (oder die angegebene) – mit verständlicher Fehlermeldung */
    public function testMail(mixed $an = null): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'admin');
        $e = mail_einstellungen($db);
        pruefe($e['host'] !== '' && $e['absender'] !== '', 'Bitte zuerst SMTP-Server und Absender-Adresse speichern.');
        $ziel = strtolower(tr($an)) ?: $n['email'];
        pruefe(ist_email($ziel), 'Bitte eine gültige E-Mail-Adresse angeben.');
        try {
            mail_sofort($e, $ziel, mail_test($db, $ziel));
        } catch (Throwable $f) {
            $this->log('fehler', 'mail', 'Test-E-Mail nicht verschickt: ' . $f->getMessage());
            throw new Fehler('Test-E-Mail konnte nicht verschickt werden: ' . $f->getMessage(), 502);
        }
        return ['an' => $ziel];
    }
}
