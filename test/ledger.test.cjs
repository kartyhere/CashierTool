'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers.cjs');
const { figures } = require('../src/core/dayfigures');

async function signedIn() {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  return a;
}
const rejects = (fn, code) => assert.throws(fn, (e) => e.code === code);

test('starter lists are seeded', async () => {
  const a = await signedIn();
  const l = a.ledger.lists();
  assert.equal(l.expenseTypes.length, 7);
  assert.deepEqual(l.banks.map((b) => b.name), ['Bank 1', 'Bank 2']);
});

test('opening count: totals match the drawer; only once', async () => {
  const a = await signedIn();
  assert.equal(a.ledger.dashboard().hasOpening, false);
  const r = a.ledger.saveOpening({ pieces: { N500: 10, N100: 20, C1: 7, N200: 0 } });
  assert.equal(r.amount, 5000 + 2000 + 7);
  const d = a.ledger.dashboard();
  assert.equal(d.drawer.total, 7007);
  assert.equal(d.hasOpening, true);
  assert.equal(d.figures.opening, 7007);
  assert.equal(d.figures.closing, 7007);
  assert.equal(d.drawer.rows.find((x) => x.id === 'N500').qty, 10);
  rejects(() => a.ledger.saveOpening({ pieces: { N500: 1 } }), 'OPENING_DONE');
});

test('update cash balance: the count in hand becomes the cash balance at any time, as one entry today', async () => {
  const a = await signedIn();
  // with no opening count yet, the first drawer count is the opening count
  const first = a.ledger.saveDrawerCount({ pieces: { N500: 10, N100: 5 } });
  assert.equal(first.opening, true);
  assert.equal(a.ledger.dashboard().hasOpening, true);
  assert.equal(a.ledger.dashboard().drawer.total, 5500);
  // a later count: two ₹500 fewer, three ₹10 coins more
  const r = a.ledger.saveDrawerCount({ pieces: { N500: 8, N100: 5, C10: 3 } });
  assert.equal(r.opening, false);
  assert.equal(r.amount, 4530);
  assert.equal(r.difference, -970);
  const d = a.ledger.dashboard();
  assert.equal(d.drawer.total, 4530);
  assert.equal(d.drawer.rows.find((x) => x.id === 'N500').qty, 8);
  assert.equal(d.drawer.rows.find((x) => x.id === 'C10').qty, 3);
  assert.equal(d.figures.counted, -970);
  assert.equal(d.figures.closing, 4530);
  const list = a.ledger.entries().entries;
  const e = list.find((x) => x.type === 'count_adjust');
  assert.equal(e.flag, 'drawer_count');
  assert.deepEqual(e.pieces, { N500: -2, C10: 3 });
  assert.match(e.remark, /Cash balance updated to ₹4,530 \(was ₹5,500\)/);
  // the same count again changes nothing
  rejects(() => a.ledger.saveDrawerCount({ pieces: { N500: 8, N100: 5, C10: 3 } }), 'COUNT_SAME');
  // an empty drawer can be counted too
  a.ledger.saveDrawerCount({ pieces: {} });
  assert.equal(a.ledger.dashboard().drawer.total, 0);
  // the cash book shows each count as a Drawer count row
  const day = a.ledger.today();
  const rows = a.ledger.runReport({ report: 'cashledger', from: day, to: day }).sections[0].rows;
  assert.equal(rows.filter((x) => x.type === 'Cash balance update').length, 2);
  assert.equal(rows[rows.length - 1].balance, 0);
  // deleting a count takes its difference back out: only the later (empty) count's difference stays
  a.ledger.deleteEntry({ id: e.id });
  assert.equal(a.ledger.dashboard().drawer.total, 970);
});

test('damaged notes kept aside: added to the cash balance, never in the drawer, carried over until changed', async () => {
  const a = await signedIn();
  a.ledger.saveDrawerCount({ pieces: { N500: 10, N100: 5 } });           // opening 5,500 of good notes
  // 4 x 500 and 2 x 100 kept aside: the amount typed must match the notes
  rejects(() => a.ledger.saveDamaged({ pieces: { N500: 4, N100: 2 }, amount: 2100 }), 'AMOUNT_MISMATCH');
  const r = a.ledger.saveDamaged({ pieces: { N500: 4, N100: 2 }, amount: 2200 });
  assert.equal(r.added, 2200);
  assert.equal(r.cashDelta, 2200);
  let d = a.ledger.dashboard();
  assert.equal(d.drawer.total, 5500);                                    // the drawer is untouched
  assert.equal(d.damaged.total, 2200);
  assert.equal(d.cashBalance, 7700);
  assert.equal(d.figures.damaged, 2200);
  assert.equal(d.figures.closing, 7700);                                 // the closing balance (what Tally shows) includes them
  // a payout or deposit never uses them: the stock is the drawer alone
  assert.equal(a.ledger._stock().N500, 10);
  // the same count again changes nothing
  rejects(() => a.ledger.saveDamaged({ pieces: { N500: 4, N100: 2 } }), 'COUNT_SAME');
  // updating the cash balance counts only the drawer; the damaged notes stay
  a.ledger.saveDrawerCount({ pieces: { N500: 9, N100: 5 } });
  d = a.ledger.dashboard();
  assert.equal(d.drawer.total, 5000);
  assert.equal(d.cashBalance, 7200);
  assert.equal(d.figures.closing, 7200);
  // fewer kept aside needs a way: exchanged for good notes keeps the balance and puts the notes in the drawer
  rejects(() => a.ledger.saveDamaged({ pieces: { N500: 2, N100: 2 } }), 'WAY_NEEDED');
  const x = a.ledger.saveDamaged({ pieces: { N500: 2, N100: 2 }, way: 'exchanged' });
  assert.equal(x.cashDelta, 0);
  d = a.ledger.dashboard();
  assert.equal(d.drawer.rows.find((r2) => r2.id === 'N500').qty, 11);
  assert.equal(d.damaged.total, 1200);
  assert.equal(d.cashBalance, 7200);
  // gone from cash needs a remark and lowers the balance
  assert.throws(() => a.ledger.saveDamaged({ pieces: { N100: 2 }, way: 'gone' }), /remark/);
  const g = a.ledger.saveDamaged({ pieces: { N100: 2 }, way: 'gone', remark: 'deposited at Bank 1' });
  assert.equal(g.cashDelta, -1000);
  d = a.ledger.dashboard();
  assert.equal(d.damaged.total, 200);
  assert.equal(d.cashBalance, 6200);
  assert.equal(d.drawer.total, 6000);
  // the entries list and the cash book name them
  const list = a.ledger.entries().entries.filter((e) => e.flag === 'damaged');
  assert.equal(list.length, 3);
  assert.deepEqual(list[0].damagedPieces, { N500: 4, N100: 2 });
  assert.deepEqual(list[1].pieces, { N500: 2 });
  assert.equal(list[1].amount, 1000);
  assert.match(list[2].remark, /₹1,000 gone from cash.*deposited at Bank 1/);
  const day = a.ledger.today();
  const rows = a.ledger.runReport({ report: 'cashledger', from: day, to: day }).sections[0].rows;
  assert.equal(rows.filter((x2) => x2.type === 'Damaged notes').length, 3);
  assert.equal(rows[rows.length - 1].balance, 6200);
  const denom = a.ledger.runReport({ report: 'denomination', from: day, to: day }).sections;
  const kept = denom.find((s2) => /Damaged notes kept aside/.test(s2.heading));
  assert.deepEqual(kept.rows, [{ denom: '₹100 note', count: 2, amount: 200 }]);
  // deleting the first entry would leave fewer than none kept aside: refused until the later ones go
  rejects(() => a.ledger.deleteEntry({ id: list[0].id }), 'DAMAGED_LATER');
  a.ledger.deleteEntry({ id: list[2].id });
  assert.equal(a.ledger.dashboard().cashBalance, 7200);
  // carried over: the next day still has them
  a.advance(24 * 3600 * 1000);
  d = a.ledger.dashboard();
  assert.equal(d.damaged.total, 1200);
  assert.equal(d.figures.opening, 7200);
  assert.equal(d.figures.damaged, 0);
});

test('pieces are validated', async () => {
  const a = await signedIn();
  for (const bad of [{ N500: 1.5 }, { N500: -1 }, { X9: 1 }, { N500: '2' }, null, [], {}]) {
    assert.throws(() => a.ledger.saveOpening({ pieces: bad }), /./, JSON.stringify(bad));
  }
});

test('cash in by source; amount comes from the pieces', async () => {
  const a = await signedIn();
  a.ledger.saveOpening({ pieces: { N500: 10 } });
  const branch = a.ledger.saveListItem({ list: 'branches', name: 'Mysore' }).id;
  const dept = a.ledger.saveListItem({ list: 'departments', name: 'Sales' }).id;
  a.ledger.saveCashIn({ source: 'customer', partyName: 'Ravi', pieces: { N100: 3 }, amount: 999999 });
  a.ledger.saveCashIn({ source: 'branch', branchId: branch, pieces: { N200: 2 } });
  a.ledger.saveCashIn({ source: 'department', departmentId: dept, pieces: { C5: 4 } });
  a.ledger.saveCashIn({ source: 'other', remark: 'Scrap sale', pieces: { N50: 1 } });
  const d = a.ledger.dashboard();
  assert.equal(d.figures.receipts, 300 + 400 + 20 + 50);
  assert.equal(d.drawer.total, 5000 + 770);
  assert.equal(a.ledger.entries().entries.length, 5);
});

test('cash in rules', async () => {
  const a = await signedIn();
  assert.throws(() => a.ledger.saveCashIn({ source: 'branch', pieces: { N100: 1 } }), /branch/);
  assert.throws(() => a.ledger.saveCashIn({ source: 'other', pieces: { N100: 1 } }), /remark/);
  assert.throws(() => a.ledger.saveCashIn({ source: 'customer', pieces: {} }), /notes/i);
  assert.throws(() => a.ledger.saveCashIn({ source: 'cheque', pieces: { N100: 1 } }), /where/);
  assert.throws(() => a.ledger.saveCashIn({ source: 'customer', pieces: { N500: 2001 } }), /at most/);
  const d = a.ledger.saveListItem({ list: 'departments', name: 'Old' }).id;
  a.ledger.saveListItem({ list: 'departments', id: d, name: 'Old', active: false });
  assert.throws(() => a.ledger.saveCashIn({ source: 'department', departmentId: d, pieces: { N100: 1 } }), /not available/);
});

test('bank withdrawal lowers the bank, below zero too, with no extra confirm', async () => {
  const a = await signedIn();
  const bank = a.ledger.lists().banks[0];
  a.ledger.saveCashIn({ source: 'bank_withdrawal', bankAccountId: bank.id, pieces: { N500: 2 } });
  assert.equal(a.ledger.dashboard().banks[0].balance, -1000);
  assert.equal(a.ledger.dashboard().drawer.total, 1000);
});

test('delete a cash in: it leaves the drawer and the day list; the row stays in the file; an old cancellation pair goes together', async () => {
  const a = await signedIn();
  const c = a.ledger.saveCashIn({ source: 'customer', pieces: { N500: 2 } });
  a.ledger.deleteEntry({ id: c.id });
  assert.equal(a.ledger.dashboard().drawer.total, 0);
  assert.equal(a.ledger.entries().entries.length, 0);
  assert.throws(() => a.store.transaction(() => a.store.run('DELETE FROM entries WHERE id = ?', [c.id])), /never deleted/);
  // a cancellation made before 0.22: deleting either half deletes both
  const o = a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 3 } });
  a.store.transaction(() => {
    const r = a.repo.insertEntry({ day: a.ledger.today(), userId: 1, type: 'cash_in', cashDelta: -300, reversesId: o.id });
    a.repo.insertPieces(r, { N100: -3 });
    a.store.run('UPDATE entries SET cancelled_at = ? WHERE id = ?', [new Date().toISOString(), o.id]);
  });
  const rev = a.ledger.entries().entries.find((e) => e.reversesId === o.id);
  assert.ok(rev, 'the old cancellation is listed');
  assert.deepEqual(a.ledger.deleteEntry({ id: o.id }).deleted.sort(), [o.id, rev.id].sort());
  assert.equal(a.ledger.entries().entries.length, 0);
});

test('nothing blocks new entries: an old closed day and a clock set back only show a warning', async () => {
  const a = await signedIn();
  a.ledger.saveOpening({ pieces: { N500: 1 } });
  a.store.transaction(() => a.store.run("INSERT INTO day_closes (day, status, counted_json, expected_json) VALUES (?, 'closed', '{}', '{}')", [a.ledger.today()]));
  a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } });
  assert.equal(a.ledger.dashboard().drawer.total, 600);
  const b = await signedIn();
  b.ledger.saveOpening({ pieces: { N500: 1 } });
  b.advance(-3 * 86400000);
  assert.equal(b.ledger.dashboard().clockBehind, true);
  b.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } });
});

test('lists: unique names ignoring case, rename, switch off, bank opening balance', async () => {
  const a = await signedIn();
  a.ledger.saveListItem({ list: 'branches', name: 'Hubli' });
  assert.throws(() => a.ledger.saveListItem({ list: 'branches', name: 'hubli' }), /already/);
  const id = a.ledger.lists().branches[0].id;
  a.ledger.saveListItem({ list: 'branches', id, name: 'Hubballi' });
  assert.equal(a.ledger.lists().branches[0].name, 'Hubballi');
  const b = a.ledger.saveListItem({ list: 'banks', name: 'Bank 3', openingBalance: 2500 }).id;
  assert.equal(a.ledger.lists().banks.find((x) => x.id === b).balance, 2500);
  assert.throws(() => a.ledger.saveListItem({ list: 'nope', name: 'x' }), /Unknown/);
});

test('day figures are pure and add up', () => {
  const rows = [
    { day: '2026-11-16', type: 'opening', cash_delta: 1000 },
    { day: '2026-11-16', type: 'voucher', cash_delta: -200 },
    { day: '2026-11-17', type: 'cash_in', cash_delta: 500 },
    { day: '2026-11-17', type: 'voucher', cash_delta: -120 },
    { day: '2026-11-17', type: 'bank_deposit', cash_delta: -300 },
    { day: '2026-11-18', type: 'cash_in', cash_delta: 9999 },
  ];
  assert.deepEqual(figures(rows, '2026-11-17'), { opening: 800, outside: 0, counted: 0, damaged: 0, receipts: 500, payments: 120, deposits: 300, closing: 880 });
  rows.push({ day: '2026-11-17', type: 'count_adjust', cash_delta: -150, flag: 'outside_start' });
  assert.deepEqual(figures(rows, '2026-11-17'), { opening: 800, outside: -150, counted: 0, damaged: 0, receipts: 500, payments: 120, deposits: 300, closing: 730 });
});
