// „Mein Monat“ in Spalten: Beiträge auf Honorierte Beiträge, Kolumnen und Andere verteilen und zählen,
// außerdem der Vorschlag, was ein Artikel ist. Nur Logik, damit sie sich ohne Browser testen lässt.
import { artText } from './format.js';

export const ZIEL_BEITRAEGE = 4; // honorierte Beiträge pro Monat
const EINZELN_BIS = 4;           // so viele andere Beiträge stehen einzeln da, ab dann nach Art gebündelt

/** Kolumne laut Profil: { hat: null | true | false, name, takt, anzahl }; null = noch nicht gefragt */
export const kolumneVon = (nutzer) => nutzer?.kolumne ?? { hat: null, name: '', takt: 'monat', anzahl: 4 };

/** Wer keine Kolumne hat, sammelt „Kolumnen“ von früher bei den honorierten Beiträgen */
export const spalteVon = (kategorie, hatKolumne) =>
  (kategorie === 'beitrag' || (kategorie === 'kolumne' && hatKolumne === false) ? 'beitraege' : kategorie === 'kolumne' ? 'kolumnen' : 'andere');

/** Woche im Monat (0–3): 1.–7., 8.–14., 15.–21., ab dem 22. */
export const wocheVon = (iso) => Math.min(3, Math.floor((Number(iso.slice(8, 10)) - 1) / 7));

/**
 * Alle Beiträge des Monats nach Spalten: die gesammelten (auch ältere, noch nicht eingereichte) und die diesen
 * Monat erschienenen, die schon eingereicht sind. zaehlt = diesen Monat erschienen, zählt also fürs Ziel.
 */
export function monatsSpalten({ liste, noten, nutzer, heute }) {
  const monat = heute.slice(0, 7);
  const { hat } = kolumneVon(nutzer);
  const spalten = { beitraege: [], kolumnen: [], andere: [] };
  const eingereicht = noten.filter((n) => n.status !== 'abgelehnt').flatMap((n) => n.positionen
    .filter((p) => p.veroeffentlichung.startsWith(monat)).map((p) => ({ ...p, medium: n.medium, eingereicht: n.nummer })));
  for (const p of [...liste, ...eingereicht]) {
    spalten[spalteVon(p.kategorie, hat)].push({ ...p, zaehlt: p.veroeffentlichung.startsWith(monat) });
  }
  for (const s of Object.values(spalten)) s.sort((a, b) => a.veroeffentlichung.localeCompare(b.veroeffentlichung));
  return spalten;
}

/** Was noch einzureichen ist, getrennt von dem, was schon in einer Abrechnung steckt */
export const nachStand = (eintraege) => ({ offen: eintraege.filter((p) => !p.eingereicht), eingereicht: eintraege.filter((p) => p.eingereicht) });

/**
 * Wie viele sind geschafft? { anzahl, fest, ziel, felder, text }: anzahl = alle dieses Monats, fest = davon schon
 * eingereicht. felder für den Balken: 'fest' (eingereicht), 'gesammelt' (noch nicht) oder '' (fehlt noch).
 */
export function fortschritt(eintraege, { ziel = ZIEL_BEITRAEGE, takt = 'monat', heute }) {
  const gezaehlt = eintraege.filter((p) => p.zaehlt);
  const anzahl = gezaehlt.length;
  const fest = nachStand(gezaehlt).eingereicht.length;
  if (takt === 'woche') {
    const wochen = [0, 1, 2, 3].map((w) => {
      const inWoche = gezaehlt.filter((p) => wocheVon(p.veroeffentlichung) === w);
      return inWoche.some((p) => p.eingereicht) ? 'fest' : inWoche.length ? 'gesammelt' : '';
    });
    const jetzt = wocheVon(heute);
    const fehlt = wochen.map((da, w) => (!da && w < jetzt ? w + 1 : 0)).filter(Boolean);
    const teile = [
      fehlt.length ? `Woche ${fehlt.join(', ').replace(/, (\d)$/, ' und $1')} ohne Kolumne.` : '',
      wochen[jetzt] ? 'Diese Woche ist erledigt.' : 'Diese Woche fehlt noch eine.',
    ];
    return { anzahl, fest, ziel: 4, felder: wochen, text: teile.filter(Boolean).join(' ') };
  }
  const offen = ziel - anzahl;
  const text = offen > 0 ? `Noch ${offen} bis Monatsende.` : offen === 0 ? 'Alles geschafft.' : `Alles geschafft, ${-offen} mehr als ausgemacht.`;
  return { anzahl, fest, ziel, felder: Array.from({ length: ziel }, (_, i) => (i < fest ? 'fest' : i < anzahl ? 'gesammelt' : '')), text };
}

/** Andere Beiträge bündeln: wenige einzeln, viele nach Art („6 × Video“): [{ art, eintraege }] oder null */
export function nachArt(eintraege) {
  if (eintraege.length <= EINZELN_BIS) return null;
  const gruppen = new Map();
  for (const p of eintraege) {
    const art = p.kategorie === 'redigieren' ? 'Redigieren' : artText(p) || 'Sonstiges';
    const schluessel = art.toLowerCase();
    if (!gruppen.has(schluessel)) gruppen.set(schluessel, { art, eintraege: [] });
    gruppen.get(schluessel).eintraege.push(p);
  }
  return [...gruppen.values()].sort((a, b) => b.eintraege.length - a.eintraege.length || a.art.localeCompare(b.art, 'de'));
}

const istKolumnenWort = (t) => /^kolumnen?$/i.test(t.trim());

/**
 * Was ist dieser Artikel? Zuerst zählt das Schlagwort „Kolumne“ unter dem Text, dann der Name der eigenen
 * Kolumne im Titel. Liefert { kategorie, hinweis }; die Person bestätigt oder wählt etwas anderes.
 */
export function artikelVorschlag(a, kolumne) {
  const getaggt = [a.schlagworte, a.kategorie, a.ressort].some((x) => String(x ?? '').split(',').some(istKolumnenWort));
  if (kolumne.hat === false) {
    return { kategorie: 'beitrag', hinweis: getaggt ? 'Tag „Kolumne“, im Profil steht aber „keine Kolumne“' : '' };
  }
  if (getaggt) return { kategorie: 'kolumne', hinweis: 'Tag „Kolumne“ erkannt' };
  const name = kolumne.name.trim().toLowerCase();
  if (name && String(a.titel).toLowerCase().includes(name)) {
    return { kategorie: 'kolumne', hinweis: 'Kein Tag, aber der Titel passt zu deiner Kolumne. Bitte prüfen' };
  }
  return { kategorie: 'beitrag', hinweis: kolumne.hat ? 'Kein Tag „Kolumne“' : '' };
}
