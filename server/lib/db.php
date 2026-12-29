<?php
// SQLite-Datenbank (eine Datei, kein Datenbankserver nötig). Gleiches Schema wie die frühere Node-Version.
declare(strict_types=1);

const MIGRATIONEN = [
    // Version 1
    <<<'SQL'
    create table nutzer (
      id                    text primary key,
      email                 text not null unique collate nocase,
      vorname               text not null,
      nachname              text not null,
      rollen                text not null default '[]',
      aktiv                 integer not null default 1,
      muss_passwort_aendern integer not null default 1,
      passwort              text not null,
      strasse               text not null default '',
      plz_ort               text not null default '',
      kontoinhaber          text not null default '',
      iban                  text not null default '',
      bic                   text not null default '',
      erstellt_am           text not null,
      letzter_login         text
    );
    create table sitzungen (
      token_hash  text primary key,
      nutzer_id   text not null references nutzer(id) on delete cascade,
      erstellt_am text not null,
      laeuft_ab   text not null
    );
    create index sitzungen_nutzer on sitzungen(nutzer_id);
    create table anfragen (
      id             text primary key,
      vorname        text not null,
      nachname       text not null,
      email          text not null collate nocase,
      nachricht      text not null default '',
      status         text not null default 'offen' check (status in ('offen', 'freigeschaltet', 'abgelehnt')),
      am             text not null,
      bearbeitet_am  text,
      bearbeitet_von text
    );
    create table positionen (
      id                text primary key,
      autor_id          text not null references nutzer(id) on delete cascade,
      kategorie         text not null check (kategorie in ('kolumne', 'ausserordentlich')),
      art               text not null,
      titel             text not null,
      veroeffentlichung text not null,
      ausgabe           text not null default '',
      vereinbart_mit    text not null default '',
      betrag_cent       integer not null check (betrag_cent > 0),
      notiz             text not null default '',
      erstellt_am       text not null,
      geaendert_am      text
    );
    create index positionen_autor on positionen(autor_id);
    create table noten (
      id               text primary key,
      nummer           text not null unique,
      jahr             integer not null,
      laufende_nummer  integer not null,
      monat            text not null,
      autor_id         text references nutzer(id) on delete set null,
      status           text not null check (status in ('eingereicht', 'angenommen', 'abgelehnt', 'bezahlt')),
      eingereicht_am   text not null,
      entschieden_am   text,
      bezahlt_am       text,
      ablehnungsgrund  text not null default '',
      zurueckgeholt_am text,
      autor_json       text not null,
      zahlung_json     text not null,
      empfaenger_json  text not null,
      check (status <> 'abgelehnt' or ablehnungsgrund <> ''),
      check (status <> 'bezahlt' or bezahlt_am is not null)
    );
    create index noten_autor on noten(autor_id);
    create index noten_status on noten(status);
    create table note_positionen (
      id                      text not null,
      note_id                 text not null references noten(id) on delete cascade,
      reihenfolge             integer not null,
      kategorie               text not null,
      art                     text not null,
      titel                   text not null,
      veroeffentlichung       text not null,
      ausgabe                 text not null default '',
      vereinbart_mit          text not null default '',
      notiz                   text not null default '',
      betrag_cent             integer not null check (betrag_cent > 0),
      betrag_eingereicht_cent integer not null,
      betrag_vermerk          text not null default '',
      primary key (note_id, id)
    );
    create table kommentare (
      id             text primary key,
      note_id        text not null references noten(id) on delete cascade,
      verfasser_id   text,
      verfasser_name text not null,
      text           text not null,
      am             text not null
    );
    create table verlauf (
      id          text primary key,
      note_id     text not null references noten(id) on delete cascade,
      akteur_id   text,
      akteur_name text not null,
      aktion      text not null,
      details     text not null default '{}',
      am          text not null
    );
    create index verlauf_note on verlauf(note_id);
    create table loeschprotokoll (
      id            text primary key,
      nummer        text not null,
      geloescht_von text not null,
      am            text not null
    );
    create table einstellungen (
      schluessel text primary key,
      wert       text not null
    );
    SQL,
    // Version 2: Art der Kolumne
    <<<'SQL'
    alter table positionen add column kolumnenart text not null default '';
    alter table note_positionen add column kolumnenart text not null default '';
    SQL,
    // Version 3: Verknüpfung mit den Artikeln auf campus-a-college.at
    <<<'SQL'
    alter table nutzer add column campus_profil text not null default '';
    alter table positionen add column artikel_url text not null default '';
    alter table note_positionen add column artikel_url text not null default '';
    create index positionen_artikel on positionen(artikel_url);
    create table artikel (
      url       text primary key,
      titel     text not null,
      datum     text not null,
      ressort   text not null default '',
      region    text not null default '',
      kategorie text not null default '',
      geholt_am text not null
    );
    SQL,
    // Version 4: zwei Medien – campus a college und campus a
    <<<'SQL'
    alter table nutzer add column campus_a_profil text not null default '';
    alter table positionen add column medium text not null default 'college';
    alter table note_positionen add column medium text not null default 'college';
    alter table noten add column medium text not null default 'college';
    create index noten_medium on noten(medium);
    SQL,
    // Version 5: Redigieren und Rückgabe abgelehnter Leistungen
    <<<'SQL'
    create table positionen_neu (
      id                text primary key,
      autor_id          text not null references nutzer(id) on delete cascade,
      kategorie         text not null check (kategorie in ('kolumne', 'ausserordentlich', 'redigieren')),
      art               text not null,
      titel             text not null,
      veroeffentlichung text not null,
      ausgabe           text not null default '',
      vereinbart_mit    text not null default '',
      betrag_cent       integer not null check (betrag_cent > 0),
      notiz             text not null default '',
      erstellt_am       text not null,
      geaendert_am      text,
      kolumnenart       text not null default '',
      artikel_url       text not null default '',
      medium            text not null default 'college',
      anzahl            integer not null default 0,
      zurueck_nummer    text not null default '',
      zurueck_grund     text not null default ''
    );
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium from positionen;
    drop table positionen;
    alter table positionen_neu rename to positionen;
    create index positionen_autor on positionen(autor_id);
    create index positionen_artikel on positionen(artikel_url);
    alter table note_positionen add column anzahl integer not null default 0;
    SQL,
    // Version 6 (PHP): Begrenzung von Versuchen, Artikellisten-Zwischenspeicher, E-Mail-Warteschlange
    <<<'SQL'
    create table versuche (
      schluessel text not null,
      zeit       integer not null
    );
    create index versuche_schluessel on versuche(schluessel, zeit);
    create table artikel_listen (
      schluessel text primary key,
      zeit       integer not null,
      artikel    text not null
    );
    create table mails (
      id           text primary key,
      an           text not null,
      betreff      text not null,
      html         text not null,
      text         text not null,
      erstellt_am  text not null,
      gesendet_am  text,
      versuche     integer not null default 0,
      fehler       text not null default '',
      gesperrt_bis integer not null default 0
    );
    create index mails_offen on mails(gesendet_am);
    SQL,
    // Version 7: wann der Hinweis zum Betreiber (nicht bei campus a angestellt) zur Kenntnis genommen wurde
    <<<'SQL'
    alter table nutzer add column hinweis_bestaetigt_am text;
    SQL,
    // Version 8: welche E-Mail-Benachrichtigungen ein Konto bekommen will (JSON, ohne Eintrag = Standard)
    <<<'SQL'
    alter table nutzer add column benachrichtigungen text not null default '{}';
    SQL,
    // Version 9: wann bei der Zugangsanfrage Datenschutzerklärung und Hinweis zur Kenntnis genommen wurden
    <<<'SQL'
    alter table anfragen add column zustimmung_am text;
    SQL,
    // Version 10: Haken „geprüft“ der Redaktion pro Leistung
    <<<'SQL'
    alter table note_positionen add column geprueft_von text;
    alter table note_positionen add column geprueft_am text;
    SQL,
    // Version 11: Links zum direkten Anmelden (in der Zugangs-Mail) und Registrierungslinks (nur als Hash)
    <<<'SQL'
    create table links (
      id             text primary key,
      token_hash     text not null unique,
      art            text not null check (art in ('anmelden', 'registrieren')),
      nutzer_id      text references nutzer(id) on delete cascade,
      rollen         text not null default '[]',
      max_nutzungen  integer,
      nutzungen      integer not null default 0,
      gueltig_bis    text not null,
      notiz          text not null default '',
      erstellt_von   text not null default '',
      erstellt_am    text not null,
      widerrufen_am  text
    );
    SQL,
    // Version 12: Protokoll für den Admin (Info, Warnung, Fehler)
    <<<'SQL'
    create table protokoll (
      id       integer primary key autoincrement,
      zeit     text not null,
      stufe    text not null check (stufe in ('info', 'warnung', 'fehler')),
      bereich  text not null,
      text     text not null,
      wer      text not null default '',
      ip       text not null default ''
    );
    create index protokoll_zeit on protokoll(zeit);
    SQL,
    // Version 13: schneller bei vielen Abrechnungen (Sortierung, Suche nach schon abgerechneten Artikeln)
    <<<'SQL'
    create index noten_eingereicht on noten(eingereicht_am);
    create index note_positionen_artikel on note_positionen(artikel_url);
    SQL,
    // Version 14: Anhänge an E-Mails (z. B. Zahlungsavis als PDF), als JSON mit base64
    <<<'SQL'
    alter table mails add column anhaenge text;
    SQL,
    // Version 15: optionale Zwei-Faktor-Anmeldung (Geheimnis, beim Einrichten, Ersatz-Codes als Hash, letzter Schritt)
    <<<'SQL'
    alter table nutzer add column zwei_faktor text;
    alter table nutzer add column zwei_faktor_neu text;
    alter table nutzer add column zwei_faktor_codes text;
    alter table nutzer add column zwei_faktor_schritt integer not null default 0;
    SQL,
    // Version 16: Nachweise zum Redigieren (z. B. PDF oder Word mit den redigierten Texten), Inhalt als base64
    <<<'SQL'
    create table nachweise (
      id          text primary key,
      position_id text not null,
      autor_id    text,
      name        text not null,
      typ         text not null,
      groesse     integer not null,
      inhalt      text not null,
      erstellt_am text not null
    );
    create index nachweise_position on nachweise(position_id);
    SQL,
    // Version 17: Rückfragen der Redaktion an die Autor:in (kleiner Chat pro Abrechnung);
    // noten.rueckfrage: 'offen' (wartet auf Antwort) oder 'beantwortet' (Antwort da, Redaktion noch nicht reagiert)
    <<<'SQL'
    create table nachrichten (
      id            text primary key,
      note_id       text not null references noten(id) on delete cascade,
      von_id        text,
      von_name      text not null,
      von_redaktion integer not null default 0,
      text          text not null,
      am            text not null
    );
    create index nachrichten_note on nachrichten(note_id, am);
    alter table noten add column rueckfrage text;
    SQL,
    // Version 18: Messwerte je Stunde für die Kommandozentrale (Anfragen, Antwortzeit, Fehler)
    <<<'SQL'
    create table messwerte (
      stunde   text primary key,
      anfragen integer not null default 0,
      dauer_ms integer not null default 0,
      max_ms   integer not null default 0,
      langsam  integer not null default 0,
      fehler   integer not null default 0
    );
    SQL,
    // Version 19: Admin sieht die App als jemand anderes (nur ansehen) – gilt für diese eine Sitzung
    <<<'SQL'
    alter table sitzungen add column ansicht_als text;
    SQL,
    // Version 20: bis zu welchem Eintrag „Was ist neu?“ gesehen wurde
    <<<'SQL'
    alter table nutzer add column neuigkeiten_gesehen text;
    SQL,
    // Version 21: selbst gesetzte Nummer der letzten Prämienabrechnung („JJJJ:N“), ab der weitergezählt wird
    <<<'SQL'
    alter table nutzer add column nummer_basis text;
    SQL,
    // Version 22: Push-Mitteilungen aufs Handy (Web Push) – Abos je Gerät und die Mitteilungen dazu
    <<<'SQL'
    create table if not exists push_abos (
      id            text primary key,
      nutzer_id     text not null references nutzer(id) on delete cascade,
      endpoint      text not null,
      endpoint_hash text not null unique,
      p256dh        text not null,
      auth          text not null,
      geraet        text not null default '',
      erstellt_am   text not null,
      abgeholt_bis  text not null,
      fehler        integer not null default 0
    );
    create index if not exists push_abos_nutzer on push_abos (nutzer_id);
    create table if not exists push_nachrichten (
      id          text primary key,
      nutzer_id   text not null references nutzer(id) on delete cascade,
      titel       text not null,
      ziel        text not null default '',
      erstellt_am text not null,
      gesendet    integer not null default 0
    );
    create index if not exists push_nachrichten_nutzer on push_nachrichten (nutzer_id, erstellt_am);
    SQL,
    // Version 23: jede Anfrage mit ihren Phasen (für die Engpass-Suche in der Kommandozentrale, 7 Tage)
    <<<'SQL'
    create table if not exists anfrage_log (
      id             integer primary key autoincrement,
      zeit           text not null,
      funktion       text not null,
      status         integer not null,
      ms_gesamt      real not null,
      ms_start       real not null default 0,
      ms_db          real not null default 0,
      ms_sitzung     real not null default 0,
      ms_funktion    real not null default 0,
      sql_anzahl     integer not null default 0,
      sql_ms         real not null default 0,
      ms_hintergrund real not null default 0,
      hintergrund    text not null default '',
      speicher_kb    integer not null default 0,
      antwort_frei   integer not null default 0
    );
    create index if not exists anfrage_log_zeit on anfrage_log (zeit);
    SQL,
    // Version 24: Redigieren mitzählen (Knopf oder Chrome-Erweiterung) und persönliche Schlüssel für die Erweiterung
    <<<'SQL'
    create table if not exists redigier_eintraege (
      id          text primary key,
      nutzer_id   text not null references nutzer(id) on delete cascade,
      monat       text not null,
      artikel_id  text,
      titel       text not null default '',
      quelle      text not null default 'knopf',
      erstellt_am text not null
    );
    create index if not exists redigier_monat on redigier_eintraege (monat, nutzer_id);
    create unique index if not exists redigier_artikel on redigier_eintraege (nutzer_id, monat, artikel_id);
    create table if not exists api_schluessel (
      id          text primary key,
      nutzer_id   text not null references nutzer(id) on delete cascade,
      hash        text not null unique,
      zweck       text not null,
      erstellt_am text not null,
      zuletzt_am  text
    );
    SQL,
    // v25: Tutorial für neue Konten – wer schon angemeldet war, bekommt es nicht ungefragt
    <<<'SQL'
    alter table nutzer add column tutorial_gesehen text;
    update nutzer set tutorial_gesehen = coalesce(letzter_login, erstellt_am) where letzter_login is not null;
    SQL,
    // v26: Passkeys (Anmelden mit Fingerabdruck, Gesicht oder PIN des Geräts)
    <<<'SQL'
    create table if not exists passkeys (
      id_hash     text primary key,
      id          text not null,
      nutzer_id   text not null references nutzer(id) on delete cascade,
      schluessel  text not null,
      alg         integer not null,
      zaehler     integer not null default 0,
      name        text not null default '',
      erstellt_am text not null,
      zuletzt_am  text
    );
    create index if not exists passkeys_nutzer on passkeys (nutzer_id);
    create table if not exists passkey_herausforderungen (
      hash        text primary key,
      zweck       text not null,
      nutzer_id   text,
      laeuft_ab   integer not null
    );
    SQL,
    // v27: Redigier-Zähler – Admins tragen manuell nach oder ziehen ab (Anzahl, Pflicht-Kommentar, wer)
    <<<'SQL'
    alter table redigier_eintraege add column anzahl integer not null default 1;
    alter table redigier_eintraege add column kommentar text;
    alter table redigier_eintraege add column nachgetragen_von text;
    SQL,
    // v28: „Mein Monat“ in Spalten – neue Kategorie „beitrag“ (honorierter Beitrag), Angaben zur eigenen Kolumne
    // (hat_kolumne null = noch nicht gefragt), Ansicht je Konto und Schlagworte der Artikel (null = noch nicht gelesen)
    <<<'SQL'
    create table positionen_neu (
      id                text primary key,
      autor_id          text not null references nutzer(id) on delete cascade,
      kategorie         text not null check (kategorie in ('beitrag', 'kolumne', 'ausserordentlich', 'redigieren')),
      art               text not null,
      titel             text not null,
      veroeffentlichung text not null,
      ausgabe           text not null default '',
      vereinbart_mit    text not null default '',
      betrag_cent       integer not null check (betrag_cent > 0),
      notiz             text not null default '',
      erstellt_am       text not null,
      geaendert_am      text,
      kolumnenart       text not null default '',
      artikel_url       text not null default '',
      medium            text not null default 'college',
      anzahl            integer not null default 0,
      zurueck_nummer    text not null default '',
      zurueck_grund     text not null default ''
    );
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    drop table positionen;
    alter table positionen_neu rename to positionen;
    create index positionen_autor on positionen(autor_id);
    create index positionen_artikel on positionen(artikel_url);
    alter table nutzer add column hat_kolumne integer;
    alter table nutzer add column kolumne_name text not null default '';
    alter table nutzer add column kolumne_takt text not null default 'monat';
    alter table nutzer add column kolumne_anzahl integer not null default 4;
    alter table nutzer add column ansicht text not null default 'spalten';
    alter table artikel add column schlagworte text;
    SQL,
    // v29: Redakteur:in? Nur dann gibt es honorierte Beiträge (null = noch nicht gefragt)
    <<<'SQL'
    alter table nutzer add column ist_redakteur integer;
    SQL,
    // v30: campus-a.at ist auf campus-a-master.at umgezogen – gespeicherte Artikel-Adressen mitnehmen
    <<<'SQL'
    update positionen set artikel_url = replace(artikel_url, 'https://campus-a.at/', 'https://campus-a-master.at/') where artikel_url like 'https://campus-a.at/%';
    update note_positionen set artikel_url = replace(artikel_url, 'https://campus-a.at/', 'https://campus-a-master.at/') where artikel_url like 'https://campus-a.at/%';
    update artikel set url = replace(url, 'https://campus-a.at/', 'https://campus-a-master.at/') where url like 'https://campus-a.at/%';
    update artikel_listen set artikel = replace(artikel, 'campus-a.at', 'campus-a-master.at') where schluessel like 'campus-a:%';
    SQL,
    // v31: neue Kategorien für campus a master: Text, Social-Media-Dreh und -Schnitt
    <<<'SQL'
    create table positionen_neu (
      id                text primary key,
      autor_id          text not null references nutzer(id) on delete cascade,
      kategorie         text not null check (kategorie in ('beitrag', 'kolumne', 'text', 'dreh', 'schnitt', 'ausserordentlich', 'redigieren')),
      art               text not null,
      titel             text not null,
      veroeffentlichung text not null,
      ausgabe           text not null default '',
      vereinbart_mit    text not null default '',
      betrag_cent       integer not null check (betrag_cent > 0),
      notiz             text not null default '',
      erstellt_am       text not null,
      geaendert_am      text,
      kolumnenart       text not null default '',
      artikel_url       text not null default '',
      medium            text not null default 'college',
      anzahl            integer not null default 0,
      zurueck_nummer    text not null default '',
      zurueck_grund     text not null default ''
    );
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    drop table positionen;
    alter table positionen_neu rename to positionen;
    create index positionen_autor on positionen(autor_id);
    create index positionen_artikel on positionen(artikel_url);
    SQL,
    // v32: Meinungstexte (campus a master) haben einen eigenen Satz
    <<<'SQL'
    create table positionen_neu (
      id                text primary key,
      autor_id          text not null references nutzer(id) on delete cascade,
      kategorie         text not null check (kategorie in ('beitrag', 'kolumne', 'text', 'meinung', 'dreh', 'schnitt', 'ausserordentlich', 'redigieren')),
      art               text not null,
      titel             text not null,
      veroeffentlichung text not null,
      ausgabe           text not null default '',
      vereinbart_mit    text not null default '',
      betrag_cent       integer not null check (betrag_cent > 0),
      notiz             text not null default '',
      erstellt_am       text not null,
      geaendert_am      text,
      kolumnenart       text not null default '',
      artikel_url       text not null default '',
      medium            text not null default 'college',
      anzahl            integer not null default 0,
      zurueck_nummer    text not null default '',
      zurueck_grund     text not null default ''
    );
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    drop table positionen;
    alter table positionen_neu rename to positionen;
    create index positionen_autor on positionen(autor_id);
    create index positionen_artikel on positionen(artikel_url);
    SQL,
];

// MySQL/MariaDB (z. B. bei World4You, wo SQLite fehlt): dasselbe Schema in einem Schritt. Spätere Änderungen
// kommen als weitere Einträge dazu – in MIGRATIONEN (SQLite) und hier.
const MYSQL_MIGRATIONEN = [
    // Version 1 = Stand von SQLite-Version 8
    <<<'SQL'
    create table if not exists nutzer (
      id                    varchar(36) not null primary key,
      email                 varchar(200) not null unique,
      vorname               varchar(100) not null,
      nachname              varchar(100) not null,
      rollen                varchar(200) not null default '[]',
      aktiv                 tinyint not null default 1,
      muss_passwort_aendern tinyint not null default 1,
      passwort              varchar(255) not null,
      strasse               varchar(150) not null default '',
      plz_ort               varchar(100) not null default '',
      kontoinhaber          varchar(100) not null default '',
      iban                  varchar(64) not null default '',
      bic                   varchar(16) not null default '',
      erstellt_am           varchar(30) not null,
      letzter_login         varchar(30) null,
      campus_profil         varchar(64) not null default '',
      campus_a_profil       varchar(64) not null default '',
      hinweis_bestaetigt_am varchar(30) null,
      benachrichtigungen    varchar(1000) not null default '{}'
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists sitzungen (
      token_hash  char(64) not null primary key,
      nutzer_id   varchar(36) not null,
      erstellt_am varchar(30) not null,
      laeuft_ab   varchar(30) not null,
      index sitzungen_nutzer (nutzer_id),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists anfragen (
      id             varchar(36) not null primary key,
      vorname        varchar(100) not null,
      nachname       varchar(100) not null,
      email          varchar(200) not null,
      nachricht      varchar(1000) not null default '',
      status         varchar(20) not null default 'offen',
      am             varchar(30) not null,
      bearbeitet_am  varchar(30) null,
      bearbeitet_von varchar(250) null,
      check (status in ('offen', 'freigeschaltet', 'abgelehnt'))
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists positionen (
      id                varchar(36) not null primary key,
      autor_id          varchar(36) not null,
      kategorie         varchar(20) not null,
      art               varchar(100) not null,
      titel             varchar(200) not null,
      veroeffentlichung varchar(10) not null,
      ausgabe           varchar(100) not null default '',
      vereinbart_mit    varchar(100) not null default '',
      betrag_cent       int not null,
      notiz             varchar(1000) not null default '',
      erstellt_am       varchar(30) not null,
      geaendert_am      varchar(30) null,
      kolumnenart       varchar(100) not null default '',
      artikel_url       varchar(320) not null default '',
      medium            varchar(20) not null default 'college',
      anzahl            int not null default 0,
      zurueck_nummer    varchar(255) not null default '',
      zurueck_grund     varchar(1000) not null default '',
      index positionen_autor (autor_id),
      index positionen_artikel (artikel_url),
      foreign key (autor_id) references nutzer(id) on delete cascade,
      check (kategorie in ('kolumne', 'ausserordentlich', 'redigieren')),
      check (betrag_cent > 0)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists noten (
      id               varchar(36) not null primary key,
      nummer           varchar(255) not null unique,
      jahr             int not null,
      laufende_nummer  int not null,
      monat            varchar(7) not null,
      autor_id         varchar(36) null,
      status           varchar(20) not null,
      eingereicht_am   varchar(30) not null,
      entschieden_am   varchar(30) null,
      bezahlt_am       varchar(30) null,
      ablehnungsgrund  varchar(1000) not null default '',
      zurueckgeholt_am varchar(30) null,
      autor_json       text not null,
      zahlung_json     text not null,
      empfaenger_json  text not null,
      medium           varchar(20) not null default 'college',
      index noten_autor (autor_id),
      index noten_status (status),
      index noten_medium (medium),
      foreign key (autor_id) references nutzer(id) on delete set null,
      check (status in ('eingereicht', 'angenommen', 'abgelehnt', 'bezahlt')),
      check (status <> 'abgelehnt' or ablehnungsgrund <> ''),
      check (status <> 'bezahlt' or bezahlt_am is not null)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists note_positionen (
      id                      varchar(36) not null,
      note_id                 varchar(36) not null,
      reihenfolge             int not null,
      kategorie               varchar(20) not null,
      art                     varchar(100) not null,
      titel                   varchar(200) not null,
      veroeffentlichung       varchar(10) not null,
      ausgabe                 varchar(100) not null default '',
      vereinbart_mit          varchar(100) not null default '',
      notiz                   varchar(1000) not null default '',
      betrag_cent             int not null,
      betrag_eingereicht_cent int not null,
      betrag_vermerk          varchar(500) not null default '',
      kolumnenart             varchar(100) not null default '',
      artikel_url             varchar(320) not null default '',
      medium                  varchar(20) not null default 'college',
      anzahl                  int not null default 0,
      primary key (note_id, id),
      foreign key (note_id) references noten(id) on delete cascade,
      check (betrag_cent > 0)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists kommentare (
      id             varchar(36) not null primary key,
      note_id        varchar(36) not null,
      verfasser_id   varchar(36) null,
      verfasser_name varchar(250) not null,
      text           text not null,
      am             varchar(30) not null,
      foreign key (note_id) references noten(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists verlauf (
      id          varchar(36) not null primary key,
      note_id     varchar(36) not null,
      akteur_id   varchar(36) null,
      akteur_name varchar(250) not null,
      aktion      varchar(50) not null,
      details     text not null,
      am          varchar(30) not null,
      index verlauf_note (note_id),
      foreign key (note_id) references noten(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists loeschprotokoll (
      id            varchar(36) not null primary key,
      nummer        varchar(255) not null,
      geloescht_von varchar(250) not null,
      am            varchar(30) not null
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists einstellungen (
      schluessel varchar(100) not null primary key,
      wert       mediumtext not null
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists artikel (
      url       varchar(320) not null primary key,
      titel     varchar(200) not null,
      datum     varchar(10) not null,
      ressort   varchar(100) not null default '',
      region    varchar(100) not null default '',
      kategorie varchar(100) not null default '',
      geholt_am varchar(30) not null
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists versuche (
      schluessel varchar(255) not null,
      zeit       bigint not null,
      index versuche_schluessel (schluessel, zeit)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists artikel_listen (
      schluessel varchar(100) not null primary key,
      zeit       bigint not null,
      artikel    mediumtext not null
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists mails (
      id           varchar(36) not null primary key,
      an           varchar(255) not null,
      betreff      varchar(500) not null,
      html         mediumtext not null,
      text         mediumtext not null,
      erstellt_am  varchar(30) not null,
      gesendet_am  varchar(30) null,
      versuche     int not null default 0,
      fehler       varchar(1000) not null default '',
      gesperrt_bis bigint not null default 0,
      index mails_offen (gesendet_am)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,    // Version 2 = SQLite-Version 9
    <<<'SQL'
    alter table anfragen add column zustimmung_am varchar(30) null;
    SQL,
    // Version 3 = SQLite-Version 10
    <<<'SQL'
    alter table note_positionen add column geprueft_von varchar(250) null;
    alter table note_positionen add column geprueft_am varchar(30) null;
    SQL,
    // Version 4 = SQLite-Version 11
    <<<'SQL'
    create table if not exists links (
      id             varchar(36) not null primary key,
      token_hash     char(64) not null unique,
      art            varchar(20) not null,
      nutzer_id      varchar(36) null,
      rollen         varchar(200) not null default '[]',
      max_nutzungen  int null,
      nutzungen      int not null default 0,
      gueltig_bis    varchar(30) not null,
      notiz          varchar(200) not null default '',
      erstellt_von   varchar(250) not null default '',
      erstellt_am    varchar(30) not null,
      widerrufen_am  varchar(30) null,
      foreign key (nutzer_id) references nutzer(id) on delete cascade,
      check (art in ('anmelden', 'registrieren'))
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 5 = SQLite-Version 12
    <<<'SQL'
    create table if not exists protokoll (
      id       bigint not null auto_increment primary key,
      zeit     varchar(30) not null,
      stufe    varchar(10) not null,
      bereich  varchar(30) not null,
      text     varchar(1000) not null,
      wer      varchar(250) not null default '',
      ip       varchar(50) not null default '',
      index protokoll_zeit (zeit),
      check (stufe in ('info', 'warnung', 'fehler'))
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 6 = SQLite-Version 13
    <<<'SQL'
    create index noten_eingereicht on noten(eingereicht_am);
    create index note_positionen_artikel on note_positionen(artikel_url);
    SQL,    // Version 7 = SQLite-Version 14
    <<<'SQL'
    alter table mails add column anhaenge mediumtext null;
    SQL,
    // Version 8 = SQLite-Version 15
    <<<'SQL'
    alter table nutzer add column zwei_faktor varchar(64) null;
    alter table nutzer add column zwei_faktor_neu varchar(64) null;
    alter table nutzer add column zwei_faktor_codes text null;
    alter table nutzer add column zwei_faktor_schritt bigint not null default 0;
    SQL,
    // Version 9 = SQLite-Version 16
    <<<'SQL'
    create table if not exists nachweise (
      id          varchar(36) not null primary key,
      position_id varchar(36) not null,
      autor_id    varchar(36) null,
      name        varchar(200) not null,
      typ         varchar(100) not null,
      groesse     int not null,
      inhalt      mediumtext not null,
      erstellt_am varchar(30) not null,
      index nachweise_position (position_id)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 10 = SQLite-Version 17
    <<<'SQL'
    create table if not exists nachrichten (
      id            varchar(36) not null primary key,
      note_id       varchar(36) not null,
      von_id        varchar(36) null,
      von_name      varchar(250) not null,
      von_redaktion tinyint not null default 0,
      text          text not null,
      am            varchar(30) not null,
      index nachrichten_note (note_id, am),
      foreign key (note_id) references noten(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    alter table noten add column rueckfrage varchar(20) null;
    SQL,
    // Version 11 = SQLite-Version 18
    <<<'SQL'
    create table if not exists messwerte (
      stunde   varchar(13) not null primary key,
      anfragen int not null default 0,
      dauer_ms bigint not null default 0,
      max_ms   int not null default 0,
      langsam  int not null default 0,
      fehler   int not null default 0
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 12 = SQLite-Version 19
    <<<'SQL'
    alter table sitzungen add column ansicht_als varchar(36) null;
    SQL,
    // Version 13 = SQLite-Version 20
    <<<'SQL'
    alter table nutzer add column neuigkeiten_gesehen varchar(20) null;
    SQL,
    // Version 14 = SQLite-Version 21
    <<<'SQL'
    alter table nutzer add column nummer_basis varchar(12) null;
    SQL,
    // Version 15 = SQLite-Version 22
    <<<'SQL'
    create table if not exists push_abos (
      id            varchar(36) not null primary key,
      nutzer_id     varchar(36) not null,
      endpoint      text not null,
      endpoint_hash varchar(64) not null,
      p256dh        varchar(200) not null,
      auth          varchar(100) not null,
      geraet        varchar(200) not null default '',
      erstellt_am   varchar(30) not null,
      abgeholt_bis  varchar(30) not null,
      fehler        int not null default 0,
      unique key push_abos_endpoint (endpoint_hash),
      index push_abos_nutzer (nutzer_id),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists push_nachrichten (
      id          varchar(36) not null primary key,
      nutzer_id   varchar(36) not null,
      titel       varchar(300) not null,
      ziel        varchar(200) not null default '',
      erstellt_am varchar(30) not null,
      gesendet    tinyint not null default 0,
      index push_nachrichten_nutzer (nutzer_id, erstellt_am),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 16 = SQLite-Version 23
    <<<'SQL'
    create table if not exists anfrage_log (
      id             bigint not null auto_increment primary key,
      zeit           varchar(30) not null,
      funktion       varchar(60) not null,
      status         int not null,
      ms_gesamt      double not null,
      ms_start       double not null default 0,
      ms_db          double not null default 0,
      ms_sitzung     double not null default 0,
      ms_funktion    double not null default 0,
      sql_anzahl     int not null default 0,
      sql_ms         double not null default 0,
      ms_hintergrund double not null default 0,
      hintergrund    varchar(300) not null default '',
      speicher_kb    int not null default 0,
      antwort_frei   tinyint not null default 0,
      index anfrage_log_zeit (zeit)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // Version 17 = SQLite-Version 24
    <<<'SQL'
    create table if not exists redigier_eintraege (
      id          varchar(36) not null primary key,
      nutzer_id   varchar(36) not null,
      monat       varchar(7) not null,
      artikel_id  varchar(40) null,
      titel       varchar(300) not null default '',
      quelle      varchar(20) not null default 'knopf',
      erstellt_am varchar(30) not null,
      index redigier_monat (monat, nutzer_id),
      unique key redigier_artikel (nutzer_id, monat, artikel_id),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists api_schluessel (
      id          varchar(36) not null primary key,
      nutzer_id   varchar(36) not null,
      hash        varchar(64) not null,
      zweck       varchar(30) not null,
      erstellt_am varchar(30) not null,
      zuletzt_am  varchar(30) null,
      unique key api_schluessel_hash (hash),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // v18: Tutorial für neue Konten – wer schon angemeldet war, bekommt es nicht ungefragt
    <<<'SQL'
    alter table nutzer add column tutorial_gesehen varchar(30) null;
    update nutzer set tutorial_gesehen = coalesce(letzter_login, erstellt_am) where letzter_login is not null;
    SQL,
    // v19: Passkeys
    <<<'SQL'
    create table if not exists passkeys (
      id          varchar(1400) not null,
      id_hash     char(64) not null primary key,
      nutzer_id   varchar(36) not null,
      schluessel  text not null,
      alg         int not null,
      zaehler     bigint not null default 0,
      name        varchar(100) not null default '',
      erstellt_am varchar(30) not null,
      zuletzt_am  varchar(30) null,
      index passkeys_nutzer (nutzer_id),
      foreign key (nutzer_id) references nutzer(id) on delete cascade
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    create table if not exists passkey_herausforderungen (
      hash        char(64) not null primary key,
      zweck       varchar(20) not null,
      nutzer_id   varchar(36) null,
      laeuft_ab   bigint not null
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    SQL,
    // v20 = SQLite-Version 27: manuelle Nachträge im Redigier-Zähler
    <<<'SQL'
    alter table redigier_eintraege add column anzahl int not null default 1,
      add column kommentar varchar(500) null, add column nachgetragen_von varchar(200) null;
    SQL,
    // v21 = SQLite-Version 28: „Mein Monat“ in Spalten. Die Tabelle wird neu gebaut, weil sich die Prüfung der
    // Kategorie in MySQL und MariaDB nicht gleich ändern lässt; bricht es mittendrin ab, geht es beim nächsten Mal
    // von vorne (darum „if exists“, und die Spalten kommen je Tabelle in einem einzigen Befehl dazu)
    <<<'SQL'
    drop table if exists positionen_neu;
    drop table if exists positionen_alt;
    create table positionen_neu (
      id                varchar(36) not null primary key,
      autor_id          varchar(36) not null,
      kategorie         varchar(20) not null,
      art               varchar(100) not null,
      titel             varchar(200) not null,
      veroeffentlichung varchar(10) not null,
      ausgabe           varchar(100) not null default '',
      vereinbart_mit    varchar(100) not null default '',
      betrag_cent       int not null,
      notiz             varchar(1000) not null default '',
      erstellt_am       varchar(30) not null,
      geaendert_am      varchar(30) null,
      kolumnenart       varchar(100) not null default '',
      artikel_url       varchar(320) not null default '',
      medium            varchar(20) not null default 'college',
      anzahl            int not null default 0,
      zurueck_nummer    varchar(255) not null default '',
      zurueck_grund     varchar(1000) not null default '',
      index positionen_autor (autor_id),
      index positionen_artikel (artikel_url),
      foreign key (autor_id) references nutzer(id) on delete cascade,
      check (kategorie in ('beitrag', 'kolumne', 'ausserordentlich', 'redigieren')),
      check (betrag_cent > 0)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    rename table positionen to positionen_alt, positionen_neu to positionen;
    drop table positionen_alt;
    SQL,
    // v22 = noch SQLite-Version 28
    <<<'SQL'
    alter table nutzer add column hat_kolumne tinyint null, add column kolumne_name varchar(100) not null default '',
      add column kolumne_takt varchar(10) not null default 'monat', add column kolumne_anzahl int not null default 4,
      add column ansicht varchar(20) not null default 'spalten';
    SQL,
    // v23 = noch SQLite-Version 28
    <<<'SQL'
    alter table artikel add column schlagworte varchar(500) null;
    SQL,
    // v24 = SQLite-Version 29
    <<<'SQL'
    alter table nutzer add column ist_redakteur tinyint null;
    SQL,
    // v25 = SQLite-Version 30: campus-a.at ist auf campus-a-master.at umgezogen
    <<<'SQL'
    update positionen set artikel_url = replace(artikel_url, 'https://campus-a.at/', 'https://campus-a-master.at/') where artikel_url like 'https://campus-a.at/%';
    update note_positionen set artikel_url = replace(artikel_url, 'https://campus-a.at/', 'https://campus-a-master.at/') where artikel_url like 'https://campus-a.at/%';
    update artikel set url = replace(url, 'https://campus-a.at/', 'https://campus-a-master.at/') where url like 'https://campus-a.at/%';
    update artikel_listen set artikel = replace(artikel, 'campus-a.at', 'campus-a-master.at') where schluessel like 'campus-a:%';
    SQL,
    // v26 = SQLite-Version 31: neue Kategorien für campus a master (Umbau wie bei v21)
    <<<'SQL'
    drop table if exists positionen_neu;
    drop table if exists positionen_alt;
    create table positionen_neu (
      id                varchar(36) not null primary key,
      autor_id          varchar(36) not null,
      kategorie         varchar(20) not null,
      art               varchar(100) not null,
      titel             varchar(200) not null,
      veroeffentlichung varchar(10) not null,
      ausgabe           varchar(100) not null default '',
      vereinbart_mit    varchar(100) not null default '',
      betrag_cent       int not null,
      notiz             varchar(1000) not null default '',
      erstellt_am       varchar(30) not null,
      geaendert_am      varchar(30) null,
      kolumnenart       varchar(100) not null default '',
      artikel_url       varchar(320) not null default '',
      medium            varchar(20) not null default 'college',
      anzahl            int not null default 0,
      zurueck_nummer    varchar(255) not null default '',
      zurueck_grund     varchar(1000) not null default '',
      index positionen_autor (autor_id),
      index positionen_artikel (artikel_url),
      foreign key (autor_id) references nutzer(id) on delete cascade,
      check (kategorie in ('beitrag', 'kolumne', 'text', 'dreh', 'schnitt', 'ausserordentlich', 'redigieren')),
      check (betrag_cent > 0)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    rename table positionen to positionen_alt, positionen_neu to positionen;
    drop table positionen_alt;
    SQL,
    // v27 = SQLite-Version 32: Meinungstexte (Umbau wie bei v21)
    <<<'SQL'
    drop table if exists positionen_neu;
    drop table if exists positionen_alt;
    create table positionen_neu (
      id                varchar(36) not null primary key,
      autor_id          varchar(36) not null,
      kategorie         varchar(20) not null,
      art               varchar(100) not null,
      titel             varchar(200) not null,
      veroeffentlichung varchar(10) not null,
      ausgabe           varchar(100) not null default '',
      vereinbart_mit    varchar(100) not null default '',
      betrag_cent       int not null,
      notiz             varchar(1000) not null default '',
      erstellt_am       varchar(30) not null,
      geaendert_am      varchar(30) null,
      kolumnenart       varchar(100) not null default '',
      artikel_url       varchar(320) not null default '',
      medium            varchar(20) not null default 'college',
      anzahl            int not null default 0,
      zurueck_nummer    varchar(255) not null default '',
      zurueck_grund     varchar(1000) not null default '',
      index positionen_autor (autor_id),
      index positionen_artikel (artikel_url),
      foreign key (autor_id) references nutzer(id) on delete cascade,
      check (kategorie in ('beitrag', 'kolumne', 'text', 'meinung', 'dreh', 'schnitt', 'ausserordentlich', 'redigieren')),
      check (betrag_cent > 0)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_ci;
    insert into positionen_neu (id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund)
      select id, autor_id, kategorie, art, titel, veroeffentlichung, ausgabe, vereinbart_mit, betrag_cent,
        notiz, erstellt_am, geaendert_am, kolumnenart, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund from positionen;
    rename table positionen to positionen_alt, positionen_neu to positionen;
    drop table positionen_alt;
    SQL,
];

/** Tabellen in der Reihenfolge, in der sie eingespielt werden können (für die Sicherung) */
const TABELLEN = ['nutzer', 'sitzungen', 'anfragen', 'positionen', 'noten', 'note_positionen', 'kommentare', 'verlauf',
    'loeschprotokoll', 'einstellungen', 'artikel', 'versuche', 'artikel_listen', 'mails', 'links', 'protokoll', 'nachweise', 'nachrichten', 'messwerte',
    'push_abos', 'push_nachrichten', 'anfrage_log', 'redigier_eintraege', 'api_schluessel', 'passkeys', 'passkey_herausforderungen'];

/**
 * Datenbank öffnen und auf den neuesten Stand bringen.
 * $ziel: Pfad einer SQLite-Datei – oder ['typ' => 'mysql', 'host', 'port', 'name', 'benutzer', 'passwort'].
 */
function oeffne_datenbank(string|array $ziel): PDO
{
    return is_array($ziel) ? oeffne_mysql($ziel) : oeffne_sqlite($ziel);
}

function oeffne_sqlite(string $pfad): PDO
{
    if ($pfad !== ':memory:') {
        $ordner = dirname($pfad);
        if (!is_dir($ordner)) mkdir($ordner, 0700, true);
    }
    $db = new PDO('sqlite:' . $pfad, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 10,
        PDO::ATTR_STRINGIFY_FETCHES => false,
    ]);
    // Rollback-Journal statt WAL: funktioniert auch auf Netzlaufwerken von Webhostern
    $db->exec('pragma foreign_keys = on; pragma busy_timeout = 10000; pragma journal_mode = delete;');
    $version = (int) $db->query('pragma user_version')->fetchColumn();
    for ($v = $version; $v < count(MIGRATIONEN); $v++) {
        transaktion($db, function () use ($db, $v) {
            $db->exec(MIGRATIONEN[$v]);
            $db->exec('pragma user_version = ' . ($v + 1));
        });
    }
    return $db;
}

/**
 * MySQL öffnen. Bei World4You läuft die Datenbank auf einem anderen Rechner – jede Runde dorthin kostet Zeit:
 *  - die Verbindung bleibt nach der Anfrage offen und wird von der nächsten wiederverwendet (spart Aufbau und
 *    Anmeldung); erlaubt der Server keine weiteren Verbindungen, geht es wie früher mit einer neuen
 *  - Zeichensatz, Zeitzone und SQL-Modus werden nur beim Aufbau einer neuen Verbindung gesetzt
 *  - ob der Aufbau der Tabellen aktuell ist, wird höchstens alle 10 Minuten nachgesehen (Merker im Datenordner)
 */
function oeffne_mysql(array $k): PDO
{
    $dsn = 'mysql:host=' . ($k['host'] ?? 'localhost') . ';port=' . (int) ($k['port'] ?? 3306) . ';dbname=' . ($k['name'] ?? '') . ';charset=utf8mb4';
    $optionen = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 10,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_STRINGIFY_FETCHES => false,
        (defined('Pdo\\Mysql::ATTR_INIT_COMMAND') ? constant('Pdo\\Mysql::ATTR_INIT_COMMAND') : PDO::MYSQL_ATTR_INIT_COMMAND) =>
            "set names utf8mb4 collate utf8mb4_unicode_ci, time_zone = '+00:00', "
            . "sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
    ];
    $dauerhaft = ($k['dauerhaft'] ?? true) !== false && !getenv('HONORARE_MYSQL_NEU');
    try {
        $db = new PDO($dsn, $k['benutzer'] ?? '', $k['passwort'] ?? '', $optionen + [PDO::ATTR_PERSISTENT => $dauerhaft]);
    } catch (PDOException $e) {
        // „Too many connections“ / „max_user_connections“: ohne Wiederverwendung erneut versuchen
        if (!$dauerhaft || !preg_match('/1040|1203|too many connections|max_user_connections/i', $e->getMessage())) throw $e;
        $db = new PDO($dsn, $k['benutzer'] ?? '', $k['passwort'] ?? '', $optionen + [PDO::ATTR_PERSISTENT => false]);
    }
    // (eine offene Transaktion einer abgebrochenen Anfrage nimmt PHP am Ende jeder Anfrage selbst zurück)
    $merker = schema_merker_datei($dsn);
    if ($merker && is_file($merker) && filemtime($merker) > time() - 600 && trim((string) @file_get_contents($merker)) === (string) count(MYSQL_MIGRATIONEN)) {
        return $db;
    }
    // je Prüfung nur eine Abfrage für den Schema-Stand – die Tabelle anlegen nur beim allerersten Mal
    try {
        $version = (int) $db->query('select coalesce(max(version), 0) from schema_version')->fetchColumn();
    } catch (PDOException) {
        $db->exec('create table if not exists schema_version (version int not null) engine=InnoDB');
        $version = 0;
    }
    if ($version < count(MYSQL_MIGRATIONEN)) {
        // nur eine Anfrage gleichzeitig darf das Schema ändern (Tabellen anlegen beendet Transaktionen in MySQL)
        $db->query("select get_lock('anerkennungspraemien_schema', 30)");
        try {
            $version = (int) $db->query('select coalesce(max(version), 0) from schema_version')->fetchColumn();
            for ($v = $version; $v < count(MYSQL_MIGRATIONEN); $v++) {
                foreach (array_filter(array_map('trim', explode(';', MYSQL_MIGRATIONEN[$v]))) as $befehl) $db->exec($befehl);
                $db->exec('insert into schema_version (version) values (' . ($v + 1) . ')');
            }
        } finally {
            $db->query("select release_lock('anerkennungspraemien_schema')");
        }
    }
    if ($merker) @file_put_contents($merker, (string) count(MYSQL_MIGRATIONEN), LOCK_EX);
    return $db;
}

/** Merker „Aufbau ist aktuell“ je Datenbank (im Datenordner); null, wenn es keinen beschreibbaren Datenordner gibt */
function schema_merker_datei(?string $dsn = null): ?string
{
    if (!function_exists('daten_ordner')) return null;
    $ordner = daten_ordner();
    if (!is_dir($ordner) || !is_writable($ordner)) return null;
    return $ordner . '/schema-' . ($dsn === null ? '*' : substr(sha1($dsn), 0, 12)) . '.txt';
}

/** Nach dem Einspielen einer Sicherung oder dem Einrichten: beim nächsten Öffnen den Aufbau sicher prüfen */
function schema_merker_vergessen(): void
{
    $muster = schema_merker_datei();
    if ($muster) foreach (glob($muster) ?: [] as $f) @unlink($f);
}

function ist_mysql(PDO $db): bool
{
    return $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
}

/** Führt $fn in einer Transaktion aus (alles oder nichts). Verschachtelt: läuft in der äußeren mit. */
function transaktion(PDO $db, callable $fn): mixed
{
    // PDO kennt ein selbst gestartetes „begin immediate“ (SQLite) nicht – darum selbst mitzählen
    static $laufend = [];
    $nr = spl_object_id($db);
    if ($db->inTransaction() || isset($laufend[$nr])) return $fn();
    // SQLite: gleich die Schreibsperre holen, damit zwei Anfragen sich nicht gegenseitig blockieren
    ist_mysql($db) ? $db->beginTransaction() : $db->exec('begin immediate');
    $laufend[$nr] = true;
    try {
        $r = $fn();
        ist_mysql($db) ? $db->commit() : $db->exec('commit');
        return $r;
    } catch (Throwable $e) {
        ist_mysql($db) ? $db->rollBack() : $db->exec('rollback');
        throw $e;
    } finally {
        unset($laufend[$nr]);
    }
}

/** Einfügen oder – wenn es den Schlüssel schon gibt – ändern (SQLite und MySQL) */
function upsert(PDO $db, string $tabelle, array $werte, array $schluessel): void
{
    $spalten = array_keys($werte);
    $aendern = array_diff($spalten, $schluessel);
    $sql = "insert into $tabelle (" . implode(', ', $spalten) . ') values (' . implode(', ', array_fill(0, count($spalten), '?')) . ')';
    $sql .= ist_mysql($db)
        ? ' on duplicate key update ' . implode(', ', array_map(fn ($s) => "$s = values($s)", $aendern))
        : ' on conflict(' . implode(', ', $schluessel) . ') do update set ' . implode(', ', array_map(fn ($s) => "$s = excluded.$s", $aendern));
    q($db, $sql, array_values($werte));
}

/** Abfrage mit Parametern; liefert das Statement */
function q(PDO $db, string $sql, array $params = []): PDOStatement
{
    $t = hrtime(true);
    $st = $db->prepare($sql);
    $st->execute(array_values($params));
    Messung::$sql++;
    Messung::$sqlMs += (hrtime(true) - $t) / 1e6;
    return $st;
}

function zeile(PDO $db, string $sql, array $params = []): ?array
{
    $z = q($db, $sql, $params)->fetch();
    return $z === false ? null : $z;
}

function zeilen(PDO $db, string $sql, array $params = []): array
{
    return q($db, $sql, $params)->fetchAll();
}

function wert(PDO $db, string $sql, array $params = []): mixed
{
    return q($db, $sql, $params)->fetchColumn();
}

/**
 * Sicherungskopie: SQLite als Kopie der Datei (.sqlite), MySQL als SQL-Datei (.sql) zum Einspielen
 * über phpMyAdmin. Liefert den Pfad der Sicherung.
 */
function sichern(PDO $db, string $ziel): string
{
    $ordner = dirname($ziel);
    if (!is_dir($ordner)) mkdir($ordner, 0700, true);
    if (ist_mysql($db)) {
        $ziel = preg_replace('/\.sqlite$/', '', $ziel) . (str_ends_with($ziel, '.sql') ? '' : '.sql');
        $f = fopen($ziel, 'w');
        fwrite($f, "-- Sicherung der Anerkennungsprämien vom " . jetzt() . "\n-- Einspielen: phpMyAdmin -> Importieren (in eine leere Datenbank)\n");
        fwrite($f, "set names utf8mb4;\nset foreign_key_checks = 0;\n");
        foreach (['schema_version', ...TABELLEN] as $t) {
            $create = $db->query("show create table $t")->fetch(PDO::FETCH_NUM)[1];
            fwrite($f, "\ndrop table if exists $t;\n$create;\n");
            foreach ($db->query("select * from $t", PDO::FETCH_ASSOC) as $z) {
                $w = array_map(fn ($x) => $x === null ? 'null' : (is_int($x) ? (string) $x : $db->quote((string) $x)), array_values($z));
                fwrite($f, "insert into $t (" . implode(', ', array_keys($z)) . ') values (' . implode(', ', $w) . ");\n");
            }
        }
        fwrite($f, "set foreign_key_checks = 1;\n");
        fclose($f);
        return $ziel;
    }
    if (file_exists($ziel)) unlink($ziel);
    try {
        q($db, 'vacuum into ?', [$ziel]);
    } catch (PDOException $e) {
        // sehr altes SQLite ohne „vacuum into“: Datei kopieren, während niemand schreibt
        transaktion($db, function () use ($db, $ziel) {
            $quelle = q($db, 'pragma database_list')->fetch()['file'] ?? '';
            if ($quelle === '' || !copy($quelle, $ziel)) throw new RuntimeException('Sicherung nicht möglich.');
        });
    }
    return $ziel;
}

/**
 * Sicherung in die laufende Datenbank zurückspielen.
 * SQLite: Kopie der Sicherung öffnen (bringt sie auf den neuesten Stand) und alle Tabellen in einer Transaktion übernehmen.
 * MySQL: die SQL-Datei Anweisung für Anweisung ausführen, danach fehlende Änderungen am Aufbau nachholen.
 */
function sicherung_einspielen(PDO $db, string $datei): void
{
    if (ist_mysql($db)) {
        $f = fopen($datei, 'r');
        $anweisung = '';
        try {
            while (($zeile = fgets($f)) !== false) {
                if ($anweisung === '' && (trim($zeile) === '' || str_starts_with($zeile, '--'))) continue;
                $anweisung .= $zeile;
                if (str_ends_with(rtrim($zeile), ';')) {
                    $db->exec($anweisung);
                    $anweisung = '';
                }
            }
        } finally {
            fclose($f);
            $db->exec('set foreign_key_checks = 1');
        }
        datenbank(true); // Aufbau auf den neuesten Stand bringen
        return;
    }
    $kopie = daten_ordner() . '/zurueckspielen-' . bin2hex(random_bytes(4)) . '.sqlite';
    if (!copy($datei, $kopie)) throw new RuntimeException('Die Sicherung konnte nicht gelesen werden.');
    try {
        $quelle = oeffne_sqlite($kopie);
        $spalten = fn (PDO $d, string $t) => array_column($d->query("pragma table_info($t)")->fetchAll(), 'name');
        transaktion($db, function () use ($db, $quelle, $spalten) {
            foreach (array_reverse(TABELLEN) as $t) $db->exec("delete from $t");
            foreach (TABELLEN as $t) {
                $gemeinsam = array_values(array_intersect($spalten($db, $t), $spalten($quelle, $t)));
                if (!$gemeinsam) continue;
                $liste = implode(', ', $gemeinsam);
                $einf = $db->prepare("insert into $t ($liste) values (" . implode(', ', array_fill(0, count($gemeinsam), '?')) . ')');
                foreach ($quelle->query("select $liste from $t", PDO::FETCH_NUM) as $z) $einf->execute($z);
            }
        });
        $quelle = null;
    } finally {
        @unlink($kopie);
    }
}
