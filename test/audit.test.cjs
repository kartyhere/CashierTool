'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openApp, getSQL, tmp, fakeSafeStorage } = require('./helpers.cjs');
const { registerIpc } = require('../src/ipc');
const { createGuard } = require('../src/security/guard');
const { fyOf, serialText } = require('../src/ledger/audit');

const DAY = 24 * 3600 * 1000;
async function ready() {
  const a = await openApp();
  a.auth.setup({ username: 'karthik', password: '1234' });
  a.ledger.saveOpening({ pieces: { N500: 10, N200: 10, N100: 20, N50: 20, N20: 20, N10: 20 } });
  a.expense = a.ledger.lists().expenseTypes[0].id;
  a.person = (name) => a.ledger.savePerson({ name }).id;
  a.pay = (personId, amount, give) => a.ledger.saveVoucher({ personId, amount, give, lines: [{ expenseTypeId: a.expense, amount }] });
  a.closeToday = () => { const d = a.ledger.today(); a.ledger.closeDay({ day: d, counted: a.repo.piecesAsOf(d), confirmDifference: true }); };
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
  assert.equal(a.store.all("SELECT * FROM audit_log WHERE action = 'serial_settings'").length, 1);
});

test('edits keep every version, and the original can be compared with the new one', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const types = a.ledger.lists().expenseTypes;
  const v = a.pay(ravi, 300, { N100: 3 });
  a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: types[0].id, amount: 200 }, { expenseTypeId: types[1].id, amount: 100 }], remark: 'split fixed' });
  const r = a.ledger.entryVersions({ id: v.id });
  assert.equal(r.versions.length, 2);
  assert.equal(r.compare.a, 1); assert.equal(r.compare.b, 2);
  const changed = r.compare.rows.filter((x) => x.changed).map((x) => x.field);
  assert.deepEqual(changed, ['Remark', 'Line 1', 'Line 2']);
  assert.throws(() => a.store.transaction(() => a.store.run('UPDATE entry_versions SET data_json = ?', ['{}'])), /never changed/);
});

test('cancel a voucher: a separate entry, balance and notes back, expenses taken out, listed with full details', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const total = a.ledger.dashboard().drawer.total;
  const v = a.pay(ravi, 240, { N200: 1, N20: 2 });
  assert.throws(() => a.ledger.cancelEntry({ id: v.id, reason: '' }), /why/);
  const c = a.ledger.cancelEntry({ id: v.id, reason: 'paid twice by mistake' });
  assert.equal(a.ledger.dashboard().drawer.total, total);
  assert.equal(a.ledger.personHistory({ id: ravi }).person.balance, 0);
  const day = a.ledger.today();
  const exp = a.ledger.runReport({ report: 'expenses', from: day, to: day });
  assert.equal(exp.sections[0].totals.amount, 0, 'the expense is taken back out');
  const list = a.ledger.cancelledList();
  assert.equal(list.rows.length, 1);
  assert.equal(list.rows[0].issuedTo, 'Ravi'); assert.equal(list.rows[0].amount, 240); assert.equal(list.rows[0].serial, 'CD/26-27/0001');
  const d = a.ledger.entryDetail({ id: v.id });
  assert.equal(d.status, 'cancelled'); assert.equal(d.cancelled.reason, 'paid twice by mistake'); assert.equal(d.cancelled.entryId, c.cancellationId);
  assert.equal(d.lines.length, 1);
  assert.throws(() => a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: a.expense, amount: 240 }] }), /cancelled/);
  assert.equal(a.ledger.dashboard().unsplit, 0, 'a cancellation is not an unsplit voucher');
});

test('a closed month never reopens and nothing dated in it can change; a cancellation then goes on today', async () => {
  const a = await ready();
  const ravi = a.person('Ravi');
  const v = a.pay(ravi, 100, { N100: 1 });
  a.closeToday();
  assert.throws(() => a.ledger.closeMonth({ month: '2026-11' }), /ended/);
  a.advance(14 * DAY);                                              // 1 December 2026
  assert.equal(a.ledger.today(), '2026-12-01');
  a.ledger.closeMonth({ month: '2026-11' });
  assert.throws(() => a.ledger.closeMonth({ month: '2026-11' }), /already closed/);
  assert.throws(() => a.ledger.reopenDay({ day: '2026-11-17', reason: 'need to fix' }), (e) => e.code === 'MONTH_CLOSED');
  assert.throws(() => a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: a.expense, amount: 100 }] }), (e) => e.code === 'MONTH_CLOSED');
  assert.throws(() => a.store.transaction(() => a.store.run('UPDATE entries SET cash_delta = 0 WHERE id = ?', [v.id])), /month is closed/);
  assert.throws(() => a.store.transaction(() => a.store.run('DELETE FROM month_closes')), /never reopens/);
  const c = a.ledger.cancelEntry({ id: v.id, reason: 'wrong person' });
  assert.equal(c.day, '2026-12-01');
  const m = a.ledger.monthsList().months.find((x) => x.month === '2026-11');
  assert.equal(m.closed, true); assert.equal(m.summary.vouchers, 1);
});

test('months close in order and only when every day is closed', async () => {
  const a = await ready();
  a.advance(30 * DAY);                                             // 17 December: 17 November is not closed
  assert.throws(() => a.ledger.closeMonth({ month: '2026-11' }), /not closed yet/);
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
  assert.ok(a.ledger.auditLog().rows.length);
  assert.equal(a.ledger.entries().mayEdit, false);
  assert.throws(() => a.ledger.cancelEntry({ id: v.id, reason: 'try it' }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 1 } }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.editVoucherSplit({ id: v.id, lines: [{ expenseTypeId: a.expense, amount: 100 }] }), (e) => e.code === 'READ_ONLY');
  assert.throws(() => a.ledger.settingsSave({ values: { rounding_step: 5 } }), /auditor/);
  // through the channels the page uses
  const handlers = {};
  registerIpc({ ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, guard: { assertSender() {} }, auth: a.auth, ledger: a.ledger, repo: a.repo, store: a.store, appInfo: { name: 'x', version: '0' }, log() {} });
  for (const ch of ['voucher.save', 'cashin.save', 'entry.cancel', 'month.close', 'day.close', 'users.save', 'serial.save', 'tally.check', 'lists.save', 'people.save']) {
    const r = await handlers[ch]({}, {});
    assert.equal(r.code, 'READ_ONLY', ch);
  }
  assert.equal((await handlers['entries.list']({}, {})).ok, true);
  assert.equal((await handlers['cancelled.list']({}, {})).ok, true);
  assert.equal((await handlers['audit.log']({}, {})).ok, true);
});

test('the audit log is chained: a line changed or removed outside the app is found', async () => {
  const a = await ready();
  a.person('Ravi');
  assert.equal(a.ledger.auditCheck().ok, true);
  // outside the app: the triggers are dropped and a line is edited
  a.store.transaction(() => {
    a.store.run('DROP TRIGGER audit_never_changed');
    a.store.run("UPDATE audit_log SET after_json = '{\"name\":\"Someone else\"}' WHERE id = 2");
  });
  const c = a.ledger.auditCheck();
  assert.equal(c.ok, false); assert.equal(c.brokenAt, 2);
});

test('upgrade from version 5: users, entries and audit lines are kept, the old log is sealed, old deletes show as cancelled', async () => {
  const SQL = await getSQL();
  const dir = tmp();
  const { createVault } = require('../src/security/vault');
  const vault = createVault({ userDataDir: dir, safeStorage: fakeSafeStorage });
  const db = new SQL.Database();
  const { MIGRATIONS } = require('../src/db/migrations');
  for (const m of MIGRATIONS.filter((x) => x.version <= 5)) db.exec(fs.readFileSync(path.join(__dirname, '../src/db', m.file), 'utf8'));
  db.run("INSERT INTO migrations (version, applied_at) VALUES (1,'x'),(2,'x'),(3,'x'),(4,'x'),(5,'x')");
  db.run("INSERT INTO users (username, pass_hash, role, created_at) VALUES ('karthik', 'h:1234', 'admin', 'x'), ('asha', 'h:5555', 'cashier', 'x')");
  db.run("INSERT INTO entries (day, created_at, user_id, type, cash_delta, deleted) VALUES ('2026-11-16', '2026-11-16T05:00:00.000Z', 2, 'cash_in', 500, 1)");
  db.run("INSERT INTO audit_log (at, user_id, action, table_name, row_id) VALUES ('2026-11-16T06:00:00.000Z', 1, 'entry_delete', 'entries', 1)");
  vault.write('cashdesk.db', Buffer.from(db.export()));
  const { Store } = require('../src/db/store');
  const { createRepo } = require('../src/db/repo');
  const { AuthService } = require('../src/auth/service');
  const { LedgerService } = require('../src/ledger/service');
  const store = Store.open({ SQL, vault, now: () => new Date(2026, 10, 17, 10) });
  const repo = createRepo(store);
  const auth = new AuthService({ store, repo, clock: () => new Date(2026, 10, 17, 10).getTime(), hasher: { ...require('../src/security/passwords'), hash: (p) => 'h:' + p, verify: (p, h) => h === 'h:' + p, verifyDummy() {} } });
  const ledger = new LedgerService({ store, repo, auth });
  assert.equal(store.all('SELECT * FROM users').length, 2);
  assert.equal(store.get("SELECT role FROM users WHERE username = 'asha'").role, 'cashier');
  auth.signIn({ username: 'karthik', password: '1234' });
  assert.equal(ledger.auditCheck().ok, true);
  const list = ledger.cancelledList().rows;
  assert.equal(list.length, 1); assert.equal(list[0].legacy, true); assert.equal(list[0].cancelledBy, 'karthik');
  assert.equal(ledger.entryDetail({ id: 1 }).status, 'deleted before audit');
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
  const w = a.ledger.saveCashIn({ source: 'bank_withdrawal', bankAccountId: banks[0].id, pieces: { N500: 1 }, confirmNegativeBank: true });
  assert.equal(w.serial, `CT${banks[0].id}/26-27/0002`, 'a withdrawal is a contra entry of that bank, not a cash receipt');
  assert.equal(a.ledger.saveDeposit({ bankAccountId: banks[1].id, pieces: { N100: 1 } }).serial, `CT${banks[1].id}/26-27/0001`);
  assert.throws(() => a.ledger.serialSave({ series: `bank:${banks[1].id}`, prefix: 'RC', yearMode: 'fy', digits: 4 }), /already used by Cash receipts/);
  a.ledger.serialSave({ series: `bank:${banks[0].id}`, prefix: 'HDFC', yearMode: 'fy', digits: 4 });
  assert.equal(a.ledger.saveDeposit({ bankAccountId: banks[0].id, pieces: { N100: 1 } }).serial, 'HDFC/26-27/0003');
  a.pay(ravi, 300, { N100: 3 }); a.pay(sita, 120, { N100: 1, N20: 1 });
  const v3 = a.pay(ravi, 50, { N50: 1 });
  a.ledger.cancelEntry({ id: v3.id, reason: 'wrong amount' });
  a.ledger.saveCashIn({ source: 'customer', pieces: { N200: 1 }, reference: 'Job 77' });
  assert.equal(a.ledger.serialList().series.length, 2 + banks.length);
  let r = a.ledger.seriesRegister({});
  assert.equal(r.rows.length, 8);
  const vs = r.summary.find((x) => x.series === 'voucher');
  assert.equal(vs.count, 3); assert.equal(vs.cancelled, 1); assert.equal(vs.amount, 420); assert.equal(vs.first, 'CD/26-27/0001'); assert.equal(vs.last, 'CD/26-27/0003');
  r = a.ledger.seriesRegister({ series: 'voucher', sort: 'amount', dir: 'desc' });
  assert.deepEqual(r.rows.map((x) => x.amount), [300, 120, 50]);
  r = a.ledger.seriesRegister({ q: 'ravi', status: 'active' });
  assert.deepEqual(r.rows.map((x) => x.no), ['CD/26-27/0001']);
  r = a.ledger.seriesRegister({ min: 150, max: 1000 });
  assert.ok(r.rows.every((x) => x.amount >= 150 && x.amount <= 1000));
  r = a.ledger.seriesRegister({ q: 'job 77' });
  assert.equal(r.rows[0].kind, 'Cash receipt'); assert.equal(r.rows[0].received, 200);
  const rep = a.ledger.seriesRegisterReport({ series: 'all' });
  assert.equal(rep.sections.length, 2); assert.equal(rep.sections[1].rows.length, 8);
});

test('audit log line: before and after as fields, a short summary of what changed', async () => {
  const { auditChanges } = require('../src/ledger/audit');
  const c = auditChanges(JSON.stringify({ lines: [{ type: 'Fuel', amount: 300 }], remark: 'old' }), JSON.stringify({ lines: [{ type: 'Fuel', amount: 200 }], remark: 'split corrected', version: 2 }));
  assert.equal(c.kind, 'changed');
  assert.deepEqual(c.rows.filter((r) => r.changed).map((r) => r.field), ['Lines', 'Remark', 'Version']);
  assert.match(c.summary, /^Lines: .*Remark: old → split corrected/);
  const n = auditChanges(null, JSON.stringify({ name: 'Ravi', pass_hash: 'secret' }));
  assert.equal(n.kind, 'new'); assert.deepEqual(n.rows.map((r) => r.field), ['Name']);
  const a = await ready();
  a.person('Ravi');
  const last = a.ledger.auditLog().rows[0];
  assert.match(last.summary, /Ravi/);
  const full = a.ledger.auditLine({ id: last.id });
  assert.equal(full.kind, 'new'); assert.ok(full.rows.some((r) => r.after === 'Ravi'));
});

test('audit log: a cancellation line shows what was cancelled and the cancellation apart', async () => {
  const a = await ready();
  const c = a.ledger.saveCashIn({ source: 'customer', pieces: { N100: 2 } });
  a.ledger.cancelEntry({ id: c.id, reason: 'entered twice' });
  const row = a.ledger.auditLog().rows[0];
  assert.match(row.summary, /Reason: entered twice/);
  const full = a.ledger.auditLine({ id: row.id });
  assert.equal(full.kind, 'apart'); assert.ok(full.before.some((r) => r.field === 'Cash delta'));
});
