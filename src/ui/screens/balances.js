'use strict';
// Update people balances (L, or U on People, or the start-up check): every person in one list, the way the cash count
// works. Type the balance each person has now (+ you owe them, − they owe you) and press Enter for the next one; leave a
// box empty to keep that balance. Saving makes one balance correction entry today for each person who changed, all at once.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { page, balanceText } = window.CashDeskShared;

  // '1,250' -> 1250, '-15' or '−15' -> -15, '' -> null (keep), anything else -> NaN
  function parse(text) {
    const t = String(text).replace(/[\s,₹]/g, '').replace(/[−–]/g, '-');
    if (t === '') return null;
    return /^[+-]?\d{1,8}$/.test(t) ? Number(t) : NaN;
  }

  async function open(opts = {}) {
    let all;
    try { all = (await api.people.search('', 500, false)).people.filter((p) => p.active); } catch (e) { A.toast(e.message); A.gateway(); return; }
    if (!all.length) { A.toast('No people yet. Add them in People (P).'); A.gateway(); return; }
    all.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const S = window.CashDeskSearch;

    const search = h('input', { type: 'text', autocomplete: 'off', placeholder: 'Find a person (press / to jump here)', 'aria-label': 'Find a person' });
    const summary = h('p', { class: 'lede' });
    const error = h('div', { class: 'error', role: 'alert' });
    const inputs = new Map();     // id -> input
    const afterCells = new Map(); // id -> cell showing the new balance in words

    const rows = all.map((p, i) => {
      const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': `New balance for ${p.name}`, placeholder: '', data: { field: '1', id: String(p.id) } });
      const after = h('td', { class: 'after' }, '');
      input.addEventListener('input', () => {
        const neg = /^\s*[-−]/.test(input.value);
        input.value = (neg ? '-' : '') + F.digitsOnly(input.value).slice(0, 8);
        refresh(p);
      });
      inputs.set(p.id, input); afterCells.set(p.id, after);
      return h('tr', { data: { id: String(p.id) } },
        h('td', { class: 'n idx' }, String(i + 1)),
        h('td', {}, p.name), h('td', { class: 'dept' }, p.department || ''),
        h('td', { class: 'n' + (p.balance < 0 ? ' minus' : '') }, signed(p.balance)),
        h('td', { class: 'n' }, input), after);
    });

    function signed(n) { return n === 0 ? '0' : (n < 0 ? '−' : '+') + F.inr(Math.abs(n), { symbol: false }); }

    function changes() {
      const out = [];
      for (const p of all) {
        const v = parse(inputs.get(p.id).value);
        if (v === null || Number.isNaN(v) || v === p.balance) continue;
        out.push({ person: p, balance: v });
      }
      return out;
    }

    function refresh(p) {
      if (p) {
        const v = parse(inputs.get(p.id).value);
        const cell = afterCells.get(p.id);
        cell.className = 'after';
        if (v === null) cell.textContent = '';
        else if (v === p.balance) { cell.textContent = 'no change'; cell.classList.add('same'); }
        else { cell.textContent = balanceText(v); cell.classList.add(v < 0 ? 'minus' : 'changed'); }
      }
      const n = changes().length;
      summary.textContent = n ? `${n} ${n === 1 ? 'balance' : 'balances'} to update. Empty boxes keep the balance they have.` : 'Type the balance each person has now. Empty boxes keep the balance they have.';
    }

    function filter() {
      const q = search.value.trim();
      const keep = q ? new Set(S.search(q, all, 500).map((p) => p.id)) : null;
      for (const r of rows) r.hidden = Boolean(keep) && !keep.has(Number(r.dataset.id));
    }
    search.addEventListener('input', filter);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        const first = rows.find((r) => !r.hidden);
        if (first) { e.preventDefault(); const inp = first.querySelector('input'); inp.focus(); inp.select(); }
      }
    });

    let busy = false;
    async function submit() {
      if (busy) return;
      error.textContent = '';
      const bad = all.find((p) => Number.isNaN(parse(inputs.get(p.id).value)));
      if (bad) { error.textContent = `${bad.name}: type a whole number, e.g. 250 or -15.`; inputs.get(bad.id).focus(); return; }
      const list = changes();
      if (!list.length) { if (opts.startup) { A.toast('No balance changed'); A.gateway(); } else error.textContent = 'No balance was changed. Type a new balance in a box first.'; return; }
      const lines = list.slice(0, 8).map((c) => [c.person.name, `${balanceText(c.person.balance)} → ${balanceText(c.balance)}`]);
      if (list.length > 8) lines.push(['…', `and ${list.length - 8} more`]);
      busy = true;
      try {
        if (!await A.confirmDialog({ title: `Update ${list.length} ${list.length === 1 ? 'balance' : 'balances'}?`, text: 'No cash moves. Each change is kept as a balance correction entry today.', lines, yesLabel: 'Save' })) return;
        const r = await api.people.updateBalances(list.map((c) => ({ id: c.person.id, balance: c.balance })));
        A.toast(`${r.updated} ${r.updated === 1 ? 'balance' : 'balances'} updated`);
        dirty = false;
        A.gateway();
      } catch (e) { error.textContent = e.message; } finally { busy = false; }
    }

    let dirty = true;
    async function leave() {
      if (changes().length && !await A.confirmDialog({ title: 'Leave without saving?', text: 'The balances you typed are not saved.', yesLabel: 'Leave' })) return;
      A.gateway();
    }

    const node = page({
      title: opts.startup ? 'Update people balances · step 2 of 2' : 'Update people balances',
      hints: ['Enter next person', '↑ ↓ move', 'Enter on the last: save', 'Ctrl+S save', '/ find', 'Esc back'],
      body: h('div', { class: 'block panel balances' },
        h('h3', {}, 'What is due to or from each person now'),
        h('p', { class: 'hint' }, 'Type + (or just the number) when you owe the person, − when they owe you, 0 when settled. No cash moves.'),
        h('label', { class: 'field', style: 'max-width:420px' }, h('span', {}, 'Find'), search),
        h('table', { class: 'grid balances' },
          h('thead', {}, h('tr', {}, h('th', { class: 'n' }, '#'), h('th', {}, 'Name'), h('th', {}, 'Department'), h('th', { class: 'n' }, 'Balance now ₹'), h('th', { class: 'n' }, 'New balance ₹'), h('th', {}, 'After'))),
          h('tbody', {}, rows)),
        summary, error,
        h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: submit } }, 'Save balances (Ctrl+S)'))),
    });
    A.show(node);
    refresh();
    const inBox = () => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.id && document.activeElement.tagName === 'INPUT';
    const step = (d) => {
      if (!inBox()) return false;
      const list = [...inputs.values()].filter((i) => !i.closest('tr').hidden);
      const at = list.indexOf(document.activeElement);
      const to = list[Math.min(list.length - 1, Math.max(0, at + d))];
      if (to) { to.focus(); to.select(); }
      return true;
    };
    Keys.setScreen({
      root: node, onSubmit: submit, onEsc: leave, dirty: () => dirty && changes().length > 0,
      hotkeys: {
        'Ctrl+S': () => { submit(); return true; },
        ArrowDown: () => step(1), ArrowUp: () => step(-1),
        '/': () => { if (document.activeElement === search) return false; search.focus(); search.select(); return true; },
      },
    });
    const first = rows[0].querySelector('input');
    first.focus();
  }

  window.CashDeskScreens.balances = { open };
})();
