'use strict';
// Real-app test of the license key window. Not part of `npm test`. Run from the project folder:
//   CASHDESK_TEST_KEYSTORE=1 xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu scripts/license-smoke.cjs
// A small local server stands in for the key server. It starts the real Cash Desk (src/main.js), types a wrong
// key and then the right one, and checks that Cash Desk's own window opens and the app doesn't quit on the way.
// Then run it again with CD_LICENSE_SMOKE_SECOND=1: the second start must open without the key window or the network.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');

const second = process.env.CD_LICENSE_SMOKE_SECOND === '1';
const out = process.env.LICENSE_SMOKE_OUT || path.join(os.tmpdir(), 'cashdesk-license-smoke');
fs.mkdirSync(out, { recursive: true });

if (!process.versions.electron) {
  console.error('Run this with electron, not node.');
  process.exit(2);
}
const { app, BrowserWindow } = require('electron');

const userData = second ? fs.readFileSync(path.join(out, 'userdata.txt'), 'utf8').trim()
  : fs.mkdtempSync(path.join(os.tmpdir(), 'cd-lic-smoke-'));
process.env.CASHDESK_USER_DATA = userData;
process.env.CASHDESK_TEST_KEYSTORE = '1';
process.env.LICENSE_TEST_DEVICE_ID = 'smoke-pc';
delete process.env.LICENSE_TEST_OFF;

const keyFile = path.join(userData, 'smoke-signing-key.pem');
let privateKey;
if (second) privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));
else { privateKey = crypto.generateKeyPairSync('ed25519').privateKey; fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' })); }
const rawPublic = crypto.createPublicKey(privateKey).export({ format: 'jwk' }).x;
const GOOD = 'CSH-7K2M-Q9XD-4HTW-PB3N';
let calls = 0;

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}
const server = http.createServer((req, res) => {
  let text = '';
  req.on('data', (c) => { text += c; });
  req.on('end', () => {
    calls++;
    const b = JSON.parse(text);
    let reply = { ok: false, code: 'not_found' };
    if (b.key.replace(/-/g, '') === GOOD.replace(/-/g, '') && b.app === 'cash-desk') {
      const iat = Math.floor(Date.now() / 1000);
      reply = { ok: true, license: sign({ v: 1, typ: 'license', app: b.app, kid: 'k1', hint: 'PB3N', holder: 'Test Desk', dev: b.device, iat, exp: iat + 365 * 86400, off: iat + 7 * 86400 }) };
    } else if (b.app !== 'cash-desk') reply = { ok: false, code: 'wrong_app' };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(reply));
  });
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* page not ready yet */ }
    await wait(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
let quitting = false;
app.on('before-quit', () => { quitting = true; });
function fail(msg) { console.error(`FAIL: ${msg}`); app.exit(1); }
const shot = async (win, name) => fs.writeFileSync(path.join(out, name), (await win.webContents.capturePage()).toPNG());
const pageOf = (w) => { try { return decodeURIComponent(new URL(w.webContents.getURL()).pathname); } catch { return ''; } };

server.listen(0, '127.0.0.1', () => {
  process.env.LICENSE_TEST_SERVER = `http://127.0.0.1:${server.address().port}/functions/v1/license`;
  process.env.LICENSE_TEST_PUBLIC_KEY = Buffer.from(rawPublic, 'base64url').toString('base64');
  require(path.join(__dirname, '..', 'src', 'main.js')); // the real app
  app.whenReady().then(second ? secondStart : firstStart).catch((e) => fail(e && e.stack || e));
});

async function mainWindowShown() {
  const win = await until(() => BrowserWindow.getAllWindows().find((w) => pageOf(w).endsWith('/ui/index.html')), 'the Cash Desk window');
  await until(() => win.webContents.executeJavaScript("Boolean(document.querySelector('.screen'))"), 'the Cash Desk screen');
  return win;
}

async function firstStart() {
  const win = await until(() => BrowserWindow.getAllWindows().find((w) => pageOf(w).endsWith('/license/license.html')), 'the key window');
  if (BrowserWindow.getAllWindows().some((w) => pageOf(w).endsWith('/ui/index.html'))) return fail('Cash Desk opened before a key was entered');
  if (fs.existsSync(path.join(userData, 'data'))) return fail('the data folder was opened before a key was entered');
  const js = (s) => win.webContents.executeJavaScript(s);
  await until(() => js("document.getElementById('computer').textContent.length > 0"), 'the key page');
  await wait(300);
  await shot(win, 'license-1-empty.png');

  await js(`(() => { const i = document.getElementById('key'); i.value = 'csh 0000 0000 0000 0000'; i.dispatchEvent(new Event('input')); document.getElementById('go').click(); })()`);
  const err = await until(() => js(`(() => { const e = document.getElementById('error'); return e.hidden ? '' : e.textContent; })()`), 'the error');
  if (!/isn't known/.test(err)) return fail(`unexpected error text: ${err}`);
  await shot(win, 'license-2-wrong-key.png');

  await js(`(() => { const i = document.getElementById('key'); i.value = '${GOOD.toLowerCase()}'; i.dispatchEvent(new Event('input')); document.getElementById('go').click(); })()`);
  await until(() => js(`!document.getElementById('done').hidden`), 'the activated message');
  await shot(win, 'license-3-activated.png');

  const main = await mainWindowShown();
  await wait(1500); // the key window closes 400 ms after the main window is asked for
  if (quitting) return fail('the app started to quit on its way to the main window');
  if (main.isDestroyed()) return fail('the Cash Desk window closed');
  if (BrowserWindow.getAllWindows().some((w) => pageOf(w).endsWith('/license/license.html'))) return fail('the key window stayed open');
  await shot(main, 'license-4-cash-desk.png');
  const saved = JSON.parse(fs.readFileSync(path.join(userData, 'license.json'), 'utf8'));
  if (!saved.license) return fail('license not saved');
  // On Windows the key is sealed with Windows' own protection; a Linux test machine may have no keyring.
  if (process.platform === 'win32' && saved.key) return fail('the key was saved unprotected');

  // Quit normally; the second run (CD_LICENSE_SMOKE_SECOND=1) starts again against the same data folder.
  fs.writeFileSync(path.join(out, 'userdata.txt'), userData);
  server.close();
  console.log(`PASS first start: key window, wrong key, right key, Cash Desk opened (pictures in ${out})`);
  app.quit();
}

async function secondStart() {
  const main = await mainWindowShown();
  if (BrowserWindow.getAllWindows().some((w) => pageOf(w).endsWith('/license/license.html'))) return fail('asked for the key again');
  if (calls !== 0) return fail('the second start used the network');
  await shot(main, 'license-5-second-start.png');
  server.close();
  console.log('PASS second start: opened without the key window or the network');
  fs.rmSync(userData, { recursive: true, force: true });
  app.exit(0);
}
