'use strict';
// Settings (admin; an auditor may look): General, Lists, Users, Notes and coins, Backup, Numbering.
// The tab bar: ← → only MOVE the cursor between sections; Enter opens the section under the cursor (Enter on the open one, or ↓,
// goes into it); Alt+↑ comes back to the tab bar from anywhere; Alt+1 to 6 open a section directly. Nothing opens by itself.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { page } = window.CashDeskShared;

  const TABS = [['general', 'General'], ['lists', 'Lists'], ['users', 'Users'], ['denoms', 'Notes and coins'], ['backup', 'Backup'], ['serial', 'Numbering']];
  const ROLE = { admin: 'Admin', cashier: 'Cashier', auditor: 'Auditor (view only)' };
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
  const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;

  // where: 'tabs' puts the cursor on the tab bar (so Left / Right change tab); 'content' puts it in the page itself
  // (used after an action inside a tab, e.g. adding a user).
  // A row of tab buttons: ← → move the cursor (wrapping), Enter opens the one under it, Enter on the open one (or ↓) goes in.
  function tabBar(items, currentKey, onOpen, onEnter) {
    const bar = h('div', { class: 'tabs', role: 'tablist' }, items.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: k === currentKey ? 'on' : '', 'aria-selected': k === currentKey ? 'true' : 'false', data: { tab: k },
      on: { click: () => (k === currentKey ? onEnter() : onOpen(k)) } }, label)));
    bar.addEventListener('keydown', (e) => {
      const buttons = [...bar.querySelectorAll('button')]; const i = buttons.indexOf(document.activeElement);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); e.stopPropagation();
        buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus();
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const k = document.activeElement && document.activeElement.dataset.tab;
        if (k && k !== currentKey) onOpen(k); else onEnter();
      } else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); onEnter(); }
    });
    return bar;
  }

  // where: 'tabs' puts the cursor on the tab bar; 'content' puts it in the page itself (used after an action inside a tab).
  // sub / focusId: for Lists, which list is open and which row to come back to.
  async function open(tabKey = 'general', where = 'tabs', sub = null, focusId = null) {
    const index = TABS.findIndex(([k]) => k === tabKey);
    const go = (i) => { open(TABS[(i + TABS.length) % TABS.length][0]); return true; };
    const hotkeys = { 'Alt+ArrowUp': () => { focusTab(); return true; } };
    TABS.forEach(([k], i) => { hotkeys[`Alt+${i + 1}`] = () => go(i); });
    let body = null; let enterFn = null;
    const tabs = tabBar(TABS.map(([k, label], i) => [k, `${i + 1} ${label}`]), tabKey, (k) => open(k), () => { if (enterFn) enterFn(); else if (body) Keys.focusFirst(body); });
    const focusTab = () => tabs.querySelector('.on').focus();
    const done = (node, hints, extra = {}) => {
      body = node; enterFn = extra.enter || null;
      A.show(page({ title: `Settings · ${TABS[index][1]}`, hints: [...hints, 'Tabs: ← → move, Enter open, ↓ in, Alt+↑ back', 'Esc back'], body: [tabs, node] }));
      Keys.setScreen({ root: document.querySelector('.screen'), onEsc: () => A.gateway(), hotkeys: { ...hotkeys, ...(extra.hotkeys || {}) }, ...(extra.screen || {}), menu: extra.menu ? { root: document.querySelector('.screen') } : undefined });
      if (extra.focus) extra.focus(); else if (where === 'content') Keys.focusFirst(node); else focusTab();
    };

    try {
      if (tabKey === 'general') await general(done);
      else if (tabKey === 'lists') await window.CashDeskScreens.lists.render({ done, reopen: open, sub, focusId, where, tabBar });
      else if (tabKey === 'users') await users(done, open);
      else if (tabKey === 'denoms') await denoms(done, open);
      else if (tabKey === 'serial') await serial(done, open);
      else await backup(done, open);
    } catch (e) { A.toast(e.message); A.gateway(); }
  }

  async function general(done) {
    const { fields } = await api.settings.get();
    const inputs = fields.map((f) => {
      const input = h('input', { type: 'text', autocomplete: 'off', value: String(f.value), 'aria-label': f.label, data: { field: '1', key: f.key } });
      if (f.kind === 'int') input.addEventListener('input', () => { input.value = F.digitsOnly(input.value).slice(0, 10); });
      else input.addEventListener('input', () => { input.value = input.value.replace(/[^0-9:]/g, '').slice(0, 5); });
      return input;
    });
    const error = h('div', { class: 'error', role: 'alert' });
    async function save() {
      error.textContent = '';
      const values = {};
      fields.forEach((f, i) => { values[f.key] = f.kind === 'int' ? Number(inputs[i].value) : inputs[i].value; });
      try {
        const r = await api.settings.save(values);
        A.toast(r.changed ? `Saved (${r.changed} changed)` : 'Nothing changed');
      } catch (e) { error.textContent = e.message; }
    }
    done(h('div', { class: 'block panel', style: 'max-width:720px' },
      h('p', { class: 'lede', style: 'margin-bottom:12px' }, 'Changes apply to new entries straight away. The rounding step and balance limit change how payouts are suggested.'),
      fields.map((f, i) => h('label', { class: 'field' }, h('span', {}, f.label), inputs[i])), error,
      h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: save } }, 'Save'))),
    ['Enter next', 'Enter on the last: save'], { screen: { onSubmit: save } });
  }

  async function users(done, reopen) {
    const { users: list } = await api.users.list();
    const selected = () => { const r = document.activeElement; return r && r.dataset && r.dataset.id ? list.find((u) => String(u.id) === r.dataset.id) : null; };
    const rows = list.map((u) => h('tr', { tabindex: '0', class: u.active ? '' : 'gone', data: { menuItem: '1', id: String(u.id) } },
      h('td', {}, u.username, u.active ? null : h('span', { class: 'tag' }, 'off')), h('td', {}, ROLE[u.role] || u.role), h('td', {}, u.canEdit ? 'Yes' : 'No')));
    const act = async (fn) => { try { await fn(); reopen('users', 'content'); } catch (e) { A.toast(e.message); } };
    async function add() {
      const username = await A.promptDialog({ title: 'New user', label: 'Username (3 to 40 characters)' }); if (username === null) return;
      const password = await A.promptDialog({ title: 'New user', label: 'Password or PIN (4 or more characters)', secret: true }); if (password === null) return;
      const admin = await A.confirmDialog({ title: 'Make this user an admin?', text: 'Yes: admin (settings, users, reopen, month close). No: choose cashier or auditor next.', yesLabel: 'Admin' });
      const auditor = admin ? false : await A.confirmDialog({ title: 'Make this user an auditor?', text: 'Yes: auditor. Sees every screen, report, cancelled voucher, closed month and the audit log, and cannot change anything. No: cashier.', yesLabel: 'Auditor' });
      const newRole = admin ? 'admin' : auditor ? 'auditor' : 'cashier';
      await act(async () => { await api.users.save({ username, password, role: newRole }); A.toast(`${username} added as ${ROLE[newRole]}`); });
    }
    async function reset() {
      const u = selected(); if (!u) return;
      const password = await A.promptDialog({ title: `New password for ${u.username}`, label: 'Password or PIN', secret: true }); if (password === null) return;
      await act(async () => { await api.users.save({ id: u.id, password }); A.toast('Password changed'); });
    }
    const NEXT_ROLE = { admin: 'cashier', cashier: 'auditor', auditor: 'admin' };
    const role = () => { const u = selected(); if (u) act(() => api.users.save({ id: u.id, role: NEXT_ROLE[u.role] || 'cashier' })); return true; };
    const toggle = () => { const u = selected(); if (u) act(() => api.users.save({ id: u.id, active: !u.active })); return true; };
    const edit = () => { const u = selected(); if (u) { if (u.role === 'admin') A.toast('An admin can always edit'); else if (u.role === 'auditor') A.toast('An auditor never edits'); else act(() => api.users.save({ id: u.id, canEdit: !u.canEdit })); } return true; };
    done(h('div', { class: 'block panel', style: 'max-width:640px' },
      h('p', { class: 'lede', style: 'margin-bottom:12px' }, 'A cashier can do the daily work but cannot open Settings, change users or reopen a closed day. An auditor sees everything, closed months included, and cannot change anything. "May edit entries" lets a cashier edit or cancel vouchers on a day that is not closed yet. Nobody can delete an entry. Users are switched off, never deleted, so the log keeps their name.'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Username'), h('th', {}, 'Role'), h('th', {}, 'May edit entries'))), h('tbody', {}, rows))),
    ['↑ ↓ choose', 'A add', 'P new password', 'R role: admin → cashier → auditor', 'E may edit entries', 'Space on / off'], { menu: true, hotkeys: { e: edit, E: edit, a: () => { add(); return true; }, A: () => { add(); return true; }, p: () => { reset(); return true; }, P: () => { reset(); return true; }, r: role, R: role, ' ': toggle, Space: toggle } });
  }

  // Serial numbers, two series: vouchers and receipts (Cash in, and money collected in Settle). Each: prefix / financial
  // year / running number. The next number can only move forward; the two prefixes must differ.
  async function serial(done, reopen) {
    const all = (await api.audit.serials()).series;
    const error = h('div', { class: 'error', role: 'alert' });
    function form(st, title, word) {
      const prefix = h('input', { type: 'text', autocomplete: 'off', value: st.prefix, 'aria-label': `${title} prefix`, data: { field: '1' } });
      const yearMode = h('select', { 'aria-label': `${title}: year in the number`, data: { field: '1' } },
        h('option', { value: 'fy' }, 'Yes: financial year, restarts at 1 every 1 April'), h('option', { value: 'none' }, 'No: one running series, never restarts'));
      yearMode.value = st.yearMode;
      const digits = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: String(st.digits), 'aria-label': `${title} digits`, data: { field: '1' } });
      const next = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: String(st.next), 'aria-label': `${title} next number`, data: { field: '1' } });
      const preview = h('b', {}, st.preview);
      const refresh = () => {
        const n = String(Number(next.value || 0)).padStart(Number(digits.value || 4), '0');
        preview.textContent = [prefix.value || null, yearMode.value === 'fy' ? st.year : null, n].filter(Boolean).join('/');
      };
      prefix.addEventListener('input', () => { prefix.value = prefix.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10); refresh(); });
      yearMode.addEventListener('change', refresh);
      digits.addEventListener('input', () => { digits.value = F.digitsOnly(digits.value).slice(0, 1); refresh(); });
      next.addEventListener('input', () => { next.value = F.digitsOnly(next.value).slice(0, 8); refresh(); });
      const values = () => ({ series: st.series, prefix: prefix.value, yearMode: yearMode.value, digits: Number(digits.value), next: Number(next.value) });
      const node = h('div', { class: 'block panel' }, h('h3', {}, title),
        h('label', { class: 'field' }, h('span', {}, 'Prefix (letters, digits, dash; may be empty)'), prefix),
        h('label', { class: 'field' }, h('span', {}, `Financial year in the number (now ${st.year})`), yearMode),
        h('label', { class: 'field' }, h('span', {}, 'Digits in the running number (3 to 8)'), digits),
        h('label', { class: 'field' }, h('span', {}, 'Next number'), next),
        h('div', { class: 'figures' }, h('div', {}, h('span', {}, `Next ${word} will be`), preview)));
      return { node, values, changed: () => JSON.stringify(values()) !== JSON.stringify({ series: st.series, prefix: st.prefix, yearMode: st.yearMode, digits: st.digits, next: st.next }) };
    }
    const WORD = { voucher: 'payment voucher', receipt: 'cash receipt' };
    const NOTE = { voucher: 'Payment vouchers', receipt: 'Cash receipts (Cash in, and cash collected in Settle)' };
    const forms = all.map((st) => form(st, NOTE[st.series] || `${st.label} (cash deposited into and withdrawn from this bank)`, WORD[st.series] || 'contra entry'));
    async function save() {
      error.textContent = '';
      try {
        const done2 = [];
        for (const f of forms) if (f.changed()) done2.push(await api.audit.saveSerial(f.values()));
        A.toast(done2.length ? `Saved. Next: ${done2.map((x) => x.preview).join(', ')}` : 'Nothing changed');
        reopen('serial', 'content');
      } catch (e) { error.textContent = e.message; }
    }
    done(h('div', {},
      h('p', { class: 'lede', style: 'margin-bottom:12px;max-width:900px' }, 'Every payment voucher, cash receipt and contra entry gets the next number of its own series when it is saved. Each own bank account has its own contra series. A number is never given twice, and a cancelled entry keeps its number. The next number can be moved forward, never back. Each series needs its own prefix. Every change is kept in the audit log. Number register (N on the menu) lists them all.'),
      h('div', { class: 'series-grid' }, forms.map((f) => f.node)), error,
      h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: save } }, 'Save'))),
    ['Enter next', 'Enter on the last: save'], { screen: { onSubmit: save } });
  }

  async function denoms(done, reopen) {
    const { denominations: list } = await api.denominations.list();
    const selected = () => { const r = document.activeElement; return r && r.dataset && r.dataset.id ? list.find((d) => d.id === r.dataset.id) : null; };
    const toggle = async () => {
      const d = selected(); if (!d) return true;
      try { await api.denominations.hide(d.id, !d.hidden); reopen('denoms', 'content'); } catch (e) { A.toast(e.message); }
      return true;
    };
    const rows = list.map((d) => h('tr', { tabindex: '0', class: d.hidden ? 'gone' : '', data: { menuItem: '1', id: d.id } },
      h('td', {}, `₹${d.value} ${d.kind}`), h('td', { class: 'n' }, String(d.inDrawer)), h('td', {}, d.hidden ? 'Hidden' : 'In use')));
    done(h('div', { class: 'block panel', style: 'max-width:640px' },
      h('p', { class: 'lede', style: 'margin-bottom:12px' }, 'A hidden note or coin is never suggested for payouts or deposits. Any pieces still in the drawer are still counted.'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Note / coin'), h('th', { class: 'n' }, 'In drawer'), h('th', {}, 'Status'))), h('tbody', {}, rows))),
    ['↑ ↓ choose', 'Space hide / show'], { menu: true, hotkeys: { ' ': toggle, Space: toggle } });
  }

  async function backup(done, reopen) {
    const st = await api.backup.status();
    const selected = () => { const r = document.activeElement; return r && r.dataset && r.dataset.name ? st.files.find((f) => f.name === r.dataset.name) : null; };
    const act = async (fn) => { try { await fn(); } catch (e) { A.toast(e.message); } };
    const setPass = async () => {
      const a1 = await A.promptDialog({ title: 'Backup password', label: 'New backup password (8 or more characters). You need it to restore. Write it down.', secret: true }); if (a1 === null) return;
      const a2 = await A.promptDialog({ title: 'Backup password', label: 'Type it again', secret: true }); if (a2 === null) return;
      if (a1 !== a2) { A.toast('The two passwords are not the same'); return; }
      await act(async () => { await api.backup.setPassword(a1); A.toast('Backup password set'); reopen('backup', 'content'); });
    };
    const now = () => act(async () => { const r = await api.backup.now(); A.toast(`Backed up: ${r.name}`); reopen('backup', 'content'); });
    const folder = () => act(async () => { const r = await api.backup.chooseFolder(); if (!r.cancelled) { A.toast('Backup folder changed'); reopen('backup', 'content'); } });
    async function restore() {
      const f = selected(); if (!f) { A.toast('Choose a backup first'); return; }
      const password = await A.promptDialog({ title: `Restore ${f.name}`, label: 'Backup password', secret: true }); if (password === null) return;
      if (!await A.confirmDialog({ title: 'Replace ALL current data?', text: 'Everything now in Cash Desk is replaced by this backup. A safety copy of the current data is made first. You will sign in again.', yesLabel: 'Restore' })) return;
      await act(async () => { const r = await api.backup.restore(f.name, password); A.toast(r.safetyCopy ? `Restored. Safety copy: ${r.safetyCopy}` : 'Restored'); });
    }
    const fromFile = () => { A.restoreFromFile(true); return true; };
    const rows = st.files.map((f) => h('tr', { tabindex: '0', data: { menuItem: '1', name: f.name } }, h('td', {}, when(f.at)), h('td', {}, f.safety ? 'Before a restore' : 'Backup'), h('td', { class: 'n' }, kb(f.size)), h('td', {}, f.name)));
    done(h('div', { class: 'dash' },
      h('div', { class: 'block panel' },
        h('p', {}, st.configured ? `Backups are on. Last: ${when(st.lastAt)}. Newest ${st.keep} are kept.` : 'Backups are OFF. Set a backup password (P).'),
        h('p', { class: 'lede' }, `Folder: ${st.folder}${st.customFolder ? '' : ' (default)'}`),
        h('p', { class: 'lede' }, 'A backup is made when you close a day and when you quit. It is sealed with the backup password, so it can be restored on any PC with that password.'),
        h('div', { class: 'row card' }, h('button', { type: 'button', on: { click: fromFile } }, 'Restore from a backup file (O)'))),
      h('div', { class: 'block panel' }, rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Kind'), h('th', { class: 'n' }, 'Size'), h('th', {}, 'File'))), h('tbody', {}, rows)) : h('p', { class: 'lede' }, 'No backups yet.'))),
    ['P backup password', 'B back up now', 'F folder', 'O restore from a file', '↑ ↓ choose, Enter restore'], { menu: true,
      hotkeys: { o: fromFile, O: fromFile, p: () => { setPass(); return true; }, P: () => { setPass(); return true; }, b: () => { now(); return true; }, B: () => { now(); return true; }, f: () => { folder(); return true; }, F: () => { folder(); return true; }, Enter: () => { if (!selected()) return false; restore(); return true; } } });
  }

  window.CashDeskScreens.settings = { open };
})();
