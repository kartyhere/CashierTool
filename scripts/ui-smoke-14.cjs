'use strict';
// Start count through the real app: next morning a full-day count (the count is the opening, the difference is "outside Cash
// Desk"), not asked again after reopening, the Tally check as the optional second step; next afternoon a half-day count from
// the cash the cashier left (the day nobody closed is closed as the books stand), then hand back from Day close.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-14.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots14');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = (page, re) => page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re);
const at = (days, hour) => { const t = new Date(); t.setDate(t.getDate() + days); t.setHours(hour, 0, 0, 0); return t.getTime() - Date.now(); };

async function launch(userData, offset) {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', CASHDESK_CLOCK_OFFSET_MS: String(offset) } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  return { app, page };
}
async function signIn(page) { await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.keyboard.press('Enter'); }
async function count(page, pieces) {
  for (const [d, n] of Object.entries(pieces)) await page.fill(`.overlay input[data-denom="${d}"]`, String(n));
  await page.focus('.overlay input[data-denom="C1"]'); await page.keyboard.press('Enter');
}

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud14-'));
  // day 0, 10:00: first use. The opening count is the start: no start-count pop-up.
  let { app, page } = await launch(userData, at(0, 10));
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  await page.evaluate(async () => {
    await window.cashdesk.opening.save({ N500: 10, N200: 10, N100: 20 });
    const ravi = (await window.cashdesk.people.save({ name: 'Ravi', department: 'Sales' })).id;
    const t = (await window.cashdesk.lists.get()).expenseTypes[0].id;
    await window.cashdesk.voucher.save({ personId: ravi, amount: 500, give: { N500: 1 }, lines: [{ expenseTypeId: t, amount: 500 }] });
  });
  await page.waitForTimeout(1200);
  assert.equal(await page.isVisible('text=count the cash'), false);
  await app.close();

  // day 1, 10:00: before 12:00, a full day. The cashier paid 1,000 outside the app: books 8,500, counted 7,500.
  ({ app, page } = await launch(userData, at(1, 10)));
  await signIn(page);
  await page.waitForSelector('text=Full day: count the cash');
  assert.match(await page.textContent('.overlay'), /this count is today's opening/);
  await page.fill('.overlay input[data-denom="N500"]', '9'); await page.fill('.overlay input[data-denom="N200"]', '10'); await page.fill('.overlay input[data-denom="N100"]', '10');
  await shot(page, 's1-full-day-count');
  await page.focus('.overlay input[data-denom="C1"]'); await page.keyboard.press('Enter');
  await toast(page, 'Counted ₹7,500. ₹1,000 less than the books: recorded as outside Cash Desk');
  // the Tally pop-up is off by default: nothing else comes up
  await page.waitForTimeout(1500);
  assert.equal(await page.isVisible('text=Morning check'), false);
  await page.waitForFunction(() => /Outside Cash Desk \(start count\)−₹1,000/.test(document.querySelector('.screen').textContent));
  assert.match(await page.textContent('.screen'), /Opening₹8,500Outside Cash Desk \(start count\)−₹1,000.*Closing₹7,500/);
  await shot(page, 's2-gateway-outside');
  await app.close();
  // reopened the same day: not asked again
  ({ app, page } = await launch(userData, at(1, 11)));
  await signIn(page); await page.waitForSelector('.menu'); await page.waitForTimeout(1500);
  assert.equal(await page.isVisible('text=count the cash'), false, 'not asked again in the same stint');
  await app.close();

  // day 2, 14:00: after 12:00, a half day. Day 1 was never closed: it is closed as the books stand.
  ({ app, page } = await launch(userData, at(2, 14)));
  await signIn(page);
  await page.waitForSelector('text=Half day: count the cash the cashier left');
  assert.match(await page.textContent('.overlay'), /Not closed: .*closed as the books stand/);
  await shot(page, 's3-half-day-count');
  await count(page, { N500: 9, N200: 10, N100: 5 });                    // the cashier spent 500 outside: 7,000
  await toast(page, '₹500 less than the books');
  await page.waitForSelector('text=Morning check').then(() => page.keyboard.press('Escape')).catch(() => {});
  // my work: one cash in of 1,000, then hand back from Day close
  await page.evaluate(() => window.cashdesk.cashIn.save({ source: 'customer', pieces: { N500: 2 } }));
  await page.keyboard.press('c'); await page.waitForSelector('text=Hand back (Alt+H)');
  const panel = await page.textContent('.stint');
  assert.match(panel, /half day/); assert.match(panel, /Start count₹7,000/); assert.match(panel, /Receipts₹1,000/); assert.match(panel, /Should be in the drawer₹8,000/);
  await page.keyboard.press('Alt+e');                                    // counts as the books say
  await shot(page, 's4-hand-back');
  await page.keyboard.press('Alt+h');
  await page.waitForSelector('text=Hand back to the cashier?'); await page.keyboard.press('y');
  await toast(page, 'Handed back: ₹8,000, matches your work');
  console.log('PASS: start count in the real app. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
