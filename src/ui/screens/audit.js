'use strict';
// Audit: cancelled entries (summary, then every detail), voucher versions compared side by side, the audit log (with its
// chain check and export), month close (never reopens) and gaps in voucher numbers. An auditor sees all of it.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { page, piecesText } = window.CashDeskShared;
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const monthName = (m) => new Date(`${m}-01T12:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const table = (head, rows, empty = 'Nothing here.') => (rows.length
    ? h('table', {}, h('thead', {}, h('tr', {}, head.map(([t, n]) => h('th', { class: n ? 'n' : '' }, t)))), h('tbody', {}, rows))
    : h('p', { class: 'lede' }, empty));
  const focused = () => { const r = document.activeElement; return r && r.dataset ? r.dataset : {}; };

  // ---- the hub ----
  const ITEMS = [['C', 'Cancelled entries', cancelled], ['L', 'Audit log', log], ['M', 'Month close', months], ['G', 'Voucher number gaps', gaps]];
  function open() {
    const node = page({
      title: 'Audit', hints: ['↑ ↓ choose', 'Enter open', 'Letter jump', 'Esc back'],
      body: h('div', { class: 'block panel', style: 'max-width:720px' },
        h('p', { class: 'lede', style: 'margin-bottom:12px' }, 'Nothing in Cash Desk is deleted. A wrong entry is cancelled by a separate entry, every edit of a voucher is kept, a closed month never reopens, and every action is written to a log that shows if it was changed outside the app.'),
        h('div', { class: 'menu', role: 'menu' }, ITEMS.map(([key, label, fn], i) => h('button', { type: 'button', role: 'menuitem', data: { menuItem: '1', key }, on: { click: () => fn() } },
          h('span', { class: 'num' }, String(i + 1).padStart(2, '0')), label, h('span', { class: 'key' }, key))))),
    });
    A.show(node);
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: () => A.gateway() });
    Keys.focusFirst(node);
  }

  // ---- cancelled: first the short list (when cancelled, number, who it was issued to, amount), Enter for everything ----
  async function cancelled() {
    let r;
    try { r = await api.audit.cancelled(); } catch (e) { A.toast(e.message); return; }
    const rows = r.rows.map((x) => h('tr', { tabindex: '0', data: { menuItem: '1', id: String(x.id) } },
      h('td', {}, when(x.cancelledAt)), h('td', {}, x.serial || '—'), h('td', {}, x.typeLabel, x.legacy ? h('span', { class: 'tag' }, 'deleted before audit') : null),
      h('td', {}, x.issuedTo || '—'), h('td', { class: 'n' }, F.inr(x.amount, { symbol: false })), h('td', {}, x.cancelledBy)));
    const node = page({
      title: `Audit · Cancelled entries · ${r.rows.length}`, hints: ['↑ ↓ choose', 'Enter full details', 'Esc back'],
      body: [h('div', { class: 'figures' }, h('div', {}, h('span', {}, 'Cancelled entries'), h('b', {}, String(r.rows.length))), h('div', {}, h('span', {}, 'Amount cancelled'), h('b', {}, F.inr(r.total)))),
        h('div', { class: 'block panel' }, table([['Cancelled on'], ['Number'], ['Type'], ['Issued to'], ['Amount ₹', 1], ['Cancelled by']], rows, 'No entry has been cancelled.'))],
    });
    A.show(node);
    const show = () => { const d = focused(); if (!d.id) return false; detail(Number(d.id), cancelled); return true; };
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: open, hotkeys: { Enter: show } });
    Keys.focusFirst(node);
  }

  // ---- one entry in full ----
  async function detail(id, back) {
    let d;
    try { d = await api.entries.detail(id); } catch (e) { A.toast(e.message); return; }
    const line = (k, v) => (v === null || v === undefined || v === '' ? null : h('div', {}, h('span', {}, k), h('span', {}, String(v))));
    const money = (n) => (n === null || n === undefined ? null : F.inr(n));
    const facts = [
      line('Status', d.status.toUpperCase()), line('Number', d.serial), line('Type', d.typeLabel), line('Voucher date', d.day), line('Entered at', when(d.at)), line('Entered by', d.user),
      line('Issued to', d.issuedTo), line('Department', d.department), line('Voucher amount', money(d.voucherAmount)), line('Cash change', money(d.cashDelta)),
      d.balanceDelta ? line('Balance change', money(d.balanceDelta)) : null, d.bankDelta ? line('Bank change', money(d.bankDelta)) : null,
      line('Reference', d.reference), line('Remark', d.remark), line('Notes and coins', piecesText(d.pieces)),
      d.parts ? line('Vouchers in this entry', d.parts.map((p, i) => `V${i + 1} ${F.inr(p)}`).join(', ')) : null,
      line('Versions', d.versions ? `${d.versions} (H to compare)` : null), line('Month', d.monthClosed ? 'closed' : 'open'),
    ];
    const cancel = d.cancelled ? h('div', { class: 'block panel' }, h('h3', {}, 'Cancellation'), h('div', { class: 'lines' },
      line('Cancelled on', when(d.cancelled.at)), line('Cancelled by', d.cancelled.user), line('Reason', d.cancelled.reason),
      line('Cancellation entry', d.cancelled.entryId ? `#${d.cancelled.entryId} on ${d.cancelled.day}` : 'none (deleted with the old Delete key)'))) : null;
    const cancels = d.cancels ? h('div', { class: 'block panel' }, h('h3', {}, 'This entry cancels'), h('div', { class: 'lines' }, line('Entry', d.cancels.serial || `#${d.cancels.id}`), line('Its date', d.cancels.day))) : null;
    const lines = d.lines.length ? h('div', { class: 'block panel' }, h('h3', {}, 'Expense lines'), table([['Voucher'], ['Expense type'], ['Note'], ['Amount ₹', 1]],
      d.lines.map((l) => h('tr', {}, h('td', {}, l.voucherNo ? `V${l.voucherNo}` : ''), h('td', {}, l.type), h('td', {}, l.note || ''), h('td', { class: 'n' }, F.inr(l.amount, { symbol: false })))))) : null;
    const node = page({
      title: `Entry in full · ${d.serial || `#${d.id}`}`, hints: ['H versions', 'Esc back'],
      body: [h('div', { class: 'block panel' }, h('div', { class: 'lines' }, facts)), cancel, cancels, lines],
    });
    A.show(node);
    Keys.setScreen({ root: node, onEsc: back, hotkeys: { h: () => { versions(id, () => detail(id, back)); return true; }, H: () => { versions(id, () => detail(id, back)); return true; } } });
  }

  // ---- versions: the original next to a later version, changed rows marked ----
  async function versions(id, back, b) {
    let r;
    try { r = await api.entries.versions(id, 1, b); } catch (e) { A.toast(e.message); return; }
    if (!r.versions.length || r.versions.length < 2) { A.toast(r.versions.length ? 'This voucher has not been edited' : 'This entry has no versions (only vouchers keep versions)'); return; }
    const c = r.compare;
    const rows = c.rows.map((x) => h('tr', { class: x.changed ? 'changed' : '' }, h('td', {}, x.field), h('td', {}, String(x.before)), h('td', {}, String(x.after)), h('td', {}, x.changed ? 'CHANGED' : '')));
    const at = r.versions.findIndex((v) => v.version === c.b);
    const step = (n) => { const v = r.versions[Math.max(1, Math.min(r.versions.length - 1, at + n))]; versions(id, back, v.version); return true; };
    const node = page({
      title: `Versions · ${r.serial || `#${id}`} · original against version ${c.b} of ${r.versions.length}`, hints: ['← → choose the later version', 'Esc back'],
      body: [h('div', { class: 'figures' }, h('div', {}, h('span', {}, 'Original'), h('b', {}, `${when(c.aAt)} · ${c.aUser || ''}`)), h('div', {}, h('span', {}, `Version ${c.b}`), h('b', {}, `${when(c.bAt)} · ${c.bUser || ''}`))),
        h('div', { class: 'block panel' }, table([['Field'], ['Original'], [`Version ${c.b}`], ['']], rows))],
    });
    A.show(node);
    Keys.setScreen({ root: node, onEsc: back, hotkeys: { ArrowLeft: () => step(-1), ArrowRight: () => step(1) } });
  }

  // ---- the audit log ----
  async function log(filter = {}) {
    let r;
    try { r = await api.audit.log(filter); } catch (e) { A.toast(e.message); return; }
    const from = h('input', { type: 'date', value: filter.from || '', 'aria-label': 'From', data: { field: '1' } });
    const to = h('input', { type: 'date', value: filter.to || '', 'aria-label': 'To', data: { field: '1' } });
    const user = h('select', { 'aria-label': 'User', data: { field: '1' } }, h('option', { value: '' }, 'Everyone'), r.users.map((u) => h('option', { value: String(u.id) }, `${u.username} (${u.role})`)));
    user.value = filter.userId ? String(filter.userId) : '';
    const action = h('input', { type: 'text', autocomplete: 'off', value: filter.action || '', placeholder: 'e.g. cancel, sign_in, month', 'aria-label': 'Action', data: { field: '1' } });
    const current = () => ({ from: from.value || null, to: to.value || null, userId: user.value ? Number(user.value) : null, action: action.value.trim() || null });
    const run = () => { log(current()); return true; };
    const inBox = () => Boolean(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.field);
    const exp = async (format) => { try { const x = await api.audit.exportLog({ ...current(), format }); if (!x.cancelled) A.toast(`Saved ${x.path}`); } catch (e) { A.toast(e.message); } return true; };
    const chk = r.check;
    const rows = r.rows.map((x) => h('tr', { tabindex: '0', data: { menuItem: '1', id: String(x.id) } }, h('td', { class: 'n' }, String(x.id)), h('td', { class: 'nowrap' }, when(x.at)), h('td', {}, x.user || '—'),
      h('td', {}, x.label), h('td', { class: 'nowrap' }, x.table ? `${x.table} ${x.rowId ?? ''}` : ''), h('td', { class: 'wraps' }, x.summary || '')));
    const node = page({
      title: `Audit · Audit log · ${r.rows.length} line${r.rows.length === 1 ? '' : 's'}`, hints: ['Enter in a box: filter', '↑ ↓ choose a line, Enter: every field before and after', 'X Excel', 'P PDF', 'Esc back'],
      body: [
        h('div', { class: `banner${chk.ok ? '' : ' bad'}` }, chk.ok ? `Chain check passed: all ${chk.lines} lines are as they were written.` : `CHAIN BROKEN at line ${chk.brokenAt}: ${chk.why}. The data file was changed outside Cash Desk.`),
        h('div', { class: 'block panel filterbar' }, h('label', { class: 'field' }, h('span', {}, 'From'), from), h('label', { class: 'field' }, h('span', {}, 'To'), to),
          h('label', { class: 'field' }, h('span', {}, 'User'), user), h('label', { class: 'field' }, h('span', {}, 'Action'), action),
          h('div', { class: 'filterbar-buttons' }, h('button', { class: 'primary', type: 'button', on: { click: run } }, 'Show'), h('button', { type: 'button', on: { click: () => exp('xlsx') } }, 'Excel (X)'), h('button', { type: 'button', on: { click: () => exp('pdf') } }, 'PDF (P)'))),
        h('div', { class: 'block panel' }, h('div', { class: 'table-wrap' }, table([['No', 1], ['When'], ['User'], ['Action'], ['Row'], ['What changed']], rows, 'No lines for these filters.')))],
    });
    node.querySelector('table') && node.querySelector('table').classList.add('auditlog');
    A.show(node);
    const show = () => {
      const d = focused(); if (!d.id) return false;
      line(Number(d.id), (lid) => log({ ...current(), focusId: lid }));
      return true;
    };
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: open, onSubmit: run,
      hotkeys: { Enter: () => (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.field ? run() : show()), x: () => (inBox() ? false : exp('xlsx')), X: () => (inBox() ? false : exp('xlsx')), p: () => (inBox() ? false : exp('pdf')), P: () => (inBox() ? false : exp('pdf')) } });
    const back = filter && filter.focusId ? node.querySelector(`tr[data-id="${filter.focusId}"]`) : null;
    if (back) back.focus(); else Keys.focusFirst(node.querySelector('tbody') || node);
  }

  // One log line on its own page: every field, before and after side by side, changed rows marked. Esc goes back.
  async function line(id, back) {
    let x;
    try { x = await api.audit.line(id); } catch (e) { A.toast(e.message); return; }
    const two = x.kind === 'changed';
    const head = two ? [['Field'], ['Before'], ['After'], ['']] : [['Field'], [x.kind === 'removed' ? 'Before' : 'Value']];
    const rows = x.rows.map((r) => h('tr', { class: r.changed ? 'changed' : '' }, h('td', { class: 'nowrap' }, r.field),
      two ? [h('td', { class: 'wraps' }, r.before), h('td', { class: 'wraps' }, r.after), h('td', {}, r.changed ? 'CHANGED' : '')] : h('td', { class: 'wraps' }, x.kind === 'removed' ? r.before : r.after)));
    const node = page({
      title: `Audit log · line ${x.id} · ${x.label}`, hints: ['Esc back to the log'],
      body: [h('div', { class: 'figures' }, h('div', {}, h('span', {}, 'When'), h('b', {}, when(x.at))), h('div', {}, h('span', {}, 'User'), h('b', {}, x.user || '—')),
        h('div', {}, h('span', {}, 'Action'), h('b', {}, x.label)), h('div', {}, h('span', {}, 'Row'), h('b', {}, x.table ? `${x.table} ${x.rowId ?? ''}` : '—'))),
        ...(x.kind === 'apart'
          ? [['Before', x.before], ['After', x.after]].map(([t, list]) => h('div', { class: 'block panel' }, h('h3', {}, t), h('div', { class: 'table-wrap' },
            table([['Field'], ['Value']], list.map((r) => h('tr', {}, h('td', { class: 'nowrap' }, r.field), h('td', { class: 'wraps' }, r.value))), 'Nothing recorded.'))))
          : [h('div', { class: 'block panel' }, h('div', { class: 'table-wrap' }, table(head, rows, 'Nothing was recorded for this line.')))])],
    });
    node.querySelectorAll('table').forEach((t) => t.classList.add('auditlog'));
    A.show(node);
    Keys.setScreen({ root: node, onEsc: () => back(id) });
  }

  // ---- month close ----
  async function months() {
    let r;
    try { r = await api.audit.months(); } catch (e) { A.toast(e.message); return; }
    const rows = r.months.map((m) => h('tr', { tabindex: '0', class: m.closed ? '' : '', data: { menuItem: '1', month: m.month } },
      h('td', {}, monthName(m.month)), h('td', {}, m.closed ? 'CLOSED' : m.month >= r.current ? 'Running' : 'Open'),
      h('td', {}, m.closed ? `${when(m.closedAt)} · ${m.closedBy || ''}` : (m.openDays.length ? `${m.openDays.length} day${m.openDays.length === 1 ? '' : 's'} not closed` : '')),
      h('td', { class: 'n' }, m.summary ? String(m.summary.entries) : ''), h('td', { class: 'n' }, m.summary ? String(m.summary.cancellations) : ''),
      h('td', { class: 'n' }, m.summary && m.summary.drawerAtEnd !== null ? F.inr(m.summary.drawerAtEnd, { symbol: false }) : '')));
    const node = page({
      title: 'Audit · Month close', hints: r.mayClose ? ['↑ ↓ choose a month', 'Enter close it', 'Esc back'] : ['↑ ↓ choose a month', 'Esc back'],
      body: [h('p', { class: 'lede' }, 'A closed month NEVER reopens. Nothing dated in it can be added, edited or cancelled, and its days cannot be reopened. A mistake found later is corrected by a cancellation dated today. Every day of the month must be closed first, and months close in order.'),
        h('div', { class: 'block panel' }, table([['Month'], ['Status'], ['Closed / to do'], ['Entries', 1], ['Cancellations', 1], ['Drawer at month end ₹', 1]], rows, 'No entries yet.'))],
    });
    A.show(node);
    async function close() {
      const d = focused(); if (!d.month) return false;
      const m = r.months.find((x) => x.month === d.month);
      if (!r.mayClose) { A.toast('Only an admin can close a month'); return true; }
      if (m.closed) { A.toast('That month is closed. It never reopens.'); return true; }
      if (!await A.confirmDialog({ title: `Close ${monthName(m.month)} for good?`, text: 'This cannot be undone. Nothing dated in this month can be added, edited or cancelled after this, and its days cannot be reopened.', yesLabel: 'Close the month' })) return true;
      try { const x = await A.api.audit.closeMonth(m.month); A.toast(`${monthName(m.month)} closed${x.backup && x.backup.name ? '. Backup made.' : ''}`); months(); } catch (e) { A.toast(e.message); }
      return true;
    }
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: open, hotkeys: { Enter: close } });
    Keys.focusFirst(node);
  }

  // ---- voucher number gaps ----
  async function gaps() {
    let r;
    try { r = await api.audit.gaps(); } catch (e) { A.toast(e.message); return; }
    const rows = r.series.map((s) => h('tr', { tabindex: '0', data: { menuItem: '1' } }, h('td', {}, s.series), h('td', { class: 'n' }, String(s.first)), h('td', { class: 'n' }, String(s.last)),
      h('td', { class: 'n' }, String(s.count)), h('td', {}, s.missing.length ? s.missing.join(', ') : 'none')));
    const node = page({
      title: 'Audit · Voucher number gaps', hints: ['Esc back'],
      body: [h('p', { class: 'lede' }, 'Numbers are given one after another, so a gap only appears when an admin moved the next number forward in Settings (that change is in the audit log). Cancelled vouchers keep their numbers and are not gaps.'),
        h('div', { class: 'block panel' }, table([['Series'], ['First', 1], ['Last', 1], ['Vouchers', 1], ['Missing numbers']], rows, 'No numbered vouchers yet.'))],
    });
    A.show(node);
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: open });
    Keys.focusFirst(node);
  }

  window.CashDeskScreens.audit = { open, detail, versions, line };
})();
