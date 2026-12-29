<?php
// Eigenes Konto: Passwort, Profil, Benachrichtigungen, Passkeys, Zwei-Faktor, Push, Zähler in der Navigation. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** API-Funktionen: Eigenes Konto: Passwort, Profil, Benachrichtigungen, Passkeys, Zwei-Faktor, Push, Zähler in der Navigation (in der Klasse Honorare) */
trait HonorareKonto
{
    public function erstesPasswortSetzen(mixed $neu = null): bool
    {
        $db = $this->db();
        $this->ctx->erlaubtMitStartpasswort = true;
        $n = ich($this->ctx);
        pruefe($n['muss_passwort_aendern'], 'Bitte das Passwort im Profil ändern.');
        pruefe(mb_strlen(s($neu)) >= 8, 'Das Passwort muss mindestens 8 Zeichen haben.');
        $alt = wert($db, 'select passwort from nutzer where id = ?', [$n['id']]);
        pruefe(!password_verify(s($neu), $alt), 'Bitte ein neues Passwort wählen, nicht das Startpasswort.');
        q($db, 'update nutzer set passwort = ?, muss_passwort_aendern = 0 where id = ?', [passwort_hash(s($neu)), $n['id']]);
        alle_sitzungen_beenden($db, $n['id'], $this->ctx->token);
        anmeldelinks_widerrufen($db, $n['id']); // ab jetzt gilt das eigene Passwort
        $this->log('info', 'konten', 'Eigenes Passwort festgelegt (erstes Anmelden)');
        return true;
    }

    public function passwortAendern(mixed $alt = null, mixed $neu = null): bool
    {
        $db = $this->db();
        $n = ich($this->ctx);
        pruefe(password_verify(s($alt), wert($db, 'select passwort from nutzer where id = ?', [$n['id']])), 'Das bisherige Passwort stimmt nicht.');
        pruefe(mb_strlen(s($neu)) >= 8, 'Das Passwort muss mindestens 8 Zeichen haben.');
        q($db, 'update nutzer set passwort = ?, muss_passwort_aendern = 0 where id = ?', [passwort_hash(s($neu)), $n['id']]);
        alle_sitzungen_beenden($db, $n['id'], $this->ctx->token);
        $this->log('info', 'konten', 'Passwort geändert');
        return true;
    }

    public function profilSpeichern(mixed $daten = []): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $d = is_array($daten) ? $daten : [];
        $email = strtolower(tr($d['email'] ?? ''));
        pruefe(!leer($d['vorname'] ?? '') && !leer($d['nachname'] ?? ''), 'Bitte Vor- und Nachnamen angeben.');
        pruefe(ist_email($email), 'Bitte eine gültige E-Mail-Adresse angeben.');
        pruefe(!wert($db, 'select 1 from nutzer where email = ? and id <> ?', [$email, $n['id']]), 'Diese E-Mail-Adresse wird schon verwendet.');
        if (!leer($d['iban'] ?? '')) pruefe(iban_fehler($d['iban']) === null, (string) iban_fehler($d['iban']));
        pruefe(bic_gueltig($d['bic'] ?? ''), 'Der BIC ist ungültig.');
        // Profil-Links auf campus-a-college.at und campus-a-master.at; ohne Angabe bleibt eine bestehende Verknüpfung erhalten
        $links = [];
        foreach (MEDIUM_KEYS as $m) {
            $feld = PROFIL_FELD[$m];
            $links[$feld] = array_key_exists($feld, $d) ? profil_id_aus_link($d[$feld], $m) : $n['profil'][$feld];
            pruefe($links[$feld] !== null, profil_link_fehler($m));
        }
        // Redakteur:in und Kolumne ja/nein: ohne Angabe bleibt es, wie es ist
        $k = array_key_exists('kolumne', $d) ? kolumne_pruefen($d['kolumne']) : null;
        redakteur_pruefen($d);
        q($db, 'update nutzer set vorname = ?, nachname = ?, email = ?, strasse = ?, plz_ort = ?,
                kontoinhaber = ?, iban = ?, bic = ?, campus_profil = ?, campus_a_profil = ? where id = ?', [
            kuerze(tr($d['vorname']), 100), kuerze(tr($d['nachname']), 100), $email, kuerze(tr($d['strasse'] ?? ''), 150),
            kuerze(tr($d['plz_ort'] ?? ''), 100), kuerze(tr($d['kontoinhaber'] ?? ''), 70), iban_normalisieren($d['iban'] ?? ''),
            bic_normalisieren($d['bic'] ?? ''), $links['campus_profil'], $links['campus_a_profil'], $n['id'],
        ]);
        $n = redakteur_speichern($db, $n, $d);
        if ($k) kolumne_speichern($db, $n, $k);
        if ($email !== $n['email']) {
            email_geaendert_melden($db, $n['vorname'], $n['email'], $email);
            $this->log('info', 'konten', "Eigene E-Mail-Adresse geändert: {$n['email']} → $email");
        }
        if (iban_normalisieren($d['iban'] ?? '') !== ($n['profil']['iban'] ?? '') && ($n['profil']['iban'] ?? '') !== '') {
            $this->log('info', 'konten', 'Bankverbindung geändert');
        }
        return nutzer_laden($db, $n['id']);
    }

    /** Angaben für Impressum, Datenschutzerklärung und den Hinweis zum Betreiber – auch ohne Anmeldung */
    public function rechtliches(): array
    {
        $e = einstellungen_laden($this->db());
        $f = Fehlerberichte::einstellungen();
        return ['betreiber' => $e['betreiber'], 'empfaenger' => $e['empfaenger'], 'datenschutzKontakt' => $e['datenschutzKontakt'],
            'fehlerberichte' => $f['dsn'] !== '' || $f['dsn_browser'] !== '']; // Sentry eingeschaltet -> in der Datenschutzerklärung nennen
    }

    /** Hinweis zum Betreiber zur Kenntnis genommen (auch beim ersten Anmelden mit dem Startpasswort) */
    public function hinweisBestaetigen(): array
    {
        $this->ctx->erlaubtMitStartpasswort = true;
        $n = ich($this->ctx);
        q($this->db(), 'update nutzer set hinweis_bestaetigt_am = ? where id = ?', [jetzt(), $n['id']]);
        return nutzer_laden($this->db(), $n['id']);
    }

    /** Welche E-Mails dieses Konto bekommen will (nur die für die eigenen Rollen) */
    public function benachrichtigungenSpeichern(mixed $wahl = []): array
    {
        $n = ich($this->ctx);
        $neu = benachrichtigungen_normalisieren(['benachrichtigungen' => (array) $n['benachrichtigungen']] + $n, $wahl);
        q($this->db(), 'update nutzer set benachrichtigungen = ? where id = ?', [json_text((object) $neu), $n['id']]);
        return nutzer_laden($this->db(), $n['id']);
    }

    public function einstellungen(): array
    {
        ich($this->ctx);
        return einstellungen_laden($this->db());
    }

    /**
     * Wie lange dauert es meistens? Mittelwert (Median) in Tagen aus den bezahlten Abrechnungen der letzten 12 Monate:
     * Einreichen bis Entscheidung und Entscheidung bis Zahlung. null, solange es zu wenige gibt.
     */
    public function ablaufZeiten(): array
    {
        ich($this->ctx);
        $zeilen = zeilen($this->db(), "select eingereicht_am, entschieden_am, bezahlt_am from noten
            where status = 'bezahlt' and entschieden_am is not null and bezahlt_am >= ?", [date('Y-m-d', time() - 365 * 86400)]);
        $median = function (array $werte): ?int {
            if (count($werte) < 3) return null;
            sort($werte);
            return (int) ceil($werte[intdiv(count($werte), 2)]);
        };
        $tage = fn ($von, $bis) => max(0, (strtotime($bis) - strtotime($von)) / 86400);
        return [
            'pruefung_tage' => $median(array_map(fn ($z) => $tage($z['eingereicht_am'], $z['entschieden_am']), $zeilen)),
            'zahlung_tage' => $median(array_map(fn ($z) => $tage(substr($z['entschieden_am'], 0, 10), $z['bezahlt_am']), $zeilen)),
            'anzahl' => count($zeilen),
        ];
    }

    /** „Was ist neu?“ bis zu diesem Eintrag gesehen */
    public function neuigkeitenGesehen(mixed $id = null): bool
    {
        $n = ich($this->ctx);
        pruefe(preg_match('/^\d{4}-\d{2}-\d{2}[a-z]?$/', s($id)) === 1, 'Ungültiger Eintrag.');
        q($this->db(), 'update nutzer set neuigkeiten_gesehen = ? where id = ?', [s($id), $n['id']]);
        return true;
    }

    /** „Mein Monat“: Ansicht (Spalten oder die frühere Liste), Redakteur:in und eigene Kolumne; nur die Angaben, die dabei sind */
    public function monatEinstellen(mixed $daten = []): array
    {
        $db = $this->db();
        $n = brauche($this->ctx, 'autor');
        $d = is_array($daten) ? $daten : [];
        if (array_key_exists('ansicht', $d)) pruefe(in_array($d['ansicht'], ANSICHTEN, true), 'Diese Ansicht gibt es nicht.');
        $k = array_key_exists('kolumne', $d) ? kolumne_pruefen($d['kolumne']) : null;
        redakteur_pruefen($d);
        if (array_key_exists('ansicht', $d)) q($db, 'update nutzer set ansicht = ? where id = ?', [$d['ansicht'], $n['id']]);
        $n = redakteur_speichern($db, $n, $d);
        if ($k) kolumne_speichern($db, $n, $k);
        return nutzer_laden($db, $n['id']);
    }

    /** Tour für neue Konten beendet oder übersprungen: nicht mehr von selbst zeigen */
    public function tutorialGesehen(): bool
    {
        $n = ich($this->ctx);
        q($this->db(), 'update nutzer set tutorial_gesehen = ? where id = ?', [jetzt(), $n['id']]);
        return true;
    }

    /** Öffentlicher VAPID-Schlüssel – damit meldet der Browser das Gerät beim Push-Dienst an */
    public function pushSchluessel(): string
    {
        ich($this->ctx);
        return vapid_schluessel($this->db())['oeffentlich'];
    }

    /** Dieses Gerät bekommt Push-Mitteilungen (Abo aus PushManager.subscribe(), als JSON) */
    public function pushAbonnieren(mixed $abo = null, mixed $geraet = ''): bool
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $a = is_array($abo) ? $abo : [];
        $endpoint = s($a['endpoint'] ?? '');
        $p256dh = s($a['keys']['p256dh'] ?? '');
        $auth = s($a['keys']['auth'] ?? '');
        pruefe(push_endpoint_ok($endpoint) && preg_match('/^[A-Za-z0-9_-]{40,200}$/', $p256dh) && preg_match('/^[A-Za-z0-9_-]{8,100}$/', $auth),
            'Dieses Gerät kann keine Push-Mitteilungen empfangen.');
        $hash = hash('sha256', $endpoint);
        // dasselbe Gerät gehört immer der Person, die dort zuletzt angemeldet war
        q($db, 'delete from push_abos where endpoint_hash = ?', [$hash]);
        q($db, 'insert into push_abos (id, nutzer_id, endpoint, endpoint_hash, p256dh, auth, geraet, erstellt_am, abgeholt_bis) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [neue_id(), $n['id'], $endpoint, $hash, $p256dh, $auth, kuerze(tr($geraet), 200), jetzt(), jetzt()]);
        // höchstens 10 Geräte pro Person – die ältesten fallen weg
        $alle = zeilen($db, 'select id from push_abos where nutzer_id = ? order by erstellt_am desc', [$n['id']]);
        foreach (array_slice($alle, 10) as $z) q($db, 'delete from push_abos where id = ?', [$z['id']]);
        return true;
    }

    public function pushAbmelden(mixed $endpoint = ''): bool
    {
        $n = ich($this->ctx);
        q($this->db(), 'delete from push_abos where endpoint_hash = ? and nutzer_id = ?', [hash('sha256', s($endpoint)), $n['id']]);
        return true;
    }

    /** Vom Service Worker nach einem Push: die neuen Mitteilungen für dieses Gerät (jede nur einmal) */
    public function pushAbholen(mixed $endpoint = ''): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $abo = zeile($db, 'select * from push_abos where endpoint_hash = ? and nutzer_id = ?', [hash('sha256', s($endpoint)), $n['id']]);
        if (!$abo) return [];
        $neu = zeilen($db, 'select id, titel, ziel, erstellt_am from push_nachrichten where nutzer_id = ? and erstellt_am > ? order by erstellt_am desc limit 5',
            [$n['id'], $abo['abgeholt_bis']]);
        if ($neu) q($db, 'update push_abos set abgeholt_bis = ? where id = ?', [$neu[0]['erstellt_am'], $abo['id']]);
        return array_map(fn ($z) => ['id' => $z['id'], 'titel' => $z['titel'], 'ziel' => $z['ziel']], $neu);
    }

    /** Probe-Mitteilung an alle eigenen Geräte */
    public function pushTest(): bool
    {
        $db = $this->db();
        $n = ich($this->ctx);
        pruefe((int) wert($db, 'select count(*) from push_abos where nutzer_id = ?', [$n['id']]) > 0, 'Auf keinem Gerät sind Push-Mitteilungen eingeschaltet.');
        push_einreihen($db, $n['id'], 'Push-Mitteilungen funktionieren ✓', '#/profil');
        return true;
    }

    /** Zahlen für die Navigation: offene Zugangsanfragen (Admin), Rückfragen an mich, Antworten an die Redaktion */
    public function navZaehler(): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        // läuft bei jedem Seitenwechsel: alle Zähler in einer Abfrage
        // (nur noch offene Abrechnungen zählen – ältere bezahlte können die Rückfrage noch tragen)
        $z = zeile($db, "select (select count(*) from noten where autor_id = ? and rueckfrage = 'offen' and status in ('eingereicht', 'angenommen')) rueckfragen"
            . (hat($n, 'admin') ? ", (select count(*) from anfragen where status = 'offen') anfragen" : '')
            . (hat($n, 'redaktion') ? ", (select count(*) from noten where rueckfrage = 'beantwortet' and status in ('eingereicht', 'angenommen')) antworten" : ''),
            [$n['id']]);
        return ['anfragen' => (int) ($z['anfragen'] ?? 0), 'rueckfragen' => (int) $z['rueckfragen'], 'antworten' => (int) ($z['antworten'] ?? 0)];
    }

    /** Eigene Passkeys */
    public function passkeys(): array
    {
        $n = ich($this->ctx);
        return zeilen($this->db(), 'select id, name, erstellt_am, zuletzt_am from passkeys where nutzer_id = ? order by erstellt_am', [$n['id']]);
    }

    /** Passkey anlegen, Schritt 1: Angaben für navigator.credentials.create() */
    public function passkeyRegistrierenStarten(): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $vorhanden = zeilen($db, 'select id from passkeys where nutzer_id = ?', [$n['id']]);
        pruefe(count($vorhanden) < 10, 'Höchstens 10 Passkeys pro Konto. Bitte zuerst einen alten löschen.');
        return [
            'challenge' => passkey_herausforderung($db, 'registrieren', $n['id']),
            'rp' => ['id' => passkey_rp_id(), 'name' => 'campus a Anerkennungsprämien'],
            'user' => ['id' => b64url($n['id']), 'name' => $n['email'], 'displayName' => anzeigename($n)],
            'ausschliessen' => array_column($vorhanden, 'id'),
        ];
    }

    /** Passkey anlegen, Schritt 2: Antwort des Geräts prüfen und speichern */
    public function passkeyRegistrieren(mixed $antwort = null, mixed $name = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        pruefe(is_array($antwort), 'Ungültige Antwort des Geräts.');
        $k = passkey_registrierung_pruefen($db, $antwort, $n['id']);
        pruefe(!wert($db, 'select 1 from passkeys where id_hash = ?', [token_hash($k['id'])]), 'Diesen Passkey gibt es schon.');
        $name = kuerze(tr($name), 60) ?: 'Passkey';
        q($db, 'insert into passkeys (id_hash, id, nutzer_id, schluessel, alg, zaehler, name, erstellt_am) values (?, ?, ?, ?, ?, ?, ?, ?)',
            [token_hash($k['id']), $k['id'], $n['id'], $k['pem'], $k['alg'], $k['zaehler'], $name, jetzt()]);
        $this->log('info', 'konten', "Passkey angelegt: $name");
        return $this->passkeys();
    }

    public function passkeyLoeschen(mixed $id = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $p = zeile($db, 'select name from passkeys where id_hash = ? and nutzer_id = ?', [token_hash(s($id)), $n['id']]);
        pruefe($p, 'Diesen Passkey gibt es nicht (mehr).', 404);
        q($db, 'delete from passkeys where id_hash = ? and nutzer_id = ?', [token_hash(s($id)), $n['id']]);
        $this->log('info', 'konten', 'Passkey gelöscht: ' . $p['name']);
        return $this->passkeys();
    }

    /** Einrichten beginnen: neues Geheimnis (noch nicht aktiv) für den QR-Code */
    public function zweiFaktorStarten(): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        pruefe(!$n['zwei_faktor'], 'Die Zwei-Faktor-Anmeldung ist schon eingeschaltet.');
        $g = totp_geheimnis();
        q($db, 'update nutzer set zwei_faktor_neu = ? where id = ?', [$g, $n['id']]);
        return ['geheimnis' => $g, 'uri' => totp_uri($g, $n['email'])];
    }

    /** Mit dem ersten Code aus der App bestätigen; liefert die Ersatz-Codes (nur jetzt sichtbar) */
    public function zweiFaktorEinschalten(mixed $code = null): array
    {
        $db = $this->db();
        $n = ich($this->ctx);
        $g = (string) wert($db, 'select zwei_faktor_neu from nutzer where id = ?', [$n['id']]);
        pruefe($g !== '', 'Bitte zuerst „Zwei-Faktor einrichten“ starten.');
        $schritt = totp_pruefen($g, s($code));
        pruefe($schritt !== null, 'Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben (die Uhr am Handy muss stimmen).');
        $codes = ersatzcodes();
        q($db, 'update nutzer set zwei_faktor = ?, zwei_faktor_neu = null, zwei_faktor_schritt = ?, zwei_faktor_codes = ? where id = ?',
            [$g, $schritt, json_text(array_map(fn ($c) => hash('sha256', $c), $codes)), $n['id']]);
        alle_sitzungen_beenden($db, $n['id'], $this->ctx->token);
        mail_einreihen($db, $n['email'], mail_zwei_faktor($db, $n['vorname'], true));
        $this->log('info', 'konten', 'Zwei-Faktor-Anmeldung eingeschaltet');
        return ['ersatzcodes' => $codes];
    }

    /** Ausschalten mit dem Passwort */
    public function zweiFaktorAusschalten(mixed $passwort = null): bool
    {
        $db = $this->db();
        $n = ich($this->ctx);
        pruefe(password_verify(s($passwort), (string) wert($db, 'select passwort from nutzer where id = ?', [$n['id']])), 'Das Passwort stimmt nicht.');
        q($db, 'update nutzer set zwei_faktor = null, zwei_faktor_neu = null, zwei_faktor_codes = null where id = ?', [$n['id']]);
        mail_einreihen($db, $n['email'], mail_zwei_faktor($db, $n['vorname'], false));
        $this->log('warnung', 'konten', 'Zwei-Faktor-Anmeldung ausgeschaltet');
        return true;
    }
}
