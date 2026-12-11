'use strict';
// Number register (N on the menu): every numbered entry of every series (payment vouchers, cash receipts, contra entries
// per own bank account) in one table. Filter by series, dates, words, status and amount; sort by any column (Enter or a
// click on its heading, again to reverse); Enter on a row shows the entry in full. PDF and Excel of exactly what is shown.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { page } = window.CashDeskShared;

  async function open(state) {
    const st = { series: 'all', status: 'all', q: '', min: '', max: '', sort: 'no', dir: 'asc', ...(state || {}) };
    let r;
    try { r = await api.audit.register({ ...st, min: st.min === '' ? null : Number(st.min), max: st.max === '' ? null : Number(st.max) }); } catch (e) { A.toast(e.message); if (!state) { A.gateway(); return; } r = null; }
    if (!r) { open(); return; }
    st.from = r.from; st.to = r.to;
    const sel = (label, value, options) => { const s = h('select', { 'aria-label': label, data: { field: '1' } }, options.map(([v, t]) => h('option', { value: v }, t))); s.value = value; return s; };
    const series = sel('Series', st.series, [['all', 'All series'], ...r.seriesList.map((x) => [x.name, x.label])]);
    const from = h('input', { type: 'date', value: r.from, 'aria-label': 'From', data: { field: '1' } });
    const to = h('input', { type: 'date', value: r.to, 'aria-label': 'To', data: { field: '1' } });
    const q = h('input', { type: 'text', autocomplete: 'off', value: st.q, placeholder: 'Number, payee, reference…', 'aria-label': 'Search', data: { field: '1' } });
    const status = sel('Status', st.status, [['all', 'All'], ['active', 'Active only'], ['cancelled', 'Cancelled before 0.22']]);
    const min = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: st.min, placeholder: 'Any', 'aria-label': 'Amount from', data: { field: '1' } });
    const max = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: st.max, placeholder: 'Any', 'aria-label': 'Amount up to', data: { field: '1' } });
    for (const i of [min, max]) i.addEventListener('input', () => { i.value = F.digitsOnly(i.value).slice(0, 9); });
    const current = () => ({ ...st, series: series.value, from: from.value, to: to.value, q: q.value, status: status.value, min: min.value, max: max.value });
    const run = () => { open(current()); return true; };
    series.addEventListener('change', run); status.addEventListener('change', run);
    const exportAs = async (format) => {
      const c = current();
      try { const x = await api.audit.exportRegister({ ...c, min: c.min === '' ? null : Number(c.min), max: c.max === '' ? null : Number(c.max), format }); if (!x.cancelled) A.toast(`Saved ${x.path}`); } catch (e) { A.toast(e.message); }
      return true;
    };
    const sortBy = (key) => { const c = current(); open({ ...c, sort: key, dir: c.sort === key && c.dir === 'asc' ? 'desc' : 'asc', focusSort: key }); return true; };
    const show = (c, v) => (v === null || v === undefined || v === '' ? '' : c.kind === 'money' ? F.inr(v, { symbol: false }) : String(v));

    const summary = h('table', {}, h('thead', {}, h('tr', {}, ['Series', 'Entries', 'First', 'Last', 'Cancelled', 'Missing numbers', 'Amount (not cancelled)'].map((t, i) => h('th', { class: i === 0 || i === 2 || i === 3 ? '' : 'n' }, t)))),
      h('tbody', {}, r.summary.map((x) => h('tr', {}, h('td', {}, x.label), h('td', { class: 'n' }, String(x.count)), h('td', {}, x.first), h('td', {}, x.last),
        h('td', { class: 'n' }, String(x.cancelled)), h('td', { class: 'n' }, x.missing ? String(x.missing) : '0'), h('td', { class: 'n' }, F.inr(x.amount, { symbol: false }))))));
    const heads = r.columns.map((c) => h('th', { tabindex: '0', class: `sortable${c.kind === 'text' ? '' : ' n'}${r.sort === c.key ? ' sorted' : ''}`, 'data-arrow': r.dir === 'asc' ? '▲' : '▼', data: { sort: c.key },
      title: 'Enter or click: sort by this column; again to reverse', on: { click: () => sortBy(c.key) } }, c.label));
    const rows = r.rows.map((x) => h('tr', { tabindex: '0', class: x.status === 'CANCELLED' ? 'gone' : '', data: { menuItem: '1', id: String(x.id) } },
      r.columns.map((c) => h('td', { class: c.kind === 'text' ? '' : 'n' }, show(c, x[c.key])))));
    const totals = h('tr', { class: 'total' }, r.columns.map((c, i) => h('td', { class: c.kind === 'text' ? '' : 'n' }, i === 0 ? 'Total' : r.totals[c.key] !== undefined ? F.inr(r.totals[c.key], { symbol: false }) : '')));
    const node = page({
      title: `Number register · ${r.rows.length} entr${r.rows.length === 1 ? 'y' : 'ies'}`,
      hints: ['Enter in a box: filter', 'Enter on a heading: sort', '↑ ↓ rows, Enter: in full', 'Alt+P PDF', 'Alt+X Excel', 'Esc back'],
      body: [
        h('div', { class: 'block panel', style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;align-items:end' },
          h('label', { class: 'field' }, h('span', {}, 'Series'), series), h('label', { class: 'field' }, h('span', {}, 'From'), from), h('label', { class: 'field' }, h('span', {}, 'To'), to),
          h('label', { class: 'field' }, h('span', {}, 'Search'), q), h('label', { class: 'field' }, h('span', {}, 'Status'), status),
          h('label', { class: 'field' }, h('span', {}, 'Amount from ₹'), min), h('label', { class: 'field' }, h('span', {}, 'Up to ₹'), max)),
        h('div', { class: 'block panel' }, h('h3', {}, 'Series'), summary),
        h('div', { class: 'block panel' }, h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px' },
          h('h3', {}, 'Entries'), h('div', { style: 'display:flex;gap:8px' }, h('button', { type: 'button', on: { click: () => exportAs('pdf') } }, 'PDF (Alt+P)'), h('button', { type: 'button', on: { click: () => exportAs('xlsx') } }, 'Excel (Alt+X)'))),
        r.rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'register' }, h('thead', {}, h('tr', {}, heads)), h('tbody', {}, rows, totals))) : h('p', { class: 'lede' }, 'No numbered entries for these filters.'))],
    });
    A.show(node);
    const inBox = () => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.field;
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: () => A.gateway(), onSubmit: run,
      hotkeys: {
        Enter: () => {
          const el = document.activeElement;
          if (el && el.dataset && el.dataset.sort) return sortBy(el.dataset.sort);
          if (el && el.dataset && el.dataset.id) { window.CashDeskScreens.entries.detail(Number(el.dataset.id), () => open(current())); return true; }
          if (inBox()) return run();
          return false;
        },
        'Alt+P': () => exportAs('pdf'), 'Alt+X': () => exportAs('xlsx'),
      } });
    const back = state && state.focusSort ? node.querySelector(`th[data-sort="${state.focusSort}"]`) : null;
    (back || q).focus();
  }

  window.CashDeskScreens.register = { open };
})();
