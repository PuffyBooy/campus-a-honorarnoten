<?php
// Kontoauszug einlesen (CAMT.053 / CAMT.052 / CAMT.054, ISO 20022 – z. B. aus George oder ELBA):
// Überweisungen finden, die zu angenommenen Prämienabrechnungen passen (Nummer im Verwendungszweck oder in
// der Referenz, Betrag gleich), damit die Buchhaltung sie mit dem Buchungsdatum als bezahlt markieren kann.
declare(strict_types=1);

const KONTOAUSZUG_MAX_BYTES = 8 * 1024 * 1024;

/** Text eines Kindelements (über alle Namensräume, erster Treffer) */
function camt_text(DOMXPath $x, string $pfad, DOMNode $kontext): string
{
    $n = $x->query($pfad, $kontext);
    return $n && $n->length ? trim((string) $n->item(0)->textContent) : '';
}

/** Alle Texte zu einem Pfad, mit Leerzeichen verbunden */
function camt_texte(DOMXPath $x, string $pfad, DOMNode $kontext): string
{
    $teile = [];
    foreach ($x->query($pfad, $kontext) ?: [] as $n) $teile[] = trim($n->textContent);
    return implode(' ', array_filter($teile, fn ($t) => $t !== ''));
}

/** Pfad aus Elementnamen, unabhängig vom Namensraum (CAMT gibt es in vielen Versionen) */
function camt_pfad(string $pfad): string
{
    return implode('/', array_map(fn ($t) => $t === '.' || $t === '..' || $t === '' ? $t : "*[local-name()='$t']", explode('/', $pfad)));
}

/**
 * Buchungen aus dem Kontoauszug: ['betrag', 'datum', 'abgang' (Überweisung vom Konto), 'text', 'name', 'iban'].
 * Eine Sammelbuchung mit Einzelheiten (TxDtls) ergibt eine Buchung pro Überweisung.
 */
function kontoauszug_lesen(string $xml): array
{
    if (strlen($xml) > KONTOAUSZUG_MAX_BYTES) throw new Fehler('Die Datei ist zu groß (höchstens 8 MB).');
    if (str_starts_with($xml, "\xEF\xBB\xBF")) $xml = substr($xml, 3);
    // Schutz: keine DTD/Entitäten (XXE) und kein Netz
    if (preg_match('/<!DOCTYPE|<!ENTITY/i', $xml)) throw new Fehler('Diese Datei wird aus Sicherheitsgründen nicht gelesen (DTD).');
    $doc = new DOMDocument();
    $vorher = libxml_use_internal_errors(true);
    $ok = $doc->loadXML($xml, LIBXML_NONET | LIBXML_COMPACT);
    libxml_clear_errors();
    libxml_use_internal_errors($vorher);
    if (!$ok || !$doc->documentElement) throw new Fehler('Die Datei ist kein lesbarer Kontoauszug (XML).');
    $x = new DOMXPath($doc);
    $eintraege = $x->query('//' . camt_pfad('Ntry'));
    if (!$eintraege || !$eintraege->length) {
        if (!preg_match('/camt\.0(52|53|54)/', (string) $doc->documentElement->namespaceURI . ' ' . $doc->documentElement->nodeName)
            && !$x->query('//' . camt_pfad('BkToCstmrStmt') . '|//' . camt_pfad('BkToCstmrAcctRpt') . '|//' . camt_pfad('BkToCstmrDbtCdtNtfctn'))->length) {
            throw new Fehler('Das ist kein CAMT-Kontoauszug. Bitte im Online-Banking den Export „CAMT.053“ (XML) wählen.');
        }
        return [];
    }
    $buchungen = [];
    foreach ($eintraege as $e) {
        $abgang = camt_text($x, camt_pfad('CdtDbtInd'), $e) === 'DBIT';
        $status = camt_text($x, camt_pfad('Sts') . '/' . camt_pfad('Cd'), $e) ?: camt_text($x, camt_pfad('Sts'), $e);
        if ($status !== '' && !in_array($status, ['BOOK', 'INFO'], true)) continue; // vorgemerkt: noch nicht gebucht
        if (camt_text($x, camt_pfad('RvslInd'), $e) === 'true') continue; // Storno
        $datum = substr(camt_text($x, camt_pfad('BookgDt/Dt'), $e) ?: camt_text($x, camt_pfad('BookgDt/DtTm'), $e)
            ?: camt_text($x, camt_pfad('ValDt/Dt'), $e), 0, 10);
        $eintragText = camt_texte($x, camt_pfad('AddtlNtryInf'), $e);
        $details = $x->query(camt_pfad('NtryDtls/TxDtls'), $e);
        $einzel = $details && $details->length ? iterator_to_array($details) : [null];
        foreach ($einzel as $d) {
            $k = $d ?? $e;
            // Betrag der einzelnen Überweisung; bei nur einer (oder ohne Einzelheiten) notfalls der des Eintrags
            $betrag = $d ? (camt_text($x, camt_pfad('Amt'), $d) ?: camt_text($x, camt_pfad('AmtDtls/TxAmt/Amt'), $d)) : '';
            if ($betrag === '' && count($einzel) === 1) $betrag = camt_text($x, camt_pfad('Amt'), $e);
            $text = trim(implode(' ', array_filter([
                camt_texte($x, camt_pfad('Refs/EndToEndId'), $k),
                camt_texte($x, camt_pfad('RmtInf/Ustrd'), $k),
                camt_texte($x, camt_pfad('RmtInf/Strd') . '//' . camt_pfad('Ref'), $k),
                camt_texte($x, camt_pfad('AddtlTxInf'), $k),
                $eintragText,
            ])));
            $buchungen[] = [
                'betrag' => round((float) $betrag, 2),
                'datum' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $datum) ? $datum : '',
                'abgang' => $abgang,
                'text' => mb_substr($text, 0, 500),
                'name' => camt_text($x, camt_pfad('RltdPties/Cdtr/Nm'), $k) ?: camt_text($x, camt_pfad('RltdPties/Cdtr/Pty/Nm'), $k),
                'iban' => camt_text($x, camt_pfad('RltdPties/CdtrAcct/Id/IBAN'), $k),
                'sammel' => $d === null && (int) camt_text($x, camt_pfad('NtryDtls/Btch/NbOfTxs'), $e) > 1,
            ];
        }
    }
    return $buchungen;
}

/** Steht die Nummer im Text? Trennzeichen dürfen fehlen oder anders sein, davor und danach kein Buchstabe/Ziffer */
function nummer_im_text(string $nummer, string $text): bool
{
    $teile = preg_split('/[^A-Z0-9]+/', strtoupper($nummer), -1, PREG_SPLIT_NO_EMPTY);
    if (!$teile) return false;
    $muster = '/(?<![A-Z0-9])' . implode('[^A-Z0-9]{0,3}', array_map(fn ($t) => preg_quote($t, '/'), $teile)) . '(?![A-Z0-9])/';
    return (bool) preg_match($muster, strtoupper($text));
}

/**
 * Buchungen mit Noten abgleichen. $noten: Zeilen mit id, nummer, betrag, status.
 * Liefert ['treffer' => [[note_id, nummer, betrag, datum, status, passt (Betrag gleich), name]], 'ohne' => [Buchungen ohne Treffer]].
 */
function kontoauszug_abgleichen(array $buchungen, array $noten): array
{
    $treffer = [];
    $ohne = [];
    $vergeben = [];
    foreach ($noten as &$n) $n['kompakt'] = preg_replace('/[^A-Z0-9]+/', '', strtoupper((string) $n['nummer']));
    unset($n);
    foreach ($buchungen as $b) {
        if (!$b['abgang']) continue;
        $gefunden = null;
        $kompakt = preg_replace('/[^A-Z0-9]+/', '', strtoupper($b['text']));
        foreach ($noten as $n) {
            // zuerst grob (schnell), dann genau mit Wortgrenzen
            if (isset($vergeben[$n['id']]) || !str_contains($kompakt, $n['kompakt'])) continue;
            if (!nummer_im_text((string) $n['nummer'], $b['text'])) continue;
            $gefunden = $n;
            break;
        }
        if (!$gefunden) {
            $ohne[] = ['betrag' => $b['betrag'], 'datum' => $b['datum'], 'name' => $b['name'], 'text' => mb_substr($b['text'], 0, 140), 'sammel' => $b['sammel']];
            continue;
        }
        $vergeben[$gefunden['id']] = true;
        $treffer[] = [
            'note_id' => $gefunden['id'],
            'nummer' => $gefunden['nummer'],
            'status' => $gefunden['status'],
            'betrag_note' => (float) $gefunden['betrag'],
            'betrag' => $b['betrag'],
            'datum' => $b['datum'],
            'name' => $b['name'],
            'passt' => abs((float) $gefunden['betrag'] - $b['betrag']) < 0.005,
        ];
    }
    return ['treffer' => $treffer, 'ohne' => $ohne];
}
