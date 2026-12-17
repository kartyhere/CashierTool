'use strict';
// Damaged notes (A): ₹2,200 of damaged notes kept aside are added to the cash balance, so the Tally check matches;
// then ₹1,000 of them are exchanged for good notes, which go into the drawer.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-20.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots20');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);
const typeCounts = async (page, counts) => { for (const c of counts) { if (c) await page.keyboard.type(String(c)); await page.keyboard.press('Enter'); } };

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud20-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 900 }).catch(() => {});
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => { await window.cashdesk.opening.save({ N500: 10, N100: 5 }); });   // 5,500 of good notes
  await page.keyboard.press('e'); await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // A: amount 2,200, then 4 × 500 and 2 × 100 (rows: 500, 200, 100, ...)
  await page.keyboard.press('a'); await page.waitForSelector('text=Damaged notes kept aside');
  await page.keyboard.type('2200'); await page.keyboard.press('Enter');
  await typeCounts(page, [4, 0, 2]);
  await page.waitForFunction(() => /Kept aside: ₹2,200 · was ₹0 · cash balance becomes ₹7,700/.test(document.body.textContent));
  await shot(page, 'a1-damaged');
  await page.click('button.primary'); await page.waitForSelector('.overlay h2');
  assert.match(await page.textContent('.overlay'), /Save the damaged notes\?[\s\S]*Added to the cash balance[\s\S]*₹2,200[\s\S]*Cash balance after₹7,700/);
  await page.keyboard.press('y');
  await toast(page, 'Damaged notes kept aside: ₹2,200');
  await page.waitForSelector('.menu');
  assert.match(await page.textContent('.drawer .head b'), /5,500/);
  assert.match(await page.textContent('.list-card.damaged'), /Damaged notes kept aside[\s\S]*₹500 note × 4[\s\S]*₹2,200[\s\S]*Cash balance \(drawer \+ damaged\)₹7,700/);
  assert.match(await page.textContent('.stat.lead b'), /7,700/);
  await shot(page, 'a2-home');

  // T: Tally 7,700 and the good notes counted (5,500): tallied with the damaged notes added
  await page.keyboard.press('t'); await page.waitForSelector('input[aria-label="Tally cash balance"]');
  await page.keyboard.type('7,700'); await page.keyboard.press('Enter');
  await typeCounts(page, [10, 0, 5]);
  await page.waitForFunction(() => /Tallied\. Cash in hand ₹7,700 \(with ₹2,200 of damaged notes\) matches Tally/.test(document.body.textContent));
  await shot(page, 'a3-tally');
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // A again: 2 × 500 exchanged for good notes -> the drawer gets them, the balance stays 7,700
  await page.keyboard.press('a'); await page.waitForSelector('text=Damaged notes kept aside');
  await page.fill('input[aria-label="₹500 note"]', '2');
  await page.click('button.primary'); await page.waitForSelector('.overlay h2');
  assert.match(await page.textContent('.overlay h2'), /Where did ₹1,000 of damaged notes go\?/);
  await shot(page, 'a4-where');
  await page.keyboard.press('e');
  await page.waitForFunction(() => /Save the damaged notes\?/.test((document.querySelector('.overlay h2') || {}).textContent || ''));
  assert.match(await page.textContent('.overlay'), /Into the drawer as good notes[\s\S]*₹1,000[\s\S]*Cash balance after₹7,700/);
  await page.keyboard.press('y');
  await toast(page, 'Damaged notes kept aside: ₹1,200');
  await page.waitForSelector('.menu');
  assert.match(await page.textContent('.drawer .head b'), /6,500/);
  assert.match(await page.textContent('.stat.lead b'), /7,700/);
  await shot(page, 'a5-home-after-exchange');

  // Entries shows the damaged notes entries
  await page.keyboard.press('e'); await page.waitForSelector('table.entries');
  assert.equal((await page.$$('text=Damaged notes')).length >= 2, true);
  await shot(page, 'a6-entries');
  console.log('PASS: damaged notes added to the cash balance, Tally check matches, exchange puts them in the drawer. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
