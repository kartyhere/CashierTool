'use strict';
// Voucher with cash brought by the receiver, through the real app.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-8.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots8');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = async (page, re) => { await page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re); };

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud8-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.keyboard.press('o'); await page.waitForSelector('table.grid');
  for (const [d, n] of Object.entries({ N500: 10, N200: 10, N100: 20, N50: 20, N20: 20, N10: 20, C10: 10, C5: 10, C2: 10, C1: 10 })) await page.fill(`input[data-denom="${d}"]`, String(n));
  await page.focus('input[data-denom="C1"]'); await page.keyboard.press('Enter');
  await page.waitForSelector('.overlay h2'); await page.keyboard.press('y'); await page.waitForSelector('.menu');

  await page.keyboard.press('F5'); await page.waitForSelector('input[aria-label="Person"]');
  await page.keyboard.press('Alt+c');
  await page.waitForSelector('.overlay input'); await page.keyboard.type('Meena'); await page.keyboard.press('Enter');
  await page.waitForSelector('.overlay input'); await page.keyboard.type('Stores'); await page.keyboard.press('Enter');
  await page.waitForSelector('.overlay input'); await page.keyboard.press('Enter');
  await page.waitForSelector('.chip:not([hidden])');
  // two vouchers 120 + 143, then (only after the list ends) the brought box: 7. Brought is added to the TOTAL 263.
  assert.equal(await page.isVisible('input[aria-label="Brought by receiver"]'), false, 'brought box is not shown before the vouchers are entered');
  await page.keyboard.type('120'); await page.keyboard.press('Enter'); await page.keyboard.type('143'); await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');                                        // empty voucher 3: the list ends, brought box next
  await page.waitForSelector('input[aria-label="Brought by receiver"]:focus');
  await page.keyboard.type('7');
  assert.match(await page.textContent('.total-line'), /Total ₹263.*2 vouchers: 120 \+ 143.*₹7 brought: added to the notes you give, and it comes back/);
  await shot(page, 'b1-fields');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.card-opt');
  const cards = await page.$$eval('.card-opt', (n) => n.map((x) => x.textContent));
  assert.equal(cards.length, 3);
  const exact = cards.find((c) => /Exact/.test(c));
  assert.match(exact, /₹270/); assert.match(exact, /₹263 \+ ₹7 brought · ₹7 comes back/); assert.match(exact, /balance settled/);
  assert.ok(cards.every((c) => /brought · ₹7 comes back/.test(c)), 'cash brought is on every card');
  await page.evaluate(() => { const i = [...document.querySelectorAll('.card-opt')].findIndex((c) => /Exact/.test(c.textContent)); window.__exact = i; });
  const ex = await page.evaluate(() => window.__exact); const on = await page.evaluate(() => [...document.querySelectorAll('.card-opt')].findIndex((c) => c.classList.contains('on')));
  for (let k = 0; k < (ex - on + 3) % 3; k++) await page.keyboard.press('ArrowRight');
  assert.match(await page.textContent('.card-opt.on'), /Exact/);
  await shot(page, 'b2-cards');
  await page.keyboard.press('Enter');
  await page.waitForSelector('table.grid');
  // back is pre-filled with the brought cash: 5 + 2
  assert.equal(await page.inputValue('input[data-col="back"][data-denom="C5"]'), '1');
  assert.equal(await page.inputValue('input[data-col="back"][data-denom="C2"]'), '1');
  await page.waitForFunction(() => document.querySelector('.live.ok'));
  await shot(page, 'b3-breakup');
  await page.keyboard.press('Enter');
  await page.keyboard.press('F8');                                           // split later: this smoke is about the cash
  await page.waitForSelector('input[aria-label="Remark"]:focus'); await page.keyboard.press('Enter');
  await page.waitForSelector('.overlay h2');
  const confirm = await page.textContent('.overlay');
  assert.match(confirm, /120 \+ ₹143 = ₹263/); assert.match(confirm, /Cash brought by the person/); assert.match(confirm, /notes given ₹270, ₹7 back, net ₹263/);
  await shot(page, 'b4-confirm');
  await page.keyboard.press('y');
  await toast(page, 'Saved 2 vouchers CD.*0001–0002: ₹263 paid to Meena');
  // no cash brought: Enter on the empty brought box goes on to the cards
  await page.keyboard.type('meena'); await page.waitForFunction(() => document.querySelector('.pick div.on')); await page.keyboard.press('Enter');
  await page.keyboard.type('100'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.waitForSelector('.card-opt');
  { const cs = await page.$$eval('.card-opt', (n) => n.map((x) => x.textContent)); assert.ok(cs.some((t) => /exact voucher amount/.test(t))); assert.ok(cs.every((t) => !/brought/.test(t))); }
  await app.close();
  console.log('Brought-cash UI smoke OK. Screenshots in', out);
})().catch((e) => { console.error(e); process.exit(1); });
