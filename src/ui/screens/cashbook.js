'use strict';
// Cash book on the menu (B): every entry of a day, or of several days, in order, with the cash balance after each one:
// opening, each receipt and payment, start counts, closing. PDF and Excel for the auditors.
(function () {
  const A = window.CashDeskApp;
  const { h, api, Keys } = A;
  const { page } = window.CashDeskShared;
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const shift = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };

  async function open(range) {
    let today;
    try { today = (await api.dashboard.get()).day; } catch (e) { A.toast(e.message); A.gateway(); return; }
    const from = h('input', { type: 'date', value: (range && range.from) || today, 'aria-label': 'From date', data: { field: '1' } });
    const to = h('input', { type: 'date', value: (range && range.to) || today, 'aria-label': 'To date', data: { field: '1' } });
    const result = h('div', { class: 'reportview' });
    const error = h('div', { class: 'error', role: 'alert' });
    const params = () => ({ report: 'cashledger', from: from.value, to: to.value || from.value });
    let busy = false;
    async function run() {
      if (busy) return true;
      error.textContent = ''; busy = true;
      try {
        const r = await api.report.run(params());
        result.replaceChildren(h('h2', {}, `Cash book · ${r.subtitle}`), ...(r.sections.length ? r.sections.map(window.CashDeskShared.sectionNode) : [h('p', { class: 'lede' }, 'No entries on these days.')]));
      } catch (e) { error.textContent = e.message; } finally { busy = false; }
      return true;
    }
    async function exportAs(format) {
      error.textContent = '';
      try { const r = await api.report.export({ ...params(), format }); if (!r.cancelled) A.toast(`Saved ${r.path}`); } catch (e) { error.textContent = e.message; }
      return true;
    }
    const day = (n) => { const d = shift(from.value || today, n); from.value = d; to.value = d; return run(); };
    const node = page({
      title: 'Cash book',
      hints: ['Enter show', 'Alt+← → day before / after', 'Alt+T today', 'Alt+M this month', 'Alt+P PDF', 'Alt+X Excel', 'Esc back'],
      body: [
        h('div', { class: 'block panel', style: 'display:grid;grid-template-columns:repeat(2,minmax(0,220px)) auto auto auto;gap:12px;align-items:end' },
          h('label', { class: 'field' }, h('span', {}, 'From'), from), h('label', { class: 'field' }, h('span', {}, 'To (same day for one day)'), to),
          h('button', { class: 'primary', type: 'button', on: { click: run } }, 'Show'),
          h('button', { type: 'button', on: { click: () => exportAs('pdf') } }, 'PDF (Alt+P)'),
          h('button', { type: 'button', on: { click: () => exportAs('xlsx') } }, 'Excel (Alt+X)')),
        error, result],
    });
    A.show(node);
    Keys.setScreen({ root: node, onSubmit: run, onEsc: () => A.gateway(),
      hotkeys: {
        'Alt+P': () => exportAs('pdf'), 'Alt+X': () => exportAs('xlsx'),
        'Alt+ArrowLeft': () => day(-1), 'Alt+ArrowRight': () => day(1),
        'Alt+T': () => { from.value = today; to.value = today; return run(); },
        'Alt+M': () => { from.value = `${today.slice(0, 8)}01`; to.value = today; return run(); },
      } });
    from.focus();
    run();
  }

  window.CashDeskScreens.cashbook = { open };
})();
