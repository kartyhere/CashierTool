'use strict';
// All SQL lives here, in small named functions. Nothing else in the app writes SQL.
// Phase 1 covers users, settings and the audit log. Later phases add their queries to this file.

const crypto = require('node:crypto');

const LISTS = ['departments', 'branches', 'expense_types', 'bank_accounts'];
// The audit chain of earlier versions: each line's hash covers the line before it (kept to read old logs; no new lines are written).
const auditHash = (prev, r) => crypto.createHash('sha256').update([prev || 'cash-desk-audit', r.id, r.at, r.user_id ?? '', r.action, r.table_name ?? '', r.row_id ?? '', r.before_json ?? '', r.after_json ?? ''].join('\u0001')).digest('hex');

function createRepo(store) {
  const nowIso = () => store.now().toISOString();

  return {
    // ---- users ----
    countUsers() { return Number(store.get('SELECT COUNT(*) AS n FROM users').n); },
    findUserByName(username) {
      return store.get('SELECT id, username, pass_hash, role, active FROM users WHERE username = ?', [username]);
    },
    getUser(id) {
      return store.get('SELECT id, username, pass_hash, role, active, can_edit FROM users WHERE id = ?', [id]);
    },
    createUser({ username, passHash, role }) {
      return store.run(
        'INSERT INTO users (username, pass_hash, role, active, created_at) VALUES (?, ?, ?, 1, ?)',
        [username, passHash, role, nowIso()],
      ).lastId;
    },
    usersAll() { return store.all('SELECT id, username, role, active, can_edit, created_at FROM users ORDER BY username COLLATE NOCASE'); },
    userUpdate(id, { role, active, canEdit }) { store.run('UPDATE users SET role = ?, active = ?, can_edit = ? WHERE id = ?', [role, active ? 1 : 0, canEdit ? 1 : 0, id]); },
    activeAdmins() { return Number(store.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").n); },
    denominationRows() { return store.all('SELECT id, value, kind, sort, hidden FROM denominations ORDER BY sort'); },
    setDenominationHidden(id, hidden) { store.run('UPDATE denominations SET hidden = ? WHERE id = ?', [hidden ? 1 : 0, id]); },
    setPasswordHash(id, passHash) {
      store.run('UPDATE users SET pass_hash = ? WHERE id = ?', [passHash, id]);
    },

    // ---- settings (all values are text) ----
    getSetting(key, fallback = null) {
      const row = store.get('SELECT value FROM settings WHERE key = ?', [key]);
      return row ? row.value : fallback;
    },
    setSetting(key, value) {
      store.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, String(value)]);
    },

    // ---- entries and the drawer ----
    drawerCounts() {
      const out = {};
      for (const r of store.all(`SELECT p.denom_id AS id, SUM(p.qty) AS qty FROM entry_pieces p
        JOIN entries e ON e.id = p.entry_id WHERE e.deleted = 0 GROUP BY p.denom_id`)) out[r.id] = Number(r.qty);
      return out;
    },
    insertEntry(e) {
      const id = store.run(`INSERT INTO entries (day, created_at, user_id, type, source, person_id, branch_id, department_id, bank_account_id,
        party_name, voucher_amount, cash_delta, balance_delta, bank_delta, reference, remark, flag, parts_json, serial, reverses_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.day, nowIso(), e.userId, e.type, e.source ?? null, e.personId ?? null, e.branchId ?? null, e.departmentId ?? null,
        e.bankAccountId ?? null, e.partyName ?? null, e.voucherAmount ?? null, e.cashDelta, e.balanceDelta ?? 0, e.bankDelta ?? 0,
        e.reference ?? null, e.remark ?? null, e.flag ?? null, e.partsJson ?? null, e.serial ?? null, e.reversesId ?? null]).lastId;
      // every number the entry carries: one per voucher when there are several, else just its serial
      const numbers = e.numbers || (e.serial ? [{ serial: e.serial, amount: e.type === 'voucher' ? (e.voucherAmount ?? 0) : Math.abs(e.cashDelta) }] : []);
      numbers.forEach((n, i) => store.run('INSERT INTO entry_numbers (serial, entry_id, part, amount) VALUES (?, ?, ?, ?)', [n.serial, id, i + 1, n.amount]));
      return id;
    },
    numbersOf(entryId) { return store.all('SELECT serial, part, amount FROM entry_numbers WHERE entry_id = ? ORDER BY part', [entryId]); },
    numbersByEntry() { const m = new Map(); for (const r of store.all('SELECT entry_id, serial, part, amount FROM entry_numbers ORDER BY entry_id, part')) { const k = Number(r.entry_id); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; },
    // ---- cancellation, serials, versions, month close ----
    markCancelled(id) { store.run('UPDATE entries SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL', [nowIso(), id]); },
    reversalOf(id) { return store.get('SELECT * FROM entries WHERE reverses_id = ?', [id]); },
    serialTaken(serial) { return Boolean(store.get('SELECT 1 AS x FROM entry_numbers WHERE serial = ? UNION SELECT 1 FROM entries WHERE serial = ?', [serial, serial])); },
    serialsAll() { return store.all('SELECT e.id, e.day, n.serial FROM entry_numbers n JOIN entries e ON e.id = n.entry_id WHERE e.deleted = 0 ORDER BY n.entry_id, n.part'); },
    cancelledEntries() {
      return store.all(`SELECT o.*, u.username AS user_name, pe.name AS person_name, b.name AS branch_name, d.name AS department_name, k.name AS bank_name,
          r.id AS rev_id, r.day AS rev_day, r.created_at AS rev_at, r.remark AS rev_remark, ru.username AS rev_user
        FROM entries o JOIN users u ON u.id = o.user_id LEFT JOIN people pe ON pe.id = o.person_id
        LEFT JOIN branches b ON b.id = o.branch_id LEFT JOIN departments d ON d.id = o.department_id LEFT JOIN bank_accounts k ON k.id = o.bank_account_id
        LEFT JOIN entries r ON r.reverses_id = o.id LEFT JOIN users ru ON ru.id = r.user_id
        WHERE o.cancelled_at IS NOT NULL OR o.deleted = 1 ORDER BY COALESCE(o.cancelled_at, o.created_at) DESC, o.id DESC`);
    },
    entryFull(id) {
      return store.get(`SELECT e.*, u.username AS user_name, pe.name AS person_name, b.name AS branch_name, d.name AS department_name, k.name AS bank_name
        FROM entries e JOIN users u ON u.id = e.user_id LEFT JOIN people pe ON pe.id = e.person_id
        LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN bank_accounts k ON k.id = e.bank_account_id
        WHERE e.id = ?`, [id]);
    },
    deleteAuditOf(id) { return store.get("SELECT a.at, u.username AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.action = 'entry_delete' AND a.row_id = ? ORDER BY a.id DESC LIMIT 1", [id]); },
    versionsOf(entryId) {
      return store.all('SELECT v.version, v.at, v.data_json, u.username AS user_name FROM entry_versions v LEFT JOIN users u ON u.id = v.user_id WHERE v.entry_id = ? ORDER BY v.version', [entryId])
        .map((v) => ({ version: Number(v.version), at: v.at, user: v.user_name, data: JSON.parse(v.data_json) }));
    },
    insertVersion(entryId, userId, data, at = null) {
      const n = Number(store.get('SELECT COALESCE(MAX(version), 0) AS n FROM entry_versions WHERE entry_id = ?', [entryId]).n) + 1;
      store.run('INSERT INTO entry_versions (entry_id, version, at, user_id, data_json) VALUES (?, ?, ?, ?, ?)', [entryId, n, at || nowIso(), userId, JSON.stringify(data)]);
      return n;
    },
    versionCounts() { const out = {}; for (const r of store.all('SELECT entry_id, COUNT(*) AS n FROM entry_versions GROUP BY entry_id')) out[r.entry_id] = Number(r.n); return out; },
    monthIsClosed(month) { return Boolean(store.get('SELECT 1 AS x FROM month_closes WHERE month = ?', [month])); },
    monthCloses() { return store.all('SELECT m.*, u.username AS user_name FROM month_closes m LEFT JOIN users u ON u.id = m.closed_by ORDER BY m.month DESC'); },
    insertMonthClose({ month, userId, summary }) { store.run('INSERT INTO month_closes (month, closed_by, closed_at, summary_json) VALUES (?, ?, ?, ?)', [month, userId, nowIso(), JSON.stringify(summary)]); },
    monthsWithEntries() { return store.all('SELECT DISTINCT substr(day, 1, 7) AS month FROM entries ORDER BY month DESC').map((r) => r.month); },
    daysOfMonth(month) { return store.all('SELECT DISTINCT day FROM entries WHERE deleted = 0 AND substr(day, 1, 7) = ? ORDER BY day', [month]).map((r) => r.day); },
    insertPieces(entryId, pieces) {
      for (const [id, qty] of Object.entries(pieces)) {
        if (qty !== 0) store.run('INSERT INTO entry_pieces (entry_id, denom_id, qty) VALUES (?, ?, ?)', [entryId, id, qty]);
      }
    },
    // ---- damaged notes kept aside (counted in the cash balance, never in the drawer) ----
    damagedCounts(day = null) {
      const out = {};
      for (const r of store.all(`SELECT p.denom_id AS id, SUM(p.qty) AS qty FROM damaged_pieces p JOIN entries e ON e.id = p.entry_id
        WHERE e.deleted = 0 AND (? IS NULL OR e.day <= ?) GROUP BY p.denom_id`, [day, day])) out[r.id] = Number(r.qty);
      return out;
    },
    insertDamagedPieces(entryId, pieces) {
      for (const [id, qty] of Object.entries(pieces)) {
        if (qty !== 0) store.run('INSERT INTO damaged_pieces (entry_id, denom_id, qty) VALUES (?, ?, ?)', [entryId, id, qty]);
      }
    },
    damagedPiecesOf(entryId) {
      const out = {};
      for (const r of store.all('SELECT denom_id AS id, qty FROM damaged_pieces WHERE entry_id = ?', [entryId])) out[r.id] = Number(r.qty);
      return out;
    },
    getEntry(id) { return store.get('SELECT * FROM entries WHERE id = ?', [id]); },
    piecesOf(entryId) {
      const out = {};
      for (const r of store.all('SELECT denom_id AS id, qty FROM entry_pieces WHERE entry_id = ?', [entryId])) out[r.id] = Number(r.qty);
      return out;
    },
    markDeleted(id) { store.run('UPDATE entries SET deleted = 1 WHERE id = ?', [id]); },
    hasOpening() { return Number(store.get("SELECT COUNT(*) AS n FROM entries WHERE type = 'opening' AND deleted = 0 AND reverses_id IS NULL AND cancelled_at IS NULL").n) > 0; },
    lastEntryDay() { const r = store.get('SELECT MAX(day) AS d FROM entries'); return r ? r.d : null; },
    dayIsClosed(day) { const r = store.get("SELECT status FROM day_closes WHERE day = ?", [day]); return Boolean(r && r.status === 'closed'); },
    entryDeltas() { return store.all('SELECT day, type, cash_delta, flag FROM entries WHERE deleted = 0'); },
    // ---- start counts (stints) ----
    openingDay() { const r = store.get("SELECT day FROM entries WHERE type = 'opening' AND deleted = 0 AND reverses_id IS NULL AND cancelled_at IS NULL ORDER BY id DESC LIMIT 1"); return r ? r.day : null; },
    openStint() { return store.get('SELECT * FROM stints WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1'); },
    stintsOf(day) { return store.all('SELECT s.*, u.username AS user_name FROM stints s LEFT JOIN users u ON u.id = s.user_id WHERE s.day = ? ORDER BY s.id', [day]); },
    insertStint(st) {
      return store.run('INSERT INTO stints (day, kind, started_at, user_id, counted_json, expected_json, adjust_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [st.day, st.kind, nowIso(), st.userId, JSON.stringify(st.counted), JSON.stringify(st.expected), st.adjustId ?? null]).lastId;
    },
    endStint(id, end) { store.run('UPDATE stints SET ended_at = ?, end_json = ? WHERE id = ? AND ended_at IS NULL', [nowIso(), JSON.stringify(end || {}), id]); },
    entriesSince(id) { return store.all('SELECT type, cash_delta, flag FROM entries WHERE deleted = 0 AND id > ?', [id]); },
    maxEntryId() { return Number(store.get('SELECT COALESCE(MAX(id), 0) AS n FROM entries').n); },
    listEntries({ day, type = null }) {
      return store.all(`SELECT e.*, u.username AS user_name, pe.name AS person_name, b.name AS branch_name, d.name AS department_name, k.name AS bank_name
        FROM entries e JOIN users u ON u.id = e.user_id
        LEFT JOIN people pe ON pe.id = e.person_id
        LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN bank_accounts k ON k.id = e.bank_account_id
        WHERE e.day = ? AND (? IS NULL OR e.type = ?) ORDER BY e.id`, [day, type, type]);
    },

    // ---- days, day close, Tally ----
    piecesAsOf(day) {
      const out = {};
      for (const r of store.all(`SELECT p.denom_id AS id, SUM(p.qty) AS qty FROM entry_pieces p JOIN entries e ON e.id = p.entry_id
        WHERE e.deleted = 0 AND e.day <= ? GROUP BY p.denom_id`, [day])) out[r.id] = Number(r.qty);
      return out;
    },
    daysWithEntries() { return store.all('SELECT DISTINCT day FROM entries WHERE deleted = 0 ORDER BY day').map((r) => r.day); },
    getDayClose(day) { return store.get('SELECT * FROM day_closes WHERE day = ?', [day]); },
    saveDayClose(row) {
      store.run(`INSERT INTO day_closes (day, status, counted_json, expected_json, tally_balance, remark, closed_by, closed_at)
        VALUES (?, 'closed', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(day) DO UPDATE SET status = 'closed', counted_json = excluded.counted_json, expected_json = excluded.expected_json,
          tally_balance = excluded.tally_balance, remark = excluded.remark, closed_by = excluded.closed_by, closed_at = excluded.closed_at`,
      [row.day, JSON.stringify(row.counted), JSON.stringify(row.expected), row.tallyBalance, row.remark, row.userId, nowIso()]);
    },
    setDayReopened(day) { store.run("UPDATE day_closes SET status = 'reopened' WHERE day = ?", [day]); },
    insertReopen({ day, userId, reason }) { store.run('INSERT INTO day_reopens (day, user_id, at, reason) VALUES (?, ?, ?, ?)', [day, userId, nowIso(), reason]); },
    adjustEntries(day) { return store.all("SELECT id FROM entries WHERE day = ? AND type = 'count_adjust' AND deleted = 0", [day]).map((r) => r.id); },
    markMorningChecked(day, userId) { store.run('UPDATE day_closes SET morning_checked_by = ?, morning_checked_at = ? WHERE day = ?', [userId, nowIso(), day]); },
    insertTally({ day, userId, system, tally, counted, remark }) {
      return store.run('INSERT INTO tally_checks (day, at, user_id, system_balance, tally_balance, counted_json, remark) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [day, nowIso(), userId, system, tally, counted ? JSON.stringify(counted) : null, remark ?? null]).lastId;
    },
    tallyList(day) {
      return store.all('SELECT t.*, u.username AS user_name FROM tally_checks t JOIN users u ON u.id = t.user_id WHERE t.day = ? ORDER BY t.id', [day]);
    },

    // ---- people ----
    peopleAll() {
      return store.all(`SELECT p.id, p.name, p.department_id, d.name AS department, p.active,
        p.opening_balance + COALESCE((SELECT SUM(e.balance_delta) FROM entries e WHERE e.person_id = p.id AND e.deleted = 0), 0) AS balance
        FROM people p LEFT JOIN departments d ON d.id = p.department_id ORDER BY p.name COLLATE NOCASE`);
    },
    personGet(id) { return this.peopleAll().find((p) => p.id === id) || null; },
    personClash(name, departmentId, exceptId = 0) {
      return store.get('SELECT id FROM people WHERE name = ? COLLATE NOCASE AND department_id IS ? AND id <> ?', [name, departmentId, exceptId]);
    },
    personInsert({ name, departmentId, openingBalance }) {
      return store.run('INSERT INTO people (name, department_id, opening_balance, active, created_at) VALUES (?, ?, ?, 1, ?)', [name, departmentId, openingBalance, nowIso()]).lastId;
    },
    personUpdate(id, { name, departmentId, active }) {
      store.run('UPDATE people SET name = ?, department_id = ?, active = ? WHERE id = ?', [name, departmentId, active ? 1 : 0, id]);
    },
    personHistory(id, limit = 5) {
      return store.all('SELECT * FROM entries WHERE person_id = ? AND deleted = 0 ORDER BY id DESC LIMIT ?', [id, limit]);
    },
    hiddenDenoms() { return store.all('SELECT id FROM denominations WHERE hidden = 1').map((r) => r.id); },
    insertLine(entryId, { expenseTypeId, amount, note, sort, voucherNo }) {
      store.run('INSERT INTO voucher_lines (entry_id, expense_type_id, amount, note, sort, voucher_no) VALUES (?, ?, ?, ?, ?, ?)', [entryId, expenseTypeId, amount, note ?? null, sort, voucherNo ?? null]);
    },
    deleteLines(entryId) { store.run('DELETE FROM voucher_lines WHERE entry_id = ?', [entryId]); },
    setRemark(entryId, remark) { store.run('UPDATE entries SET remark = ? WHERE id = ?', [remark ?? null, entryId]); },
    linesOf(entryId) {
      return store.all(`SELECT l.amount, l.note, l.voucher_no AS voucherNo, l.expense_type_id AS expenseTypeId, t.name AS type FROM voucher_lines l JOIN expense_types t ON t.id = l.expense_type_id
        WHERE l.entry_id = ? ORDER BY l.sort`, [entryId]);
    },
    // Vouchers saved without an expense split (to be split later), on days that are not closed yet.
    partyCodes() { return store.all('SELECT code, name FROM party_codes ORDER BY code'); },
    partyCodeUpsert(code, name, at) { store.run('INSERT INTO party_codes (code, name, updated_at) VALUES (?, ?, ?) ON CONFLICT(code) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at', [code, name, at]); },
    unsplitVouchers() {
      return store.all(`SELECT e.id, e.day FROM entries e WHERE e.type = 'voucher' AND e.deleted = 0 AND e.reverses_id IS NULL AND e.cancelled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM voucher_lines l WHERE l.entry_id = e.id)
        AND NOT EXISTS (SELECT 1 FROM day_closes c WHERE c.day = e.day AND c.status = 'closed') ORDER BY e.id`);
    },

    // ---- lists (departments, branches, expense types, bank accounts) ----
    listRows(table) {
      if (!LISTS.includes(table)) throw new Error('Unknown list.');
      return store.all(`SELECT * FROM ${table} ORDER BY active DESC, name COLLATE NOCASE`);
    },
    listFind(table, name) {
      if (!LISTS.includes(table)) throw new Error('Unknown list.');
      return store.get(`SELECT * FROM ${table} WHERE name = ? COLLATE NOCASE`, [name]);
    },
    listGet(table, id) {
      if (!LISTS.includes(table)) throw new Error('Unknown list.');
      return store.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    },
    listInsert(table, name, openingBalance = 0) {
      if (table === 'bank_accounts') return store.run('INSERT INTO bank_accounts (name, opening_balance) VALUES (?, ?)', [name, openingBalance]).lastId;
      if (!LISTS.includes(table)) throw new Error('Unknown list.');
      return store.run(`INSERT INTO ${table} (name) VALUES (?)`, [name]).lastId;
    },
    listUpdate(table, id, { name, active }) {
      if (!LISTS.includes(table)) throw new Error('Unknown list.');
      store.run(`UPDATE ${table} SET name = ?, active = ? WHERE id = ?`, [name, active ? 1 : 0, id]);
    },
    bankBalance(id) {
      const b = store.get('SELECT opening_balance FROM bank_accounts WHERE id = ?', [id]);
      const s = store.get('SELECT COALESCE(SUM(bank_delta), 0) AS s FROM entries WHERE bank_account_id = ? AND deleted = 0', [id]);
      return b ? Number(b.opening_balance) + Number(s.s) : 0;
    },

    // ---- reports (read only) ----
    reportEntries(from, to) {
      return store.all(`SELECT e.*, u.username AS user_name, pe.name AS person_name, COALESCE(e.department_id, pe.department_id) AS dept_id,
        COALESCE(d.name, pd.name) AS department_name, b.name AS branch_name, k.name AS bank_name
        FROM entries e JOIN users u ON u.id = e.user_id LEFT JOIN people pe ON pe.id = e.person_id
        LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN departments pd ON pd.id = pe.department_id
        LEFT JOIN branches b ON b.id = e.branch_id LEFT JOIN bank_accounts k ON k.id = e.bank_account_id
        WHERE e.deleted = 0 AND e.day >= ? AND e.day <= ? ORDER BY e.day, e.id`, [from, to]);
    },
    reportPieces(from, to) {
      return store.all(`SELECT e.day, e.type, e.id AS entry_id, p.denom_id, p.qty FROM entry_pieces p JOIN entries e ON e.id = p.entry_id
        WHERE e.deleted = 0 AND e.day >= ? AND e.day <= ? ORDER BY e.id`, [from, to]);
    },
    openingPieces(day) {
      const out = {};
      for (const r of store.all(`SELECT p.denom_id AS id, SUM(p.qty) AS qty FROM entry_pieces p JOIN entries e ON e.id = p.entry_id
        WHERE e.deleted = 0 AND (e.day < ? OR (e.day = ? AND e.type = 'opening')) GROUP BY p.denom_id`, [day, day])) out[r.id] = Number(r.qty);
      return out;
    },
    reportLines(from, to) {
      return store.all(`SELECT e.id AS entry_id, e.day, e.created_at, pe.name AS person_name, pd.name AS department_name, t.name AS type, l.amount, l.note, l.sort
        FROM voucher_lines l JOIN entries e ON e.id = l.entry_id JOIN expense_types t ON t.id = l.expense_type_id
        LEFT JOIN people pe ON pe.id = e.person_id LEFT JOIN departments pd ON pd.id = COALESCE(e.department_id, pe.department_id)
        WHERE e.deleted = 0 AND e.reverses_id IS NULL AND e.day >= ? AND e.day <= ?
        UNION ALL
        SELECT r.id AS entry_id, r.day, r.created_at, pe.name AS person_name, pd.name AS department_name, t.name AS type, -l.amount AS amount, l.note, l.sort
        FROM entries r JOIN voucher_lines l ON l.entry_id = r.reverses_id JOIN expense_types t ON t.id = l.expense_type_id
        LEFT JOIN people pe ON pe.id = r.person_id LEFT JOIN departments pd ON pd.id = COALESCE(r.department_id, pe.department_id)
        WHERE r.deleted = 0 AND r.reverses_id IS NOT NULL AND r.day >= ? AND r.day <= ?
        ORDER BY 2, 1, 9`, [from, to, from, to]);
    },
    dayClosesRange(from, to) { return store.all('SELECT * FROM day_closes WHERE day >= ? AND day <= ? ORDER BY day', [from, to]); },
    tallyRange(from, to) {
      return store.all(`SELECT t.*, u.username AS user_name FROM tally_checks t JOIN users u ON u.id = t.user_id
        WHERE t.day >= ? AND t.day <= ? ORDER BY t.day, t.id`, [from, to]);
    },
    peopleBalancesAsOf(day) {
      return store.all(`SELECT p.id, p.name, d.name AS department, p.active,
        p.opening_balance + COALESCE((SELECT SUM(e.balance_delta) FROM entries e WHERE e.person_id = p.id AND e.deleted = 0 AND e.day <= ?), 0) AS balance
        FROM people p LEFT JOIN departments d ON d.id = p.department_id ORDER BY p.name COLLATE NOCASE`, [day]);
    },
    banksAsOf(day) {
      return store.all(`SELECT k.id, k.name, k.opening_balance + COALESCE((SELECT SUM(e.bank_delta) FROM entries e
        WHERE e.bank_account_id = k.id AND e.deleted = 0 AND e.day <= ?), 0) AS balance FROM bank_accounts k ORDER BY k.name COLLATE NOCASE`, [day]);
    },

    // ---- audit log ----
    // The audit log is no longer written (0.22.0, data entry). Lines written by earlier versions stay in the table and are not changed.
    audit() {},
    // Lines written before 0.16 have no hash: they are chained once, in order, at start-up. From then on every line is chained when written.
    sealAudit() {
      const rows = store.all('SELECT * FROM audit_log WHERE hash IS NULL ORDER BY id');
      if (!rows.length) return 0;
      const before = store.get('SELECT hash FROM audit_log WHERE hash IS NOT NULL AND id < ? ORDER BY id DESC LIMIT 1', [rows[0].id]);
      let prev = before ? before.hash : null;
      for (const r of rows) { prev = auditHash(prev, r); store.run('UPDATE audit_log SET hash = ? WHERE id = ?', [prev, r.id]); }
      return rows.length;
    },
    // -> { ok, lines, brokenAt } : brokenAt is the first line whose hash does not match (changed, or a line before it was removed).
    verifyAudit() {
      let prev = null; let n = 0; let lastId = 0;
      for (const r of store.all('SELECT * FROM audit_log ORDER BY id')) {
        n += 1;
        if (r.hash === null) return { ok: false, lines: n, brokenAt: Number(r.id), why: 'not sealed' };
        if (Number(r.id) !== lastId + 1 && lastId !== 0) return { ok: false, lines: n, brokenAt: Number(r.id), why: `lines ${lastId + 1} to ${Number(r.id) - 1} are missing` };
        const want = auditHash(prev, r);
        if (want !== r.hash) return { ok: false, lines: n, brokenAt: Number(r.id), why: 'the line was changed' };
        prev = r.hash; lastId = Number(r.id);
      }
      return { ok: true, lines: n, brokenAt: null };
    },
    auditRow(id) { return store.get('SELECT a.*, u.username AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.id = ?', [id]); },
    auditRows({ from = null, to = null, userId = null, action = null, limit = 2000 } = {}) {
      return store.all(`SELECT a.*, u.username AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        WHERE (? IS NULL OR substr(a.at, 1, 10) >= ?) AND (? IS NULL OR substr(a.at, 1, 10) <= ?) AND (? IS NULL OR a.user_id = ?) AND (? IS NULL OR a.action LIKE ?)
        ORDER BY a.id DESC LIMIT ?`, [from, from, to, to, userId, userId, action, action ? `%${action}%` : null, limit]);
    },
    recentAudit(limit = 50) {
      return store.all('SELECT id, at, user_id, action, table_name, row_id, before_json, after_json FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
    },
  };
}

module.exports = { createRepo };
