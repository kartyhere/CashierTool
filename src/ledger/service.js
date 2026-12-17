'use strict';
// The cash book: drawer, opening count, cash in, entries and the lists. Every rule is checked here on save,
// whatever the page already checked, and the page never sends totals: amounts are worked out from the pieces.
const { DENOMS, BY_ID, totalValue } = require('../core/denoms');
const { figures } = require('../core/dayfigures');
const { suggest: depositSuggest } = require('../core/deposit');
const { UserError } = require('../errors');

const SOURCES = ['customer', 'branch', 'department', 'bank_withdrawal', 'other'];
const LIST_TABLES = { departments: 'departments', branches: 'branches', expenseTypes: 'expense_types', banks: 'bank_accounts' };
const LIST_ACTIONS = { departments: 'department', branches: 'branch', expenseTypes: 'expense type', banks: 'bank account' };
const MAX_PIECES = 100000;

const pad = (n) => String(n).padStart(2, '0');
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const text = (v, max, what) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw new UserError(`${what} is not valid.`);
  const t = v.trim();
  if (t.length > max) throw new UserError(`${what} is too long (at most ${max} characters).`);
  return t || null;
};
const id = (v, what) => {
  if (!Number.isInteger(v) || v < 1) throw new UserError(`Choose ${what}.`);
  return v;
};

// Counts from the page -> { N500: 3, ... } with zero rows dropped. Whole numbers only.
function normalizePieces(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new UserError('Enter the notes and coins.');
  const out = {};
  for (const [key, qty] of Object.entries(input)) {
    if (!BY_ID[key]) throw new UserError('Unknown note or coin.');
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_PIECES) throw new UserError('Counts must be whole numbers, 0 or more.');
    if (qty > 0) out[key] = qty;
  }
  return out;
}

class LedgerService {
  constructor({ store, repo, auth }) {
    this.store = store;
    this.repo = repo;
    this.auth = auth;
  }

  today() { return localDay(this.store.now()); }

  // ---- the entry date ----
  // Cash Desk is a data entry book: nothing is closed, checked or locked. An entry goes on today, or on an earlier date the
  // person picks (F2 on the Gateway), never on a day that has not come yet.
  _openDay(input) {
    this._writer();
    const today = this.today();
    const asked = input && input.day !== undefined && input.day !== null && input.day !== '' ? input.day : null;
    if (asked === null) return today;
    if (typeof asked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asked) || Number.isNaN(Date.parse(asked))) throw new UserError('Choose a valid date.');
    if (asked > today) throw new UserError('That date has not come yet. Pick today or an earlier date.');
    return asked;
  }

  // The first open of the day asks whether to update the cash balance and people's balances (asked once a day,
  // whatever the answer). Not for an auditor, not before there is an opening count, and not when switched off in Settings.
  _startupCheck(day) {
    const s = this.auth.session;
    if (!s || s.role === 'auditor' || !this.repo.hasOpening()) return false;
    if (this.repo.getSetting('startup_check_on', '1') === '0') return false;
    return this.repo.getSetting('startup_check_day', '') !== day;
  }

  startupAsked() {
    this._writer();
    const day = this.today();
    this.store.transaction(() => this.repo.setSetting('startup_check_day', day), { defer: true });
    return { day };
  }

  _maxAmount() {
    const n = Number(this.repo.getSetting('max_entry_amount', '1000000'));
    return Number.isInteger(n) && n > 0 ? n : 1000000;
  }

  // ---- reading ----
  drawer() {
    const counts = this.repo.drawerCounts();
    const rows = DENOMS.map((d) => {
      const qty = counts[d.id] || 0;
      return { id: d.id, label: d.label, value: d.value, kind: d.kind, qty, amount: qty * d.value };
    });
    return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
  }

  // Damaged notes kept aside: part of the cash balance, never in the drawer.
  damaged() {
    const counts = this.repo.damagedCounts();
    const rows = DENOMS.map((d) => {
      const qty = counts[d.id] || 0;
      return { id: d.id, label: d.label, value: d.value, kind: d.kind, qty, amount: qty * d.value };
    });
    return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
  }

  dashboard() {
    this.auth.requireSession();
    const day = this.today();
    const last = this.repo.lastEntryDay();
    const banks = this.repo.listRows('bank_accounts').filter((b) => b.active)
      .map((b) => ({ id: b.id, name: b.name, balance: this.repo.bankBalance(b.id) }));
    const drawer = this.drawer();
    const damaged = this.damaged();
    const clock = this.store.now();
    const hhmm = `${pad(clock.getHours())}:${pad(clock.getMinutes())}`;
    const limit = Number(this.repo.getSetting('deposit_limit', '500000'));
    const due = drawer.total >= limit && hhmm >= this.repo.getSetting('deposit_banner_from', '12:00');
    return {
      startupCheck: this._startupCheck(day),
      mayEditBalances: this._mayEdit(this.auth.session),
      depositDue: due ? depositSuggest({ stock: this._stock(), float: Number(this.repo.getSetting('deposit_float', '5000')) }).total : 0,
      day,
      backupOff: this.repo.getSetting('backup_salt', null) === null,
      hasOpening: this.repo.hasOpening(),
      clockBehind: Boolean(last && day < last),
      unsplit: this.repo.unsplitVouchers().length,
      drawer,
      damaged,
      cashBalance: drawer.total + damaged.total,
      figures: figures(this.repo.entryDeltas(), day),
      banks,
    };
  }

  entries({ day, type } = {}) {
    this.auth.requireSession();
    const d = day === undefined ? this.today() : day;
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new UserError('Choose a valid date.');
    if (type !== undefined && type !== null && typeof type !== 'string') throw new UserError('Choose a valid type.');
    const numbers = this.repo.numbersByEntry();
    const { numbersLabel } = require('./audit');
    const rows = this.repo.listEntries({ day: d, type: type || null }).filter((e) => !e.deleted).map((e) => ({
      id: e.id, day: e.day, at: e.created_at, user: e.user_name, type: e.type, source: e.source,
      person: e.person_name, flag: e.flag, voucherAmount: e.voucher_amount, balanceDelta: e.balance_delta,
      lines: e.reverses_id ? this.repo.linesOf(e.reverses_id).map((l) => ({ ...l, amount: -l.amount })) : this.repo.linesOf(e.id),
      partyName: e.party_name, branch: e.branch_name, department: e.department_name, bank: e.bank_name,
      amount: Math.abs(e.cash_delta), cashDelta: e.cash_delta, bankDelta: e.bank_delta, remark: e.remark, reference: e.reference,
      deleted: Boolean(e.deleted), serial: numbersLabel(numbers.get(Number(e.id)) || []) || e.serial, cancelled: Boolean(e.cancelled_at), reversesId: e.reverses_id, pieces: this.repo.piecesOf(e.id), parts: e.parts_json ? JSON.parse(e.parts_json) : null,
      damagedPieces: e.flag === 'damaged' ? this.repo.damagedPiecesOf(e.id) : null,
    })).map((e) => (e.type === 'exchange' ? { ...e, amount: Object.entries(e.pieces).reduce((t, [d, q]) => t + (q < 0 ? -q * BY_ID[d].value : 0), 0) }
      // damaged notes exchanged for good ones: no cash change, so the amount shown is the value exchanged
      : e.flag === 'damaged' && e.cashDelta === 0 ? { ...e, amount: Object.entries(e.pieces).reduce((t, [d, q]) => t + q * BY_ID[d].value, 0) } : e));
    const s = this.auth.requireSession();
    return { day: d, entries: rows, figures: figures(this.repo.entryDeltas(), d), mayEdit: s.role !== 'auditor' && this._mayEdit(s), auditor: s.role === 'auditor' };
  }

  // ---- opening count ----
  saveOpening(input) {
    const s = this.auth.requireSession();
    const { pieces } = input || {};
    const p = normalizePieces(pieces);
    const amount = totalValue(p);
    if (amount < 1) throw new UserError('Enter at least one note or coin.');
    if (amount > this._maxAmount() * 10) throw new UserError('That total is too large. Check the counts.');
    return this.store.transaction(() => {
      if (this.repo.hasOpening()) throw new UserError('The opening count is already entered. To change it, delete it in Entries and enter it again.', 'OPENING_DONE');
      const day = this._openDay(input);
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'opening', cashDelta: amount, remark: 'Opening count' });
      this.repo.insertPieces(entryId, p);
      this.repo.audit({ userId: s.userId, action: 'opening_save', table: 'entries', rowId: entryId, after: { day, amount, pieces: p } });
      return { id: entryId, amount };
    });
  }

  // ---- update cash balance: the count in hand becomes the cash balance, at any time ----
  // The cashier counts every note and coin and that count replaces whatever balance Cash Desk had; nothing asks where the
  // difference went. It is saved as its own entry today (a count adjustment, flag 'drawer_count'), so the drawer shows the
  // count from here on and no earlier entry changes. With no opening count yet, the count is saved as the opening count.
  saveDrawerCount(input) {
    const s = this.auth.requireSession();
    const p = normalizePieces((input || {}).pieces);
    const counted = totalValue(p);
    if (counted > this._maxAmount() * 10) throw new UserError('That total is too large. Check the counts.');
    if (!this.repo.hasOpening()) {
      if (counted < 1) throw new UserError('Enter at least one note or coin.');
      return { ...this.saveOpening({ pieces: p }), opening: true };
    }
    this._writer();
    return this.store.transaction(() => {
      const book = this.repo.drawerCounts();
      const diff = {};
      let bookTotal = 0;
      for (const d of DENOMS) {
        const b = book[d.id] || 0;
        bookTotal += b * d.value;
        const q = (p[d.id] || 0) - b;
        if (q !== 0) diff[d.id] = q;
      }
      if (!Object.keys(diff).length) throw new UserError('The cash balance is already this count. Nothing to change.', 'COUNT_SAME');
      const delta = counted - bookTotal;
      const day = this.today();
      const remark = `Cash balance updated to ₹${counted.toLocaleString('en-IN')} (was ₹${bookTotal.toLocaleString('en-IN')})`;
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'count_adjust', flag: 'drawer_count', cashDelta: delta, remark });
      this.repo.insertPieces(entryId, diff);
      this.repo.audit({ userId: s.userId, action: 'drawer_count', table: 'entries', rowId: entryId, after: { day, counted: p, book, delta } });
      return { id: entryId, amount: counted, difference: delta, opening: false };
    });
  }

  // ---- damaged notes kept aside ----
  // The cashier types how many damaged notes are kept aside now. Notes added to the pile are added to the cash balance
  // (they were left out of the drawer count, but they are still cash, so the balance matches Tally). Notes that leave the
  // pile either were exchanged for good notes, which go into the drawer (the balance stays the same), or left the cash
  // altogether (deposited, returned or written off: the balance goes down, and a remark says what happened).
  // input: { pieces: counts held now, amount?: the total typed, to check the counts, way?: 'exchanged' | 'gone', remark? }
  saveDamaged(input) {
    const s = this.auth.requireSession();
    const p = normalizePieces((input || {}).pieces);
    const held = totalValue(p);
    if (input.amount !== undefined && input.amount !== null) {
      if (!Number.isInteger(input.amount) || input.amount < 0) throw new UserError('The amount must be whole rupees.');
      if (input.amount !== held) throw new UserError(`The notes add up to ₹${held.toLocaleString('en-IN')}, not ₹${input.amount.toLocaleString('en-IN')}. Check the counts.`, 'AMOUNT_MISMATCH');
    }
    if (held > this._maxAmount() * 10) throw new UserError('That total is too large. Check the counts.');
    const remark = text(input.remark, 200, 'The remark');
    this._writer();
    return this.store.transaction(() => {
      const before = this.repo.damagedCounts();
      const diff = {}; const back = {};
      let added = 0, removed = 0, beforeTotal = 0;
      for (const d of DENOMS) {
        const b = before[d.id] || 0;
        beforeTotal += b * d.value;
        const q = (p[d.id] || 0) - b;
        if (q === 0) continue;
        diff[d.id] = q;
        if (q > 0) added += q * d.value;
        else { removed -= q * d.value; back[d.id] = -q; }
      }
      if (!Object.keys(diff).length) throw new UserError('The damaged notes are already this count. Nothing to change.', 'COUNT_SAME');
      let way = null;
      if (removed > 0) {
        way = input.way;
        if (way !== 'exchanged' && way !== 'gone') throw new UserError(`Say where the ₹${removed.toLocaleString('en-IN')} of damaged notes went.`, 'WAY_NEEDED');
        if (way === 'gone' && !remark) throw new UserError('Add a remark to say where the damaged notes went.');
      }
      const cashDelta = added - (way === 'gone' ? removed : 0);
      const money = (n) => `₹${n.toLocaleString('en-IN')}`;
      const bits = [];
      if (added) bits.push(`${money(added)} kept aside`);
      if (removed) bits.push(way === 'exchanged' ? `${money(removed)} exchanged for good notes` : `${money(removed)} gone from cash`);
      const auto = `Damaged notes: ${bits.join(', ')} (now ${money(held)}, was ${money(beforeTotal)})`;
      const day = this.today();
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'count_adjust', flag: 'damaged', cashDelta, remark: remark ? `${auto}. ${remark}` : auto });
      this.repo.insertDamagedPieces(entryId, diff);
      if (way === 'exchanged') this.repo.insertPieces(entryId, back);
      this.repo.audit({ userId: s.userId, action: 'damaged_notes', table: 'entries', rowId: entryId, after: { day, held: p, before, way, cashDelta } });
      return { id: entryId, held, added, removed, way, cashDelta };
    });
  }

  // ---- cash in ----
  saveCashIn(input) {
    const s = this.auth.requireSession();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    const source = input.source;
    if (!SOURCES.includes(source)) throw new UserError('Choose where the cash came from.');
    const p = normalizePieces(input.pieces);
    const amount = totalValue(p);
    if (amount < 1) throw new UserError('Enter the notes and coins received.');
    if (amount > this._maxAmount()) throw new UserError(`One entry can be at most ₹${this._maxAmount().toLocaleString('en-IN')}.`);
    const partyName = text(input.partyName, 80, 'The name');
    const remark = text(input.remark, 200, 'The remark');
    const reference = text(input.reference, 60, 'The reference');

    return this.store.transaction(() => {
      const day = this._openDay(input);
      const e = { day, userId: s.userId, type: 'cash_in', source, cashDelta: amount, partyName, remark, reference };
      if (source === 'branch') {
        e.branchId = id(input.branchId, 'a branch');
        const row = this.repo.listGet('branches', e.branchId);
        if (!row || !row.active) throw new UserError('That branch is not available.');
      } else if (source === 'department') {
        e.departmentId = id(input.departmentId, 'a department');
        const row = this.repo.listGet('departments', e.departmentId);
        if (!row || !row.active) throw new UserError('That department is not available.');
      } else if (source === 'bank_withdrawal') {
        e.bankAccountId = id(input.bankAccountId, 'a bank');
        const row = this.repo.listGet('bank_accounts', e.bankAccountId);
        if (!row || !row.active) throw new UserError('That bank account is not available.');
        e.bankDelta = -amount;
      } else if (source === 'other' && !remark) {
        throw new UserError('Add a remark to say what this cash is.');
      }
      e.serial = this._takeSerial(day, source === 'bank_withdrawal' ? `bank:${e.bankAccountId}` : 'receipt');   // a withdrawal is a contra entry
      const entryId = this.repo.insertEntry(e);
      this.repo.insertPieces(entryId, p);
      this.repo.audit({ userId: s.userId, action: 'entry_save', table: 'entries', rowId: entryId, after: { ...e, pieces: p } });
      return { id: entryId, amount, serial: e.serial };
    });
  }

  // ---- lists ----
  lists() {
    this.auth.requireSession();
    const banks = this.repo.listRows('bank_accounts').map((b) => ({ id: b.id, name: b.name, active: Boolean(b.active), openingBalance: Number(b.opening_balance), balance: this.repo.bankBalance(b.id) }));
    const plain = (t) => this.repo.listRows(t).map((r) => ({ id: r.id, name: r.name, active: Boolean(r.active) }));
    return { departments: plain('departments'), branches: plain('branches'), expenseTypes: plain('expense_types'), banks };
  }

  // Add (no id) or rename / switch off (id). Adding is open to every signed-in user: new names join as they come up.
  saveListItem({ list, id: itemId, name, active, openingBalance }) {
    const s = this.auth.requireSession();
    const table = LIST_TABLES[list];
    if (!table) throw new UserError('Unknown list.');
    const clean = text(name, 60, 'The name');
    if (!clean) throw new UserError('Enter a name.');
    return this.store.transaction(() => {
      const clash = this.repo.listFind(table, clean);
      if (itemId === undefined || itemId === null) {
        if (clash) throw new UserError(`${clean} is already in the list.`);
        let opening = 0;
        if (table === 'bank_accounts' && openingBalance !== undefined) {
          if (!Number.isInteger(openingBalance)) throw new UserError('The opening balance must be a whole number.');
          opening = openingBalance;
        }
        const newId = this.repo.listInsert(table, clean, opening);
        this.repo.audit({ userId: s.userId, action: 'list_add', table, rowId: newId, after: { name: clean } });
        return { id: newId };
      }
      const before = this.repo.listGet(table, itemId);
      if (!before) throw new UserError('That item was not found.');
      if (clash && clash.id !== itemId) throw new UserError(`${clean} is already in the list.`);
      const isActive = active === undefined ? Boolean(before.active) : Boolean(active);
      this.repo.listUpdate(table, itemId, { name: clean, active: isActive });
      this.repo.audit({ userId: s.userId, action: 'list_edit', table, rowId: itemId, before: { name: before.name, active: Boolean(before.active) }, after: { name: clean, active: isActive } });
      return { id: itemId };
    });
  }
}

module.exports = { LedgerService, normalizePieces, localDay, text, id, SOURCES, LIST_ACTIONS };
require('./voucher').install(LedgerService);
require('./reports').install(LedgerService);
require('./settings').install(LedgerService);
require('./fsc').install(LedgerService);
require('./audit').install(LedgerService);
