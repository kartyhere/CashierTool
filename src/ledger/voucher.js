'use strict';
// People, vouchers and settling. Added to LedgerService so all money rules live in one place.
// The page never sends totals or balances: every figure here is worked out again from the pieces and the stored entries.
const { DENOMS, totalValue } = require('../core/denoms');
const { payoutCandidates, evaluate } = require('../core/payout');
const { search } = require('../core/search');
const { UserError } = require('../errors');

function install(LedgerService) {
  const { normalizePieces, text, id: needId } = require('./service');
  const P = LedgerService.prototype;

  const intIn = (v, min, max, what) => {
    if (!Number.isInteger(v) || v < min || v > max) throw new UserError(`${what} is not valid.`);
    return v;
  };

  // ---- settings used by the voucher ----
  P._number = function (key, fallback, min = 0) {
    const n = Number(this.repo.getSetting(key, String(fallback)));
    return Number.isInteger(n) && n >= min ? n : fallback;
  };
  // What the drawer can hand out: hidden denominations are never suggested (they are still counted elsewhere).
  P._stock = function () {
    const stock = this.repo.drawerCounts();
    const out = {};
    for (const d of DENOMS) out[d.id] = Math.max(0, stock[d.id] || 0);
    for (const h of this.repo.hiddenDenoms()) out[h] = 0;
    return out;
  };
  // What a breakup may use. Data entry: the drawer in the app is only a record, so a payout is never refused for want of notes.
  // The suggestion uses the notes the drawer holds where it can; where it cannot, it suggests from all visible notes and coins.
  P._payStock = function () {
    const real = this._stock();
    const ids = this._visibleIds();
    const plenty = {};
    for (const d of DENOMS) plenty[d.id] = ids.includes(d.id) ? Math.max(real[d.id] || 0, 100000) : 0;
    return { real, plenty };
  };
  P._visibleIds = function () {
    const hidden = new Set(this.repo.hiddenDenoms());
    return DENOMS.filter((d) => !hidden.has(d.id)).map((d) => d.id);
  };

  // ---- people ----
  const personOut = (p) => ({ id: p.id, name: p.name, department: p.department, departmentId: p.department_id, active: Boolean(p.active), balance: Number(p.balance) });

  P.searchPeople = function ({ q = '', limit = 8, includeInactive = false } = {}) {
    this.auth.requireSession();
    if (typeof q !== 'string' || q.length > 60) throw new UserError('The search text is not valid.');
    const n = intIn(limit, 1, 500, 'The limit');
    const all = this.repo.peopleAll().filter((p) => includeInactive || p.active);
    return { people: search(q, all, n).map(personOut) };
  };

  P.savePerson = function ({ id: personId, name, department, openingBalance, active }) {
    const s = this.auth.requireSession();
    const clean = text(name, 60, 'The name');
    if (!clean) throw new UserError('Enter a name.');
    const dept = text(department, 60, 'The department');
    return this.store.transaction(() => {
      let departmentId = null;
      if (dept) {
        const row = this.repo.listFind('departments', dept);
        departmentId = row ? row.id : this.repo.listInsert('departments', dept);
        if (!row) this.repo.audit({ userId: s.userId, action: 'list_add', table: 'departments', rowId: departmentId, after: { name: dept } });
      }
      if (personId === undefined || personId === null) {
        if (this.repo.personClash(clean, departmentId)) throw new UserError(`${clean} is already in ${dept || 'the list'}.`);
        const bal = openingBalance === undefined ? 0 : intIn(openingBalance, -10000000, 10000000, 'The balance');
        const newId = this.repo.personInsert({ name: clean, departmentId, openingBalance: bal });
        this.repo.audit({ userId: s.userId, action: 'person_add', table: 'people', rowId: newId, after: { name: clean, department: dept, openingBalance: bal } });
        return { id: newId };
      }
      const before = this.repo.personGet(personId);
      if (!before) throw new UserError('That person was not found.');
      if (this.repo.personClash(clean, departmentId, personId)) throw new UserError(`${clean} is already in ${dept || 'the list'}.`);
      const isActive = active === undefined ? Boolean(before.active) : Boolean(active);
      this.repo.personUpdate(personId, { name: clean, departmentId, active: isActive });
      this.repo.audit({ userId: s.userId, action: 'person_edit', table: 'people', rowId: personId, before: personOut(before), after: { name: clean, department: dept, active: isActive } });
      return { id: personId };
    });
  };

  // One balance correction entry (no cash moves): inside a transaction, after the checks.
  P._balanceEntry = function (s, person, target, why, day) {
    const delta = target - Number(person.balance);
    const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'settle', personId: person.id, voucherAmount: 0, cashDelta: 0, balanceDelta: delta, flag: 'balance_correction',
      remark: `Balance corrected from ${Number(person.balance)} to ${target}: ${why}` });
    this.repo.audit({ userId: s.userId, action: 'balance_correction', table: 'people', rowId: person.id, before: { balance: Number(person.balance) }, after: { balance: target, entryId, reason: why } });
    return entryId;
  };

  // Correct a person's balance (no cash moves). Kept as its own entry, with the reason and who did it, never as an edit.
  P.correctBalance = function ({ id: personId, balance, reason, day: onDay } = {}) {
    const s = this._writer();
    if (!this._mayEdit(s)) throw new UserError('You do not have permission to correct balances. Ask an admin.', 'FORBIDDEN');
    needId(personId, 'a person');
    const target = intIn(balance, -10000000, 10000000, 'The balance');
    const why = text(reason, 200, 'The reason');
    if (!why || why.length < 3) throw new UserError('Write why the balance is corrected.');
    return this.store.transaction(() => {
      const person = this.repo.personGet(personId);
      if (!person) throw new UserError('That person was not found.');
      const day = this._openDay({ day: onDay });
      if (target === Number(person.balance)) throw new UserError(`${person.name}'s balance is already that.`);
      const entryId = this._balanceEntry(s, person, target, why, day);
      return { id: entryId, personName: person.name, before: Number(person.balance), balance: target };
    });
  };

  // Update many people's balances in one go (the people register on opening): each changed one gets its own
  // balance correction entry today, all in one transaction, so either every change is saved or none is.
  P.updateBalances = function ({ changes, reason } = {}) {
    const s = this._writer();
    if (!this._mayEdit(s)) throw new UserError('You do not have permission to correct balances. Ask an admin.', 'FORBIDDEN');
    if (!Array.isArray(changes) || changes.length > 2000) throw new UserError('The balances are not valid.');
    const why = text(reason === undefined ? 'Balance update' : reason, 200, 'The reason') || 'Balance update';
    const seen = new Set();
    const list = changes.map((c) => {
      if (!c || typeof c !== 'object') throw new UserError('The balances are not valid.');
      needId(c.id, 'a person');
      if (seen.has(c.id)) throw new UserError('A person is listed twice.');
      seen.add(c.id);
      return { id: c.id, balance: intIn(c.balance, -10000000, 10000000, 'A balance') };
    });
    if (!list.length) throw new UserError('No balance was changed.');
    return this.store.transaction(() => {
      const day = this._openDay({});
      let updated = 0;
      for (const c of list) {
        const person = this.repo.personGet(c.id);
        if (!person) throw new UserError('That person was not found.');
        if (c.balance === Number(person.balance)) continue;
        this._balanceEntry(s, person, c.balance, why, day);
        updated += 1;
      }
      if (!updated) throw new UserError('Every balance is already that. Nothing to change.', 'COUNT_SAME');
      return { updated, unchanged: list.length - updated };
    });
  };

  P.personHistory = function ({ id: personId, limit = 5 }) {
    this.auth.requireSession();
    needId(personId, 'a person');
    const person = this.repo.personGet(personId);
    if (!person) throw new UserError('That person was not found.');
    const rows = this.repo.personHistory(personId, intIn(limit, 1, 100, 'The limit')).map((e) => ({
      id: e.id, day: e.day, type: e.type, voucherAmount: e.voucher_amount, paid: -e.cash_delta, balanceDelta: e.balance_delta, flag: e.flag, remark: e.remark,
      lines: this.repo.linesOf(e.id),
    }));
    return { person: personOut(person), entries: rows };
  };

  // ---- voucher preview: payout choices and note breakups, nothing is saved ----
  // brought: cash the receiver hands back so the pay-out comes to round notes. The third card ("Custom") pays voucher + brought
  // and takes the brought cash back, so the person's balance does not change.
  P.previewVoucher = function ({ personId, amount, payout, brought }) {
    this.auth.requireSession();
    needId(personId, 'a person');
    intIn(amount, 1, this._maxAmount(), 'The amount');
    const bring = brought === undefined || brought === null ? 0 : intIn(brought, 0, this._maxAmount(), 'The amount brought');
    const person = this.repo.personGet(personId);
    if (!person || !person.active) throw new UserError('Choose a person who is in the list.');
    const { real: stock, plenty } = this._payStock();
    const args = { amount, balance: Number(person.balance), stock, fallback: plenty, step: this._number('rounding_step', 10, 1), limit: this._number('balance_limit', 10), ids: this._visibleIds() };
    // Cash brought is added to EVERY choice, so a rounded payout (keeping a small balance) works with brought cash too:
    // vouchers 732, keep 2, brought 300 -> give 1,030, take 300 back, net 730, balance 2.
    const candidates = payoutCandidates({ ...args, count: 2, brought: bring });
    if (!candidates.some((c) => c.payout === amount)) candidates.push(evaluate({ ...args, payout: amount, gross: amount + bring, brought: bring, exact: true }));
    else candidates.forEach((c) => { if (c.payout === amount) c.exact = true; });
    if (payout !== undefined && payout !== null) {
      intIn(payout, 0, this._maxAmount() * 2, 'The payout');
      const typed = evaluate({ ...args, payout, custom: true, gross: payout + bring, brought: bring });
      return { person: personOut(person), amount, brought: bring, candidates: [typed, ...candidates.filter((c) => c.exact || c.payout !== payout)].slice(0, 4), drawer: this.drawer() };
    }
    return { person: personOut(person), amount, brought: bring, candidates, drawer: this.drawer() };
  };

  // ---- several vouchers in one entry ----
  const MAX_VOUCHERS = 200;
  P._parts = function (input, amount) {
    if (input === undefined || input === null) return null;
    if (!Array.isArray(input) || input.length < 1 || input.length > MAX_VOUCHERS) throw new UserError('The voucher amounts are not valid.');
    const parts = input.map((n) => intIn(n, 1, this._maxAmount(), 'A voucher amount'));
    if (parts.reduce((t, n) => t + n, 0) !== amount) throw new UserError('The voucher amounts must add up to the total.');
    return parts.length < 2 ? null : parts;
  };
  P._cleanLines = function (input, parts) {
    if (!Array.isArray(input) || input.length < 1 || input.length > 30 * parts.length) throw new UserError('Add at least one expense line.');
    const sums = parts.map(() => 0);
    const lines = input.map((l, i) => {
      if (!l || typeof l !== 'object') throw new UserError('An expense line is not valid.');
      const voucherNo = l.voucherNo === undefined || l.voucherNo === null ? (parts.length === 1 ? 1 : null) : l.voucherNo;
      if (!Number.isInteger(voucherNo) || voucherNo < 1 || voucherNo > parts.length) throw new UserError('An expense line is not linked to a voucher.');
      const clean = { voucherNo, expenseTypeId: needId(l.expenseTypeId, 'an expense type'), amount: intIn(l.amount, 1, parts[voucherNo - 1], 'A line amount'), note: text(l.note, 120, 'A line note'), sort: i + 1 };
      sums[voucherNo - 1] += clean.amount;
      return clean;
    });
    sums.forEach((t, i) => { if (t !== parts[i]) throw new UserError(parts.length === 1 ? 'The expense lines must add up to the voucher amount.' : `The expense lines of voucher ${i + 1} must add up to ₹${parts[i]}.`); });
    return lines;
  };
  // Who may change a saved voucher's split or delete an entry: an admin, or a user the admin gave the right.
  P._mayEdit = function (s) {
    if (s.role === 'auditor') return false;
    if (s.role === 'admin') return true;
    const u = this.repo.getUser(s.userId);
    return Boolean(u && u.can_edit);
  };
  P.editVoucherSplit = function (input) {
    const s = this._writer();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    needId(input.id, 'an entry');
    const remark = text(input.remark, 200, 'The remark');
    return this.store.transaction(() => {
      const e = this.repo.getEntry(input.id);
      if (!e || e.deleted || e.type !== 'voucher') throw new UserError('That voucher was not found.');
      if (e.reverses_id) throw new UserError('A cancellation cannot be edited.');
      if (e.cancelled_at) throw new UserError('That voucher is cancelled. It cannot be edited.');
      if (!this._mayEdit(s)) throw new UserError('You do not have permission to change entries. Ask an admin.', 'FORBIDDEN');
      const parts = e.parts_json ? JSON.parse(e.parts_json) : [Number(e.voucher_amount)];
      const lines = this._cleanLines(input.lines, parts);
      for (const l of lines) {
        const t = this.repo.listGet('expense_types', l.expenseTypeId);
        if (!t || !t.active) throw new UserError('An expense type is not available.');
      }
      this.repo.deleteLines(e.id);
      lines.forEach((l) => this.repo.insertLine(e.id, l));
      this.repo.setRemark(e.id, remark);
      return { id: e.id };
    });
  };

  // ---- voucher save ----
  P.saveVoucher = function (input) {
    const s = this.auth.requireSession();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    const amount = intIn(input.amount, 1, this._maxAmount(), 'The amount');
    needId(input.personId, 'a person');
    const give = normalizePieces(input.give || {});
    const back = normalizePieces(input.back || {});
    // One person, several vouchers, one payout: `parts` are the individual voucher amounts (no fixed limit, a sanity cap only).
    const parts = this._parts(input.parts, amount);
    const remark = text(input.remark, 200, 'The remark');
    // Expense lines belong to a voucher (voucherNo, 1 for the first). Each voucher's lines must add up to that voucher.
    // splitLater: the cashier had no time, the split is added afterwards (editVoucherSplit).
    const lines = input.splitLater === true && (!Array.isArray(input.lines) || input.lines.length === 0) ? [] : this._cleanLines(input.lines, parts || [amount]);

    const paid = totalValue(give) - totalValue(back);
    if (paid < 0) throw new UserError('The notes received back are more than the notes given.');

    return this.store.transaction(() => {
      const day = this._openDay(input);
      const person = this.repo.personGet(input.personId);
      if (!person || !person.active) throw new UserError('Choose a person who is in the list.');
      for (const l of lines) {
        const t = this.repo.listGet('expense_types', l.expenseTypeId);
        if (!t || !t.active) throw new UserError('An expense type is not available.');
      }
      const net = {};
      for (const d of DENOMS) {
        const q = (back[d.id] || 0) - (give[d.id] || 0);
        if (q) net[d.id] = q;
      }
      const delta = amount - paid;
      const newBalance = Number(person.balance) + delta;
      // one payment voucher number for each voucher brought, even when they are paid out together
      const numbers = (parts || [amount]).map((a) => ({ serial: this._takeSerial(day), amount: a }));
      const entryId = this.repo.insertEntry({
        day, userId: s.userId, type: 'voucher', personId: person.id, voucherAmount: amount, cashDelta: -paid, balanceDelta: delta,
        remark, partsJson: parts ? JSON.stringify(parts) : null, serial: numbers[0].serial, numbers,
      });
      this.repo.insertPieces(entryId, net);
      lines.forEach((l) => this.repo.insertLine(entryId, l));
      const saved = this.repo.getEntry(entryId);
      this.repo.audit({ userId: s.userId, action: 'entry_save', table: 'entries', rowId: entryId, after: { type: 'voucher', person: person.name, amount, parts, paid, balanceDelta: delta, newBalance, lines, give, back } });
      return { id: entryId, serial: saved.serial, serials: numbers.map((n) => n.serial), paid, newBalance, personName: person.name };
    });
  };

  // ---- settle: pay a person what we owe, or collect what they owe ----
  P.saveSettle = function (input) {
    const s = this.auth.requireSession();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    needId(input.personId, 'a person');
    if (!['pay', 'collect'].includes(input.direction)) throw new UserError('Choose pay or collect.');
    const pieces = normalizePieces(input.pieces);
    const amount = totalValue(pieces);
    if (amount < 1) throw new UserError('Enter the notes and coins.');
    if (amount > this._maxAmount()) throw new UserError(`One entry can be at most ₹${this._maxAmount().toLocaleString('en-IN')}.`);
    const remark = text(input.remark, 200, 'The remark');
    const sign = input.direction === 'pay' ? -1 : 1;

    return this.store.transaction(() => {
      const day = this._openDay(input);
      const person = this.repo.personGet(input.personId);
      if (!person) throw new UserError('That person was not found.');
      const net = {};
      for (const [d, q] of Object.entries(pieces)) net[d] = sign * q;
      // money collected from a person is a cash receipt: it gets the next receipt number
      const serial = sign > 0 ? this._takeSerial(day, 'receipt') : null;
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'settle', personId: person.id, voucherAmount: 0, cashDelta: sign * amount, balanceDelta: sign * amount, remark, serial });
      this.repo.insertPieces(entryId, net);
      this.repo.audit({ userId: s.userId, action: 'entry_save', table: 'entries', rowId: entryId, after: { type: 'settle', person: person.name, direction: input.direction, amount, pieces } });
      return { id: entryId, serial, amount, newBalance: Number(person.balance) + sign * amount, personName: person.name };
    });
  };

  // ---- bank deposit ----
  P.suggestDeposit = function () {
    this.auth.requireSession();
    const banks = this.repo.listRows('bank_accounts').filter((b) => b.active).map((b) => ({ id: b.id, name: b.name, balance: this.repo.bankBalance(b.id) }));
    const { suggest } = require('../core/deposit');
    const stock = this._stock();
    return { ...suggest({ stock, float: this._number('deposit_float', 5000) }), banks, stock, ids: this._visibleIds(), max: this._maxDeposit() };
  };

  // A bank deposit has its own ceiling (20 lakh unless changed in Settings), apart from the largest single entry.
  P._maxDeposit = function () { return this._number('max_deposit_amount', 2000000, 1); };

  P.saveDeposit = function (input) {
    const s = this.auth.requireSession();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    needId(input.bankAccountId, 'a bank');
    const pieces = normalizePieces(input.pieces);
    const amount = totalValue(pieces);
    if (amount < 1) throw new UserError('Enter the notes you are depositing.');
    if (amount > this._maxDeposit()) throw new UserError(`One deposit can be at most ₹${this._maxDeposit().toLocaleString('en-IN')}. Change it in Settings if you need more.`);
    const reference = text(input.reference, 60, 'The reference');
    const remark = text(input.remark, 200, 'The remark');
    return this.store.transaction(() => {
      const day = this._openDay(input);
      const bank = this.repo.listGet('bank_accounts', input.bankAccountId);
      if (!bank || !bank.active) throw new UserError('That bank account is not available.');
      const net = {};
      for (const [d, q] of Object.entries(pieces)) net[d] = -q;
      const serial = this._takeSerial(day, `bank:${bank.id}`);          // contra entry: its bank's own series
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'bank_deposit', bankAccountId: bank.id, cashDelta: -amount, bankDelta: amount, reference, remark, serial });
      this.repo.insertPieces(entryId, net);
      this.repo.audit({ userId: s.userId, action: 'entry_save', table: 'entries', rowId: entryId, after: { type: 'bank_deposit', bank: bank.name, amount, reference, pieces } });
      return { id: entryId, serial, amount, bankName: bank.name, bankBalance: this.repo.bankBalance(bank.id) };
    });
  };

  // ---- exchange: notes out, notes in, equal value (e.g. a ₹500 for five ₹100s) ----
  P.saveExchange = function (input) {
    const s = this.auth.requireSession();
    if (!input || typeof input !== 'object') throw new UserError('Fill in the form.');
    const out = normalizePieces(input.out || {});
    const inn = normalizePieces(input.in || {});
    const amount = totalValue(out);
    if (amount < 1) throw new UserError('Enter the notes going out.');
    if (totalValue(inn) !== amount) throw new UserError(`Out is ₹${amount} but in is ₹${totalValue(inn)}. They must be equal.`);
    const remark = text(input.remark, 200, 'The remark');
    return this.store.transaction(() => {
      const day = this._openDay(input);
      const net = {};
      for (const d of DENOMS) {
        const q = (inn[d.id] || 0) - (out[d.id] || 0);
        if (q) net[d.id] = q;
      }
      if (!Object.keys(net).length) throw new UserError('Out and in are the same notes. Nothing to exchange.');
      const entryId = this.repo.insertEntry({ day, userId: s.userId, type: 'exchange', cashDelta: 0, remark });
      this.repo.insertPieces(entryId, net);
      this.repo.audit({ userId: s.userId, action: 'entry_save', table: 'entries', rowId: entryId, after: { type: 'exchange', amount, out, in: inn } });
      return { id: entryId, amount };
    });
  };
}

module.exports = { install };
