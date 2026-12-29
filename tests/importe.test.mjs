// Fehlende Importe fallen sonst erst im Browser auf („Can't find variable“), und die Seite bleibt leer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const wurzel = fileURLToPath(new URL('../public/js/', import.meta.url));
const dateien = readdirSync(wurzel, { recursive: true }).filter((d) => d.endsWith('.js'));
const quelle = new Map(dateien.map((d) => [d, readFileSync(join(wurzel, d), 'utf8')]));

test('Jede verwendete Konstante aus einem anderen Modul ist importiert', () => {
  const konstanten = new Set([...quelle.values()].flatMap((s) =>
    [...s.matchAll(/^export const ([A-Z][A-Z0-9_]+)\b/gm)].map((m) => m[1])));
  assert.ok(konstanten.has('KATEGORIE_LABEL'));
  const fehlend = [];
  for (const [datei, s] of quelle) {
    const importiert = [...s.matchAll(/^import\s[^;]*?\{([^}]*)\}/gm)].map((m) => m[1]).join(',');
    for (const k of konstanten) {
      const wort = new RegExp(`\\b${k}\\b`);
      // nur echte Zugriffe: KONSTANTE[…], KONSTANTE.x, …KONSTANTE) usw., keine Wörter in Texten
      const benutzt = new RegExp(`(?<![\\w.'"-])${k}\\s*[\\[.(),;]`).test(s.replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''));
      const eigene = new RegExp(`\\b(const|let|function)\\s+${k}\\b`).test(s);
      if (benutzt && !eigene && !wort.test(importiert)) fehlend.push(`${datei}: ${k}`);
    }
  }
  assert.deepEqual(fehlend, []);
});
