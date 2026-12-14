'use strict';
// Tally check (T): type the cash balance Tally shows, count the notes and coins in hand, and see whether they match.
// Only a check: nothing is saved and no balance changes.
(function () {
  const A = window.CashDeskApp;
  const { h, F, Keys } = A;
  const { countGrid, piecesText, page } = window.CashDeskShared;

  // "2,00,000.50" -> 200000.5 ; empty or not a number -> null
  function amountOf(text) {
    const t = String(text || '').replace(/[,\s₹]/g, '');
    if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
    return Number(t);
  }
  const money = (n) => (Number.isInteger(n) ? F.inr(n) : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

  function compare(tally, cash) {
    if (tally === null) return { ok: false, empty: true, text: 'Type the Tally cash balance.' };
    const d = Math.round((cash - tally) * 100) / 100;
    if (d === 0) return { ok: true, text: `Tallied. Cash in hand ${money(cash)} matches Tally.` };
    return { ok: false, text: `Not tallied. Cash in hand is ${money(Math.abs(d))} ${d > 0 ? 'more' : 'less'} than Tally (Tally ${money(tally)}, cash ${money(cash)}).` };
  }

  function open() {
    const tallyBox = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Tally cash balance', placeholder: 'e.g. 200000', data: { field: '1' } });
    const result = h('p', { class: 'lede', role: 'status' });
    const refresh = () => {
      const r = compare(amountOf(tallyBox.value), grid.total());
      result.textContent = r.text;
      result.className = `lede ${r.empty ? '' : r.ok ? 'tallied' : 'untallied'}`;
    };
    const grid = countGrid({ onChange: refresh });
    tallyBox.addEventListener('input', () => { tallyBox.value = tallyBox.value.replace(/[^\d.,-]/g, '').slice(0, 16); refresh(); });
    refresh();

    async function submit() {
      const tally = amountOf(tallyBox.value);
      if (tally === null) { result.textContent = 'Type the Tally cash balance.'; tallyBox.focus(); return; }
      const cash = grid.total();
      const r = compare(tally, cash);
      const d = Math.round((cash - tally) * 100) / 100;
      const done = await A.confirmDialog({
        title: r.ok ? 'Tallied' : 'Not tallied',
        lines: [['Tally balance', money(tally)], ['Cash in hand', money(cash)], ['Difference', d === 0 ? 'none' : `${d > 0 ? '+' : '−'}${money(Math.abs(d))}`], ['Notes and coins', piecesText(grid.pieces()) || 'nothing']],
        yesLabel: 'Done',
      });
      if (done) A.gateway();
    }

    const node = page({
      title: 'Tally check',
      hints: ['Enter next box', 'Enter on the last: result', 'Backspace on an empty box: back'],
      body: h('div', { class: 'block panel', style: 'max-width:560px' },
        h('h3', {}, 'Tally balance against cash in hand'),
        h('p', { class: 'hint' }, 'Type the cash balance Tally shows, then count the notes and coins you have now. Nothing is saved; this only checks.'),
        h('label', { class: 'field' }, h('span', {}, 'Tally cash balance (₹)'), tallyBox),
        grid.node, result,
        h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: submit } }, 'Check'))),
    });
    A.show(node);
    Keys.setScreen({ root: node, onSubmit: submit, onEsc: () => A.gateway() });
    Keys.focusFirst(node);
  }

  window.CashDeskScreens.tally = { open, amountOf, compare };
})();
