// „Mein Monat“ in Spalten: Beiträge auf Honorierte Beiträge, Kolumnen und Andere verteilen und zählen,
// außerdem der Vorschlag, was ein Artikel ist. Nur Logik, damit sie sich ohne Browser testen lässt.
import { artText, KATEGORIE_LABEL } from './format.js';
import { mediumOder } from './campus.js';

export const ZIEL_BEITRAEGE = 4; // honorierte Beiträge pro Monat

/** Angaben aus dem Profil: { redakteur, hat (Kolumne), name, takt, anzahl }; redakteur und hat: null = noch nicht gefragt */
export const kolumneVon = (nutzer) => ({ hat: null, name: '', takt: 'monat', anzahl: 4, ...nutzer?.kolumne, redakteur: nutzer?.redakteur ?? null });

/** Was in „Mein Monat“ noch zu fragen ist. Wer schon „keine Kolumne“ gesagt hat, schreibt honorierte Beiträge. */
export const offeneFragen = (k) => ({ redakteur: k.redakteur === null && k.hat !== false, kolumne: k.hat === null });

/** Social-Media-Dreh und -Schnitt (nur campus a master): kein Artikel auf der Webseite */
export const istSocial = (kategorie) => ['dreh', 'schnitt'].includes(kategorie);

/**
 * Honorierte Beiträge haben nur Redakteur:innen, Kolumnen nur, wer eine hat. „Kolumnen“ von früher zählen ohne
 * Kolumne zu den honorierten Beiträgen. Was in keine der beiden Spalten gehört, steht bei den anderen.
 */
export const spalteVon = (kategorie, { redakteur = null, hat = null } = {}) => {
  if (kategorie === 'text') return 'texte';
  if (kategorie === 'meinung') return 'meinung';
  if (kategorie === 'kolumne' && hat !== false) return 'kolumnen';
  return ['beitrag', 'kolumne'].includes(kategorie) && redakteur !== false ? 'beitraege' : 'andere';
};

/** Die übliche Art für einen Artikel dieser Person, wenn nichts anderes bekannt ist */
export const standardKategorie = ({ redakteur, hat }) => (redakteur !== false ? 'beitrag' : hat ? 'kolumne' : 'ausserordentlich');

/** Dasselbe je Medium: Honorierte Beiträge und Kolumnen gibt es bei campus a master nicht */
export const standardFuer = (medium, kolumne) => (medium === 'campus-a' ? 'text' : standardKategorie(kolumne));

/** Vor der Umstellung für campus a master als Kolumne oder honorierter Beitrag gesammelt: Der Satz passt noch nicht */
export const vonFrueher = (p) => p.medium === 'campus-a' && ['beitrag', 'kolumne'].includes(p.kategorie);

/** Bezeichnung der Art in der Spalte „Andere“ */
export const andereArt = (p) => (p.kategorie === 'ausserordentlich' ? artText(p) || 'Sonstiges' : KATEGORIE_LABEL[p.kategorie]);

/** Woche im Monat (0–3): 1.–7., 8.–14., 15.–21., ab dem 22. */
export const wocheVon = (iso) => Math.min(3, Math.floor((Number(iso.slice(8, 10)) - 1) / 7));

/**
 * Alle Beiträge des Monats nach Spalten: die gesammelten (auch ältere, noch nicht eingereichte) und die diesen
 * Monat erschienenen, die schon eingereicht sind. zaehlt = diesen Monat erschienen, zählt also fürs Ziel.
 */
export function monatsSpalten({ liste, noten, nutzer, heute }) {
  const monat = heute.slice(0, 7);
  const k = kolumneVon(nutzer);
  const spalten = { beitraege: [], kolumnen: [], andere: [], texte: [], meinung: [], andereMaster: [] };
  const eingereicht = noten.filter((n) => n.status !== 'abgelehnt').flatMap((n) => n.positionen
    .filter((p) => p.veroeffentlichung.startsWith(monat)).map((p) => ({ ...p, medium: n.medium, eingereicht: n.nummer })));
  for (const p of [...liste, ...eingereicht]) {
    // campus a master: Faktentexte, Meinungstexte und Andere (auch Drehs und Schnitte), ohne Anzahl pro Monat
    const master = p.kategorie === 'ausserordentlich' || istSocial(p.kategorie) ? 'andereMaster' : p.kategorie === 'meinung' ? 'meinung' : 'texte';
    spalten[mediumOder(p.medium) === 'campus-a' ? master : spalteVon(p.kategorie, k)].push({ ...p, zaehlt: p.veroeffentlichung.startsWith(monat) });
  }
  for (const s of Object.values(spalten)) s.sort((a, b) => a.veroeffentlichung.localeCompare(b.veroeffentlichung));
  return spalten;
}

/** Was noch einzureichen ist, getrennt von dem, was schon in einer Abrechnung steckt */
export const nachStand = (eintraege) => ({ offen: eintraege.filter((p) => !p.eingereicht), eingereicht: eintraege.filter((p) => p.eingereicht) });

/** Wie viele sind geschafft? { anzahl, ziel, felder: [bool …] für den Balken, text } */
export function fortschritt(eintraege, { ziel = ZIEL_BEITRAEGE, takt = 'monat', heute }) {
  const gezaehlt = eintraege.filter((p) => p.zaehlt);
  const anzahl = gezaehlt.length;
  if (takt === 'woche') {
    const wochen = [0, 1, 2, 3].map((w) => gezaehlt.some((p) => wocheVon(p.veroeffentlichung) === w));
    const jetzt = wocheVon(heute);
    const fehlt = wochen.map((da, w) => (!da && w < jetzt ? w + 1 : 0)).filter(Boolean);
    const teile = [
      fehlt.length ? `Woche ${fehlt.join(', ').replace(/, (\d)$/, ' und $1')} ohne Kolumne.` : '',
      wochen[jetzt] ? 'Diese Woche ist erledigt.' : 'Diese Woche fehlt noch eine.',
    ];
    return { anzahl, ziel: 4, felder: wochen, text: teile.filter(Boolean).join(' ') };
  }
  const offen = ziel - anzahl;
  const text = offen > 0 ? `Noch ${offen} bis Monatsende.` : offen === 0 ? 'Alles geschafft.' : `Alles geschafft, ${-offen} mehr als ausgemacht.`;
  return { anzahl, ziel, felder: Array.from({ length: ziel }, (_, i) => i < anzahl), text };
}

/** Andere Beiträge nach Art („6 × Video“), die häufigste zuerst: [{ art, eintraege }]. Eine Überschrift lohnt sich erst ab zwei gleichen. */
export function nachArt(eintraege) {
  const gruppen = new Map();
  for (const p of eintraege) {
    const art = andereArt(p);
    const schluessel = art.toLowerCase();
    if (!gruppen.has(schluessel)) gruppen.set(schluessel, { art, eintraege: [] });
    gruppen.get(schluessel).eintraege.push(p);
  }
  return [...gruppen.values()].sort((a, b) => b.eintraege.length - a.eintraege.length || a.art.localeCompare(b.art, 'de'));
}

/**
 * Redigieren, das im Zähler steht, aber noch nicht als Beitrag hinzugefügt ist: { anzahl, betrag } oder null.
 * Der Zähler beginnt erst nach dem Einreichen wieder bei 0, darum zählt schon Gesammeltes ab.
 */
export function gezaehltOffen(stand, liste) {
  const gesammelt = liste.filter((p) => p.kategorie === 'redigieren').reduce((s, p) => s + (Number(p.anzahl) || 0), 0);
  const anzahl = (stand?.anzahl ?? 0) - gesammelt;
  return anzahl > 0 ? { anzahl, betrag: Math.round(anzahl * stand.satz * 100) / 100 } : null;
}

/**
 * Vor dem Einreichen: Hat jemand, der redigiert, das Redigieren vergessen? Liefert null (nichts zu fragen) oder
 * { art: 'liegt' } (gesammelt, aber nicht ausgewählt), { art: 'gezaehlt', anzahl } (Texte im Redigier-Zähler)
 * oder { art: 'nichts' } (diesen Monat noch kein Redigieren abgerechnet).
 * medien: was gerade eingereicht wird. Redigieren gehört zu campus a college; kommt das noch extra, wird erst dort gefragt.
 */
export function redigierenFehlt({ redigiert, medien, auswahl, liste, noten, gezaehlt = 0, heute }) {
  const istRed = (p) => p.kategorie === 'redigieren';
  if (!redigiert || auswahl.some(istRed)) return null;
  if (!medien.includes('college') && liste.some((p) => (p.medium ?? 'college') === 'college')) return null;
  if (liste.some(istRed)) return { art: 'liegt' };
  if (gezaehlt > 0) return { art: 'gezaehlt', anzahl: gezaehlt };
  const schon = noten.some((n) => n.status !== 'abgelehnt' && n.monat === heute.slice(0, 7) && n.positionen.some(istRed));
  return schon ? null : { art: 'nichts' };
}

/** campus a master: Die Webseite kennzeichnet Artikel mit „Fakten“ oder „Meinung“ (in der Kategorie oder als Tag) */
function masterVorschlag(a) {
  const worte = [a.kategorie, a.schlagworte].flatMap((x) => String(x ?? '').toLowerCase().split(',')).map((w) => w.trim());
  if (worte.includes('meinung')) return { kategorie: 'meinung', hinweis: '„Meinung“ erkannt' };
  if (worte.includes('fakten')) return { kategorie: 'text', hinweis: '„Fakten“ erkannt' };
  return { kategorie: 'text', hinweis: 'Weder „Fakten“ noch „Meinung“ erkannt. Bitte prüfen', unsicher: true };
}

const istKolumnenWort = (t) => /^kolumnen?$/i.test(t.trim());

/**
 * Was ist dieser Artikel? Zuerst zählt das Schlagwort „Kolumne“ unter dem Text, dann der Name der eigenen
 * Kolumne im Titel. Liefert { kategorie, hinweis }; die Person bestätigt oder wählt etwas anderes.
 */
export function artikelVorschlag(a, kolumne) {
  if (a.medium === 'campus-a') return masterVorschlag(a);
  const getaggt = [a.schlagworte, a.kategorie, a.ressort].some((x) => String(x ?? '').split(',').some(istKolumnenWort));
  const standard = standardKategorie(kolumne);
  if (kolumne.hat === false) {
    return { kategorie: standard, hinweis: getaggt ? 'Tag „Kolumne“, im Profil steht aber „keine Kolumne“' : '' };
  }
  if (getaggt) return { kategorie: 'kolumne', hinweis: 'Tag „Kolumne“ erkannt' };
  const name = kolumne.name.trim().toLowerCase();
  if (name && String(a.titel).toLowerCase().includes(name)) {
    return { kategorie: 'kolumne', hinweis: 'Kein Tag, aber der Titel passt zu deiner Kolumne. Bitte prüfen' };
  }
  return { kategorie: standard, hinweis: kolumne.hat ? `Kein Tag „Kolumne“${standard === 'kolumne' ? '. Bitte prüfen' : ''}` : '' };
}

const TAG = 86400000;
export const NEU_TAGE = 7;    // so lange gilt ein Artikel als neu: meist erscheint pro Woche ein Beitrag und eine Kolumne
const NEU_JE_SPALTE = 2;      // mehr neue Artikel stehen nur im Fenster „Beitrag hinzufügen“

/** In den letzten 7 Tagen erschienen (ein Artikel vom selben Wochentag der Vorwoche zählt nicht mehr) */
export const istNeu = (a, heute) => Boolean(a.datum) && (Date.parse(heute) - Date.parse(a.datum)) / TAG < NEU_TAGE;

/** Neue, noch nicht erfasste Artikel je Spalte: { beitraege: { zeigen: [{ a, kategorie }], mehr } … }, die neuesten zuerst */
export function neueArtikel(artikel, kolumne, heute) {
  const spalten = {};
  for (const a of artikel.filter((x) => !x.erfasst && istNeu(x, heute)).sort((x, y) => y.datum.localeCompare(x.datum))) {
    const { kategorie, unsicher, hinweis } = artikelVorschlag(a, kolumne);
    const s = (spalten[spalteVon(kategorie, kolumne)] ??= { zeigen: [], mehr: 0 });
    if (s.zeigen.length < NEU_JE_SPALTE) s.zeigen.push({ a, kategorie, pruefen: unsicher ? hinweis : '' });
    else s.mehr++;
  }
  return spalten;
}
