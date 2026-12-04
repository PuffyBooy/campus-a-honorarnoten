<?php
// Prämienabrechnungen laden, Sicht je Rolle, Verlauf, Rückfragen, Benachrichtigungen, Aufbewahrung. Teil der Geschäftslogik, eingebunden von lib/honorare.php.
declare(strict_types=1);

function position_aus_zeile(array $p): array
{
    return [
        'id' => $p['id'], 'kategorie' => $p['kategorie'], 'art' => $p['art'], 'kolumnenart' => $p['kolumnenart'] ?? '', 'titel' => $p['titel'],
        'veroeffentlichung' => $p['veroeffentlichung'], 'artikel_url' => $p['artikel_url'] ?? '', 'medium' => medium_oder($p['medium'] ?? null),
        'anzahl' => (int) ($p['anzahl'] ?? 0), 'zurueck_nummer' => $p['zurueck_nummer'] ?? '', 'zurueck_grund' => $p['zurueck_grund'] ?? '',
        'ausgabe' => $p['ausgabe'], 'vereinbart_mit' => $p['vereinbart_mit'], 'notiz' => $p['notiz'],
        'betrag' => euro((int) $p['betrag_cent']), 'betrag_eingereicht' => euro((int) $p['betrag_eingereicht_cent']),
        'betrag_vermerk' => $p['betrag_vermerk'],
        'geprueft_von' => $p['geprueft_von'] ?? null, 'geprueft_am' => $p['geprueft_am'] ?? null,
    ];
}

/**
 * $positionen: schon geladene Zeilen aus note_positionen (sonst werden sie hier geholt),
 * $nachrichten: Anzahl der Nachrichten zu Rückfragen (sonst wird sie hier gezählt)
 */
function note_aus_zeile(PDO $db, array $z, ?array $positionen = null, ?int $nachrichten = null, ?array $nachweise = null): array
{
    $positionen = nachweise_anhaengen($db, array_map('position_aus_zeile',
        $positionen ?? zeilen($db, 'select * from note_positionen where note_id = ? order by reihenfolge', [$z['id']])), $nachweise);
    return [
        'id' => $z['id'], 'nummer' => $z['nummer'], 'jahr' => (int) $z['jahr'], 'laufende_nummer' => (int) $z['laufende_nummer'],
        'monat' => $z['monat'], 'medium' => medium_oder($z['medium']), 'autor_id' => $z['autor_id'], 'status' => $z['status'],
        'eingereicht_am' => $z['eingereicht_am'], 'entschieden_am' => $z['entschieden_am'], 'bezahlt_am' => $z['bezahlt_am'],
        'ablehnungsgrund' => $z['ablehnungsgrund'], 'zurueckgeholt_am' => $z['zurueckgeholt_am'],
        'rueckfrage' => $z['rueckfrage'] ?? null,
        'nachrichten' => $nachrichten ?? (int) wert($db, 'select count(*) from nachrichten where note_id = ?', [$z['id']]),
        'autor' => json_decode($z['autor_json'], true), 'zahlung' => json_decode($z['zahlung_json'], true),
        'empfaenger' => json_decode($z['empfaenger_json'], true),
        'positionen' => $positionen,
    ];
}

function note_holen(PDO $db, mixed $noteId): array
{
    $z = zeile($db, 'select * from noten where id = ?', [s($noteId)]);
    pruefe($z, 'Diese Prämienabrechnung gibt es nicht (mehr).', 404);
    return note_aus_zeile($db, $z);
}

function darf_sehen(array $n, array $note): bool
{
    if (hat($n, 'redaktion')) return true;
    if ($note['autor_id'] === $n['id']) return true;
    return hat($n, 'buchhaltung') && in_array($note['status'], ['angenommen', 'bezahlt'], true);
}

function darf_zahlungsdaten(array $n, array $note): bool
{
    return $note['autor_id'] === $n['id'] || in_array('admin', $n['rollen'], true)
        || (hat($n, 'buchhaltung') && in_array($note['status'], ['angenommen', 'bezahlt'], true));
}

/** Sicht auf eine Note: die Redaktion bekommt keine IBAN und keine Adresse */
function sicht(array $n, array $note): array
{
    $k = $note;
    $k['betrag'] = note_summe($note);
    if (!darf_zahlungsdaten($n, $note)) {
        unset($k['zahlung']);
        $k['autor'] = ['vorname' => $note['autor']['vorname'] ?? '', 'nachname' => $note['autor']['nachname'] ?? '', 'email' => $note['autor']['email'] ?? ''];
    }
    return $k;
}

function noten_liste(PDO $db, array $n, string $where = '', array $params = [], string $order = 'eingereicht_am desc', string $limit = ''): array
{
    $zeilen = zeilen($db, "select * from noten $where order by $order $limit", $params);
    // Leistungen aller Noten gesammelt laden statt mit einer Abfrage pro Note
    $positionen = [];
    $nachrichten = [];
    foreach (array_chunk(array_column($zeilen, 'id'), 500) as $ids) {
        $platz = implode(',', array_fill(0, count($ids), '?'));
        foreach (zeilen($db, "select * from note_positionen where note_id in ($platz) order by reihenfolge", $ids) as $p) $positionen[$p['note_id']][] = $p;
        foreach (zeilen($db, "select note_id, count(*) anzahl from nachrichten where note_id in ($platz) group by note_id", $ids) as $r) {
            $nachrichten[$r['note_id']] = (int) $r['anzahl'];
        }
    }
    // Nachweise (Redigieren) ebenfalls gesammelt, nicht pro Abrechnung
    $redigieren = [];
    foreach ($positionen as $liste) foreach ($liste as $p) if ($p['kategorie'] === 'redigieren') $redigieren[] = $p['id'];
    $nachweise = $redigieren ? nachweise_laden($db, $redigieren) : [];
    return array_map(fn ($z) => sicht($n, note_aus_zeile($db, $z, $positionen[$z['id']] ?? [], $nachrichten[$z['id']] ?? 0, $nachweise)), $zeilen);
}

/** Aufbewahrungsfrist der Prämienabrechnungen (§ 132 BAO): 7 Jahre ab Ende des Kalenderjahres */
const AUFBEWAHRUNG_JAHRE = 7;

/**
 * Erledigte Prämienabrechnungen (bezahlt oder zurückgegeben) löschen, deren Aufbewahrungsfrist abgelaufen ist:
 * maßgeblich ist das Jahr der Zahlung bzw. der Entscheidung. Eine 2018 bezahlte Abrechnung bleibt bis Ende 2025
 * und wird ab 1. 1. 2026 gelöscht. Leistungen, Verlauf, Kommentare, Rückfragen und Nachweise gehen mit
 * (on delete cascade). Liefert die Anzahl gelöschter Abrechnungen; höchstens $max pro Aufruf.
 */
function alte_abrechnungen_loeschen(PDO $db, ?int $jahr = null, int $max = 500): int
{
    $grenze = sprintf('%04d-01-01', ($jahr ?? (int) substr(heute_iso(), 0, 4)) - AUFBEWAHRUNG_JAHRE);
    $alte = zeilen($db, "select id, nummer from noten where status in ('bezahlt', 'abgelehnt')
        and coalesce(bezahlt_am, entschieden_am, eingereicht_am) < ? order by eingereicht_am limit " . max(1, $max), [$grenze]);
    if (!$alte) return 0;
    transaktion($db, function () use ($db, $alte) {
        foreach ($alte as $x) {
            q($db, 'delete from noten where id = ?', [$x['id']]);
            q($db, 'insert into loeschprotokoll (id, nummer, geloescht_von, am) values (?, ?, ?, ?)',
                [neue_id(), $x['nummer'], 'automatisch (Aufbewahrungsfrist abgelaufen)', jetzt()]);
        }
        nachweise_aufraeumen($db);
    });
    protokoll($db, 'info', 'abrechnungen', count($alte) . ' Prämienabrechnung(en) nach Ablauf der Aufbewahrungsfrist ('
        . AUFBEWAHRUNG_JAHRE . ' Jahre) automatisch gelöscht: ' . kuerze(implode(', ', array_column($alte, 'nummer')), 500));
    return count($alte);
}

const REDAKTION_SORTIERUNG = [
    'eingereicht_asc' => 'eingereicht_am asc', 'eingereicht_desc' => 'eingereicht_am desc',
    'betrag_desc' => '(select sum(betrag_cent) from note_positionen np where np.note_id = noten.id) desc, eingereicht_am desc',
    'name' => 'nummer asc', // die Nummer beginnt mit dem Nachnamen
];

function verlauf_eintragen(PDO $db, string $noteId, array $n, string $aktion, array $details = []): void
{
    q($db, 'insert into verlauf (id, note_id, akteur_id, akteur_name, aktion, details, am) values (?, ?, ?, ?, ?, ?, ?)',
        [neue_id(), $noteId, $n['id'], anzeigename($n), $aktion, json_text((object) $details), jetzt()]);
}

function rueckfrage_text(mixed $text): string
{
    pruefe(!leer($text), 'Die Nachricht ist leer.');
    return kuerze(tr($text), 2000);
}

function nachricht_speichern(PDO $db, string $noteId, array $von, bool $redaktion, string $text): void
{
    q($db, 'insert into nachrichten (id, note_id, von_id, von_name, von_redaktion, text, am) values (?, ?, ?, ?, ?, ?, ?)',
        [neue_id(), $noteId, $von['id'], anzeigename($von), $redaktion ? 1 : 0, $text, jetzt()]);
}

/** E-Mail an alle aktiven Konten, die diese Benachrichtigung eingeschaltet haben (z. B. die Redaktion) */
function benachrichtigen(PDO $db, string $typ, array $mail, ?string $ohne = null): void
{
    foreach (zeilen($db, 'select * from nutzer where aktiv = 1') as $z) {
        $n = nutzer_aus_zeile($z);
        $n['benachrichtigungen'] = (array) $n['benachrichtigungen'];
        if ($n['id'] !== $ohne && bekommt($n, $typ)) {
            mail_einreihen($db, $n['email'], $mail);
            push_einreihen($db, $n['id'], $mail['betreff'], PUSH_ZIELE[$typ] ?? '');
        }
    }
}

/** E-Mail an die Autor:in einer Abrechnung – wenn sie diese Benachrichtigung nicht ausgeschaltet hat */
function autor_benachrichtigen(PDO $db, array $note, string $typ, array $mail): void
{
    $n = $note['autor_id'] ? nutzer_laden($db, $note['autor_id']) : null;
    if (!$n) return; // Konto gelöscht
    $n['benachrichtigungen'] = (array) $n['benachrichtigungen'];
    if ($n['aktiv'] && bekommt($n, $typ)) {
        mail_einreihen($db, $n['email'], $mail);
        push_einreihen($db, $n['id'], $mail['betreff'], PUSH_ZIELE[$typ] ?? '');
    }
}

/**
 * Leistungen einer abgelehnten Note zurück in „Mein Monat“ der Autor:in (mit eingereichtem Betrag,
 * Medium, Artikel-Link und der Begründung als Hinweis). Die Note gilt danach als zurückgeholt.
 */
function zurueck_an_autor(PDO $db, array $note, array $akteur): void
{
    if ($note['autor_id'] && wert($db, 'select 1 from nutzer where id = ?', [$note['autor_id']])) {
        $einf = $db->prepare('insert into positionen (id, autor_id, kategorie, art, kolumnenart, titel, veroeffentlichung, ausgabe,
                vereinbart_mit, notiz, betrag_cent, artikel_url, medium, anzahl, zurueck_nummer, zurueck_grund, erstellt_am)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        foreach ($note['positionen'] as $p) {
            $neu = neue_id();
            if ($p['kategorie'] === 'redigieren') nachweise_kopieren($db, $p['id'], $neu);
            $einf->execute([$neu, $note['autor_id'], $p['kategorie'], $p['art'], $p['kolumnenart'], $p['titel'], $p['veroeffentlichung'],
                $p['ausgabe'], $p['vereinbart_mit'], $p['notiz'], cent($p['betrag_eingereicht']), $p['artikel_url'], $note['medium'],
                (int) ($p['anzahl'] ?? 0), $note['nummer'], $note['ablehnungsgrund'] ?? '', jetzt()]);
        }
    }
    q($db, 'update noten set zurueckgeholt_am = ? where id = ?', [jetzt(), $note['id']]);
    verlauf_eintragen($db, $note['id'], $akteur, 'zurueckgeholt');
}

/**
 * Artikel-Adressen, die schon erfasst sind: gespeicherte Leistungen und abgeschickte Prämienabrechnungen.
 * Ausgenommen sind abgelehnte Noten, deren Leistungen zurückgeholt wurden (die stehen wieder in den Leistungen).
 */
function verwendete_artikel(PDO $db, string $autorId, ?string $ohnePosition = null): array
{
    $urls = q($db, "select artikel_url u from positionen where autor_id = ? and artikel_url <> '' and (? is null or id <> ?)
        union select np.artikel_url from note_positionen np join noten n on n.id = np.note_id
        where n.autor_id = ? and np.artikel_url <> '' and not (n.status = 'abgelehnt' and n.zurueckgeholt_am is not null)",
        [$autorId, $ohnePosition, $ohnePosition, $autorId])->fetchAll(PDO::FETCH_COLUMN);
    return array_flip($urls);
}

function naechste_nummer(PDO $db, array $n, ?int $jahr = null): array
{
    $jahr ??= (int) substr(heute_iso(), 0, 4);
    $m = (int) wert($db, 'select coalesce(max(laufende_nummer), 0) from noten where autor_id = ? and jahr = ?', [$n['id'], $jahr]);
    // selbst gesetzte Nummer gilt nur im Jahr, für das sie eingetragen wurde
    [$basisJahr, $basis] = array_map('intval', explode(':', ($n['nummer_basis'] ?? '') ?: '0:0') + [1 => 0]);
    $bisher = max($m, $basisJahr === $jahr ? $basis : 0);
    $laufend = $bisher + 1;
    return ['jahr' => $jahr, 'laufendeNummer' => $laufend, 'bisher' => $bisher, 'in_app' => $m,
        'nummer' => honorarnote_nummer($n['vorname'], $n['nachname'], $jahr, $laufend)];
}

