'use strict';
// Three vouchers (300 + 232 + 200 = 732), cash brought 300, keep 2 as balance: give 1,030, take 300 back, three voucher numbers.
// Then People → B corrects a balance.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-17.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots17');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud17-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => {
    await window.cashdesk.opening.save({ N500: 10, N200: 10, N100: 20, N50: 10, N20: 10, N10: 10, C2: 10 });
    await window.cashdesk.people.save({ name: 'Ravi Kumar', department: 'Sales' });
  });
  await page.keyboard.press('v'); await page.waitForSelector('input[aria-label="Person"]');
  await page.keyboard.type('ravi'); await page.waitForFunction(() => document.querySelector('.pick div.on')); await page.keyboard.press('Enter');
  for (const v of ['300', '232', '200']) { await page.keyboard.type(v); await page.keyboard.press('Enter'); }
  await page.keyboard.press('Enter');                                        // the list ends
  await page.keyboard.type('300'); await page.keyboard.press('Enter');       // cash brought
  await page.waitForSelector('.card-opt');
  const first = await page.textContent('.card-opt.on');
  assert.match(first, /₹1,030/); assert.match(first, /₹730 \+ ₹300 brought · ₹300 comes back/); assert.match(first, /you owe ₹2/);
  await shot(page, 'm1-cards-keep-2');
  await page.keyboard.press('Enter'); await page.waitForSelector('table.grid');
  await page.waitForFunction(() => document.querySelector('.live.ok'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('F8'); await page.waitForSelector('input[aria-label="Remark"]:focus'); await page.keyboard.press('Enter');
  await page.waitForSelector('.overlay h2'); await page.keyboard.press('y');
  await toast(page, 'Saved 3 vouchers CD.*0001–0003: ₹730 paid to Ravi Kumar');
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');
  // People: B corrects the balance
  await page.keyboard.press('p'); await page.waitForSelector('input[aria-label="Search people"]');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('b'); await page.waitForSelector("text=Correct Ravi Kumar's balance");
  await page.fill('.overlay input', '-15'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=Why is it corrected?'); await page.keyboard.type('opening balance was entered wrong'); await page.keyboard.press('Enter');
  await toast(page, 'Ravi Kumar: owes you ₹15 \\(was you owe ₹2\\)');
  await page.waitForFunction(() => /Balance corrected/.test(document.body.textContent));
  await shot(page, 'm2-people-corrected');
  console.log('PASS: brought cash with a kept balance, one number per voucher, balance correction. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
