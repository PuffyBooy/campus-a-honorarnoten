<?php
// Anmelden, Abmelden, „Als Person ansehen“, Passwort vergessen, Links zum Anmelden. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

/** API-Funktionen: Anmelden, Abmelden, „Als Person ansehen“, Passwort vergessen, Links zum Anmelden (in der Klasse Honorare) */
trait HonorareSitzung
{
    public function aktuellerNutzer(): ?array
    {
        $n = $this->ctx->nutzer;
        // Admins sehen oben, dass der Wartungsmodus an ist
        if (ist_admin($n) && ($this->ctx->wartung ?? wartung_laden($this->db()))['an']) $n['wartung'] = true;
        if ($n && $this->ctx->ansichtVon) $n['ansicht_von'] = anzeigename($this->ctx->ansichtVon);
        // Redigier-Zähler (noch im Test): nur wer ihn braucht, erfährt, ob er eingeschaltet ist – fürs Menü
        if ($n && array_intersect($n['rollen'], ['redigieren', 'redaktion', 'admin'])
            && ($this->ctx->redigierZaehler ?? json_decode((string) wert($this->db(), "select wert from einstellungen where schluessel = 'redigier_zaehler'"), true) === true)) {
            $n['redigier_zaehler'] = true;
        }
        return $n;
    }

    /** Admin: die App so sehen, wie diese Person sie sieht (nur ansehen, nur in dieser Sitzung) */
    public function ansichtStarten(mixed $uid = null): bool
    {
        $db = $this->db();
        $admin = brauche($this->ctx, 'admin');
        $n = nutzer_laden($db, s($uid));
        pruefe($n, 'Dieses Konto gibt es nicht (mehr).', 404);
        pruefe($n['id'] !== $admin['id'], 'Das ist dein eigenes Konto.');
        pruefe($n['aktiv'], 'Dieses Konto ist deaktiviert.');
        pruefe(!ist_admin($n), 'Admin-Konten können nicht angesehen werden.');
        q($db, 'update sitzungen set ansicht_als = ? where token_hash = ?', [$n['id'], token_hash((string) $this->ctx->token)]);
        $this->log('warnung', 'konten', 'Ansehen als ' . anzeigename($n) . ' (nur lesen) begonnen');
        return true;
    }

    public function ansichtBeenden(): bool
    {
        $db = $this->db();
        if (!$this->ctx->ansichtVon) return true;
        q($db, 'update sitzungen set ansicht_als = null where token_hash = ?', [token_hash((string) $this->ctx->token)]);
        protokoll($db, 'info', 'konten', 'Ansehen als ' . anzeigename($this->ctx->nutzer) . ' beendet', $this->ctx->ansichtVon);
        return true;
    }

    /**
     * Anmelden; mit Zwei-Faktor zuerst ohne Code: Antwort ['code_noetig' => true], dann noch einmal mit Code
     * (6 Ziffern aus der App oder ein Ersatz-Code).
     */
    public function anmelden(mixed $email = null, mixed $passwort = null, mixed $code = null): array
    {
        $db = $this->db();
        $z = zeile($db, 'select * from nutzer where email = ?', [strtolower(tr($email))]);
        // auch bei unbekannter E-Mail rechnen, damit man Konten nicht an der Antwortzeit erkennt
        $ok = passwort_passt($z['passwort'] ?? null, s($passwort));
        if (!$z || !$ok) $this->log('warnung', 'anmeldung', 'Anmeldung fehlgeschlagen für ' . kuerze(strtolower(tr($email)), 200), $z ? nutzer_aus_zeile($z) : null);
        pruefe($z && $ok, 'E-Mail oder Passwort ist falsch.', 401);
        if (!$z['aktiv']) $this->log('warnung', 'anmeldung', 'Anmeldeversuch mit deaktiviertem Konto', nutzer_aus_zeile($z));
        pruefe($z['aktiv'], 'Dieses Konto ist deaktiviert. Bitte wende dich an die Redaktion.', 403);
        $wartung = wartung_laden($db);
        if ($wartung['an'] && !ist_admin(nutzer_aus_zeile($z))) throw new Fehler($wartung['text'], 503);
        if (!empty($z['zwei_faktor'])) {
            if (leer($code)) return ['code_noetig' => true];
            if (!zwei_faktor_code_ok($db, $z, s($code))) {
                $this->log('warnung', 'anmeldung', 'Falscher Zwei-Faktor-Code', nutzer_aus_zeile($z));
                throw new Fehler('Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben.', 401);
            }
        }
        $this->log('info', 'anmeldung', !empty($z['zwei_faktor']) ? 'Angemeldet (mit Zwei-Faktor)' : 'Angemeldet', nutzer_aus_zeile($z));
        if ($this->ctx->token) sitzung_beenden($db, $this->ctx->token);
        $this->ctx->neueSitzung = sitzung_erstellen($db, $z['id']);
        q($db, 'update nutzer set letzter_login = ? where id = ?', [jetzt(), $z['id']]);
        return nutzer_laden($db, $z['id']);
    }

    public function abmelden(): mixed
    {
        sitzung_beenden($this->db(), $this->ctx->token);
        $this->ctx->sitzungLoeschen = true;
        return null;
    }

    public function zugangAnfragen(mixed $daten = []): bool
    {
        $db = $this->db();
        $d = is_array($daten) ? $daten : [];
        $email = strtolower(tr($d['email'] ?? ''));
        pruefe(!leer($d['vorname'] ?? '') && !leer($d['nachname'] ?? ''), 'Bitte Vor- und Nachnamen angeben.');
        pruefe(ist_email($email) && strlen($email) <= 200, 'Bitte eine gültige E-Mail-Adresse angeben.');
        pruefe(($d['zustimmung'] ?? null) === true, ZUSTIMMUNG_FEHLT);
        // bewusst dieselbe Antwort, ob ein Konto existiert oder nicht (kein Ausforschen von Konten)
        $vorhanden = wert($db, 'select 1 from nutzer where email = ?', [$email])
            || wert($db, "select 1 from anfragen where email = ? and status = 'offen'", [$email]);
        $offen = (int) wert($db, "select count(*) from anfragen where status = 'offen'");
        pruefe($offen < 500, 'Derzeit können keine Anfragen angenommen werden. Bitte später erneut versuchen.', 503);
        if (!$vorhanden) {
            $a = [
                'vorname' => kuerze(tr($d['vorname']), 100), 'nachname' => kuerze(tr($d['nachname']), 100), 'email' => $email,
                'nachricht' => kuerze(tr($d['nachricht'] ?? ''), 1000),
            ];
            q($db, 'insert into anfragen (id, vorname, nachname, email, nachricht, am, zustimmung_am) values (?, ?, ?, ?, ?, ?, ?)',
                [neue_id(), $a['vorname'], $a['nachname'], $email, $a['nachricht'], jetzt(), jetzt()]);
            benachrichtigen($db, 'anfrage', mail_anfrage_admin($db, $a));
            $this->log('info', 'konten', "Zugang angefragt: {$a['vorname']} {$a['nachname']} ($email)", ['vorname' => $a['vorname'], 'nachname' => $a['nachname']]);
        }
        return true;
    }

    /** Link aus der Zugangs-Mail: meldet direkt an (einmal, 7 Tage); danach eigenes Passwort festlegen */
    public function linkAnmelden(mixed $token = null): array
    {
        $db = $this->db();
        return transaktion($db, function () use ($db, $token) {
            $l = link_pruefen($db, $token, 'anmelden');
            pruefe($l['notiz'] !== PASSWORT_LINK, 'Dieser Link ist ungültig. Bitte prüfe, ob er vollständig kopiert wurde.', 404);
            $n = nutzer_laden($db, (string) $l['nutzer_id']);
            pruefe($n && $n['aktiv'], 'Dieses Konto ist deaktiviert. Bitte wende dich an die Redaktion.', 403);
            pruefe(!$n['zwei_faktor'], 'Für dieses Konto ist die Zwei-Faktor-Anmeldung eingeschaltet. Bitte mit E-Mail, Passwort und Code anmelden.', 403);
            q($db, 'update links set nutzungen = nutzungen + 1 where id = ?', [$l['id']]);
            if ($this->ctx->token) sitzung_beenden($db, $this->ctx->token);
            $this->ctx->neueSitzung = sitzung_erstellen($db, $n['id']);
            q($db, 'update nutzer set letzter_login = ? where id = ?', [jetzt(), $n['id']]);
            $this->log('info', 'anmeldung', 'Mit Anmeldelink aus der Zugangs-Mail angemeldet', $n);
            return nutzer_laden($db, $n['id']);
        });
    }

    /** Anmelden mit Passkey, Schritt 1: Herausforderung für das Gerät (ohne E-Mail – das Gerät weiß, welches Konto) */
    public function passkeyAnmeldenStarten(): array
    {
        return ['challenge' => passkey_herausforderung($this->db(), 'anmelden', null), 'rpId' => passkey_rp_id()];
    }

    /** Anmelden mit Passkey, Schritt 2: Antwort des Geräts prüfen. Ersetzt Passwort und Zwei-Faktor-Code. */
    public function passkeyAnmelden(mixed $antwort = null): array
    {
        $db = $this->db();
        pruefe(is_array($antwort), 'Ungültige Antwort des Geräts.');
        try {
            $p = passkey_anmeldung_pruefen($db, $antwort);
        } catch (Fehler $e) {
            $this->log('warnung', 'anmeldung', 'Anmeldung mit Passkey fehlgeschlagen: ' . $e->getMessage());
            throw $e;
        }
        $z = zeile($db, 'select * from nutzer where id = ?', [$p['nutzer_id']]);
        pruefe($z, 'Dieses Konto gibt es nicht (mehr).', 401);
        if (!$z['aktiv']) $this->log('warnung', 'anmeldung', 'Anmeldeversuch mit Passkey bei deaktiviertem Konto', nutzer_aus_zeile($z));
        pruefe($z['aktiv'], 'Dieses Konto ist deaktiviert. Bitte wende dich an die Redaktion.', 403);
        $wartung = wartung_laden($db);
        if ($wartung['an'] && !ist_admin(nutzer_aus_zeile($z))) throw new Fehler($wartung['text'], 503);
        q($db, 'update passkeys set zaehler = ?, zuletzt_am = ? where id_hash = ?', [$p['neuer_zaehler'], jetzt(), $p['id_hash']]);
        $this->log('info', 'anmeldung', 'Angemeldet (mit Passkey „' . kuerze($p['name'], 60) . '“)', nutzer_aus_zeile($z));
        if ($this->ctx->token) sitzung_beenden($db, $this->ctx->token);
        $this->ctx->neueSitzung = sitzung_erstellen($db, $z['id']);
        q($db, 'update nutzer set letzter_login = ? where id = ?', [jetzt(), $z['id']]);
        return nutzer_laden($db, $z['id']);
    }

    /**
     * Passwort vergessen: Link zum Festlegen eines neuen Passworts per E-Mail (1 Stunde, einmal).
     * Die Antwort ist immer gleich – man kann so nicht herausfinden, ob es eine Adresse gibt.
     */
    public function passwortVergessen(mixed $email = null): bool
    {
        $db = $this->db();
        $adresse = strtolower(tr($email));
        pruefe(ist_email($adresse), 'Bitte eine gültige E-Mail-Adresse angeben.');
        $z = zeile($db, 'select * from nutzer where email = ? and aktiv = 1', [$adresse]);
        if (!$z) {
            protokoll($db, 'warnung', 'anmeldung', "Passwort vergessen für unbekannte oder deaktivierte Adresse: $adresse");
            return true;
        }
        $n = nutzer_aus_zeile($z);
        // ältere Links „Passwort vergessen“ gelten nicht mehr
        q($db, "update links set widerrufen_am = ? where nutzer_id = ? and art = 'anmelden' and notiz = ? and widerrufen_am is null", [jetzt(), $n['id'], PASSWORT_LINK]);
        $link = app_link($db, 'passwort/' . link_erstellen($db, 'anmelden', ['nutzer_id' => $n['id'], 'max' => 1, 'sekunden' => 3600, 'notiz' => PASSWORT_LINK]));
        // die Mail geht gleich nach der Antwort hinaus – nicht auf den Mailserver warten (Fehler stehen dann im Protokoll)
        $id = mail_einreihen($db, $n['email'], mail_passwort_vergessen($db, $n['vorname'], $link));
        protokoll($db, $id ? 'info' : 'warnung', 'anmeldung', 'Passwort vergessen: Link angefordert' . ($id ? '' : ' (E-Mail-Versand ist ausgeschaltet)'), $n);
        return true;
    }

    /** Neues Passwort mit dem Link aus „Passwort vergessen“; meldet danach an (außer mit Zwei-Faktor) */
    public function passwortNeuSetzen(mixed $token = null, mixed $neu = null): array
    {
        $db = $this->db();
        pruefe(mb_strlen(s($neu)) >= 8, 'Das Passwort muss mindestens 8 Zeichen haben.');
        $hash = passwort_hash(s($neu));
        $n = transaktion($db, function () use ($db, $token, $hash) {
            $l = link_pruefen($db, $token, 'anmelden');
            pruefe($l['notiz'] === PASSWORT_LINK, 'Dieser Link ist ungültig. Bitte fordere unter „Passwort vergessen“ einen neuen an.', 404);
            $n = nutzer_laden($db, (string) $l['nutzer_id']);
            pruefe($n && $n['aktiv'], 'Dieses Konto ist deaktiviert. Bitte wende dich an die Redaktion.', 403);
            q($db, 'update links set nutzungen = nutzungen + 1 where id = ?', [$l['id']]);
            q($db, 'update nutzer set passwort = ?, muss_passwort_aendern = 0 where id = ?', [$hash, $n['id']]);
            alle_sitzungen_beenden($db, $n['id']);
            anmeldelinks_widerrufen($db, $n['id']);
            return $n;
        });
        mail_einreihen($db, $n['email'], mail_passwort_geaendert($db, $n['vorname']));
        $this->log('info', 'anmeldung', 'Neues Passwort über „Passwort vergessen“ festgelegt', $n);
        if (zwei_faktor_aktiv($db, $n['id'])) return ['angemeldet' => false];
        if ($this->ctx->token) sitzung_beenden($db, $this->ctx->token);
        $this->ctx->neueSitzung = sitzung_erstellen($db, $n['id']);
        return ['angemeldet' => true];
    }

    /** Gilt der Registrierungslink? (für die Seite „Registrieren“) */
    public function einladungPruefen(mixed $token = null): array
    {
        $l = link_pruefen($this->db(), $token, 'registrieren');
        return ['rollen' => json_decode($l['rollen'], true) ?: [], 'gueltig_bis' => $l['gueltig_bis']];
    }

    /** Mit Registrierungslink selbst ein Konto anlegen – ohne Freischalten durch den Admin */
    public function mitLinkRegistrieren(mixed $token = null, mixed $daten = []): array
    {
        $db = $this->db();
        $d = is_array($daten) ? $daten : [];
        $email = strtolower(tr($d['email'] ?? ''));
        pruefe(!leer($d['vorname'] ?? '') && !leer($d['nachname'] ?? ''), 'Bitte Vor- und Nachnamen angeben.');
        pruefe(ist_email($email) && strlen($email) <= 200, 'Bitte eine gültige E-Mail-Adresse angeben.');
        pruefe(mb_strlen(s($d['passwort'] ?? '')) >= 8, 'Das Passwort muss mindestens 8 Zeichen haben.');
        pruefe(($d['zustimmung'] ?? null) === true, ZUSTIMMUNG_FEHLT);
        $hash = passwort_hash(s($d['passwort']));
        $n = transaktion($db, function () use ($db, $d, $token, $email, $hash) {
            $l = link_pruefen($db, $token, 'registrieren');
            pruefe(!wert($db, 'select 1 from nutzer where email = ?', [$email]), 'Für diese E-Mail-Adresse gibt es schon ein Konto. Bitte melde dich an.');
            $rollen = rollen_normalisieren(json_decode($l['rollen'], true)) ?: ['autor'];
            $id = konto_einfuegen($db, s($d['vorname']), s($d['nachname']), $email, $rollen, $hash);
            q($db, 'update nutzer set muss_passwort_aendern = 0, hinweis_bestaetigt_am = ? where id = ?', [jetzt(), $id]);
            q($db, 'update links set nutzungen = nutzungen + 1 where id = ?', [$l['id']]);
            q($db, "update anfragen set status = 'freigeschaltet', bearbeitet_am = ?, bearbeitet_von = ? where email = ? and status = 'offen'",
                [jetzt(), 'Registrierungslink', $email]);
            if ($this->ctx->token) sitzung_beenden($db, $this->ctx->token);
            $this->ctx->neueSitzung = sitzung_erstellen($db, $id);
            return nutzer_laden($db, $id);
        });
        benachrichtigen($db, 'anfrage', mail_registriert_admin($db, $n));
        $this->log('info', 'konten', "Über Registrierungslink registriert: {$n['vorname']} {$n['nachname']} ({$n['email']})", $n);
        return $n;
    }
}
