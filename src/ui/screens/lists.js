'use strict';
// Settings → Lists: the lists that grow as you work. Departments, branches, expense types and bank accounts.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { page } = window.CashDeskShared;

  const TABS = [['departments', 'Departments'], ['branches', 'Branches'], ['expenseTypes', 'Expense types'], ['banks', 'Bank accounts']];

  // Drawn inside Settings → Lists. Its own small tab bar picks the list: ← → move, Enter opens it, ↓ goes to the rows.
  async function render({ done, reopen, sub, focusId, where, tabBar }) {
    const tabKey = TABS.some(([k]) => k === sub) ? sub : 'departments';
    const lists = await api.lists.get();
    const items = lists[tabKey];
    const isBank = tabKey === 'banks';
    let table = null;
    const firstRow = () => { const r = table && table.querySelector('[data-menu-item]'); if (r) r.focus(); else A.toast('Nothing here yet. Press A to add.'); };
    const subBar = tabBar(TABS, tabKey, (k) => reopen('lists', 'sub', k), firstRow);
    subBar.classList.add('subtabs');
    const rows = items.map((x) => h('tr', { tabindex: '0', data: { menuItem: '1', id: String(x.id) }, class: x.active ? '' : 'gone' },
      h('td', {}, x.name, x.active ? null : h('span', { class: 'tag' }, 'off')),
      isBank ? h('td', { class: 'n' }, F.inr(x.balance)) : null));
    table = items.length
      ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), isBank ? h('th', { class: 'n' }, 'Balance ₹') : null)), h('tbody', {}, rows))
      : h('p', { class: 'lede' }, 'Nothing here yet. Press A to add.');
    const node = h('div', { class: 'block panel', style: 'max-width:640px' }, subBar,
      h('p', { class: 'lede', style: 'margin:12px 0' }, 'New names also join automatically when you pick “+ New…” on a form. Switching a name off hides it from new entries; old entries keep it.'),
      table);

    const current = () => {
      const row = document.activeElement;
      return row && row.dataset && row.dataset.id ? items.find((x) => String(x.id) === row.dataset.id) : null;
    };
    async function save(data, keepId) {
      try { await api.lists.save({ list: tabKey, ...data }); reopen('lists', 'rows', tabKey, keepId); } catch (e) { A.toast(e.message); }
    }
    async function add() {
      const name = await A.promptDialog({ title: 'Add', label: 'Name' });
      if (name === null) return;
      if (isBank) {
        const bal = await A.promptDialog({ title: 'Opening balance', label: 'Balance in the bank today (₹, whole rupees)', value: '0', digits: true });
        if (bal === null) return;
        save({ name, openingBalance: Number(bal || 0) });
      } else save({ name });
    }
    async function rename() {
      const x = current(); if (!x) return;
      const name = await A.promptDialog({ title: 'Rename', label: 'Name', value: x.name });
      if (name !== null) save({ id: x.id, name, active: x.active }, x.id);
    }
    function toggle() { const x = current(); if (x) save({ id: x.id, name: x.name, active: !x.active }, x.id); }
    const onRows = () => Boolean(current());
    const subOn = () => subBar.querySelector('.on').focus();

    done(node, ['List tabs: ← → move, Enter open, ↓ rows', '↑ ↓ choose', 'A add', 'R rename', 'Space on / off', 'Alt+↓ list tabs'], {
      menu: true,
      hotkeys: {
        A: () => { add(); return true; }, R: () => { if (!onRows()) return false; rename(); return true; },
        Space: () => { if (!onRows()) return false; toggle(); return true; }, ' ': () => { if (!onRows()) return false; toggle(); return true; },
        'Alt+ArrowDown': () => { subOn(); return true; },
      },
      enter: subOn,
      focus: where === 'sub' ? subOn : where === 'rows' ? () => { const t = (focusId && node.querySelector(`[data-id="${focusId}"]`)) || node.querySelector('[data-menu-item]'); if (t) t.focus(); else subOn(); } : null,
    });
  }

  window.CashDeskScreens.lists = { render, open: () => window.CashDeskScreens.settings.open('lists') };
})();
