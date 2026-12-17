'use strict';
// Numbers, the number register, entry details and Delete. (Until 0.21 this file also held the audit rules: cancellations,
// voucher versions, month close and the audit log. Since 0.22.0 Cash Desk is a data entry book and those rules are gone;
// what they stored stays in the database and still shows in Entries and the reports.)
const { UserError } = require('../errors');

const TYPE_LABEL = { opening: 'Opening count', voucher: 'Voucher', cash_in: 'Cash in', bank_deposit: 'Bank deposit', exchange: 'Exchange', settle: 'Settle', count_adjust: 'Count adjustment' };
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
const SOURCE_WORD = { customer: 'Customer', branch: 'Branch', department: 'Department', bank_withdrawal: 'Bank withdrawal', other: 'Other' };

function install(LedgerService) {
  const { id: needId } = require('./service');
  const P = LedgerService.prototype;

  // An auditor sees everything and changes nothing. Every write path calls this (the page is also told before it tries).
  P._writer = function () {
    const s = this.auth.requireSession();
    if (s.role === 'auditor') throw new UserError('An auditor can view everything but cannot change anything.', 'READ_ONLY');
    return s;
  };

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

  // ---- delete (0.22.0, data entry) ----
  // A wrong entry is deleted: it is marked deleted and drops out of the drawer, every balance, the cash book and the reports.
  // The row itself stays in the file (nothing is ever removed from the database). An old cancellation pair goes together,
  // so deleting one half never brings the other half's amount back.
  P.deleteEntry = function ({ id: entryId } = {}) {
    const s = this._writer();
    needId(entryId, 'an entry');
    if (!this._mayEdit(s)) throw new UserError('You do not have permission to delete entries. Ask an admin.', 'FORBIDDEN');
    return this.store.transaction(() => {
      const e = this.repo.getEntry(entryId);
      if (!e || e.deleted) throw new UserError('That entry was not found.');
      // Damaged notes: deleting an entry must not leave fewer than none of a note kept aside (a later entry took them out).
      if (e.flag === 'damaged') {
        const held = this.repo.damagedCounts();
        const mine = this.repo.damagedPiecesOf(e.id);
        if (Object.entries(mine).some(([d, q]) => (held[d] || 0) - q < 0)) {
          throw new UserError('A later damaged notes entry took some of these notes out. Delete that one first.', 'DAMAGED_LATER');
        }
      }
      const ids = [e.id];
      if (e.reverses_id) ids.push(Number(e.reverses_id));
      const rev = this.repo.reversalOf(e.id);
      if (rev && !rev.deleted) ids.push(Number(rev.id));
      for (const id of ids) this.repo.markDeleted(id);
      return { id: e.id, deleted: ids };
    });
  };

  // ---- reading: one entry in full ----
  const issuedTo = (e) => e.person_name || e.party_name || e.branch_name || e.department_name || e.bank_name || '';
  P.entryDetail = function ({ id: entryId } = {}) {
    this.auth.requireSession();
    needId(entryId, 'an entry');
    const e = this.repo.entryFull(entryId);
    if (!e) throw new UserError('That entry was not found.');
    const rev = this.repo.reversalOf(e.id);
    const of = e.reverses_id ? this.repo.getEntry(e.reverses_id) : null;
    return {
      id: e.id, serial: numbersLabel(this.repo.numbersOf(e.id)) || e.serial, numbers: this.repo.numbersOf(e.id), day: e.day, at: e.created_at, user: e.user_name, type: e.type, typeLabel: e.flag === 'damaged' ? 'Damaged notes' : TYPE_LABEL[e.type] || e.type, source: e.source,
      issuedTo: issuedTo(e), person: e.person_name, branch: e.branch_name, department: e.department_name, bank: e.bank_name, partyName: e.party_name,
      voucherAmount: e.voucher_amount, cashDelta: e.cash_delta, balanceDelta: e.balance_delta, bankDelta: e.bank_delta, reference: e.reference, remark: e.remark, flag: e.flag,
      parts: e.parts_json ? JSON.parse(e.parts_json) : null, lines: this.repo.linesOf(e.id), pieces: this.repo.piecesOf(e.id),
      damagedPieces: e.flag === 'damaged' ? this.repo.damagedPiecesOf(e.id) : null,
      status: e.deleted ? 'deleted' : e.cancelled_at ? 'cancelled' : e.reverses_id ? 'cancellation' : 'active',
      cancelled: rev ? { at: rev.created_at, day: rev.day, entryId: rev.id, user: (this.repo.entryFull(rev.id) || {}).user_name, reason: (rev.remark || '').replace(/^CANCELS [^:]*: /, '') }
        : null,
      cancels: of ? { id: of.id, serial: of.serial, day: of.day } : null,
    };
  };
}

module.exports = { install, fyOf, serialText, numbersLabel, REGISTER_COLUMNS };
