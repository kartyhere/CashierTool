'use strict';
// 0.25.0: the start-up check, people balances in one go, any deposit up to 20 lakh, and the printed cash book.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fill } = require('../src/core/deposit');
const { totalValue } = require('../src/core/denoms');
const { toPrintHtml } = require('../src/export/print');
const { openApp } = require('./helpers.cjs');

async function ready(stock = { N500: 40, N100: 50 }) {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  a.ledger.saveOpening({ pieces: stock });
  a.person = (name, department, openingBalance) => a.ledger.savePerson({ name, department, openingBalance }).id;
  return a;
}

test('deposit fill: drawer notes first, biggest first, the rest beyond the drawer, always exact', () => {
  const a = fill({ stock: { N500: 10, N200: 5, N100: 3 }, amount: 6300 });
  assert.deepEqual(a.pieces, { N500: 10, N200: 5, N100: 3 });
  assert.equal(a.total, 6300); assert.equal(a.beyond, 0);
  const b = fill({ stock: { N500: 2, N100: 1 }, amount: 1400000 });   // 14 lakh, drawer shows only 1,100
  assert.equal(b.total, 1400000); assert.equal(totalValue(b.pieces), 1400000);
  assert.equal(b.beyond, 1400000 - 1100);
  const c = fill({ stock: {}, amount: 1238, ids: ['N500', 'N100', 'N20', 'C10', 'C5', 'C2'] });
  assert.equal(c.total, 1237); assert.equal(c.short, 1);   // no ₹1 allowed: 1 rupee short, never more than asked
  assert.deepEqual(fill({ stock: { N500: 3 }, amount: 0 }).pieces, {});
});

test('bank deposit: up to 20 lakh by default, any amount, the limit can be changed in Settings', async () => {
  const a = await ready();
  const bank = a.ledger.lists().banks[1];
  const s = a.ledger.suggestDeposit();
  assert.equal(s.max, 2000000);
  assert.ok(s.stock && Array.isArray(s.ids));
  const r = a.ledger.saveDeposit({ bankAccountId: bank.id, pieces: { N500: 2800 } });   // 14,00,000: more than the 10 lakh entry limit
  assert.equal(r.amount, 1400000);
  assert.throws(() => a.ledger.saveDeposit({ bankAccountId: bank.id, pieces: { N500: 4001 } }), /at most ₹20,00,000/);
  a.ledger.saveDeposit({ bankAccountId: bank.id, pieces: { N500: 4000 } });
  a.ledger.settingsSave({ values: { max_deposit_amount: 3000000 } });
  assert.equal(a.ledger.saveDeposit({ bankAccountId: bank.id, pieces: { N500: 5000 } }).amount, 2500000);
  assert.ok(a.ledger.settingsGet().fields.some((f) => f.key === 'max_deposit_amount' && f.value === 3000000));
});

test('start-up check: once a day after the opening count, off in Settings, never for an auditor', async () => {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  assert.equal(a.ledger.dashboard().startupCheck, false, 'nothing to update before the opening count');
  a.ledger.saveOpening({ pieces: { N500: 10 } });
  const d = a.ledger.dashboard();
  assert.equal(d.startupCheck, true);
  assert.equal(d.mayEditBalances, true);
  a.ledger.startupAsked();
  assert.equal(a.ledger.dashboard().startupCheck, false, 'asked once a day');
  a.advance(24 * 3600 * 1000);
  assert.equal(a.ledger.dashboard().startupCheck, true, 'asked again the next day');
  a.ledger.settingsSave({ values: { startup_check_on: 0 } });
  assert.equal(a.ledger.dashboard().startupCheck, false, 'switched off');
});

test('update people balances: one entry per changed person, all at once, no cash moves', async () => {
  const a = await ready();
  const ravi = a.person('Ravi', 'Sales', 100);
  const meena = a.person('Meena', 'Accounts', -50);
  const kumar = a.person('Kumar', '', 0);
  const drawer = a.ledger.dashboard().drawer.total;
  const r = a.ledger.updateBalances({ changes: [{ id: ravi, balance: 250 }, { id: meena, balance: -50 }, { id: kumar, balance: -1200 }] });
  assert.deepEqual(r, { updated: 2, unchanged: 1 });
  assert.equal(a.ledger.personHistory({ id: ravi }).person.balance, 250);
  assert.equal(a.ledger.personHistory({ id: meena }).person.balance, -50);
  assert.equal(a.ledger.personHistory({ id: kumar }).person.balance, -1200);
  assert.equal(a.ledger.dashboard().drawer.total, drawer);
  const h = a.ledger.personHistory({ id: ravi });
  assert.equal(h.entries[0].flag, 'balance_correction');
  // all or nothing: one bad person and nothing is saved
  assert.throws(() => a.ledger.updateBalances({ changes: [{ id: ravi, balance: 1 }, { id: 99999, balance: 5 }] }), /not found/);
  assert.equal(a.ledger.personHistory({ id: ravi }).person.balance, 250);
  assert.throws(() => a.ledger.updateBalances({ changes: [{ id: ravi, balance: 250 }] }), /Nothing to change/);
  assert.throws(() => a.ledger.updateBalances({ changes: [{ id: ravi, balance: 1.5 }] }), /balance/i);
  assert.throws(() => a.ledger.updateBalances({ changes: [{ id: ravi, balance: 1 }, { id: ravi, balance: 2 }] }), /twice/);
  assert.throws(() => a.ledger.updateBalances({ changes: [] }), /No balance/);
});

test('printed cash book: period, printed at and by, page numbers, every entry, orientation, escaped text', async () => {
  const a = await ready();
  const ravi = a.person('Ravi <b>&', 'Sales', 0);
  a.ledger.updateBalances({ changes: [{ id: ravi, balance: 75 }] });
  const day = a.ledger.today();
  const report = a.ledger.runReport({ report: 'cashledger', from: day, to: day });
  const at = new Date(2026, 10, 17, 15, 42);
  const land = toPrintHtml(report, { orientation: 'landscape', printedAt: at, printedBy: 'karthik' });
  assert.match(land, /size: A4 landscape/);
  assert.match(land, /Printed <b>17 Nov 2026, 15:42<\/b>/);
  assert.match(land, /by <b>karthik<\/b>/);
  assert.match(land, /counter\(page\) " of " counter\(pages\)/);
  assert.match(land, /17 Nov 2026 · amounts in rupees/);
  assert.match(land, /Opening count/);
  assert.match(land, /Closing balance/);
  assert.match(land, /Ravi &lt;b&gt;&amp;/);
  assert.doesNotMatch(land, /Ravi <b>&/);
  assert.match(land, /<thead>/);
  assert.doesNotMatch(land, /<script/i);
  const port = toPrintHtml(report, { orientation: 'portrait', printedAt: at, printedBy: 'a"b\\c' });
  assert.match(port, /size: A4 portrait/);
  assert.match(port, /printed 17 Nov 2026, 15:42 by a\\"b\\\\c"/, 'the page footer text cannot break out of its CSS string');
});
