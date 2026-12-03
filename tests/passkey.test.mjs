// Passkeys: ein nachgebautes Gerät (Schlüsselpaar in Node) legt einen Passkey an und meldet sich damit an.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { phpServerStarten } from './php-server.mjs';

let php;
before(async () => { php = await phpServerStarten(); });
after(async () => {
  await php.stop();
  assert.deepEqual(php.fehler, [], 'keine PHP-Fehler oder Warnungen');
});

function client() {
  let cookie = '';
  const aufruf = async (name, ...args) => {
    const res = await fetch(`${php.basis}/api/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', Cookie: cookie },
      body: JSON.stringify({ args }),
    });
    const neu = res.headers.get('set-cookie');
    if (neu) cookie = neu.split(';')[0];
    return { status: res.status, ...(await res.json()) };
  };
  const ok = async (name, ...args) => {
    const r = await aufruf(name, ...args);
    assert.equal(r.status, 200, `${name}: ${r.fehler}`);
    return r.daten;
  };
  return { aufruf, ok };
}

// ------------------------------------------------------------------ kleines CBOR zum Schreiben
function cbor(x) {
  const kopf = (typ, n) => {
    if (n < 24) return Buffer.from([(typ << 5) | n]);
    if (n < 256) return Buffer.from([(typ << 5) | 24, n]);
    const b = Buffer.alloc(3); b[0] = (typ << 5) | 25; b.writeUInt16BE(n, 1); return b;
  };
  if (Buffer.isBuffer(x)) return Buffer.concat([kopf(2, x.length), x]);
  if (typeof x === 'string') { const b = Buffer.from(x); return Buffer.concat([kopf(3, b.length), b]); }
  if (typeof x === 'number') return x >= 0 ? kopf(0, x) : kopf(1, -1 - x);
  if (x instanceof Map) return Buffer.concat([kopf(5, x.size), ...[...x].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error('nicht unterstützt');
}

const b64url = (b) => Buffer.from(b).toString('base64url');
const sha = (x) => createHash('sha256').update(x).digest();

/** Gerät mit einem Passkey für die Adresse des Test-Servers */
function geraet() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = Buffer.from('passkey-test-' + Math.random().toString(36).slice(2).padEnd(12, 'x'));
  const origin = php.basis;
  const rpIdHash = sha(new URL(origin).hostname);
  let zaehler = 0;
  const authDaten = (flags, extra = Buffer.alloc(0)) => {
    const z = Buffer.alloc(4); z.writeUInt32BE(++zaehler);
    return Buffer.concat([rpIdHash, Buffer.from([flags]), z, extra]);
  };
  return {
    credId,
    erstellen(optionen, { flags = 0x45, art = 'webauthn.create', herkunft = origin } = {}) {
      const coseKey = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
      const laenge = Buffer.alloc(2); laenge.writeUInt16BE(credId.length);
      const ad = authDaten(flags, Buffer.concat([Buffer.alloc(16), laenge, credId, cbor(coseKey)]));
      const clientDataJSON = Buffer.from(JSON.stringify({ type: art, challenge: optionen.challenge, origin: herkunft }));
      return {
        id: b64url(credId),
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))),
      };
    },
    anmelden(optionen, { flags = 0x05, schluessel = privateKey, zaehlerZurueck = false } = {}) {
      if (zaehlerZurueck) zaehler -= 2;
      const ad = authDaten(flags);
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: optionen.challenge, origin }));
      return {
        id: b64url(credId),
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(ad),
        signature: b64url(sign('sha256', Buffer.concat([ad, sha(clientDataJSON)]), schluessel)),
      };
    },
  };
}

const k = {};

test('Passkey anlegen (nur angemeldet, Herausforderung nur einmal gültig)', async () => {
  const start = php.cli('admin', 'pia@example.org', 'Pia', 'Passkey').match(/Startpasswort:\s+(\S+)/)[1];
  k.pia = client();
  await k.pia.ok('anmelden', 'pia@example.org', start);
  await k.pia.ok('erstesPasswortSetzen', 'pia-passwort-1');
  assert.equal((await client().aufruf('passkeyRegistrierenStarten')).status, 401, 'ohne Anmeldung nicht');

  k.geraet = geraet();
  const o = await k.pia.ok('passkeyRegistrierenStarten');
  assert.equal(o.rp.id, '127.0.0.1');
  assert.deepEqual(o.ausschliessen, []);
  // falsche Herkunft (Phishing-Seite) wird abgelehnt – die Herausforderung ist danach verbraucht
  assert.match((await k.pia.aufruf('passkeyRegistrieren', k.geraet.erstellen(o, { herkunft: 'https://boese.example' }))).fehler, /anderen Adresse/);
  assert.match((await k.pia.aufruf('passkeyRegistrieren', k.geraet.erstellen(o))).fehler, /abgelaufen/, 'Herausforderung nur einmal');
  // ohne Bestätigung am Gerät (PIN/Fingerabdruck) nicht
  const o2 = await k.pia.ok('passkeyRegistrierenStarten');
  assert.match((await k.pia.aufruf('passkeyRegistrieren', k.geraet.erstellen(o2, { flags: 0x41 }))).fehler, /Fingerabdruck/);

  const o3 = await k.pia.ok('passkeyRegistrierenStarten');
  const liste = await k.pia.ok('passkeyRegistrieren', k.geraet.erstellen(o3), 'Mein Handy');
  assert.equal(liste.length, 1);
  assert.equal(liste[0].name, 'Mein Handy');
  assert.deepEqual((await k.pia.ok('passkeyRegistrierenStarten')).ausschliessen, [liste[0].id]);
});

test('Mit Passkey anmelden – ohne E-Mail und Passwort', async () => {
  const c = client();
  const o = await c.ok('passkeyAnmeldenStarten');
  const ich = await c.ok('passkeyAnmelden', k.geraet.anmelden(o));
  assert.equal(ich.email, 'pia@example.org');
  assert.equal((await c.ok('aktuellerNutzer')).email, 'pia@example.org');
  assert.ok((await c.ok('passkeys'))[0].zuletzt_am, 'zuletzt benutzt wird gemerkt');
});

test('Passkey-Anmeldung: falsche Signatur, alter Zähler, fremder Schlüssel, deaktiviertes Konto', async () => {
  const c = client();
  const anderer = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  assert.equal((await c.aufruf('passkeyAnmelden', k.geraet.anmelden(await c.ok('passkeyAnmeldenStarten'), { schluessel: anderer }))).status, 401);
  assert.equal((await c.aufruf('passkeyAnmelden', k.geraet.anmelden(await c.ok('passkeyAnmeldenStarten'), { zaehlerZurueck: true }))).status, 401, 'Zähler darf nicht sinken');
  assert.match((await c.aufruf('passkeyAnmelden', k.geraet.anmelden(await c.ok('passkeyAnmeldenStarten'), { flags: 0x01 }))).fehler, /Fingerabdruck/);
  const unbekannt = geraet();
  assert.equal((await c.aufruf('passkeyAnmelden', unbekannt.anmelden(await c.ok('passkeyAnmeldenStarten')))).status, 401);
  assert.equal((await c.ok('aktuellerNutzer')), null, 'nicht angemeldet');

  php.sql("update nutzer set aktiv = 0 where email = 'pia@example.org'");
  assert.equal((await c.aufruf('passkeyAnmelden', k.geraet.anmelden(await c.ok('passkeyAnmeldenStarten')))).status, 403);
  php.sql("update nutzer set aktiv = 1 where email = 'pia@example.org'");
});

test('Passkey löschen: danach geht die Anmeldung damit nicht mehr', async () => {
  const [p] = await k.pia.ok('passkeys');
  assert.equal((await client().aufruf('passkeyLoeschen', p.id)).status, 401);
  assert.deepEqual(await k.pia.ok('passkeyLoeschen', p.id), []);
  const c = client();
  assert.equal((await c.aufruf('passkeyAnmelden', k.geraet.anmelden(await c.ok('passkeyAnmeldenStarten')))).status, 401);
});
