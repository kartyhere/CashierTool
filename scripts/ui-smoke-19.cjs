'use strict';
// 0.25.0: the start-up check (cash count, then every person's balance by keyboard), L on the menu, and the cash book
// printed in landscape and portrait (a test run writes the printed pages to PDF instead of opening the print box).
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-19.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots19');
fs.mkdirSync(out, { recursive: true });
const printDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-print19-'));
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);

async function launch(userData) {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', CASHDESK_PRINT_DIR: printDir, LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 900 }).catch(() => {});
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  return { app, page };
}

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud19-'));
  // First run: set up, an opening of 1,00,000 and three people with balances.
  let { app, page } = await launch(userData);
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => {
    await window.cashdesk.opening.save({ N500: 160, N100: 200 });
    await window.cashdesk.people.save({ name: 'Anil', department: 'Sales', openingBalance: 120 });
    await window.cashdesk.people.save({ name: 'Bhavna', department: 'Accounts', openingBalance: -60 });
    await window.cashdesk.people.save({ name: 'Chitra', department: '', openingBalance: 0 });
  });
  await page.keyboard.press('e'); await page.keyboard.press('Escape'); await page.waitForSelector('.menu');
  assert.equal(await page.$('.overlay'), null, 'no start-up question in the run that made the opening count');
  assert.equal(await page.$$eval('.menu button', (b) => b.length), 14);
  await app.close();

  // Opened again: the question comes first.
  ({ app, page } = await launch(userData));
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=Update balances before you start?');
  assert.match(await page.textContent('.overlay'), /₹1,00,000 in cash/);
  await shot(page, 'p1-startup-question');
  await page.keyboard.press('y');

  // Step 1: the cash count. 150 × 500 + 100 × 100 = 85,000
  await page.waitForSelector('text=Count the cash in hand now');
  assert.match(await page.textContent('.topbar'), /step 1 of 2/);
  await page.keyboard.type('150'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.keyboard.type('100');
  for (let i = 0; i < 9; i++) await page.keyboard.press('Enter');
  await page.waitForSelector('text=Update the cash balance?'); await page.keyboard.press('y');
  await toast(page, 'Cash balance is now ₹85,000');

  // Step 2: every person, one box each. Anil 250, Bhavna unchanged (empty), Chitra -40 (owes you).
  await page.waitForSelector('table.balances');
  assert.match(await page.textContent('.topbar'), /step 2 of 2/);
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /Anil/);
  await page.keyboard.type('250'); await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('-40');
  assert.match(await page.textContent('.balances .lede'), /2 balances to update/);
  await shot(page, 'p2-people-balances');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /Anil/, '↑ moves up the list');
  await page.keyboard.press('Control+s');
  await page.waitForSelector('text=Update 2 balances?');
  assert.match(await page.textContent('.overlay'), /Chitra/);
  await shot(page, 'p3-people-confirm');
  await page.keyboard.press('y');
  await toast(page, '2 balances updated');
  await page.waitForSelector('.menu');
  const people = await page.evaluate(async () => (await window.cashdesk.people.search('', 50, true)).people.map((p) => [p.name, p.balance]));
  assert.deepEqual(Object.fromEntries(people), { Anil: 250, Bhavna: -60, Chitra: -40 });
  assert.match(await page.textContent('.drawer .head b'), /85,000/);

  // L on the menu opens the same list; find narrows it; Esc with nothing typed goes straight back.
  await page.keyboard.press('l'); await page.waitForSelector('table.balances');
  assert.doesNotMatch(await page.textContent('.topbar'), /step/);
  await page.keyboard.press('/'); await page.keyboard.type('bhavna');
  const left = await page.$$eval('table.balances tbody tr', (r) => r.filter((x) => !x.hidden).map((x) => x.children[1].textContent));
  assert.ok(left.includes('Bhavna') && !left.includes('Anil'), left.join(', '));
  await page.keyboard.press('Enter');
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /New balance for/);
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // Cash book: Ctrl+P, pick the layout, the printed pages carry the dates, the time and who printed them.
  await page.keyboard.press('b'); await page.waitForSelector('text=Cash book ·');
  await page.keyboard.press('Control+p');
  await page.waitForSelector('text=Print the cash book');
  await shot(page, 'p4-print-choice');
  await page.keyboard.press('l');
  await toast(page, 'Sent to the printer');
  await page.keyboard.press('Control+p'); await page.waitForSelector('text=Print the cash book');
  await page.keyboard.press('p');
  await page.waitForFunction(() => !document.querySelector('.overlay'));
  for (let i = 0; i < 100 && !fs.readdirSync(printDir).some((f) => /portrait\.pdf$/.test(f)); i++) await page.waitForTimeout(100);
  const files = fs.readdirSync(printDir).sort();
  assert.ok(files.some((f) => /landscape\.pdf$/.test(f)) && files.some((f) => /portrait\.pdf$/.test(f)), files.join(', '));
  const html = fs.readFileSync(path.join(printDir, files.find((f) => /landscape\.html$/.test(f))), 'utf8');
  assert.match(html, /Printed <b>\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}<\/b>/);
  assert.match(html, /by <b>karthik<\/b>/);
  assert.match(html, /Cash balance update/);
  assert.match(html, /Balance corrected|Chitra/);
  for (const f of files) fs.copyFileSync(path.join(printDir, f), path.join(out, f));

  // Signed out and in again the same day: not asked twice.
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Sign out?'); await page.keyboard.press('y');
  await page.waitForSelector('#u');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu'); await page.waitForTimeout(400);
  assert.equal(await page.$('.overlay'), null, 'asked once a day');
  await app.close();
  console.log(`Start-up check, people balances and print smoke OK. Screenshots and printed PDFs in ${out}`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
