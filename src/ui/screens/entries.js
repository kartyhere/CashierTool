'use strict';
// Entries: everything entered on a day, with the day's figures. Left / Right change the day. Enter shows an entry in full,
// E edits a voucher's expense split, Delete deletes an entry (it drops out of every total; the row stays in the file).
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { piecesText, page } = window.CashDeskShared;

  const TYPES = { opening: 'Opening', voucher: 'Voucher', cash_in: 'Cash in', bank_deposit: 'Bank deposit', exchange: 'Exchange', settle: 'Settle', count_adjust: 'Count adjust' };
  const SOURCES = { customer: 'Customer', branch: 'Branch', department: 'Department', bank_withdrawal: 'Bank withdrawal', other: 'Other' };

  const pad = (n) => String(n).padStart(2, '0');
  function shiftDay(day, delta) {
    const d = new Date(`${day}T12:00:00`);
    d.setDate(d.getDate() + delta);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const timeOf = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

  const typeText = (e) => (e.flag === 'drawer_count' ? 'Balance update' : e.flag === 'damaged' ? 'Damaged notes' : TYPES[e.type] || e.type);
  // Notes and coins of an entry; for damaged notes, the notes kept aside and (after an exchange) the good notes into the drawer.
  const notesText = (e) => {
    if (e.flag !== 'damaged') return piecesText(e.pieces);
    const aside = e.damagedPieces ? piecesText(e.damagedPieces) : '';
    const drawer = piecesText(e.pieces);
    return [aside && `Kept aside: ${aside}`, drawer && `Into the drawer: ${drawer}`].filter(Boolean).join(' · ');
  };

  function detail(e) {
    if (e.type === 'voucher') {
      const text = (l) => `${l.type} ${F.inr(l.amount)}`;
      let lines;
      if (!e.lines.length) lines = 'NOT SPLIT YET';
      else if (e.parts) lines = e.parts.map((p, i) => `V${i + 1} ${F.inr(p)}: ${e.lines.filter((l) => l.voucherNo === i + 1).map(text).join(', ')}`).join(' | ');
      else lines = e.lines.map(text).join(', ');
      const bal = e.balanceDelta ? ` · balance ${e.balanceDelta > 0 ? '+' : '−'}${F.inr(Math.abs(e.balanceDelta), { symbol: false })}` : '';
      return [e.serial, e.person, F.inr(e.voucherAmount) + bal, lines, e.remark].filter(Boolean).join(' · ');
    }
    if (e.type === 'bank_deposit') return [e.bank, e.reference && `Ref ${e.reference}`, e.remark].filter(Boolean).join(' · ');
    if (e.type === 'exchange') return ['Exchange', e.remark].filter(Boolean).join(' · ');
    if (e.type === 'settle') return [e.serial, e.person, e.cashDelta < 0 ? 'Paid' : 'Collected', e.remark].filter(Boolean).join(' · ');
    if (e.type === 'cash_in') {
      const where = e.branch || e.department || e.bank || '';
      return [e.serial, SOURCES[e.source] || '', where, e.partyName, e.remark].filter(Boolean).join(' · ');
    }
    return e.remark || '';
  }

  async function open(day) {
    let data;
    try { data = await api.entries.list(day ? { day } : {}); } catch (e) { A.toast(e.message); A.gateway(); return; }
    const f = data.figures;

    const kind = (e) => (e.type === 'exchange' || (e.flag === 'damaged' && !e.cashDelta) ? 'neutral' : e.cashDelta < 0 ? 'out' : 'in');
    const rows = data.entries.map((e) => h('tr', { tabindex: '0', class: e.cancelled ? 'gone' : '', data: { menuItem: '1', id: String(e.id) } },
      h('td', { class: 'time' }, timeOf(e.at)),
      h('td', {}, h('span', { class: `pill ${kind(e)}` }, typeText(e)), e.cancelled ? h('span', { class: 'tag' }, 'cancelled (before 0.22)') : null,
        e.reversesId ? h('span', { class: 'tag' }, 'cancellation (before 0.22)') : null,
        e.type === 'voucher' && !e.cancelled && !e.reversesId && !e.lines.length ? h('span', { class: 'tag warn' }, 'not split') : null,
        e.parts ? h('span', { class: 'tag' }, `${e.parts.length} vouchers`) : null),
      h('td', {}, detail(e), h('div', { class: 'notes' }, notesText(e))),
      h('td', { class: 'n amount ' + kind(e) }, (kind(e) === 'neutral' ? '' : (e.cashDelta < 0 ? '−' : '+')) + F.inr(e.amount, { symbol: false })),
      h('td', { class: 'by' }, e.user)));

    const node = page({
      title: `Entries · ${data.day}`,
      hints: data.auditor ? ['← → change day', '↑ ↓ choose an entry', 'Enter full details', 'Esc back']
        : ['← → change day', '↑ ↓ choose an entry', 'Enter full details', 'E edit a voucher', 'Delete delete', 'Esc back'],
      body: [
        h('div', { class: 'figures' }, [['Opening', f.opening], ...(f.outside ? [['Count adjustments (before 0.22)', f.outside]] : []), ...(f.counted ? [['Balance updates', f.counted]] : []), ...(f.damaged ? [['Damaged notes', f.damaged]] : []), ['Receipts', f.receipts], ['Payments', f.payments], ['Deposits', f.deposits], ['Closing', f.closing]]
          .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, F.inr(v))))),
        h('div', { class: 'block panel' },
          rows.length
            ? h('table', { class: 'entries' }, h('thead', {}, h('tr', {}, h('th', {}, 'Time'), h('th', {}, 'Type'), h('th', {}, 'Details'), h('th', { class: 'n' }, 'Amount ₹'), h('th', {}, 'By'))), h('tbody', {}, rows))
            : h('p', { class: 'lede' }, 'No entries on this day.')),
      ],
    });
    A.show(node);

    // Delete: the entry drops out of the drawer, the balances, the cash book and the reports. Its row stays in the file.
    async function remove() {
      const entry = current();
      if (!entry) return;
      if (data.auditor) { A.toast('An auditor can view everything but cannot change anything'); return; }
      if (!data.mayEdit) { A.toast('You do not have permission to delete entries. Ask an admin.'); return; }
      const yes = await A.confirmDialog({
        title: 'Delete this entry?',
        text: 'It comes out of the drawer, the balances, the cash book and the reports. Enter it again if it was only a typing mistake.',
        lines: [['Type', entry.flag === 'drawer_count' ? 'Cash balance update' : typeText(entry)], ['Number', entry.serial || '—'], ['Amount', F.inr(entry.voucherAmount || entry.amount)], ['Notes and coins', notesText(entry) || '—']],
        yesLabel: 'Delete',
      });
      if (!yes) return;
      try { await api.entries.remove(entry.id); A.toast('Deleted'); open(data.day); } catch (e) { A.toast(e.message); }
    }
    const current = () => { const row = document.activeElement; return row && row.dataset && row.dataset.id ? data.entries.find((x) => String(x.id) === row.dataset.id) : null; };
    const details = () => { const e = current(); if (!e) return false; fullDetail(e.id, () => open(data.day)); return true; };

    // Edit the expense split (and remark) of a voucher. Money, notes and balances are never changed here.
    async function editSplit() {
      const row = document.activeElement;
      if (!row || !row.dataset || !row.dataset.id) return true;
      const entry = data.entries.find((x) => String(x.id) === row.dataset.id);
      if (!entry || entry.type !== 'voucher' || entry.cancelled || entry.reversesId) { A.toast('Only a voucher can have its expense split edited'); return true; }
      if (!data.mayEdit) { A.toast('You do not have permission to change entries. Ask an admin.'); return true; }
      splitEditor(entry, data.day);
      return true;
    }
    Keys.setScreen({
      root: node, menu: { root: node },
      onEsc: () => A.gateway(),
      hotkeys: { e: editSplit, E: editSplit, Enter: details, ArrowLeft: () => open(shiftDay(data.day, -1)), ArrowRight: () => open(shiftDay(data.day, 1)), Delete: remove },
    });
    const first = node.querySelector('[data-menu-item]');
    if (first) first.focus();
  }

  // The split editor: every voucher of the entry in one page, existing lines filled in. Enter walks through; the last Enter goes to the remark; Enter there saves.
  async function splitEditor(entry, day) {
    let types;
    try { types = (await api.lists.get()).expenseTypes.filter((t) => t.active); } catch (e) { A.toast(e.message); return; }
    const parts = entry.parts || [entry.voucherAmount];
    const remarkIn = h('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Remark', value: entry.remark || '' });
    const error = h('div', { class: 'error', role: 'alert' });
    let busy = false;
    async function save() {
      if (busy) return;
      busy = true; error.textContent = '';
      try {
        await api.entries.editVoucher({ id: entry.id, lines: splits.getLines(), remark: remarkIn.value });
        A.toast('Expense split saved');
        open(day);
      } catch (e) { error.textContent = e.message; } finally { busy = false; }
    }
    const splits = window.CashDeskSplits.create({
      types, parts, lines: entry.lines, showAll: true,
      onFinish: () => { remarkIn.focus(); remarkIn.select(); },
      onBack: () => { A.toast('Esc goes back to the entries'); },
    });
    remarkIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      else if (e.key === 'Backspace' && remarkIn.value === '') { e.preventDefault(); splits.focusLast(); }
    });
    const node = page({
      title: `Edit expense split · ${entry.person} · ${F.inr(entry.voucherAmount)}${entry.parts ? ` (${entry.parts.length} vouchers)` : ''}`,
      hints: ['Enter next', 'Enter on an empty type finishes a voucher', 'Remark: Enter saves', 'Esc cancel'],
      body: h('div', { class: 'block panel' }, splits.node, h('label', { class: 'field' }, h('span', {}, 'Remark (optional)'), remarkIn), error,
        h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: save } }, 'Save'))),
    });
    A.show(node);
    Keys.setScreen({ root: node, onEsc: () => open(day) });
    splits.focus();
  }

  // One entry in full: every fact, the notes and coins, and the expense lines.
  async function fullDetail(id, back) {
    let d;
    try { d = await api.entries.detail(id); } catch (e) { A.toast(e.message); return; }
    const line = (k, v) => (v === null || v === undefined || v === '' ? null : h('div', {}, h('span', {}, k), h('span', {}, String(v))));
    const money = (n) => (n === null || n === undefined ? null : F.inr(n));
    const facts = [
      line('Number', d.serial), line('Type', d.typeLabel), line('Date', d.day), line('Entered at', when(d.at)), line('Entered by', d.user),
      line('Issued to', d.issuedTo), line('Department', d.department), line('Voucher amount', money(d.voucherAmount)), line('Cash change', money(d.cashDelta)),
      d.balanceDelta ? line('Balance change', money(d.balanceDelta)) : null, d.bankDelta ? line('Bank change', money(d.bankDelta)) : null,
      line('Reference', d.reference), line('Remark', d.remark), line('Notes and coins', notesText(d)),
      d.parts ? line('Vouchers in this entry', d.parts.map((p, i) => `V${i + 1} ${F.inr(p)}`).join(', ')) : null,
      d.status !== 'active' ? line('Status', d.status) : null,
    ];
    const lines = d.lines.length ? h('div', { class: 'block panel' }, h('h3', {}, 'Expense lines'), h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Voucher'), h('th', {}, 'Expense type'), h('th', {}, 'Note'), h('th', { class: 'n' }, 'Amount ₹'))),
      h('tbody', {}, d.lines.map((l) => h('tr', {}, h('td', {}, l.voucherNo ? `V${l.voucherNo}` : ''), h('td', {}, l.type), h('td', {}, l.note || ''), h('td', { class: 'n' }, F.inr(l.amount, { symbol: false }))))))) : null;
    const node = page({
      title: `Entry · ${d.serial || `#${d.id}`}`, hints: ['Esc back'],
      body: [h('div', { class: 'block panel' }, h('div', { class: 'lines' }, facts)), lines],
    });
    A.show(node);
    Keys.setScreen({ root: node, onEsc: back });
  }

  window.CashDeskScreens.entries = { open: () => open(), detail: fullDetail };
})();
