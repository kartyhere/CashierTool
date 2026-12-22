'use strict';
// License key (src/license/, the same drop-in as Bank Receipt Check and CSD Receipt).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { createLicenseClient, verifyToken, deviceHash } = require('../src/license/client.cjs');
const config = require('../src/license/config.json');

const root = path.join(__dirname, '..');
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cd-lic-')), 'license.json');

test('license config is switched on and points at the key server', () => {
  assert.match(config.server, /^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/license$/);
  assert.equal(Buffer.from(config.publicKey, 'base64').length, 32);
});

test('main asks for the key with the cash-desk app id, before the data file opens', () => {
  const m = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  assert.match(m, /require\('\.\/license\/gate\.cjs'\)/);
  assert.match(m, /appId: 'cash-desk'/);
  const gate = m.indexOf('await ensureLicensed(');
  assert.ok(gate > 0 && gate < m.indexOf('store = await openStore('), 'the key is asked for before the data opens');
  assert.match(m, /if \(!allowed\) \{ app\.quit\(\); return; \}/);
  // The key window closing on its way to the main window must not quit the app.
  assert.match(m, /window-all-closed', \(\) => \{ if \(started\) app\.quit\(\); \}/);
});

test('the key window page has its own CSP, no inline scripts or handlers, no web addresses', () => {
  const html = fs.readFileSync(path.join(root, 'src', 'license', 'license.html'), 'utf8');
  assert.match(html, /Content-Security-Policy[^>]*connect-src 'none'/);
  assert.ok(!/\son[a-z]+\s*=/.test(html));
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(html));
  assert.ok(!/https?:\/\//.test(html + fs.readFileSync(path.join(root, 'src', 'license', 'license.css'), 'utf8')));
});

test('with an empty config the app opens with no key and no network', async () => {
  let calls = 0;
  const c = createLicenseClient({
    appId: 'cash-desk', config: { server: '', publicKey: '' }, file: tmpFile(),
    deviceId: () => 'test', fetch: async () => { calls++; throw new Error('no'); },
  });
  assert.deepEqual(await c.status(), { state: 'off' });
  assert.equal(calls, 0);
});

// A stand-in key server that signs with its own key pair.
function fakeServer({ app = 'cash-desk', answer } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const sent = [];
  const fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (answer) return { json: async () => answer };
    // No key is active on a new computer yet: the first start's look-up finds none.
    if (body.action === 'restore') return { json: async () => ({ ok: false, code: 'not_found' }) };
    const now = Math.floor(Date.now() / 1000);
    const payload = { v: 1, typ: 'license', app, dev: body.device, holder: 'Test Desk', hint: 'AB12', iat: now, exp: now + 30 * 86400, off: now + 7 * 86400 };
    const b = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.sign(null, Buffer.from(b), privateKey).toString('base64url');
    return { json: async () => ({ ok: true, license: `${b}.${sig}` }) };
  };
  return { pub, fetch, sent };
}

test('a key activates for Cash Desk on this computer only, then opens offline', async () => {
  const srv = fakeServer();
  const file = tmpFile();
  const make = (fetch, id = 'pc-1') => createLicenseClient({
    appId: 'cash-desk', config: { server: 'https://example.invalid/license', publicKey: srv.pub }, file, deviceId: () => id, fetch,
  });
  const c = make(srv.fetch);
  assert.equal((await c.status()).state, 'needs_key');
  assert.equal(srv.sent[0].action, 'restore', 'a new computer first asks whether a key is already active on it');
  assert.equal(srv.sent[0].key, undefined);
  const r = await c.activate(' csh-ab12-cd34-ef56-gh78 ');
  assert.equal(r.ok, true);
  assert.equal(srv.sent[1].app, 'cash-desk');
  assert.equal(srv.sent[1].key, 'CSH-AB12-CD34-EF56-GH78');
  assert.equal(srv.sent[1].device, deviceHash('cash-desk', 'pc-1'));
  // Next start: no network needed.
  const offline = make(async () => { throw new Error('offline'); });
  assert.equal((await offline.status()).state, 'ok');
  // The same saved license on another PC is refused.
  const other = make(async () => { throw new Error('offline'); }, 'pc-2');
  assert.equal((await other.status()).state, 'needs_key');
});

test('a license made for another app is refused', async () => {
  const srv = fakeServer({ app: 'csd-receipt' });
  const c = createLicenseClient({
    appId: 'cash-desk', config: { server: 'https://example.invalid/license', publicKey: srv.pub }, file: tmpFile(), deviceId: () => 'pc', fetch: srv.fetch,
  });
  assert.equal((await c.activate('CSH-AB12-CD34-EF56-GH78')).ok, false);
});

test('a key for a different app gets a plain message', async () => {
  const srv = fakeServer({ answer: { ok: false, code: 'wrong_app' } });
  const c = createLicenseClient({
    appId: 'cash-desk', config: { server: 'https://example.invalid/license', publicKey: srv.pub }, file: tmpFile(), deviceId: () => 'pc', fetch: srv.fetch,
  });
  const r = await c.activate('BRC-AB12-CD34-EF56-GH78');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'wrong_app');
  assert.match(r.message, /different app/);
});

test('a license signed by anyone else is refused', () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x;
  const body = Buffer.from(JSON.stringify({ v: 1, typ: 'license', app: 'cash-desk' })).toString('base64url');
  const sig = crypto.sign(null, Buffer.from(body), privateKey).toString('base64url');
  assert.equal(verifyToken(`${body}.${sig}`, Buffer.from(other, 'base64url').toString('base64')), null);
});

test('a 1 day key stops when it ends, offline too, and the open app notices', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  let now = Date.parse('2026-12-22T10:00:00Z');
  const iat = Math.floor(now / 1000);
  const file = tmpFile();
  const opts = {
    appId: 'cash-desk', config: { server: 'https://x.supabase.co/functions/v1/license', publicKey: pub }, file,
    deviceId: () => 'test', now: () => now, fetch: async () => { throw new TypeError('offline'); },
  };
  const dev = deviceHash('cash-desk', 'test');
  const payload = { v: 1, typ: 'license', app: 'cash-desk', kid: 'k', hint: 'AB12', holder: 'Trial', dev,
    iat, exp: iat + 86400, off: iat + 86400 };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const token = `${body}.${crypto.sign(null, Buffer.from(body), privateKey).toString('base64url')}`;
  fs.writeFileSync(file, JSON.stringify({ v: 1, key: 'CSH-AAAA-BBBB-CCCC-AB12', license: token, lastRun: iat }));
  const c = createLicenseClient(opts);
  now += 23 * 3600e3;
  assert.equal((await c.status()).state, 'ok');
  assert.equal(c.stillValid(), true);
  now += 2 * 3600e3;
  assert.equal(c.stillValid(), false);
  const s = await c.status();
  assert.equal(s.state, 'needs_key');
  assert.equal(s.code, 'expired');
});
