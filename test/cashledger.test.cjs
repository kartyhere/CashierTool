'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers.cjs');

test('cash book entry by entry: opening, each receipt and payment with the balance after it, start count, closing', async () => {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  a.ledger.saveOpening({ pieces: { N500: 10, N100: 20 } });                         // 7,000
  const t = a.ledger.lists().expenseTypes[0].id;
  const ravi = a.ledger.savePerson({ name: 'Ravi' }).id;
  a.ledger.saveVoucher({ personId: ravi, amount: 500, give: { N500: 1 }, lines: [{ expenseTypeId: t, amount: 500 }] });
  a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 3 } });
  const day1 = a.ledger.today();
  let r = a.ledger.runReport({ report: 'cashledger', from: day1, to: day1 });
  const rows = r.sections[0].rows;
  assert.deepEqual(rows.map((x) => x.type), ['Opening count', 'Voucher', 'Cash in', 'Closing balance']);
  assert.deepEqual(rows.map((x) => x.balance), [7000, 6500, 6800, 6800]);
  assert.equal(rows[1].no, 'CD/26-27/0001'); assert.equal(rows[1].particulars, 'Ravi'); assert.equal(rows[1].payment, 500);
  assert.equal(r.sections[0].totals.receipt, 300); assert.equal(r.sections[0].totals.payment, 500);
  // next day: start count finds 200 less (outside Cash Desk), then a payment
  a.advance(24 * 3600 * 1000);
  a.ledger.stintStart({ counted: { N500: 9, N100: 21 } });                          // 6,600
  a.ledger.saveVoucher({ personId: ravi, amount: 100, give: { N100: 1 }, lines: [{ expenseTypeId: t, amount: 100 }] });
  const day2 = a.ledger.today();
  r = a.ledger.runReport({ report: 'cashledger', from: day1, to: day2 });
  const d2 = r.sections[1].rows;
  assert.deepEqual(d2.map((x) => x.type), ['Opening balance', 'Count adjustment', 'Start count (full day)', 'Voucher', 'Closing balance']);
  assert.deepEqual(d2.map((x) => x.balance), [6800, 6600, 6600, 6500, 6500]);
  assert.match(d2[1].particulars, /outside Cash Desk/);
  assert.match(d2[2].particulars, /6,600/);
  assert.match(r.sections[0].rows[3].particulars, /^Day closed/);
  const sum = r.sections[2];
  assert.equal(sum.heading, 'Period summary'); assert.equal(sum.rows[1].closing, 6500);
  // the closing here always equals the day figures
  assert.equal(a.ledger.dashboard().figures.closing, 6500);
});
