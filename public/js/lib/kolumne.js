// „Bist du Redakteur:in?“ und „Schreibst du eine Kolumne?“ – dieselben Felder beim Einrichten des Kontos, im Profil und in „Mein Monat“
import { esc } from './format.js';

const fehlerZeile = (name) => `<p class="feldfehler" id="pe-${name}" data-fehler="${name}"></p>`;

const radio = (name, wert, an, titel, text = '') => `
    <label class="radio"><input type="radio" name="${name}" value="${wert}" ${an ? 'checked' : ''}>
      <span><strong>${titel}</strong>${text ? `<br><span class="klein">${text}</span>` : ''}</span></label>`;

/** redakteur: true, false oder null (noch nichts angekreuzt) */
export const redakteurFelderHtml = (redakteur) => `
    <p class="frage">Bist du Redakteur:in?</p>
    <div class="kategorie" role="radiogroup" aria-label="Bist du Redakteur:in?">
      ${radio('redakteur', 'ja', redakteur === true, 'Ja, ich bin Redakteur:in', 'Du hast honorierte Beiträge, 4 im Monat')}
      ${radio('redakteur', 'nein', redakteur === false, 'Nein', 'z. B. weil du nur eine Kolumne schreibst')}
    </div>
    ${fehlerZeile('redakteur')}`;

/** true, false oder undefined (nichts angekreuzt oder nicht gefragt) */
export const redakteurLesen = (form) => ({ ja: true, nein: false })[form.elements.redakteur?.value];

/** k: { hat, name, takt, anzahl } vom Konto; hat = null: noch nichts angekreuzt */
export function kolumneFelderHtml(k) {
  const wahl = k.takt === 'woche' ? 'woche' : k.anzahl === 4 ? 'monat' : 'zahl';
  return `
    <p class="frage">Schreibst du eine Kolumne?</p>
    <div class="kategorie" role="radiogroup" aria-label="Schreibst du eine Kolumne?">
      ${radio('kolumne_hat', 'ja', k.hat === true, 'Ja, ich habe eine Kolumne')}
      ${radio('kolumne_hat', 'nein', k.hat === false, 'Nein, keine Kolumne', 'Lässt sich im Profil jederzeit ändern')}
    </div>
    ${fehlerZeile('kolumne_hat')}
    <div data-kolumne-mehr ${k.hat ? '' : 'hidden'}>
      <div class="feld">
        <label for="kolumne-name">Name der Kolumne <span class="optional">(optional)</span></label>
        <input id="kolumne-name" name="kolumne_name" maxlength="100" autocomplete="off" value="${esc(k.name)}">
        <p class="hinweis">Damit erkennt die App deine Kolumne auch, wenn der Tag „Kolumne“ fehlt.</p>
      </div>
      <div class="kategorie kolumne-takt" role="radiogroup" aria-label="Wie oft ist ausgemacht?">
        ${radio('kolumne_takt', 'monat', wahl === 'monat', '4 im Monat')}
        ${radio('kolumne_takt', 'woche', wahl === 'woche', '1 pro Woche')}
        ${radio('kolumne_takt', 'zahl', wahl === 'zahl', 'Anders ausgemacht')}
      </div>
      <div class="feld" data-kolumne-zahl ${wahl === 'zahl' ? '' : 'hidden'}>
        <label for="kolumne-anzahl">Kolumnen pro Monat</label>
        <input id="kolumne-anzahl" name="kolumne_anzahl" type="number" inputmode="numeric" min="1" max="31" value="${esc(k.anzahl)}">
        ${fehlerZeile('kolumne_anzahl')}
      </div>
    </div>`;
}

/** Honorierte Beiträge und Kolumnen gibt es nur bei campus a college: Steht nur der Link zu campus a master da, ist nichts zu fragen */
export const nurMaster = (form) => Boolean(form.elements.campus_a_profil?.value.trim()) && !form.elements.campus_profil?.value.trim();

/** Felder ein- und ausblenden, je nachdem, was angekreuzt ist */
export function kolumneBinden(form) {
  const bereich = form.querySelector('[data-nur-college]');
  const zeigen = () => { if (bereich) bereich.hidden = nurMaster(form); };
  zeigen();
  form.addEventListener('input', zeigen);
  form.addEventListener('change', (ev) => {
    if (ev.target.name === 'kolumne_hat') form.querySelector('[data-kolumne-mehr]').hidden = ev.target.value !== 'ja';
    if (ev.target.name === 'kolumne_takt') form.querySelector('[data-kolumne-zahl]').hidden = ev.target.value !== 'zahl';
  });
}

/** Angaben lesen: { wert } fürs Speichern (undefined = nichts angekreuzt) und { fehler: { feld: text } } */
export function kolumneLesen(form) {
  const hat = form.elements.kolumne_hat?.value;
  if (!hat) return { fehler: {} };
  if (hat === 'nein') return { wert: { hat: false }, fehler: {} };
  const wahl = form.elements.kolumne_takt.value;
  const anzahl = wahl === 'zahl' ? Number(form.elements.kolumne_anzahl.value) : 4;
  if (!Number.isInteger(anzahl) || anzahl < 1 || anzahl > 31) return { fehler: { kolumne_anzahl: 'Bitte eine Zahl von 1 bis 31 eingeben.' } };
  return { wert: { hat: true, name: form.elements.kolumne_name.value, takt: wahl === 'woche' ? 'woche' : 'monat', anzahl }, fehler: {} };
}
