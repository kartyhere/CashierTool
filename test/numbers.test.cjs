'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openApp, getSQL, tmp, fakeSafeStorage } = require('./helpers.cjs');
const { registerIpc } = require('../src/ipc');
const { fyOf, serialText } = require('../src/ledger/audit');

async function ready() {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  a.ledger.saveOpening({ pieces: { N500: 10, N200: 10, N100: 20, N50: 20, N20: 20, N10: 20 } });
  a.expense = a.ledger.lists().expenseTypes[0].id;
  a.person = (name) => a.ledger.savePerson({ name }).id;
  a.pay = (personId, amount, give) => a.ledger.saveVoucher({ personId, amount, give, lines: [{ expenseTypeId: a.expense, amount }] });
  return a;
}

test('financial year and serial text', () => {
  assert.deepEqual(fyOf('2026-11-17'), { start: 2026, label: '26-27' });
  assert.deepEqual(fyOf('2027-03-31'), { start: 2026, label: '26-27' });
  assert.equal(fyOf('2027-04-01').label, '27-28');
  assert.equal(serialText({ prefix: 'CD', yearMode: 'fy', digits: 4 }, '2026-11-17', 7), 'CD/26-27/0007');
  assert.equal(serialText({ prefix: '', yearMode: 'none', digits: 5 }, '2026-11-17', 12), '00012');
});

test('every voucher gets the next serial; settings can only move the number forward', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  assert.equal(a.pay(ravi, 100, { N100: 1 }).serial, 'CD/26-27/0001');
  assert.equal(a.pay(ravi, 100, { N100: 1 }).serial, 'CD/26-27/0002');
  assert.equal(a.ledger.serialGet().preview, 'CD/26-27/0003');
  assert.throws(() => a.ledger.serialSave({ prefix: 'HO', yearMode: 'fy', digits: 4, next: 2 }), /only move forward/);
  assert.throws(() => a.ledger.serialSave({ prefix: 'H O', yearMode: 'fy', digits: 4 }), /prefix/);
  a.ledger.serialSave({ prefix: 'cd', yearMode: 'fy', digits: 4, next: 10 });
  assert.equal(a.pay(ravi, 100, { N100: 1 }).serial, 'CD/26-27/0010');
  const gaps = a.ledger.serialGaps().series[0];
  assert.deepEqual(gaps.missing, [3, 4, 5, 6, 7, 8, 9]);
});

test('edit a voucher split: the new lines replace the old ones, no versions are kept', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const types = a.ledger.lists().expenseTypes;
  const v = a.pay(ravi, 300, { N100: 3 });
  a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: types[0].id, amount: 200 }, { expenseTypeId: types[1].id, amount: 100 }], remark: 'split fixed' });
  const d = a.ledger.entryDetail({ id: v.id });
  assert.equal(d.lines.length, 2); assert.equal(d.remark, 'split fixed');
  assert.throws(() => a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: types[0].id, amount: 100 }] }), /add up/);
});

test('delete a voucher: notes and balance come back, the expense leaves the reports, the row stays in the file', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const total = a.ledger.dashboard().drawer.total;
  const v = a.pay(ravi, 240, { N200: 1, N20: 2 });
  const r = a.ledger.deleteEntry({ id: v.id });
  assert.deepEqual(r.deleted, [v.id]);
  assert.equal(a.ledger.dashboard().drawer.total, total);
  assert.equal(a.ledger.personHistory({ id: ravi }).person.balance, 0);
  const day = a.ledger.today();
  assert.equal(a.ledger.runReport({ report: 'expenses', from: day, to: day }).sections[0].totals.amount, 0);
  assert.equal(a.ledger.entries().entries.filter((e) => e.type === 'voucher').length, 0, 'gone from the day list');
  assert.equal(a.store.get('SELECT deleted FROM entries WHERE id = ?', [v.id]).deleted, 1, 'still in the file, marked deleted');
  assert.equal(a.ledger.entryDetail({ id: v.id }).status, 'deleted');
  assert.throws(() => a.ledger.deleteEntry({ id: v.id }), /not found/);
  assert.throws(() => a.store.transaction(() => a.store.run('DELETE FROM entries WHERE id = ?', [v.id])), /never/);
  assert.equal(a.ledger.dashboard().unsplit, 0);
});

test('a cashier without edit permission cannot delete; an earlier date can be entered, a future one cannot', async () => {
  const a = await ready();
  const asha = a.ledger.userSave({ username: 'asha', password: '5555', role: 'cashier' }).id;
  a.ledger.userSave({ id: asha, canEdit: false });
  a.auth.signOut(); a.auth.signIn({ username: 'asha', password: '5555' });
  const c = a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } });
  assert.throws(() => a.ledger.deleteEntry({ id: c.id }), (e) => e.code === 'FORBIDDEN');
  const back = a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 }, day: '2026-11-15' });
  assert.equal(a.store.get('SELECT day FROM entries WHERE id = ?', [back.id]).day, '2026-11-15');
  assert.throws(() => a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 }, day: '2026-11-18' }), /not come yet/);
});

test('auditor: sees everything, changes nothing (ledger and every channel)', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const v = a.pay(ravi, 100, { N100: 1 });
  a.ledger.userSave({ username: 'audit', password: '5555', role: 'auditor' });
  a.auth.signOut(); a.auth.signIn({ username: 'audit', password: '5555' });
  assert.equal(a.ledger.entries().entries.length, 2);
  assert.ok(a.ledger.settingsGet().fields.length);
  assert.ok(a.ledger.usersList().users.length);
  assert.equal(a.ledger.entries().mayEdit, false);
  assert.throws(() => a.ledger.deleteEntry({ id: v.id }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: a.expense, amount: 100 }] }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.settingsSave({ values: { rounding_step: 5 } }), /auditor/);
  const handlers = {};
  registerIpc({ ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, guard: { assertSender() {} }, auth: a.auth, ledger: a.ledger, repo: a.repo, store: a.store, appInfo: { name: 'x', version: '0' }, log() {} });
  for (const ch of ['voucher.save', 'cashin.save', 'entry.delete', 'users.save', 'serial.save', 'lists.save', 'people.save']) {
    const r = await handlers[ch]({}, {});
    assert.equal(r.code, 'READ_ONLY', ch);
  }
  assert.equal((await handlers['entries.list']({}, {})).ok, true);
  for (const gone of ['entry.cancel', 'day.close', 'month.close', 'tally.check', 'stint.start', 'audit.log']) assert.equal(handlers[gone], undefined, gone);
});

test('upgrade from version 8: closed days, closed months, versions and the audit log stay; nothing is locked any more', async () => {
  const SQL = await getSQL();
  const dir = tmp();
  const { createVault } = require('../src/security/vault');
  const vault = createVault({ userDataDir: dir, safeStorage: fakeSafeStorage });
  const db = new SQL.Database();
  const { MIGRATIONS } = require('../src/db/migrations');
  for (const m of MIGRATIONS.filter((x) => x.version <= 8)) db.exec(fs.readFileSync(path.join(__dirname, '../src/db', m.file), 'utf8'));
  db.run(`INSERT INTO migrations (version, applied_at) VALUES ${MIGRATIONS.filter((x) => x.version <= 8).map((x) => `(${x.version},'x')`).join(',')}`);
  db.run("INSERT INTO users (username, pass_hash, role, created_at) VALUES ('karthik', 'h:1234', 'admin', 'x')");
  db.run("INSERT INTO entries (day, created_at, user_id, type, cash_delta) VALUES ('2026-10-05', '2026-10-05T05:00:00.000Z', 1, 'cash_in', 500)");
  db.run("INSERT INTO entry_pieces (entry_id, denom_id, qty) VALUES (1, 'N500', 1)");
  vault.write('cashdesk.db', Buffer.from(db.export()));
  const counts = (st) => Object.fromEntries(['day_closes', 'month_closes', 'audit_log', 'entry_versions', 'stints', 'tally_checks'].map((t) => [t, st.get(`SELECT COUNT(*) AS n FROM ${t}`).n]));
  const before = counts({ get: (q) => { const r = db.exec(q); return { n: r[0].values[0][0] }; } });
  const { Store } = require('../src/db/store');
  const store = Store.open({ SQL, vault, now: () => new Date(2026, 10, 17, 10) });
  assert.deepEqual(counts(store), before, 'every old table keeps its rows');
  assert.equal(store.get('SELECT MAX(version) AS v FROM migrations').v, MIGRATIONS[MIGRATIONS.length - 1].version);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM damaged_pieces').n, 0, 'version 10 adds an empty damaged notes table');
  assert.equal(store.get("SELECT value FROM settings WHERE key = 'morning_check_on'").value, '0');
  assert.equal(store.all("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'closed_month%'").length, 0);
  assert.equal(store.get('SELECT cash_delta FROM entries WHERE id = 1').cash_delta, 500);
});
test('receipts have their own series: cash in and cash collected in Settle; payments in Settle get none', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const c1 = a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 2 } });
  assert.equal(c1.serial, 'RC/26-27/0001');
  assert.equal(a.pay(ravi, 100, { N100: 1 }).serial, 'CD/26-27/0001', 'vouchers keep their own series');
  const col = a.ledger.saveSettle({ personId: ravi, direction: 'collect', pieces: { N50: 1 } });
  assert.equal(col.serial, 'RC/26-27/0002');
  const payOut = a.ledger.saveSettle({ personId: ravi, direction: 'pay', pieces: { N50: 1 } });
  assert.equal(payOut.serial, null);
  assert.throws(() => a.ledger.serialSave({ series: 'receipt', prefix: 'CD', yearMode: 'fy', digits: 4 }), /already used by Payment vouchers/);
  a.ledger.serialSave({ series: 'receipt', prefix: 'REC', yearMode: 'none', digits: 5, next: 101 });
  assert.equal(a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } }).serial, 'REC/00101');
  assert.equal(a.ledger.serialGet({ series: 'voucher' }).preview, 'CD/26-27/0002');
  const day = a.ledger.today();
  const rows = a.ledger.runReport({ report: 'cashledger', from: day, to: day }).sections[0].rows;
  assert.ok(rows.some((r) => r.no === 'RC/26-27/0001' && r.receipt === 200));
});

test('contra entries: each own bank account has its own series; the number register filters, sorts and sums every series', async () => {
  const a = await ready();
  const ravi = a.person('Ravi'); const sita = a.person('Sita');
  const banks = a.ledger.lists().banks;
  const d1 = a.ledger.saveDeposit({ bankAccountId: banks[0].id, pieces: { N500: 2 } });
  assert.equal(d1.serial, `CT${banks[0].id}/26-27/0001`);
  const w = a.ledger.saveCashIn({ source: 'bank_withdrawal', bankAccountId: banks[0].id, pieces: { N500: 1 } });
  assert.equal(w.serial, `CT${banks[0].id}/26-27/0002`, 'a withdrawal is a contra entry of that bank, not a cash receipt');
  assert.equal(a.ledger.saveDeposit({ bankAccountId: banks[1].id, pieces: { N100: 1 } }).serial, `CT${banks[1].id}/26-27/0001`);
  assert.throws(() => a.ledger.serialSave({ series: `bank:${banks[1].id}`, prefix: 'RC', yearMode: 'fy', digits: 4 }), /already used by Cash receipts/);
  a.ledger.serialSave({ series: `bank:${banks[0].id}`, prefix: 'HDFC', yearMode: 'fy', digits: 4 });
  assert.equal(a.ledger.saveDeposit({ bankAccountId: banks[0].id, pieces: { N100: 1 } }).serial, 'HDFC/26-27/0003');
  a.pay(ravi, 300, { N100: 3 }); a.pay(sita, 120, { N100: 1, N20: 1 });
  const v3 = a.pay(ravi, 50, { N50: 1 });
  a.ledger.deleteEntry({ id: v3.id });
  a.ledger.saveCashIn({ source: 'customer', pieces: { N200: 1 }, reference: 'Job 77' });
  assert.equal(a.ledger.serialList().series.length, 2 + banks.length);
  let r = a.ledger.seriesRegister({});
  assert.equal(r.rows.length, 7, 'a deleted entry leaves the register');
  const vs = r.summary.find((x) => x.series === 'voucher');
  assert.equal(vs.count, 2); assert.equal(vs.cancelled, 0); assert.equal(vs.amount, 420); assert.equal(vs.first, 'CD/26-27/0001'); assert.equal(vs.last, 'CD/26-27/0002');
  assert.equal(a.ledger.serialGet({ series: 'voucher' }).preview, 'CD/26-27/0004', 'a deleted number is never given out again');
  r = a.ledger.seriesRegister({ series: 'voucher', sort: 'amount', dir: 'desc' });
  assert.deepEqual(r.rows.map((x) => x.amount), [300, 120]);
  r = a.ledger.seriesRegister({ q: 'ravi', status: 'active' });
  assert.deepEqual(r.rows.map((x) => x.no), ['CD/26-27/0001']);
  r = a.ledger.seriesRegister({ min: 150, max: 1000 });
  assert.ok(r.rows.every((x) => x.amount >= 150 && x.amount <= 1000));
  r = a.ledger.seriesRegister({ q: 'job 77' });
  assert.equal(r.rows[0].kind, 'Cash receipt'); assert.equal(r.rows[0].received, 200);
  const rep = a.ledger.seriesRegisterReport({ series: 'all' });
  assert.equal(rep.sections.length, 2); assert.equal(rep.sections[1].rows.length, 7);
});

