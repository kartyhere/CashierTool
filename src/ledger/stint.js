'use strict';
// Start count (0.17.0). The regular cashier also pays and receives cash outside Cash Desk, so the drawer can never reconcile
// from yesterday's closing. Instead, each time the app's user takes over the desk the drawer is counted, by denomination:
//   opened before the cut-off (12:00, a setting): a FULL day. The count is today's opening.
//   opened after it: a HALF day, from the cash the cashier left until he is back.
// The difference between the books and the count is recorded as changes made outside Cash Desk (count_adjust, flag
// 'outside_start'), never as the user's shortage. The user's own work is reconciled from the count. Asked once per stint:
// not again on reopening the app, only after a hand back or the day close.
const { DENOMS } = require('../core/denoms');
const { compare } = require('../core/dayclose');
const { figures } = require('../core/dayfigures');
const { UserError } = require('../errors');

const pad = (n) => String(n).padStart(2, '0');
const total = (p) => DENOMS.reduce((t, d) => t + d.value * (p[d.id] || 0), 0);

function install(LedgerService) {
  const { normalizePieces, text } = require('./service');
  const P = LedgerService.prototype;

  P._kindNow = function () {
    const c = this.store.now();
    return `${pad(c.getHours())}:${pad(c.getMinutes())}` < this.repo.getSetting('start_cutoff_time', '12:00') ? 'full' : 'half';
  };
  // My work since the count: what I received, paid and deposited, and what the drawer should hold now.
  P._stintSheet = function (st) {
    const counted = JSON.parse(st.counted_json);
    const startTotal = total(counted);
    let receipts = 0, payments = 0, deposits = 0, other = 0;
    for (const e of this.repo.entriesSince(st.adjust_id || st.after_id || 0)) {
      const d = Number(e.cash_delta);
      if (e.type === 'cash_in' || (e.type === 'settle' && d > 0)) receipts += d;
      else if (e.type === 'voucher' || (e.type === 'settle' && d < 0)) payments -= d;
      else if (e.type === 'bank_deposit') deposits -= d;
      else if (e.type !== 'exchange') other += d;
    }
    return { startTotal, receipts, payments, deposits, other, expected: startTotal + receipts - payments - deposits + other };
  };

  P.stintStatus = function () {
    const s = this.auth.requireSession();
    const out = { due: false, cutoff: this.repo.getSetting('start_cutoff_time', '12:00') };
    if (s.role === 'auditor' || !this.repo.hasOpening()) return out;
    const today = this.today();
    const open = this.repo.openStint();
    if (open && open.day === today) {
      const sheet = this._stintSheet({ ...open, after_id: open.adjust_id });
      return { ...out, stint: { id: open.id, kind: open.kind, startedAt: open.started_at, ...sheet } };
    }
    if (this.repo.dayIsClosed(today) || this._monthClosedFor(today)) return out;
    if (this.repo.openingDay() === today) return out;               // the opening count entered today is today's count
    return { ...out, due: true, kind: this._kindNow(), today, willClose: this._earlierOpenDays(today) };
  };
  P._earlierOpenDays = function (today) { return this.repo.daysWithEntries().filter((d) => d < today && !this.repo.dayIsClosed(d)); };

  P.stintStart = function (input = {}) {
    const s = this._writer();
    const counted = normalizePieces(input.counted || {});
    if (total(counted) < 0) throw new UserError('Enter the count.');
    return this.store.transaction(() => {
      // Nobody counted at the end of the earlier days (the cashier was back, or the day ended without a close). They are closed
      // as the books stand: any difference shows up in this count, as changes outside Cash Desk.
      const today = this.today();
      const closedNow = [];
      for (const d of this._earlierOpenDays(today)) {
        if (this._monthClosedFor(d)) continue;
        const books = this.repo.piecesAsOf(d);
        this.repo.saveDayClose({ day: d, userId: s.userId, remark: `Closed by the start count on ${today}: not counted at the end of this day`, tallyBalance: null,
          counted: { pieces: books, total: total(books) }, expected: { pieces: books, total: total(books), figures: figures(this.repo.entryDeltas(), d) } });
        this.repo.audit({ userId: s.userId, action: 'day_close', table: 'day_closes', after: { day: d, by: 'start count', counted: total(books) } });
        closedNow.push(d);
      }
      const day = this._openDay({});
      if (!this.repo.hasOpening()) throw new UserError('Enter the opening count first.');
      const open = this.repo.openStint();
      if (open && open.day === day) throw new UserError('The cash was already counted for this stint.');
      if (open) this.repo.endStint(open.id, { auto: true, reason: 'a new start count' });   // an earlier day left open
      const kind = this._kindNow();
      const expected = this.repo.drawerCounts();
      const cmp = compare(expected, counted);
      const net = {};
      for (const r of cmp.rows) if (r.diff) net[r.id] = r.diff;
      let adjustId = null;
      if (cmp.hasDiff) {
        adjustId = this.repo.insertEntry({ day, userId: s.userId, type: 'count_adjust', cashDelta: cmp.diffTotal, flag: 'outside_start',
          remark: `Start count (${kind === 'full' ? 'full day' : 'half day'}): changes made outside Cash Desk` });
        this.repo.insertPieces(adjustId, net);
      }
      const after = adjustId || this.repo.maxEntryId();
      const id = this.repo.insertStint({ day, kind, userId: s.userId, counted, expected, adjustId: after });
      this.repo.audit({ userId: s.userId, action: 'start_count', table: 'stints', rowId: id, after: { day, kind, expected: cmp.expectedTotal, counted: cmp.countedTotal, outside: cmp.diffTotal } });
      return { id, day, kind, expectedTotal: cmp.expectedTotal, countedTotal: cmp.countedTotal, outside: cmp.diffTotal, closedDays: closedNow };
    });
  };

  // Optional: hand the desk back. Count again; my work is reconciled from the start count. A difference here IS mine.
  P.stintEnd = function (input = {}) {
    const s = this._writer();
    const counted = normalizePieces(input.counted || {});
    const remark = text(input.remark, 200, 'The remark');
    return this.store.transaction(() => {
      const day = this._openDay({});
      const open = this.repo.openStint();
      if (!open || open.day !== day) throw new UserError('There is no start count today to hand back from.');
      const sheet = this._stintSheet({ ...open, after_id: open.adjust_id });
      const now = this.repo.drawerCounts();
      const cmp = compare(now, counted);
      if (cmp.hasDiff && input.confirmDifferences !== true) {
        throw new UserError(`Counted ₹${cmp.countedTotal.toLocaleString('en-IN')} but your work says ₹${cmp.expectedTotal.toLocaleString('en-IN')}${cmp.diffTotal ? ` (₹${Math.abs(cmp.diffTotal)} ${cmp.diffTotal > 0 ? 'more' : 'less'})` : ' (same total, different notes)'}. Hand back with the difference?`, 'CONFIRM_DIFF', { diffTotal: cmp.diffTotal });
      }
      let adjustId = null;
      if (cmp.hasDiff) {
        const net = {}; for (const r of cmp.rows) if (r.diff) net[r.id] = r.diff;
        adjustId = this.repo.insertEntry({ day, userId: s.userId, type: 'count_adjust', cashDelta: cmp.diffTotal, flag: 'handback', remark: `Difference at hand back${remark ? ': ' + remark : ''}` });
        this.repo.insertPieces(adjustId, net);
      }
      const end = { ...sheet, counted, countedTotal: cmp.countedTotal, difference: cmp.diffTotal, adjustId, remark };
      this.repo.endStint(open.id, end);
      this.repo.audit({ userId: s.userId, action: 'hand_back', table: 'stints', rowId: open.id, after: end });
      return { kind: open.kind, startedAt: open.started_at, ...end };
    });
  };
}

module.exports = { install };
