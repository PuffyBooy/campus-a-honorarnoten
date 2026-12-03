// Passkeys im Browser: Anmelden mit Fingerabdruck, Gesicht oder PIN des Geräts (WebAuthn).
// Der Server (server/lib/webauthn.php) erzeugt die Herausforderung und prüft die Antwort.

const b64 = (puffer) => btoa(String.fromCharCode(...new Uint8Array(puffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Kann dieser Browser Passkeys? (braucht https oder localhost) */
export const passkeyMoeglich = () => Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);

/** Meldung, wenn die Person am Gerät abbricht oder nichts passt */
export function passkeyFehler(e) {
  if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') return 'Abgebrochen oder kein passender Passkey auf diesem Gerät.';
  if (e?.name === 'InvalidStateError') return 'Auf diesem Gerät gibt es schon einen Passkey für dein Konto.';
  return null;
}

export async function passkeyAnmelden(store) {
  const o = await store.passkeyAnmeldenStarten();
  const c = await navigator.credentials.get({
    publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: 120000 },
  });
  return store.passkeyAnmelden({
    id: c.id,
    clientDataJSON: b64(c.response.clientDataJSON),
    authenticatorData: b64(c.response.authenticatorData),
    signature: b64(c.response.signature),
  });
}

/** Neuen Passkey für das angemeldete Konto anlegen; liefert die Liste der Passkeys */
export async function passkeyAnlegen(store, name) {
  const o = await store.passkeyRegistrierenStarten();
  const c = await navigator.credentials.create({
    publicKey: {
      challenge: bytes(o.challenge),
      rp: o.rp,
      user: { id: bytes(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      excludeCredentials: o.ausschliessen.map((id) => ({ type: 'public-key', id: bytes(id) })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      attestation: 'none',
      timeout: 120000,
    },
  });
  return store.passkeyRegistrieren({
    id: c.id,
    clientDataJSON: b64(c.response.clientDataJSON),
    attestationObject: b64(c.response.attestationObject),
  }, name);
}

/** Vorschlag für den Namen: Gerät und Browser grob erkannt */
export function geraetName() {
  const ua = navigator.userAgent;
  const geraet = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Gerät';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${geraet} (${browser})` : geraet;
}
