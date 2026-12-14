'use strict';
// Update cash balance (U): 11,00,000 carried in the books, the count of 2,00,000 becomes the balance.
// Tally check (T): Tally balance against the cash counted, tallied and not tallied.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-18.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots18');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);
const typeCounts = async (page, counts) => { for (const c of counts) { if (c) await page.keyboard.type(String(c)); await page.keyboard.press('Enter'); } };

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud18-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 900 }).catch(() => {});
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => { await window.cashdesk.opening.save({ N500: 2000, N100: 1000 }); });   // 11,00,000
  await page.keyboard.press('e'); await page.keyboard.press('Escape'); await page.waitForSelector('.menu');
  assert.match(await page.textContent('.drawer .head b'), /11,00,000/);

  // U: count 300 × 500 + 500 × 100 = 2,00,000 (rows: 500, 200, 100, ...)
  await page.keyboard.press('u'); await page.waitForSelector('text=Count the cash in hand now');
  await typeCounts(page, [300, 0, 500]);
  await page.waitForFunction(() => /New cash balance: ₹2,00,000/.test(document.body.textContent));
  await shot(page, 'u1-update-balance');
  await page.click('button.primary'); await page.waitForSelector('.overlay h2');
  assert.match(await page.textContent('.overlay'), /Update the cash balance\?[\s\S]*₹2,00,000[\s\S]*₹11,00,000/);
  await page.keyboard.press('y');
  await toast(page, 'Cash balance is now ₹2,00,000');
  await page.waitForSelector('.menu');
  assert.match(await page.textContent('.drawer .head b'), /2,00,000/);
  assert.match(await page.textContent('.stat.lead b'), /2,00,000/);
  await shot(page, 'u2-home-after');

  // T: Tally 2,00,000 and the same count -> tallied; then one ₹100 fewer -> ₹100 less
  await page.keyboard.press('t'); await page.waitForSelector('input[aria-label="Tally cash balance"]');
  await page.keyboard.type('2,00,000'); await page.keyboard.press('Enter');
  await typeCounts(page, [300, 0, 500]);
  await page.waitForFunction(() => /Tallied\. Cash in hand ₹2,00,000 matches Tally/.test(document.body.textContent));
  await shot(page, 't1-tallied');
  await page.fill('input[aria-label="₹100 note"]', '499');
  await page.waitForFunction(() => /Not tallied\. Cash in hand is ₹100 less than Tally/.test(document.body.textContent));
  await shot(page, 't2-not-tallied');
  await page.click('button.primary'); await page.waitForSelector('.overlay h2');
  assert.match(await page.textContent('.overlay h2'), /Not tallied/);
  await page.keyboard.press('y'); await page.waitForSelector('.menu');
  assert.match(await page.textContent('.drawer .head b'), /2,00,000/);   // a Tally check saves nothing
  console.log('PASS: update cash balance replaces 11,00,000 with the 2,00,000 count; Tally check matches and differs. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
