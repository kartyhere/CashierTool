'use strict';
// Audit through the real app: serial numbers, cancel instead of delete, the cancelled list and full details, versions compared,
// the audit log, month close, and an auditor who sees everything and can change nothing.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-13.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots13');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const toast = async (page, re) => { await page.waitForFunction((s) => !document.getElementById('toast').hidden && new RegExp(s).test(document.getElementById('toast').textContent), re); };
const api = (page, fn, arg) => page.evaluate(fn, arg);

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud13-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1' } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  assert.match(await page.textContent('.menu'), /Audit/);
  // data through the same calls the screens use
  const ids = await api(page, async () => {
    const c = window.cashdesk;
    await c.opening.save({ N500: 10, N200: 10, N100: 20, N50: 20, N20: 20, N10: 20 });
    const lists = await c.lists.get();
    const ravi = (await c.people.save({ name: 'Ravi Kumar', department: 'Sales' })).id;
    const sita = (await c.people.save({ name: 'Sita', department: 'Service' })).id;
    const t = lists.expenseTypes;
    const v1 = await c.voucher.save({ personId: ravi, amount: 300, give: { N100: 3 }, lines: [{ expenseTypeId: t[0].id, amount: 300 }] });
    const v2 = await c.voucher.save({ personId: sita, amount: 450, give: { N200: 2, N50: 1 }, lines: [{ expenseTypeId: t[1].id, amount: 450 }], remark: 'Courier' });
    await c.entries.editVoucher({ id: v1.id, lines: [{ expenseTypeId: t[0].id, amount: 200 }, { expenseTypeId: t[2].id, amount: 100, note: 'tea' }], remark: 'split corrected' });
    return { v1: v1.id, v2: v2.id, s1: v1.serial, s2: v2.serial, t };
  });
  assert.match(ids.s1, /^CD\/\d\d-\d\d\/0001$/); assert.match(ids.s2, /0002$/);

  // Entries: Delete cancels (confirm, then a reason)
  await page.keyboard.press('e'); await page.waitForSelector('text=Entries ·');
  assert.match(await page.textContent('.page'), new RegExp(ids.s2.replace(/\//g, '\\/')));
  await page.focus(`tr[data-id="${ids.v2}"]`); await page.keyboard.press('Delete');
  await page.waitForSelector('text=Cancel this entry?'); await page.keyboard.press('y');
  await page.waitForSelector('text=Why is it cancelled?'); await page.keyboard.type('Paid twice, courier bill was already settled'); await page.keyboard.press('Enter');
  await toast(page, 'Cancelled');
  await page.waitForSelector('text=cancellation');
  assert.match(await page.textContent('.page'), /cancelled/i);
  await shot(page, 'a1-entries-cancelled');
  // H on the edited voucher: original against version 2
  await page.focus(`tr[data-id="${ids.v1}"]`); await page.keyboard.press('h');
  await page.waitForSelector('text=original against version 2');
  const cmp = await page.textContent('.page');
  assert.match(cmp, /split corrected/); assert.match(cmp, /CHANGED/);
  await shot(page, 'a2-versions');
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Entries ·');
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // Audit → Cancelled → Enter shows everything
  await page.keyboard.press('a'); await page.waitForSelector('text=Cancelled entries');
  await page.keyboard.press('c'); await page.waitForSelector('text=Audit · Cancelled entries · 1');
  const list = await page.textContent('.page');
  assert.match(list, /Sita/); assert.match(list, /450/);
  await shot(page, 'a3-cancelled-list');
  await page.keyboard.press('Enter'); await page.waitForSelector('text=Entry in full');
  const det = await page.textContent('.page');
  assert.match(det, /CANCELLED/); assert.match(det, /Paid twice, courier bill was already settled/); assert.match(det, /Courier/); assert.match(det, /Voucher date/);
  await shot(page, 'a4-cancelled-detail');
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Audit · Cancelled entries');
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Voucher number gaps');
  // audit log with the chain check
  await page.keyboard.press('l'); await page.waitForSelector('text=Chain check passed');
  assert.match(await page.textContent('.page'), /Entry cancelled/);
  assert.match(await page.textContent('table.auditlog'), /Remark: .*→ split corrected/, 'what changed shows in the list');
  await shot(page, 'a5-audit-log');
  // Enter on a line: every field before and after, on its own page; Esc back to the same line
  const lineId = await page.evaluate(() => { const r = [...document.querySelectorAll('table.auditlog tbody tr')].find((t) => /Voucher edited/.test(t.textContent)); r.focus(); return r.dataset.id; });
  await page.keyboard.press('Enter'); await page.waitForSelector('text=Audit log · line');
  assert.match(await page.textContent('.page'), /CHANGED/); assert.match(await page.textContent('.page'), /split corrected/);
  await shot(page, 'a5b-audit-line');
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Chain check passed');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), lineId);
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Voucher number gaps');
  await page.keyboard.press('m'); await page.waitForSelector('text=Audit · Month close');
  assert.match(await page.textContent('.page'), /NEVER reopens/);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // Settings → Voucher numbers
  await page.keyboard.press('s'); await page.waitForSelector('text=Settings ·');
  await page.keyboard.press('Alt+6'); await page.waitForSelector('text=Next payment voucher will be');
  assert.match(await page.textContent('.page'), /Next cash receipt will be/);
  assert.match(await page.textContent('.page'), /RC\/\d\d-\d\d\/0001/);
  assert.match(await page.textContent('.page'), /0003/);
  await shot(page, 'a6-serial-settings');
  await page.keyboard.press('Escape'); await page.waitForSelector('.menu');

  // an auditor: sees the read-only menu, cannot cancel
  await api(page, () => window.cashdesk.users.save({ username: 'auditor1', password: '5555', role: 'auditor' }));
  await page.keyboard.press('Escape'); await page.waitForSelector('text=Sign out?').catch(() => {});
  await page.keyboard.press('y').catch(() => {});
  await page.waitForSelector('#u');
  await page.fill('#u', 'auditor1'); await page.fill('#p', '5555'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');
  const menu = await page.textContent('.menu');
  assert.doesNotMatch(menu, /Voucher|Cash in|Bank deposit/); assert.match(menu, /Audit/); assert.match(menu, /Entries/);
  assert.match(await page.textContent('.screen'), /auditor, view only/);
  await shot(page, 'a7-auditor-gateway');
  const refused = await api(page, (id) => window.cashdesk.entries.cancel(id, 'auditor tries').then(() => 'done', (e) => e.message), ids.v1);
  assert.match(refused, /auditor can view everything but cannot change anything/);
  await page.keyboard.press('a'); await page.waitForSelector('text=Cancelled entries');
  await page.keyboard.press('c'); await page.waitForSelector('text=Audit · Cancelled entries · 1');
  await page.keyboard.press('Enter'); await page.waitForSelector('text=Entry in full');
  console.log('PASS: audit features in the real app. Screenshots in ' + out);
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
