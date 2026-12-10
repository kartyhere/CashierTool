'use strict';
// Audit (0.16.0): nothing is ever deleted. A wrong entry is cancelled by a separate entry that takes its amounts back out
// (dated the day it is cancelled); voucher edits keep every version; a closed month never reopens; vouchers carry a serial
// number; auditors see everything and change nothing; the audit log is chained so a change made outside the app shows.
const { DENOMS, BY_ID } = require('../core/denoms');
const { UserError } = require('../errors');

const CANCELLABLE = ['opening', 'cash_in', 'voucher', 'settle', 'bank_deposit', 'exchange'];
const TYPE_LABEL = { opening: 'Opening count', voucher: 'Voucher', cash_in: 'Cash in', bank_deposit: 'Bank deposit', exchange: 'Exchange', settle: 'Settle', count_adjust: 'Count adjustment' };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const pad = (n) => String(n).padStart(2, '0');

// The financial year of a day: April to March. 2026-11-17 -> { start: 2026, label: '26-27' }.
function fyOf(day) {
  const y = Number(day.slice(0, 4)); const m = Number(day.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return { start, label: `${pad(start % 100)}-${pad((start + 1) % 100)}` };
}
function serialText({ prefix, yearMode, digits }, day, n) {
  const parts = [prefix || null, yearMode === 'fy' ? fyOf(day).label : null, String(n).padStart(digits, '0')].filter(Boolean);
  return parts.join('/');
}

// The number register: every numbered entry of every series, to filter, sort and export.
const REGISTER_COLUMNS = [
  ['seriesLabel', 'Series', 'text'], ['no', 'No.', 'text'], ['day', 'Date', 'text'], ['time', 'Time', 'text'], ['kind', 'Kind', 'text'],
  ['party', 'Payee / received from', 'text'], ['department', 'Department', 'text'], ['amount', 'Amount', 'money'],
  ['paid', 'Cash paid', 'money'], ['received', 'Cash received', 'money'], ['details', 'Reference / remark', 'text'], ['status', 'Status', 'text'], ['by', 'By', 'text'],
];
// CD/26-27/0001, CD/26-27/0002, CD/26-27/0003 -> 'CD/26-27/0001–0003'
function numbersLabel(list) {
  const serials = (list || []).map((n) => (typeof n === 'string' ? n : n.serial));
  if (serials.length < 2) return serials[0] || '';
  const first = serials[0]; const last = serials[serials.length - 1];
  const cut = first.lastIndexOf('/') + 1;
  const tail = cut && last.slice(0, cut) === first.slice(0, cut) ? last.slice(cut) : last;
  const consecutive = serials.every((x, i) => i === 0 || Number(/(\d+)$/.exec(x)[1]) === Number(/(\d+)$/.exec(serials[i - 1])[1]) + 1);
  return consecutive ? `${first}–${tail}` : serials.join(', ');
}
// Before / after of an audit line as a list of fields, so it can be read as a table, not as raw JSON.
const fieldWord = (k) => String(k).replace(/_json$/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
// Plain words for a value: lists of records read "type Courier, amount 300 | …", ids and empty values left out.
const plainPairs = (o) => Object.entries(o).filter(([k, x]) => x !== null && x !== undefined && x !== '' && !/(^id$|Id$|_id$|^sort$)/.test(k))
  .map(([k, x]) => `${fieldWord(k).toLowerCase()} ${x && typeof x === 'object' ? JSON.stringify(x) : x}`).join(', ');
const valueText = (v) => (v === null || v === undefined ? '' : Array.isArray(v)
  ? v.map((x) => (x && typeof x === 'object' ? plainPairs(x) : String(x))).join(' | ')
  : typeof v === 'object' ? plainPairs(v) : String(v));
function auditChanges(beforeJson, afterJson) {
  const parse = (j) => { if (!j) return null; try { const v = JSON.parse(j); return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }; } catch { return { value: j }; } };
  let b = parse(beforeJson); const a = parse(afterJson);
  const hide = (k) => ['pass_hash', 'hash'].includes(k);
  const listOf = (o) => Object.keys(o || {}).filter((k) => !hide(k)).map((k) => ({ field: fieldWord(k), value: valueText(o[k]) })).filter((r) => r.value !== '');
  const cut = (t) => (t.length > 40 ? `${t.slice(0, 39)}…` : t);
  // before and after describe different things (e.g. a cancellation: the entry, then the cancellation): shown apart
  if (b && a && Object.keys(a).filter((k) => k in b).length * 2 < Object.keys(a).length) {
    const after = listOf(a);
    return { kind: 'apart', before: listOf(b), after, rows: [], summary: after.slice(0, 4).map((r) => `${r.field}: ${cut(r.value)}`).join('; ') };
  }
  const keys = [...new Set([...Object.keys(b || {}), ...Object.keys(a || {})])].filter((k) => !hide(k));
  const rows = keys.map((k) => {
    const x = b ? valueText(b[k]) : ''; const y = a ? valueText(a[k]) : '';
    return { field: fieldWord(k), before: x, after: y, changed: Boolean(b && a) && x !== y };
  }).filter((r) => r.before !== '' || r.after !== '');
  const changed = rows.filter((r) => r.changed);
  const summary = b && a
    ? (changed.length ? changed.slice(0, 3).map((r) => `${r.field}: ${cut(r.before) || '—'} → ${cut(r.after) || '—'}`).join('; ') + (changed.length > 3 ? `; +${changed.length - 3} more` : '') : 'no change in the fields')
    : rows.slice(0, 4).map((r) => `${r.field}: ${cut(a ? r.after : r.before)}`).join('; ') + (rows.length > 4 ? '; …' : '');
  return { rows, summary, kind: b && a ? 'changed' : a ? 'new' : b ? 'removed' : 'none' };
}
const SOURCE_WORD = { customer: 'Customer', branch: 'Branch', department: 'Department', bank_withdrawal: 'Bank withdrawal', other: 'Other' };

function install(LedgerService) {
  const { text, id: needId } = require('./service');
  const P = LedgerService.prototype;

  // An auditor sees everything and changes nothing. Every write path calls this (the page is also told before it tries).
  P._writer = function () {
    const s = this.auth.requireSession();
    if (s.role === 'auditor') throw new UserError('An auditor can view everything but cannot change anything.', 'READ_ONLY');
    return s;
  };
  P._monthClosedFor = function (day) { return this.repo.monthIsClosed(day.slice(0, 7)); };

  // ---- serial numbers: two series, vouchers (CD/26-27/0001) and receipts (RC/26-27/0001) ----
  // Each has its own prefix, year choice, digits and next number. The two prefixes must differ, so numbers never collide.
  const SERIES = {
    voucher: { keys: ['serial_prefix', 'serial_year', 'serial_digits'], next: 'serial_next', prefix: 'CD', word: 'payment voucher' },
    receipt: { keys: ['receipt_prefix', 'receipt_year', 'receipt_digits'], next: 'receipt_next', prefix: 'RC', word: 'cash receipt' },
  };
  // bank:<id> — one contra series per own bank account: cash deposited into it and cash withdrawn from it.
  const seriesOf = (name) => {
    const s0 = SERIES[name || 'voucher']; if (s0) return s0;
    const m = /^bank:(\d+)$/.exec(String(name || ''));
    if (!m) throw new UserError('Choose a numbering series.');
    const id = m[1];
    return { keys: [`bank_${id}_prefix`, `bank_${id}_year`, `bank_${id}_digits`], next: `bank_${id}_next`, prefix: `CT${id}`, word: 'contra entry', bankId: Number(id) };
  };
  P._seriesNames = function () { return ['voucher', 'receipt', ...this.repo.listRows('bank_accounts').map((b) => `bank:${b.id}`)]; };
  P._seriesLabel = function (name) {
    if (name === 'voucher') return 'Payment vouchers';
    if (name === 'receipt') return 'Cash receipts';
    const b = this.repo.listGet('bank_accounts', seriesOf(name).bankId);
    return `Contra · ${b ? b.name : 'bank'}`;
  };
  // Which series an entry belongs to (null: not numbered).
  P._seriesFor = function (e) {
    if (e.type === 'voucher') return 'voucher';
    if (e.type === 'bank_deposit' && e.bank_account_id) return `bank:${e.bank_account_id}`;
    if (e.type === 'cash_in' && e.source === 'bank_withdrawal' && e.bank_account_id) return `bank:${e.bank_account_id}`;
    if (e.type === 'cash_in' || (e.type === 'settle' && e.cash_delta > 0)) return 'receipt';
    return null;
  };
  P.serialSettings = function (series = 'voucher') {
    const S = seriesOf(series);
    const digits = Number(this.repo.getSetting(S.keys[2], '4'));
    return {
      prefix: this.repo.getSetting(S.keys[0], S.prefix),
      yearMode: this.repo.getSetting(S.keys[1], 'fy') === 'none' ? 'none' : 'fy',
      digits: Number.isInteger(digits) && digits >= 3 && digits <= 8 ? digits : 4,
    };
  };
  const scopeKey = (series, cfg, day) => `${seriesOf(series).next}:${cfg.yearMode === 'fy' ? fyOf(day).label : 'all'}`;
  P._nextSerialNumber = function (cfg, day, series = 'voucher') {
    const n = Number(this.repo.getSetting(scopeKey(series, cfg, day), '1'));
    return Number.isInteger(n) && n >= 1 ? n : 1;
  };
  // Called inside the entry's transaction: the number is taken and the counter moves on together, or neither happens.
  P._takeSerial = function (day, series = 'voucher') {
    const cfg = this.serialSettings(series);
    let n = this._nextSerialNumber(cfg, day, series);
    let serial = serialText(cfg, day, n);
    while (this.repo.serialTaken(serial)) { n += 1; serial = serialText(cfg, day, n); }
    this.repo.setSetting(scopeKey(series, cfg, day), String(n + 1));
    return serial;
  };
  // Every series with its settings and the next number, for Settings → Numbering.
  P.serialList = function () {
    this.auth.requireSession();
    const day = this.today();
    return { year: fyOf(day).label, series: this._seriesNames().map((name) => {
      const cfg = this.serialSettings(name); const next = this._nextSerialNumber(cfg, day, name);
      return { series: name, label: this._seriesLabel(name), ...cfg, next, preview: serialText(cfg, day, next), year: fyOf(day).label };
    }) };
  };
  P.serialGet = function (input = {}) {
    this.auth.requireSession();
    const series = (input && input.series) || 'voucher';
    const cfg = this.serialSettings(series); const day = this.today();
    const next = this._nextSerialNumber(cfg, day, series);
    return { series, label: this._seriesLabel(series), ...cfg, next, preview: serialText(cfg, day, next), year: fyOf(day).label };
  };
  P.serialSave = function (input) {
    const s = this.auth.requireRole('admin');
    if (!input || typeof input !== 'object') throw new UserError('Nothing to save.');
    const series = input.series || 'voucher'; const S = seriesOf(series);
    const prefix = typeof input.prefix === 'string' ? input.prefix.trim().toUpperCase() : '';
    if (prefix.length > 10 || !/^[A-Z0-9-]*$/.test(prefix)) throw new UserError('The prefix may have up to 10 letters, digits or dashes.');
    if (S.bankId && !this.repo.listGet('bank_accounts', S.bankId)) throw new UserError('That bank account is not in the list.');
    const clash = this._seriesNames().find((o) => o !== series && this.serialSettings(o).prefix === prefix);
    if (clash) throw new UserError(`The prefix ${prefix || '(empty)'} is already used by ${this._seriesLabel(clash)}. Each series needs its own prefix, so the numbers never clash.`);
    if (!['fy', 'none'].includes(input.yearMode)) throw new UserError('Choose whether the year is in the number.');
    if (!Number.isInteger(input.digits) || input.digits < 3 || input.digits > 8) throw new UserError('The number of digits must be from 3 to 8.');
    const cfg = { prefix, yearMode: input.yearMode, digits: input.digits };
    const day = this.today();
    return this.store.transaction(() => {
      const before = { series, ...this.serialSettings(series), next: this._nextSerialNumber(this.serialSettings(series), day, series) };
      const current = this._nextSerialNumber(cfg, day, series);
      let next = current;
      if (input.next !== undefined && input.next !== null) {
        if (!Number.isInteger(input.next) || input.next < 1 || input.next > 99999999) throw new UserError('The next number must be a whole number.');
        if (input.next < current) throw new UserError(`The next number can only move forward (it is ${current} now). Numbers already used are never given again.`);
        next = input.next;
      }
      if (String(next).length > cfg.digits) throw new UserError(`The next number ${next} needs more than ${cfg.digits} digits.`);
      this.repo.setSetting(S.keys[0], cfg.prefix);
      this.repo.setSetting(S.keys[1], cfg.yearMode);
      this.repo.setSetting(S.keys[2], String(cfg.digits));
      this.repo.setSetting(scopeKey(series, cfg, day), String(next));
      this.repo.audit({ userId: s.userId, action: 'serial_settings', table: 'settings', before, after: { series, ...cfg, next } });
      return { series, ...cfg, next, preview: serialText(cfg, day, next) };
    });
  };
  // ---- number register ----
  // filters: { series: 'all' | name, from, to, q, status: 'all'|'active'|'cancelled', min, max, sort: column key, dir: 'asc'|'desc' }
  P.seriesRegister = function (f = {}) {
    this.auth.requireSession();
    const dayOk = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
    const today = this.today();
    const from = dayOk(f.from) ? f.from : `${today.slice(0, 7)}-01`; const to = dayOk(f.to) ? f.to : today;
    if (from > to) throw new UserError('The first date is after the last date.');
    const series = f.series && f.series !== 'all' ? f.series : 'all';
    if (series !== 'all') seriesOf(series);
    const q = typeof f.q === 'string' ? f.q.trim().toLowerCase().slice(0, 80) : '';
    const status = ['active', 'cancelled'].includes(f.status) ? f.status : 'all';
    const num = (v) => (v === undefined || v === null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    const min = num(f.min); const max = num(f.max);
    const cols = REGISTER_COLUMNS.map((c) => c[0]);
    const sort = cols.includes(f.sort) ? f.sort : 'no'; const dir = f.dir === 'desc' ? -1 : 1;
    const labels = new Map(this._seriesNames().map((n) => [n, this._seriesLabel(n)]));
    const numbers = this.repo.numbersByEntry();
    const all = this.repo.reportEntries(from, to).filter((e) => e.serial && !e.reverses_id).flatMap((e) => {
      const name = this._seriesFor(e) || 'receipt';
      const d = Number(e.cash_delta);
      const party = e.type === 'voucher' || e.type === 'settle' ? e.person_name
        : e.type === 'bank_deposit' ? `Cash deposited into ${e.bank_name || 'bank'}`
          : e.source === 'bank_withdrawal' ? `Cash withdrawn from ${e.bank_name || 'bank'}`
            : [SOURCE_WORD[e.source], e.branch_name, e.source === 'department' ? e.department_name : null, e.party_name].filter(Boolean).join(' · ');
      const kind = e.type === 'voucher' ? 'Payment voucher' : e.type === 'bank_deposit' ? 'Contra: cash to bank' : e.source === 'bank_withdrawal' ? 'Contra: bank to cash'
        : e.type === 'settle' ? 'Receipt: collected from a person' : 'Cash receipt';
      const base = { id: e.id, series: name, seriesLabel: labels.get(name) || name, day: e.day, time: new Date(e.created_at).toTimeString().slice(0, 5),
        kind, party: party || '', department: e.department_name || '', status: e.cancelled_at ? 'CANCELLED' : 'Active', by: e.user_name };
      const nums = numbers.get(Number(e.id)) || [{ serial: e.serial, part: 1, amount: e.type === 'voucher' ? Number(e.voucher_amount) : Math.abs(d) }];
      const note = [e.reference && `Ref ${e.reference}`, e.remark].filter(Boolean).join(' · ');
      // several vouchers paid out together: one row per voucher number; the cash moved shows once, on the first
      return nums.map((n, i) => ({ ...base, no: n.serial, amount: Number(n.amount),
        paid: i === 0 && d < 0 ? -d : null, received: i === 0 && d > 0 ? d : null,
        details: [nums.length > 1 ? `Voucher ${i + 1} of ${nums.length} paid together (${numbersLabel(nums)}: ₹${nums.reduce((t, x) => t + Number(x.amount), 0).toLocaleString('en-IN')}${i === 0 && d < 0 ? `, cash ₹${(-d).toLocaleString('en-IN')}` : ''})` : '', note].filter(Boolean).join(' · ') }));
    });
    const numOf = (no) => { const m = /(\d+)$/.exec(no); return m ? Number(m[1]) : 0; };
    const rows = all.filter((r) => (series === 'all' || r.series === series)
      && (status === 'all' || (status === 'cancelled') === (r.status === 'CANCELLED'))
      && (min === null || r.amount >= min) && (max === null || r.amount <= max)
      && (!q || [r.no, r.party, r.department, r.details, r.kind, r.by].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => {
        let x = a[sort]; let y = b[sort];
        if (sort === 'no') { x = `${a.no.replace(/\d+$/, '')}|${String(numOf(a.no)).padStart(10, '0')}`; y = `${b.no.replace(/\d+$/, '')}|${String(numOf(b.no)).padStart(10, '0')}`; }
        if (sort === 'day') { x = `${a.day} ${a.time}`; y = `${b.day} ${b.time}`; }
        if (x === null || x === undefined) x = typeof y === 'number' ? -Infinity : '';
        if (y === null || y === undefined) y = typeof x === 'number' ? -Infinity : '';
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * dir || a.id - b.id;
      });
    const summary = this._seriesNames().filter((n) => series === 'all' || n === series).map((n) => {
      const list = rows.filter((r) => r.series === n);
      const nums = list.map((r) => numOf(r.no));
      return { series: n, label: labels.get(n), count: list.length, first: list.length ? list.reduce((a, r) => (numOf(r.no) < numOf(a.no) ? r : a)).no : '',
        last: list.length ? list.reduce((a, r) => (numOf(r.no) > numOf(a.no) ? r : a)).no : '',
        amount: list.filter((r) => r.status !== 'CANCELLED').reduce((t, r) => t + r.amount, 0), cancelled: list.filter((r) => r.status === 'CANCELLED').length,
        missing: nums.length ? (Math.max(...nums) - Math.min(...nums) + 1) - new Set(nums).size : 0 };
    });
    return { from, to, series, status, q, min, max, sort, dir: dir === 1 ? 'asc' : 'desc', columns: REGISTER_COLUMNS.map(([key, label, kind]) => ({ key, label, kind })),
      seriesList: [...labels].map(([name, label]) => ({ name, label })), summary, rows,
      totals: { amount: rows.filter((r) => r.status !== 'CANCELLED').reduce((t, r) => t + r.amount, 0), paid: rows.reduce((t, r) => t + (r.paid || 0), 0), received: rows.reduce((t, r) => t + (r.received || 0), 0) } };
  };
  P.seriesRegisterReport = function (f = {}) {
    const r = this.seriesRegister(f);
    const col = (key, label, kind = 'text') => ({ key, label, kind });
    const filt = [r.series === 'all' ? 'all series' : (r.seriesList.find((x) => x.name === r.series) || {}).label, r.status !== 'all' ? r.status : '', r.q ? `"${r.q}"` : '',
      r.min !== null ? `from ₹${r.min}` : '', r.max !== null ? `up to ₹${r.max}` : ''].filter(Boolean).join(' · ');
    return { title: 'Number register', subtitle: `${r.from === r.to ? r.from : `${r.from} to ${r.to}`} · ${filt}`, fileName: `CashDesk-NumberRegister-${r.from}_to_${r.to}`,
      sections: [
        { heading: 'Series', columns: [col('label', 'Series'), col('count', 'Entries', 'int'), col('first', 'First'), col('last', 'Last'), col('cancelled', 'Cancelled', 'int'), col('missing', 'Missing numbers', 'int'), col('amount', 'Amount (not cancelled)', 'money')],
          rows: r.summary, totals: { count: r.summary.reduce((t, x) => t + x.count, 0), amount: r.summary.reduce((t, x) => t + x.amount, 0) } },
        { heading: `Entries (sorted by ${(r.columns.find((c) => c.key === r.sort) || {}).label}, ${r.dir === 'asc' ? 'ascending' : 'descending'})`, columns: r.columns, rows: r.rows, totals: r.totals }] };
  };

  // Numbers missing between the first and last of each series (a skip happens only when an admin moves the next number forward).
  P.serialGaps = function () {
    this.auth.requireSession();
    const series = new Map();
    for (const r of this.repo.serialsAll()) {
      const m = /^(.*?)(\d+)$/.exec(r.serial); if (!m) continue;
      const list = series.get(m[1]) || []; list.push(Number(m[2])); series.set(m[1], list);
    }
    const out = [];
    for (const [head, nums] of series) {
      const have = new Set(nums); const lo = Math.min(...nums); const hi = Math.max(...nums); const missing = [];
      for (let n = lo; n <= hi && missing.length < 500; n++) if (!have.has(n)) missing.push(n);
      out.push({ series: head.replace(/\/$/, '') || '(no prefix)', first: lo, last: hi, count: nums.length, missing });
    }
    return { series: out };
  };

  // ---- voucher versions ----
  P._voucherSnapshot = function (e, lines = null) {
    return { day: e.day, serial: e.serial || null, person: e.person_id ? (this.repo.personGet(e.person_id) || {}).name || null : null, amount: e.voucher_amount,
      parts: e.parts_json ? JSON.parse(e.parts_json) : null, remark: e.remark || null,
      lines: (lines || this.repo.linesOf(e.id)).map((l) => ({ voucherNo: l.voucherNo ?? null, type: l.type, amount: l.amount, note: l.note || null })) };
  };
  // A voucher saved before 0.16 has no version 1 yet: it is written from what is stored, with its own date and user, before the first edit.
  P._ensureFirstVersion = function (e) {
    if (this.repo.versionsOf(e.id).length) return;
    this.repo.insertVersion(e.id, e.user_id, this._voucherSnapshot(e), e.created_at);
  };
  P.entryVersions = function ({ id: entryId, a, b } = {}) {
    this.auth.requireSession();
    needId(entryId, 'an entry');
    const e = this.repo.entryFull(entryId);
    if (!e) throw new UserError('That entry was not found.');
    const versions = this.repo.versionsOf(entryId);
    if (!versions.length) return { id: entryId, serial: e.serial, versions: [], compare: null };
    const pick = (n, fallback) => versions.find((v) => v.version === n) || fallback;
    const va = pick(a, versions[0]); const vb = pick(b, versions[versions.length - 1]);
    const rows = [];
    const add = (field, x, y) => rows.push({ field, before: x ?? '', after: y ?? '', changed: String(x ?? '') !== String(y ?? '') });
    add('Amount', va.data.amount, vb.data.amount); add('Person', va.data.person, vb.data.person); add('Remark', va.data.remark, vb.data.remark);
    const lt = (l) => (l ? `${l.voucherNo && va.data.parts ? `V${l.voucherNo} ` : ''}${l.type} ₹${l.amount}${l.note ? ` (${l.note})` : ''}` : '');
    for (let i = 0; i < Math.max(va.data.lines.length, vb.data.lines.length); i++) add(`Line ${i + 1}`, lt(va.data.lines[i]), lt(vb.data.lines[i]));
    return { id: entryId, serial: e.serial, versions: versions.map((v) => ({ version: v.version, at: v.at, user: v.user })), compare: { a: va.version, b: vb.version, aAt: va.at, bAt: vb.at, aUser: va.user, bUser: vb.user, rows } };
  };

  // ---- cancel: never delete. A separate entry, dated today, takes the amounts back out; the original stays, marked. ----
  P.cancelEntry = function ({ id: entryId, reason } = {}) {
    const s = this._writer();
    needId(entryId, 'an entry');
    const why = text(reason, 200, 'The reason');
    if (!why || why.length < 3) throw new UserError('Write why this entry is cancelled.');
    if (!this._mayEdit(s)) throw new UserError('You do not have permission to cancel entries. Ask an admin.', 'FORBIDDEN');
    return this.store.transaction(() => {
      const e = this.repo.getEntry(entryId);
      if (!e || e.deleted) throw new UserError('That entry was not found.');
      if (e.reverses_id) throw new UserError('This is itself a cancellation. It cannot be cancelled.');
      if (e.cancelled_at) throw new UserError('That entry is already cancelled.');
      if (!CANCELLABLE.includes(e.type)) throw new UserError('This kind of entry cannot be cancelled.');
      const day = this._openDay({});
      const pieces = this.repo.piecesOf(entryId);
      const back = {};
      const counts = this.repo.drawerCounts();
      for (const [denom, qty] of Object.entries(pieces)) {
        back[denom] = -qty;
        if ((counts[denom] || 0) - qty < 0) throw new UserError(`Cannot cancel: the drawer would have fewer than 0 of ${BY_ID[denom].label}. Some of these notes were paid out later.`, 'DRAWER_NEGATIVE');
      }
      const label = e.serial ? `${TYPE_LABEL[e.type]} ${e.serial}` : `${TYPE_LABEL[e.type]} #${e.id} of ${e.day}`;
      const revId = this.repo.insertEntry({
        day, userId: s.userId, type: e.type, source: e.source, personId: e.person_id, branchId: e.branch_id, departmentId: e.department_id, bankAccountId: e.bank_account_id,
        partyName: e.party_name, voucherAmount: e.voucher_amount === null ? null : -e.voucher_amount, cashDelta: -e.cash_delta, balanceDelta: -e.balance_delta, bankDelta: -e.bank_delta,
        reference: e.reference, remark: `CANCELS ${label}: ${why}`, flag: 'cancellation', reversesId: e.id,
      });
      this.repo.insertPieces(revId, back);
      // The expense lines are not copied: reports take the original's lines back out on the cancellation's day (repo.reportLines).
      this.repo.markCancelled(e.id);
      this.repo.audit({ userId: s.userId, action: 'entry_cancel', table: 'entries', rowId: e.id, before: { ...e, pieces }, after: { cancellationId: revId, day, reason: why } });
      return { id: e.id, cancellationId: revId, day };
    });
  };
  P.deleteEntry = function () { throw new UserError('Entries are never deleted. Cancel the entry instead.', 'NO_DELETE'); };

  // ---- reading: one entry in full, and the cancelled list ----
  const issuedTo = (e) => e.person_name || e.party_name || e.branch_name || e.department_name || e.bank_name || '';
  P.entryDetail = function ({ id: entryId } = {}) {
    this.auth.requireSession();
    needId(entryId, 'an entry');
    const e = this.repo.entryFull(entryId);
    if (!e) throw new UserError('That entry was not found.');
    const rev = this.repo.reversalOf(e.id);
    const legacy = e.deleted ? this.repo.deleteAuditOf(e.id) : null;
    const of = e.reverses_id ? this.repo.getEntry(e.reverses_id) : null;
    return {
      id: e.id, serial: numbersLabel(this.repo.numbersOf(e.id)) || e.serial, numbers: this.repo.numbersOf(e.id), day: e.day, at: e.created_at, user: e.user_name, type: e.type, typeLabel: TYPE_LABEL[e.type] || e.type, source: e.source,
      issuedTo: issuedTo(e), person: e.person_name, branch: e.branch_name, department: e.department_name, bank: e.bank_name, partyName: e.party_name,
      voucherAmount: e.voucher_amount, cashDelta: e.cash_delta, balanceDelta: e.balance_delta, bankDelta: e.bank_delta, reference: e.reference, remark: e.remark, flag: e.flag,
      parts: e.parts_json ? JSON.parse(e.parts_json) : null, lines: this.repo.linesOf(e.id), pieces: this.repo.piecesOf(e.id),
      status: e.deleted ? 'deleted before audit' : e.cancelled_at ? 'cancelled' : e.reverses_id ? 'cancellation' : 'active',
      cancelled: rev ? { at: rev.created_at, day: rev.day, entryId: rev.id, user: (this.repo.entryFull(rev.id) || {}).user_name, reason: (rev.remark || '').replace(/^CANCELS [^:]*: /, '') }
        : legacy ? { at: legacy.at, day: legacy.at.slice(0, 10), entryId: null, user: legacy.user_name, reason: 'Deleted with the old Delete key (before 0.16)' } : null,
      cancels: of ? { id: of.id, serial: of.serial, day: of.day } : null,
      versions: this.repo.versionsOf(e.id).length, monthClosed: this._monthClosedFor(e.day),
    };
  };
  P.cancelledList = function ({ from = null, to = null } = {}) {
    this.auth.requireSession();
    const rows = this.repo.cancelledEntries().map((e) => {
      const legacy = e.deleted ? this.repo.deleteAuditOf(e.id) : null;
      const at = e.rev_at || (legacy && legacy.at) || e.cancelled_at || e.created_at;
      return { id: e.id, serial: e.serial, cancelledAt: at, cancelledDay: e.rev_day || at.slice(0, 10), cancelledBy: e.rev_user || (legacy && legacy.user_name) || '',
        type: e.type, typeLabel: TYPE_LABEL[e.type] || e.type, issuedTo: issuedTo(e), amount: e.voucher_amount || Math.abs(e.cash_delta), legacy: Boolean(e.deleted) };
    }).filter((r) => (!from || r.cancelledDay >= from) && (!to || r.cancelledDay <= to));
    return { rows, total: rows.reduce((t, r) => t + r.amount, 0) };
  };

  // ---- month close: never reopens ----
  P.monthsList = function () {
    const s = this.auth.requireSession();
    const closed = new Map(this.repo.monthCloses().map((m) => [m.month, m]));
    const current = this.today().slice(0, 7);
    const months = [...new Set([...this.repo.monthsWithEntries(), ...closed.keys()])].sort().reverse();
    return {
      mayClose: s.role === 'admin', current,
      months: months.map((m) => {
        const c = closed.get(m);
        const open = this.repo.daysOfMonth(m).filter((d) => !this.repo.dayIsClosed(d));
        return { month: m, closed: Boolean(c), closedAt: c ? c.closed_at : null, closedBy: c ? c.user_name : null, summary: c ? JSON.parse(c.summary_json) : null, openDays: open };
      }),
    };
  };
  P.closeMonth = function ({ month } = {}) {
    const s = this.auth.requireRole('admin');
    if (typeof month !== 'string' || !MONTH.test(month)) throw new UserError('Choose a month.');
    if (month >= this.today().slice(0, 7)) throw new UserError('Only a month that has ended can be closed.');
    return this.store.transaction(() => {
      if (this.repo.monthIsClosed(month)) throw new UserError('That month is already closed.');
      const earlier = this.repo.monthsWithEntries().filter((m) => m < month && !this.repo.monthIsClosed(m)).sort();
      if (earlier.length) throw new UserError(`Close ${earlier[0]} first. Months are closed in order.`);
      const days = this.repo.daysOfMonth(month);
      const open = days.filter((d) => !this.repo.dayIsClosed(d));
      if (open.length) throw new UserError(`These days are not closed yet: ${open.join(', ')}. Close them first (Day close).`);
      const entries = this.repo.reportEntries(`${month}-01`, `${month}-31`);
      const summary = {
        days: days.length, entries: entries.length,
        vouchers: entries.filter((e) => e.type === 'voucher' && !e.reverses_id).length,
        cancellations: entries.filter((e) => e.reverses_id).length,
        cashIn: entries.reduce((t, e) => t + (e.cash_delta > 0 ? e.cash_delta : 0), 0),
        cashOut: entries.reduce((t, e) => t + (e.cash_delta < 0 ? -e.cash_delta : 0), 0),
        lastDay: days[days.length - 1] || null,
        drawerAtEnd: days.length ? DENOMS.reduce((t, d) => t + d.value * (this.repo.piecesAsOf(days[days.length - 1])[d.id] || 0), 0) : null,
      };
      this.repo.insertMonthClose({ month, userId: s.userId, summary });
      this.repo.audit({ userId: s.userId, action: 'month_close', table: 'month_closes', after: { month, ...summary } });
      return { month, summary };
    });
  };

  // ---- the audit log ----
  const ACTION_LABEL = { sign_in: 'Signed in', sign_in_failed: 'Wrong sign-in', entry_save: 'Entry saved', entry_cancel: 'Entry cancelled', entry_delete: 'Entry deleted (before 0.16)',
    voucher_split_edit: 'Voucher edited', month_close: 'Month closed', day_close: 'Day closed', day_reopen: 'Day reopened', serial_settings: 'Serial number settings', settings_change: 'Settings changed' };
  P.auditLog = function ({ from = null, to = null, userId = null, action = null } = {}) {
    this.auth.requireSession();
    const dayOk = (d) => d === null || d === '' || (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (!dayOk(from) || !dayOk(to)) throw new UserError('Choose valid dates.');
    if (userId !== null && userId !== '' && !Number.isInteger(userId)) throw new UserError('Choose a user.');
    if (action !== null && (typeof action !== 'string' || action.length > 40)) throw new UserError('The action filter is not valid.');
    const rows = this.repo.auditRows({ from: from || null, to: to || null, userId: userId || null, action: action ? action.trim() : null }).map((r) => ({
      id: Number(r.id), at: r.at, user: r.user_name || '', action: r.action, label: ACTION_LABEL[r.action] || r.action.replace(/_/g, ' '),
      table: r.table_name, rowId: r.row_id, before: r.before_json, after: r.after_json, summary: auditChanges(r.before_json, r.after_json).summary,
    }));
    return { rows, users: this.repo.usersAll().map((u) => ({ id: u.id, username: u.username, role: u.role })), check: this.repo.verifyAudit() };
  };
  // One log line in full: every field, before and after side by side, changed ones marked.
  P.auditLine = function ({ id: lineId } = {}) {
    this.auth.requireSession();
    needId(lineId, 'a log line');
    const r = this.repo.auditRow(lineId);
    if (!r) throw new UserError('That log line was not found.');
    const c = auditChanges(r.before_json, r.after_json);
    return { id: Number(r.id), at: r.at, user: r.user_name || '', label: ACTION_LABEL[r.action] || r.action.replace(/_/g, ' '), action: r.action, table: r.table_name, rowId: r.row_id, kind: c.kind, rows: c.rows, before: c.before || null, after: c.after || null };
  };
  P.auditCheck = function () { this.auth.requireSession(); return this.repo.verifyAudit(); };
  // The same rows as tables for PDF / Excel (the shape every report uses).
  P.auditReport = function (filters = {}) {
    const r = this.auditLog(filters);
    const col = (key, label, kind = 'text') => ({ key, label, kind });
    const check = r.check.ok ? `Chain intact (${r.check.lines} lines)` : `CHAIN BROKEN at line ${r.check.brokenAt}: ${r.check.why}`;
    return { title: 'Audit log', subtitle: `${filters.from || 'start'} to ${filters.to || 'today'} · ${check}`, fileName: `AuditLog-${this.today()}`,
      sections: [{ heading: null, columns: [col('id', 'No', 'int'), col('at', 'When'), col('user', 'User'), col('label', 'Action'), col('row', 'Row'), col('summary', 'What changed'), col('before', 'Before'), col('after', 'After')],
        rows: r.rows.map((x) => ({ id: x.id, at: new Date(x.at).toLocaleString('en-IN'), user: x.user, label: x.label, row: x.table ? `${x.table} ${x.rowId ?? ''}` : '', summary: x.summary, before: (x.before || '').slice(0, 300), after: (x.after || '').slice(0, 300) })) }] };
  };
}

module.exports = { install, fyOf, serialText, numbersLabel, auditChanges, CANCELLABLE, REGISTER_COLUMNS };
