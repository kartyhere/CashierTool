'use strict';
// Number register (N) and the numbering settings for every series: payment vouchers, cash receipts, contra per bank.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-16.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots16');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud16-'));
  const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ex16-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1', CASHDESK_EXPORT_DIR: exportDir } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => {
    const c = window.cashdesk;
    await c.opening.save({ N500: 20, N200: 10, N100: 20 });
    const l = await c.lists.get(); const t = l.expenseTypes;
    const ravi = (await c.people.save({ name: 'Ravi Kumar', department: 'Sales' })).id;
    const sita = (await c.people.save({ name: 'Sita', department: 'Service' })).id;
    await c.voucher.save({ personId: ravi, amount: 500, give: { N500: 1 }, lines: [{ expenseTypeId: t[0].id, amount: 500 }], remark: 'Fuel' });
    await c.voucher.save({ personId: sita, amount: 1200, give: { N500: 2, N200: 1 }, lines: [{ expenseTypeId: t[1].id, amount: 1200 }] });
    await c.cashIn.save({ source: 'customer', pieces: { N200: 3 }, reference: 'Job card 4471' });
    await c.deposit.save({ bankAccountId: l.banks[0].id, pieces: { N500: 10 }, reference: 'Slip 991' });
  });
  await page.keyboard.press('n'); await page.waitForSelector('text=Number register ·');
  let txt = await page.textContent('.page');
  assert.match(txt, /Payment vouchers/); assert.match(txt, /Cash receipts/); assert.match(txt, /Contra · /);
  assert.match(txt, /CD\/\d\d-\d\d\/0002/); assert.match(txt, /RC\/\d\d-\d\d\/0001/); assert.match(txt, /CT\d+\/\d\d-\d\d\/0001/); assert.match(txt, /Cash deposited into/);
  await shot(page, 'n1-register');
  // sort by amount: Enter on the heading, again to reverse
  await page.focus('th[data-sort="amount"]'); await page.keyboard.press('Enter');
  await page.waitForSelector('th.sorted[data-sort="amount"]');
  let amounts = await page.$$eval('table.register tbody tr:not(.total) td:nth-child(8)', (n) => n.map((x) => Number(x.textContent.replace(/,/g, ''))));
  assert.deepEqual(amounts, [...amounts].sort((a, b) => a - b));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('th.sorted[data-sort="amount"]')?.dataset.arrow === '▼');
  amounts = await page.$$eval('table.register tbody tr:not(.total) td:nth-child(8)', (n) => n.map((x) => Number(x.textContent.replace(/,/g, ''))));
  assert.equal(amounts[0], 5000);
  // filter: series = payment vouchers, search "sita"
  await page.selectOption('select[aria-label="Series"]', 'voucher');
  await page.waitForFunction(() => document.querySelectorAll('table.register tbody tr:not(.total)').length === 2);
  await page.fill('input[aria-label="Search"]', 'sita'); await page.focus('input[aria-label="Search"]'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('table.register tbody tr:not(.total)').length === 1);
  assert.match(await page.textContent('table.register'), /Sita/);
  await shot(page, 'n2-register-filtered');
  await page.keyboard.press('Alt+x');
  for (let i = 0; i < 50 && fs.readdirSync(exportDir).length < 1; i++) await page.waitForTimeout(200);
  assert.match(fs.readdirSync(exportDir)[0], /NumberRegister.*\.xlsx$/);
  // Enter on a row: the entry in full
  await page.focus('table.register tbody tr[data-id]'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=Entry ·'); await page.keyboard.press('Escape'); await page.waitForSelector('text=Number register ·');
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');
  // Settings → Numbering: a panel per series, contra per bank
  await page.keyboard.press('s'); await page.waitForSelector('text=Settings ·'); await page.keyboard.press('Alt+6');
  await page.waitForSelector('text=Next contra entry will be');
  assert.ok((await page.locator('.series-grid > .panel').count()) >= 4);
  await shot(page, 'n3-numbering');
  console.log('PASS: number register. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
