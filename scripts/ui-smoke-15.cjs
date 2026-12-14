'use strict';
// Cash book on the menu (B): one day and several days, every entry with the balance after it; PDF and Excel export.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-15.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots15');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud15-'));
  const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ex15-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1', CASHDESK_EXPORT_DIR: exportDir } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => {
    const c = window.cashdesk;
    await c.opening.save({ N500: 10, N200: 10, N100: 20 });
    const t = (await c.lists.get()).expenseTypes;
    const ravi = (await c.people.save({ name: 'Ravi Kumar', department: 'Sales' })).id;
    const sita = (await c.people.save({ name: 'Sita', department: 'Service' })).id;
    await c.voucher.save({ personId: ravi, amount: 500, give: { N500: 1 }, lines: [{ expenseTypeId: t[0].id, amount: 500 }], remark: 'Fuel' });
    await c.cashIn.save({ source: 'customer', pieces: { N200: 3 }, reference: 'Job card 4471' });
    await c.voucher.save({ personId: sita, amount: 300, give: { N100: 3 }, lines: [{ expenseTypeId: t[1].id, amount: 300 }] });
  });
  await page.keyboard.press('b'); await page.waitForSelector('text=Cash book ·');
  const txt = await page.textContent('.reportview');
  assert.match(txt, /Opening count/); assert.match(txt, /Ravi Kumar/); assert.match(txt, /Job card 4471/); assert.match(txt, /Closing balance/);
  const bal = await page.$$eval('.reportview tbody tr', (rows) => rows.map((r) => r.lastElementChild.textContent.trim()));
  assert.deepEqual(bal.slice(0, 5), ['9,000', '8,500', '9,100', '8,800', '8,800']);
  await shot(page, 'k1-cash-book-day');
  await page.keyboard.press('Alt+p'); await toast(page, 'Saved');
  await page.keyboard.press('Alt+x');
  for (let i = 0; i < 50 && fs.readdirSync(exportDir).length < 2; i++) await page.waitForTimeout(200);
  const files = fs.readdirSync(exportDir).sort();
  assert.equal(files.length, 2); assert.ok(files.some((f) => f.endsWith('.pdf'))); assert.ok(files.some((f) => f.endsWith('.xlsx')));
  assert.match(files[0], /CashBookDetailed/);
  console.log('PASS: cash book. Screenshots in ' + out + '; files ' + files.join(', '));
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
