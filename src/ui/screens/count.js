'use strict';
// Update cash balance (U): count the notes and coins in the drawer now, at any time, and that count becomes the cash
// balance. Whatever balance Cash Desk had before is replaced; nothing asks where the difference went. It is saved as one
// "Cash balance update" entry today, so no earlier entry changes. With no opening count yet, it is the opening count.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { countGrid, piecesText, page } = window.CashDeskShared;

  // opts.next: where to go after saving or skipping (the start-up check goes on to people's balances).
  async function open(opts = {}) {
    const next = typeof opts.next === 'function' ? opts.next : () => A.gateway();
    let dash;
    try { dash = await api.dashboard.get(); } catch (e) { A.toast(e.message); return; }
    const first = !dash.hasOpening;
    const shown = dash.drawer.total;
    const damaged = (dash.damaged && dash.damaged.total) || 0;
    const diffLine = h('p', { class: 'lede' });
    const showDiff = (total) => { diffLine.textContent = damaged ? `Drawer ${F.inr(total)} + damaged notes ${F.inr(damaged)} = cash balance ${F.inr(total + damaged)}` : `New cash balance: ${F.inr(total)}`; };
    const grid = countGrid({ onChange: showDiff });
    showDiff(0);
    const error = h('div', { class: 'error', role: 'alert' });
    let busy = false;

    async function submit() {
      if (busy) return;
      const pieces = grid.pieces();
      const total = grid.total();
      error.textContent = '';
      if (first && total < 1) { error.textContent = 'Enter at least one note or coin.'; return; }
      const lines = damaged
        ? [['Drawer count', F.inr(total)], ['Damaged notes kept aside', F.inr(damaged)], ['New cash balance', F.inr(total + damaged)], ['Balance before', F.inr(shown + damaged)], ['Notes and coins', piecesText(pieces) || 'nothing']]
        : [['New cash balance', F.inr(total)], ...(first ? [] : [['Balance before', F.inr(shown)]]), ['Notes and coins', piecesText(pieces) || 'nothing']];
      busy = true;
      try {
        const yes = await A.confirmDialog({ title: first ? 'Save as the opening count?' : 'Update the cash balance?', lines, yesLabel: 'Save' });
        if (!yes) return;
        const r = await api.drawer.count(pieces);
        A.toast(r.opening ? 'Opening count saved' : `Cash balance is now ${F.inr(r.amount)}`);
        next();
      } catch (e) {
        if (e.code === 'COUNT_SAME') { A.toast(e.message); next(); return; }
        error.textContent = e.message;
      } finally { busy = false; }
    }

    const node = page({
      title: opts.nextLabel ? 'Update cash balance · step 1 of 2' : 'Update cash balance',
      hints: ['Enter next count', 'Enter on the last: save', 'Backspace on an empty count: back', opts.nextLabel ? `Esc skip to ${opts.nextLabel}` : 'Esc back'],
      body: h('div', { class: 'block panel', style: 'max-width:560px' },
        h('h3', {}, 'Count the cash in hand now'),
        h('p', { class: 'hint' }, first
          ? 'Count every note and coin in the drawer. Leave a row empty if you have none. This becomes the opening count.'
          : damaged
            ? `Count the good notes and coins in the drawer now; leave out the damaged notes kept aside. This count replaces the ${F.inr(shown)} drawer Cash Desk has, and the ${F.inr(damaged)} of damaged notes stays in the cash balance (change it with A on the home screen).`
            : `Type how many of each note and coin you have now. This count becomes the cash balance and replaces the ${F.inr(shown)} Cash Desk has. Earlier entries stay as they are.`),
        grid.node, diffLine, error,
        h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: submit } }, 'Update balance'))),
    });
    A.show(node);
    Keys.setScreen({ root: node, onSubmit: submit, onEsc: next });
    Keys.focusFirst(node);
  }

  window.CashDeskScreens.count = { open };
})();
