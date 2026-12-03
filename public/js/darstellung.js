// Darstellung (Hell/Dunkel): läuft als normales Skript im <head>, bevor die Seite gezeichnet wird,
// damit sie beim Laden nicht kurz hell aufblitzt. Ohne eigene Wahl folgt die App dem Gerät.
// Die Wahl liegt nur in diesem Browser (notwendiger Speicher, die Person stellt sie selbst ein).
(function () {
  var KEY = 'campus-a-honorare:darstellung';
  var wahl = null;
  try { wahl = localStorage.getItem(KEY); } catch (e) { /* Speicher gesperrt */ }
  if (wahl === 'hell' || wahl === 'dunkel') document.documentElement.setAttribute('data-darstellung', wahl);
})();
