'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers.cjs');

const HOUR = 3600 * 1000;
// helpers start the clock at 17 Nov 2026, 10:00 local
async function ready() {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  a.ledger.saveOpening({ pieces: { N500: 10, N200: 10, N100: 20 } });          // 9,000
  a.person = (name) => a.ledger.savePerson({ name }).id;
  a.expense = a.ledger.lists().expenseTypes[0].id;
  return a;
}

test('no start count on the first day: the opening count is the start', async () => {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  assert.equal(a.ledger.stintStatus().due, false, 'nothing to count before the opening count');
});

test('morning: full day; the count becomes the opening, the difference is outside Cash Desk, not my shortage', async () => {
  const a = await ready();
  a.ledger.closeDay({ day: '2026-11-17', counted: a.repo.piecesAsOf('2026-11-17'), confirmDifferences: true });
  a.advance(24 * HOUR);                                              // 18 Nov 10:00: before 12:00
  const st = a.ledger.stintStatus();
  assert.equal(st.due, true); assert.equal(st.kind, 'full');
  // the cashier paid out 1,000 outside the app yesterday evening: 9,000 in the books, 8,000 counted
  const r = a.ledger.stintStart({ counted: { N500: 10, N200: 10, N100: 10 } });
  assert.equal(r.kind, 'full'); assert.equal(r.expectedTotal, 9000); assert.equal(r.countedTotal, 8000); assert.equal(r.outside, -1000);
  const f = a.ledger.dashboard().figures;
  assert.equal(f.outside, -1000); assert.equal(f.closing, 8000);
  assert.equal(a.ledger.dashboard().drawer.total, 8000);
  assert.equal(a.ledger.stintStatus().due, false, 'not asked again after reopening the app');
  assert.throws(() => a.ledger.stintStart({ counted: { N500: 16 } }), /already counted/);
  // my own work from the count reconciles: pay 300, count 7,700 at day close, no difference
  a.ledger.saveVoucher({ personId: a.person('Ravi'), amount: 300, give: { N100: 3 }, lines: [{ expenseTypeId: a.expense, amount: 300 }] });
  const c = a.ledger.closeDay({ day: '2026-11-18', counted: { N500: 10, N200: 10, N100: 7 } });
  assert.equal(c.adjustment, 0);
  assert.equal(a.ledger.stintStatus().due, false, 'day closed: nothing to ask');
  assert.equal(a.store.all("SELECT * FROM audit_log WHERE action = 'start_count'").length, 1);
});

test('afternoon: half day from the cash the cashier left; hand back reconciles only my work', async () => {
  const a = await ready();
  assert.equal(a.ledger.stintStatus().due, false, 'the opening count entered today is today\'s count');
  a.advance(27 * HOUR);                                              // 18 Nov 13:00: after 12:00
  const st = a.ledger.stintStatus();
  assert.equal(st.due, true); assert.equal(st.kind, 'half'); assert.deepEqual(st.willClose, ['2026-11-17']);
  // the cashier took in 2,000 outside the app this morning: 11,000 left in the drawer
  const r = a.ledger.stintStart({ counted: { N500: 14, N200: 10, N100: 20 } });
  assert.equal(r.kind, 'half'); assert.equal(r.outside, 2000);
  assert.deepEqual(r.closedDays, ['2026-11-17'], 'the day nobody counted at the end is closed as the books stand');
  const ravi = a.person('Ravi');
  a.ledger.saveVoucher({ personId: ravi, amount: 500, give: { N500: 1 }, lines: [{ expenseTypeId: a.expense, amount: 500 }] });
  a.ledger.saveCashIn({ source: 'customer', pieces: { N200: 1 } });
  const now = a.ledger.stintStatus().stint;
  assert.equal(now.startTotal, 11000); assert.equal(now.payments, 500); assert.equal(now.receipts, 200); assert.equal(now.expected, 10700);
  assert.throws(() => a.ledger.stintEnd({ counted: { N500: 13, N200: 11, N100: 19 } }), (e) => e.code === 'CONFIRM_DIFF');
  const h = a.ledger.stintEnd({ counted: { N500: 13, N200: 11, N100: 20 } });
  assert.equal(h.difference, 0); assert.equal(h.expected, 10700);
  assert.equal(a.ledger.stintStatus().due, true, 'after a hand back, the next stint asks again');
});

test('the cut-off time is a setting', async () => {
  const a = await ready();
  a.ledger.settingsSave({ values: { start_cutoff_time: '09:30' } });
  a.advance(24 * 3600 * 1000);                                       // 18 Nov 10:00
  assert.equal(a.ledger.stintStatus().kind, 'half');                 // 10:00 is after 09:30
});

test('an auditor is never asked and cannot count', async () => {
  const a = await ready();
  a.ledger.userSave({ username: 'audit', password: '5555', role: 'auditor' });
  a.auth.signOut(); a.advance(24 * HOUR); a.auth.signIn({ username: 'audit', password: '5555' });
  assert.equal(a.ledger.stintStatus().due, false);
  assert.throws(() => a.ledger.stintStart({ counted: { N500: 1 } }), (e) => e.code === 'READ_ONLY');
});
