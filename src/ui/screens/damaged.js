'use strict';
// Damaged notes (A): torn or soiled notes kept aside. They are still cash, so they count in the cash balance (and the
// balance matches Tally), but they are not in the drawer: they are never paid out, deposited or suggested.
// The cashier types how many are kept aside now. More than before is added to the cash balance. Fewer than before asks
// where they went: exchanged for good notes (those go into the drawer, the balance stays the same) or gone from cash
// (deposited, returned or written off: the balance goes down). They carry over from day to day until changed here.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { countGrid, piecesText, page } = window.CashDeskShared;
  const { DENOMS } = window.CashDeskDenoms;

  // "2,000" -> 2000 ; empty -> null ; not whole rupees -> NaN
  function amountOf(text) {
    const t = String(text || '').replace(/[,\s₹]/g, '');
    if (!t) return null;
    return /^\d+$/.test(t) ? Number(t) : NaN;
  }

  // What changes from the notes kept aside before to the counts typed now.
  function change(before, now) {
    let added = 0, removed = 0;
    const out = {}, back = {};
    for (const d of DENOMS) {
      const q = (now[d.id] || 0) - (before[d.id] || 0);
      if (!q) continue;
      if (q > 0) { added += q * d.value; out[d.id] = q; } else { removed -= q * d.value; back[d.id] = -q; }
    }
    return { added, removed, out, back, same: !added && !removed };
  }

  async function open() {
    let dash;
    try { dash = await api.dashboard.get(); } catch (e) { A.toast(e.message); return; }
    const before = Object.fromEntries(dash.damaged.rows.filter((r) => r.qty).map((r) => [r.id, r.qty]));
    const heldBefore = dash.damaged.total;
    const amountBox = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Amount of damaged notes', placeholder: 'optional, e.g. 2000', data: { field: '1' } });
    const status = h('p', { class: 'lede', role: 'status' });
    const error = h('div', { class: 'error', role: 'alert' });
    const refresh = () => {
      const total = grid.total();
      const c = change(before, grid.pieces());
      const amount = amountOf(amountBox.value);
      const bits = [`Kept aside: ${F.inr(total)}`];
      if (!c.same) bits.push(`was ${F.inr(heldBefore)}`);
      if (c.added && !c.removed) bits.push(`cash balance becomes ${F.inr(dash.cashBalance + c.added)}`);
      status.textContent = bits.join(' · ');
      if (amount !== null && !Number.isNaN(amount) && amount !== total) status.textContent += ` · the notes add up to ${F.inr(total)}, the amount says ${F.inr(amount)}`;
    };
    const grid = countGrid({ onChange: refresh });
    grid.set(before);
    amountBox.addEventListener('input', () => { amountBox.value = amountBox.value.replace(/[^\d,]/g, '').slice(0, 12); refresh(); });
    refresh();
    let busy = false;

    async function submit() {
      if (busy) return;
      error.textContent = '';
      const pieces = grid.pieces();
      const total = grid.total();
      const amount = amountOf(amountBox.value);
      if (Number.isNaN(amount)) { error.textContent = 'Type the amount in whole rupees, or leave it empty.'; amountBox.focus(); return; }
      if (amount !== null && amount !== total) { error.textContent = `The notes add up to ${F.inr(total)}, not ${F.inr(amount)}. Check the counts or the amount.`; amountBox.focus(); return; }
      const c = change(before, pieces);
      if (c.same) { A.toast('The damaged notes are already this count'); A.gateway(); return; }
      busy = true;
      try {
        let way = null, remark = null;
        if (c.removed) {
          way = await A.choiceDialog({
            title: `Where did ${F.inr(c.removed)} of damaged notes go?`,
            text: `${piecesText(c.back)}. Exchanged: good notes of the same value go into the drawer and the cash balance stays the same. Gone from cash: deposited, returned or written off, so the cash balance goes down.`,
            choices: [{ key: 'E', label: 'Exchanged for good notes', value: 'exchanged' }, { key: 'R', label: 'Gone from cash', value: 'gone' }],
          });
          if (!way) return;
          if (way === 'gone') {
            remark = await A.promptDialog({ title: 'Gone from cash', label: 'Where did they go? (for example, deposited at the bank)' });
            if (remark === null) return;
            if (!remark.trim()) { error.textContent = 'Add a remark to say where the damaged notes went.'; return; }
          }
        }
        const cashDelta = c.added - (way === 'gone' ? c.removed : 0);
        const lines = [['Kept aside now', F.inr(total)], ['Before', F.inr(heldBefore)]];
        if (c.added) lines.push(['Added to the cash balance', `${F.inr(c.added)} (${piecesText(c.out)})`]);
        if (way === 'exchanged') lines.push(['Into the drawer as good notes', `${F.inr(c.removed)} (${piecesText(c.back)})`]);
        if (way === 'gone') lines.push(['Taken out of the cash balance', `${F.inr(c.removed)} (${piecesText(c.back)})`]);
        lines.push(['Cash balance after', F.inr(dash.cashBalance + cashDelta)]);
        const yes = await A.confirmDialog({ title: 'Save the damaged notes?', lines, yesLabel: 'Save' });
        if (!yes) return;
        const r = await api.damaged.save({ pieces, amount: amount === null ? undefined : amount, way: way || undefined, remark: remark || undefined });
        A.toast(`Damaged notes kept aside: ${F.inr(r.held)}`);
        A.gateway();
      } catch (e) {
        if (e.code === 'COUNT_SAME') { A.toast(e.message); A.gateway(); return; }
        error.textContent = e.message;
      } finally { busy = false; }
    }

    const node = page({
      title: 'Damaged notes',
      hints: ['Enter next box', 'Enter on the last: save', 'Backspace on an empty box: back', 'Esc back'],
      body: h('div', { class: 'block panel', style: 'max-width:560px' },
        h('h3', {}, 'Damaged notes kept aside'),
        h('p', { class: 'hint' }, `Type how many damaged notes you keep aside now. They stay in the cash balance, so it matches Tally, but they are never paid out or deposited. Kept aside now: ${F.inr(heldBefore)}.`),
        h('label', { class: 'field' }, h('span', {}, 'Amount (₹), to check the counts'), amountBox),
        grid.node, status, error,
        h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: submit } }, 'Save'))),
    });
    A.show(node);
    Keys.setScreen({ root: node, onSubmit: submit, onEsc: () => A.gateway() });
    Keys.focusFirst(node);
  }

  window.CashDeskScreens.damaged = { open, amountOf, change };
})();
