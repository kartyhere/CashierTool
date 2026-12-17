'use strict';
// Cash Desk page: setup, sign in, lock screen and the Gateway menu (Phase 1).
(function () {
  const { h } = window.CashDeskDom;
  const Keys = window.CashDeskKeys;
  const raw = window.cashdesk;
  // Entry date: entries go on today unless the person picks an earlier date with F2 on the Gateway. Every save carries it.
  let entryDay = null;            // null = today; otherwise 'YYYY-MM-DD'
  const dated = (fn) => (data) => fn(entryDay ? { ...data, day: entryDay } : data);
  const api = {
    ...raw,
    cashIn: { ...raw.cashIn, save: dated(raw.cashIn.save) }, voucher: { ...raw.voucher, save: dated(raw.voucher.save) },
    deposit: { ...raw.deposit, save: dated(raw.deposit.save) }, exchange: { ...raw.exchange, save: dated(raw.exchange.save) },
    settle: { ...raw.settle, save: dated(raw.settle.save) },
  };
  const root = document.getElementById('app');
  const toastEl = document.getElementById('toast');

  const F = window.CashDeskFormat;
  const Screens = window.CashDeskScreens = {};
  const dialogs = new Set();   // open dialogs; the lock screen closes them
  let session = null;     // { username, role } once signed in
  let locked = false;
  let toastTimer = null;
  let lastPing = 0;

  function toast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, Math.min(9000, 2500 + message.length * 40));
  }

  function setTheme(theme) { document.documentElement.dataset.theme = theme; }
  async function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { await api.appearance.set(next); } catch (e) { toast(e.message); }
  }

  const SUN = () => svg('M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z');
  const MOON = () => svg('M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z');
  function svg(d) {
    const ns = 'http://www.w3.org/2000/svg';
    const el = document.createElementNS(ns, 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    el.append(p);
    return el;
  }
  const themeButton = () => h('button', { class: 'icon', type: 'button', title: 'Switch theme', 'aria-label': 'Switch theme', on: { click: toggleTheme } },
    document.documentElement.dataset.theme === 'dark' ? SUN() : MOON());

  function show(node) { root.replaceChildren(node); }
  // 'YYYY-MM-DD' -> 'Fri, 11 Dec 2026'
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function longDay(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return `${DAYS[new Date(y, m - 1, d).getDay()]}, ${d} ${MONTHS[m - 1]} ${y}`;
  }

  // ---- Setup and sign in -------------------------------------------------------------------------------------
  function entryScreen({ title, hint, fields, submitLabel, onSubmit, extra = null }) {
    const error = h('div', { class: 'error', role: 'alert' });
    const inputs = fields.map((f) => h('input', { type: f.type, id: f.id, autocomplete: f.type === 'password' ? 'off' : 'username', spellcheck: 'false', data: { field: '1' } }));
    const submit = h('button', { class: 'primary', type: 'button' }, submitLabel);
    let busy = false;
    async function go() {
      if (busy) return;
      busy = true; submit.disabled = true; error.textContent = '';
      try { await onSubmit(inputs.map((i) => i.value)); }
      catch (e) {
        error.textContent = e.message;
        inputs.filter((i) => i.type === 'password').forEach((i) => { i.value = ''; });
        const first = inputs.find((i) => i.type === 'password') || inputs[0];
        first.focus();
      } finally { busy = false; submit.disabled = false; }
    }
    submit.addEventListener('click', go);
    const node = h('div', { class: 'screen entry' },
      h('div', { class: 'brand' },
        h('span', { class: 'mark', 'aria-hidden': 'true' }, ['N500', 'N200', 'N100', 'N50', 'N20', 'N10'].map((id, i) => h('i', { data: { denom: id }, style: `height:${64 - i * 7}px` }))),
        h('h1', {}, 'Cash Desk'), h('p', {}, 'Vouchers, cash receipts and people balances, with every note and coin counted.')),
      h('form', { class: 'block card', on: { submit: (e) => e.preventDefault() } },
        h('h2', {}, title),
        hint ? h('p', { class: 'hint' }, hint) : null,
        fields.map((f, i) => h('label', { class: 'field' }, h('span', {}, f.label), inputs[i])),
        error,
        h('div', { class: 'row' }, submit),
        extra ? h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { type: 'button', on: { click: extra.onClick } }, `${extra.label} (${extra.key})`)) : null));
    show(node);
    Keys.setScreen({ root: node, onSubmit: go, hotkeys: extra ? { [extra.key]: () => { extra.onClick(); return true; } } : undefined });
    Keys.focusFirst(node);
  }

  function setupScreen() {
    entryScreen({
      title: 'Create the admin login',
      hint: 'First run. This login manages the app and other users. Use a PIN or password you will remember: there is no recovery.',
      fields: [
        { id: 'u', type: 'text', label: 'Username' },
        { id: 'p', type: 'password', label: 'Password or PIN' },
        { id: 'p2', type: 'password', label: 'Repeat password' },
      ],
      submitLabel: 'Create and sign in',
      extra: { label: 'New PC? Restore from a backup file', key: 'F9', onClick: () => restoreFromFile(false) },
      onSubmit: async ([u, p, p2]) => {
        if (p !== p2) throw new Error('The two passwords do not match.');
        const { user } = await api.auth.setup(u, p);
        enterGateway(user);
      },
    });
  }

  function signInScreen() {
    entryScreen({
      title: 'Sign in',
      fields: [
        { id: 'u', type: 'text', label: 'Username' },
        { id: 'p', type: 'password', label: 'Password or PIN' },
      ],
      submitLabel: 'Sign in',
      onSubmit: async ([u, p]) => {
        try {
          const { user } = await api.auth.signIn(u, p);
          enterGateway(user);
        } catch (e) { throw withWait(e); }
      },
    });
  }

  // Restore everything from a backup file (a new PC, a USB stick). Needs only the backup password.
  // On a fresh install (setup screen) there is nothing to replace, so no warning is shown.
  async function restoreFromFile(warn) {
    let pick;
    try { pick = await api.restore.chooseFile(); } catch (e) { toast(e.message); return; }
    if (pick.cancelled) return;
    if (warn && !await confirmDialog({ title: 'Replace ALL current data?', text: `Everything now in Cash Desk is replaced by ${pick.name}. A safety copy of the current data is made first. You will sign in again.`, yesLabel: 'Continue' })) return;
    const password = await promptDialog({ title: `Restore ${pick.name}`, label: 'Backup password', secret: true });
    if (password === null) return;
    try { await api.restore.run(password); toast('Restored. Opening again…'); } catch (e) { toast(e.message); }
  }

  const withWait = (e) => e; // the main process already words the wait ("Locked for 1 minute")

  // ---- Dialogs ----------------------------------------------------------------------------------------------
  // Yes / No box. lines: [[label, value], ...] shown under the title. Y or Enter on Yes, N or Esc to cancel.
  function confirmDialog({ title, text, lines = [], yesLabel = 'Yes' }) {
    return new Promise((resolve) => {
      const yes = h('button', { class: 'primary', type: 'button' }, `${yesLabel} (Y)`);
      const no = h('button', { type: 'button' }, 'No (N)');
      const overlay = h('div', { class: 'overlay dim' }, h('div', { class: 'block dialog' },
        h('h2', {}, title), text ? h('p', {}, text) : null,
        lines.length ? h('div', { class: 'lines' }, lines.map(([k, v]) => h('div', {}, h('span', {}, k), h('span', {}, v)))) : null,
        h('div', { class: 'row card' }, yes, no),
        h('div', { class: 'keys' }, `Y ${yesLabel.toLowerCase()} · N or Esc no · ← → choose · Enter the highlighted one`)));
      const previous = document.activeElement;
      let done = false;
      function finish(answer) {
        if (done) return;
        done = true;
        dialogs.delete(cancel);
        Keys.setModal(null);
        overlay.remove();
        if (previous && previous.focus && document.contains(previous)) previous.focus();
        resolve(answer);
      }
      const cancel = () => finish(false);
      dialogs.add(cancel);
      yes.addEventListener('click', () => finish(true));
      no.addEventListener('click', () => finish(false));
      document.body.append(overlay);
      yes.focus();
      Keys.setModal({
        onKey(name) {
          if (name === 'Y') { finish(true); return true; }
          if (name === 'N' || name === 'Escape') { finish(false); return true; }
          if (name === 'ArrowLeft' || name === 'ArrowRight') { (document.activeElement === yes ? no : yes).focus(); return true; }
          return false; // Enter and Tab act on the focused button
        },
      });
    });
  }

  // A choice of a few buttons, each with its own key. choices: [{ key: 'L', label: 'Landscape', value }]. Esc cancels (null).
  function choiceDialog({ title, text, choices, cancelLabel = 'Cancel', focus = 0 }) {
    return new Promise((resolve) => {
      const buttons = choices.map((c, i) => h('button', { class: i === focus ? 'primary' : '', type: 'button' }, `${c.label} (${c.key})`));
      const no = h('button', { type: 'button' }, `${cancelLabel} (Esc)`);
      const all = [...buttons, no];
      const overlay = h('div', { class: 'overlay dim' }, h('div', { class: `block dialog${choices.length > 2 ? ' wide' : ''}` },
        h('h2', {}, title), text ? h('p', {}, text) : null,
        h('div', { class: 'row card' }, all),
        h('div', { class: 'keys' }, `${choices.map((c) => `${c.key} ${c.label.toLowerCase()}`).join(' · ')} · Esc ${cancelLabel.toLowerCase()} · ← → choose · Enter the highlighted one`)));
      const previous = document.activeElement;
      let done = false;
      function finish(answer) {
        if (done) return;
        done = true;
        dialogs.delete(cancel);
        Keys.setModal(null);
        overlay.remove();
        if (previous && previous.focus && document.contains(previous)) previous.focus();
        resolve(answer);
      }
      const cancel = () => finish(null);
      dialogs.add(cancel);
      buttons.forEach((b, i) => b.addEventListener('click', () => finish(choices[i].value === undefined ? choices[i].key : choices[i].value)));
      no.addEventListener('click', cancel);
      document.body.append(overlay);
      buttons[focus].focus();
      Keys.setModal({
        onKey(name) {
          const hit = choices.findIndex((c) => c.key === name);
          if (hit >= 0) { buttons[hit].click(); return true; }
          if (name === 'Escape') { cancel(); return true; }
          if (name === 'ArrowLeft' || name === 'ArrowRight') {
            const at = all.indexOf(document.activeElement);
            all[(at + (name === 'ArrowLeft' ? all.length - 1 : 1)) % all.length].focus();
            return true;
          }
          return false; // Enter and Tab act on the focused button
        },
      });
    });
  }

  // One-line text box. Resolves with the text, or null when cancelled.
  function promptDialog({ title, label, value = '', digits = false, signed = false, secret = false }) {
    return new Promise((resolve) => {
      const input = h('input', { type: secret ? 'password' : 'text', autocomplete: 'off', value, inputmode: digits ? 'numeric' : null });
      if (digits) input.addEventListener('input', () => { const neg = signed && input.value.trim().startsWith('-'); input.value = (neg ? '-' : '') + F.digitsOnly(input.value).slice(0, 12); });
      const ok = h('button', { class: 'primary', type: 'button' }, 'Save');
      const no = h('button', { type: 'button' }, 'Cancel');
      const overlay = h('div', { class: 'overlay dim' }, h('div', { class: 'block dialog' }, h('h2', {}, title),
        h('label', { class: 'field' }, h('span', {}, label), input), h('div', { class: 'row card' }, ok, no)));
      const previous = document.activeElement;
      let done = false;
      function finish(answer) {
        if (done) return;
        done = true;
        dialogs.delete(cancel);
        Keys.setModal(null);
        overlay.remove();
        if (previous && previous.focus && document.contains(previous)) previous.focus();
        resolve(answer);
      }
      const cancel = () => finish(null);
      dialogs.add(cancel);
      ok.addEventListener('click', () => finish(input.value));
      no.addEventListener('click', () => finish(null));
      document.body.append(overlay);
      input.focus(); input.select();
      Keys.setModal({
        onKey(name) {
          if (name === 'Escape') { finish(null); return true; }
          if (name === 'Enter' && document.activeElement === input) { finish(input.value); return true; }
          return false;
        },
      });
    });
  }

  // ---- Gateway ----------------------------------------------------------------------------------------------
  // [key, label, function key, screen name or null (arrives in a later phase)]
  const MENU = [
    ['V', 'Voucher', 'F5', 'voucher'], ['I', 'Cash in', 'F6', 'cashin'], ['D', 'Bank deposit', 'F4', 'deposit'], ['X', 'Exchange', '', 'exchange'],
    ['E', 'Entries', '', 'entries'], ['B', 'Cash book', '', 'cashbook'], ['N', 'Number register', '', 'register'], ['P', 'People', '', 'people'],
    ['U', 'Update cash balance', '', 'count'], ['A', 'Damaged notes', '', 'damaged'], ['L', 'People balances', '', 'balances'], ['T', 'Tally check', '', 'tally'], ['R', 'Reports', '', 'reports'], ['F', 'Service payment', '', 'fsc'], ['S', 'Settings', '', 'settings'],
  ];
  // What an auditor sees in the menu: everything that only reads.
  const AUDITOR_MENU = new Set(['entries', 'tally', 'cashbook', 'register', 'people', 'reports', 'fsc', 'settings']);

  function enterGateway(user) {
    session = user; locked = false; entryDay = null; startupDecided = false;
    gateway();
  }

  function open(screen) {
    if (screen === 'settings' && (!session || (session.role !== 'admin' && session.role !== 'auditor'))) { toast('Only an admin can open Settings'); return; }
    if (session && session.role === 'auditor' && !AUDITOR_MENU.has(screen)) { toast('An auditor can view everything but cannot change anything'); return; }
    Screens[screen].open();
  }

  async function gateway() {
    let dash = null;
    try { dash = await api.dashboard.get(); } catch (e) { toast(e.message); }
    const auditor = session && session.role === 'auditor';
    const menu = h('div', { class: 'menu', role: 'menu' },
      MENU.filter(([, , , screen]) => !auditor || AUDITOR_MENU.has(screen)).map(([key, label, fkey, screen], i) => h('button', {
        type: 'button', class: screen ? '' : 'soon', role: 'menuitem', data: { menuItem: '1', key },
        on: { click: () => (screen ? open(screen) : toast(`${label} arrives in a later phase`)) },
      }, h('span', { class: 'num' }, String(i + 1).padStart(2, '0')), label, h('span', { class: 'key' }, fkey || key))));

    const side = h('div', { class: 'dash' });
    const today = dash ? dash.day : null;
    side.append(h('div', { class: 'hello' },
      h('div', {}, h('h1', {}, today ? longDay(today) : 'Cash Desk'), h('p', {}, auditor ? 'Auditor: you can open every screen and report. Nothing can be changed from this account.' : 'Pick a menu item or press its key.')),
      auditor ? null : h('span', { class: 'dayflag' }, h('span', {}, 'Entries go on'), h('b', {}, entryDay ? longDay(entryDay) : 'today'), h('kbd', {}, 'F2'))));
    if (entryDay && !auditor) side.append(h('div', { class: 'banner' }, h('span', {}, `New entries go on ${longDay(entryDay)}, not today.`),
      h('button', { type: 'button', on: { click: () => { entryDay = null; gateway(); } } }, 'Back to today')));
    if (dash) {
      if (dash.clockBehind) side.append(h('div', { class: 'banner bad' }, "This PC's date is earlier than the last entry. Check the Windows date and time."));
      if (dash.backupOff && session && session.role === 'admin') {
        side.append(h('div', { class: 'banner' }, h('span', {}, 'Backups are off. Set a backup password so the data can be restored.'),
          h('button', { type: 'button', on: { click: () => Screens.settings.open('backup') } }, 'Settings (S)')));
      }
      if (dash.unsplit) {
        side.append(h('div', { class: 'banner' }, h('span', {}, `${dash.unsplit} voucher${dash.unsplit === 1 ? ' is' : 's are'} not split into expenses yet.`),
          h('button', { type: 'button', on: { click: () => open('entries') } }, 'Entries (E)')));
      }
      if (dash.depositDue) {
        side.append(h('div', { class: 'banner' }, h('span', {}, `Cash is ${F.inr(dash.drawer.total)}. You could deposit about ${F.inr(dash.depositDue)} if you want to.`),
          h('button', { type: 'button', on: { click: () => open('deposit') } }, 'Deposit (D)')));
      }
      if (!dash.hasOpening) {
        side.append(h('div', { class: 'banner' }, h('span', {}, 'The drawer has no opening count yet.'),
          h('button', { type: 'button', on: { click: () => open('opening') } }, 'Enter it (O)')));
      }
      const f = dash.figures;
      const stat = (label, value, cls = '') => h('div', { class: `stat ${cls}` }, h('span', {}, label), h('b', {}, F.inr(value)));
      side.append(h('div', { class: 'stats' },
        stat('Opening', f.opening), ...(f.outside ? [stat('Count adjustments (before 0.22)', f.outside)] : []), ...(f.counted ? [stat('Balance updates', f.counted)] : []), ...(f.damaged ? [stat('Damaged notes', f.damaged)] : []),
        stat('Receipts', f.receipts, 'in'), stat('Payments', f.payments, 'out'), stat('Deposits', f.deposits), stat('Closing', f.closing, 'lead')));
      const positive = dash.drawer.rows.filter((r) => r.amount > 0);
      const drawer = h('div', { class: 'block drawer' },
        h('div', { class: 'head' }, h('h3', {}, 'Drawer now'), h('b', {}, F.inr(dash.drawer.total))),
        positive.length ? h('div', { class: 'tray-bar', 'aria-hidden': 'true' }, positive.map((r) => h('i', { data: { denom: r.id }, style: `flex:${r.amount} 0 0`, title: r.label }))) : null,
        dash.drawer.rows.map((r) => h('div', { class: `drow${r.qty < 0 ? ' short' : r.qty === 0 ? ' empty' : ''}`, data: { denom: r.id } },
          h('span', { class: `sw${r.kind === 'coin' ? ' coin' : ''}` }), h('span', {}, r.label), h('span', { class: 'q' }, `× ${r.qty}`), h('span', { class: 'a' }, F.inr(r.amount)))));
      const kept = dash.damaged && dash.damaged.total ? h('div', { class: 'block list-card damaged' },
        h('h3', {}, 'Damaged notes kept aside'),
        dash.damaged.rows.filter((r) => r.qty).map((r) => h('div', { class: 'li', data: { denom: r.id } }, h('span', {}, `${r.label} × ${r.qty}`), h('b', {}, F.inr(r.amount)))),
        h('div', { class: 'li total' }, h('span', {}, 'Damaged notes'), h('b', {}, F.inr(dash.damaged.total))),
        h('div', { class: 'li total' }, h('span', {}, 'Cash balance (drawer + damaged)'), h('b', {}, F.inr(dash.cashBalance)))) : null;
      const banks = dash.banks.length ? h('div', { class: 'block list-card' }, h('h3', {}, 'Banks'),
        dash.banks.map((b) => h('div', { class: 'li' }, h('span', {}, b.name), h('b', {}, F.inr(b.balance))))) : null;
      side.append(h('div', { class: 'cols2' }, drawer, kept || banks ? h('div', { class: 'stack' }, kept, banks) : null));
    }

    const tray = () => h('span', { class: 'tray', 'aria-hidden': 'true' }, ['N500', 'N200', 'N100', 'N50', 'N20'].map((id, i) => h('i', { data: { denom: id }, style: `height:${22 - i * 3}px` })));
    const node = h('div', { class: 'screen' },
      h('div', { class: 'gateway' },
        h('nav', { class: 'side' },
          h('div', { class: 'logo' }, tray(), 'Cash Desk'),
          menu,
          h('div', { class: 'sidefoot' },
            h('div', { class: 'who' }, 'Signed in', h('b', {}, `${session.username}${auditor ? ' (auditor, view only)' : ''}`)),
            h('div', { class: 'tools' },
              h('button', { type: 'button', on: { click: lockNow } }, 'Lock'),
              themeButton(),
              h('button', { type: 'button', on: { click: askSignOut } }, 'Sign out')))),
        side),
      h('div', { class: 'statusbar' }, ['Enter open', 'A–Z jump to a menu item', ...(auditor ? [] : ['F6 cash in', 'F2 entry date']), 'Esc sign out', 'Ctrl+L lock'].map(window.CashDeskShared.hint)));
    show(node);
    const hotkeys = auditor ? { 'Ctrl+L': lockNow } : {
      'Ctrl+L': lockNow,
      F5: () => open('voucher'),
      F4: () => open('deposit'),
      F6: () => open('cashin'),
      F2: pickEntryDay,
    };
    if (dash && !dash.hasOpening) hotkeys.O = () => open('opening');
    Keys.setScreen({ root: node, menu: { root: node }, onEsc: askSignOut, hotkeys });
    node.querySelector('[data-menu-item]').focus();
    // Only the first Gateway after opening or signing in may ask; coming back to it later never does.
    if (!startupDecided) { startupDecided = true; if (dash && dash.startupCheck) startupCheck(dash); }
  }

  // First open of the day: the books may be behind (Cash Desk is not used every day), so offer to bring the cash balance
  // and people's balances up to date before anything else. Asked once a day, whatever the answer.
  let startupDecided = false;
  async function startupCheck(dash) {
    api.startup.asked().catch(() => {});
    const people = dash.mayEditBalances;
    const answer = await choiceDialog({
      title: 'Update balances before you start?',
      text: `Cash Desk shows ${F.inr(dash.cashBalance)} in cash${dash.damaged && dash.damaged.total ? `, with ${F.inr(dash.damaged.total)} of damaged notes kept aside` : ''}. If things changed while Cash Desk was closed, update the cash balance${people ? ' and what is due to or from each person' : ''} now.`,
      choices: [
        { key: 'Y', label: people ? 'Cash and people' : 'Update cash balance', value: 'both' },
        ...(people ? [{ key: 'C', label: 'Cash only', value: 'cash' }, { key: 'P', label: 'People only', value: 'people' }] : []),
      ],
      cancelLabel: 'Not now',
    });
    if (!answer) return;
    const toPeople = () => Screens.balances.open({ startup: true });
    if (answer === 'people') toPeople();
    else Screens.count.open(answer === 'both' && people ? { next: toPeople, nextLabel: 'people balances' } : {});
  }

  // F2: enter on an earlier date (a slip found later). Empty means today. A date that has not come yet is refused when saving.
  async function pickEntryDay() {
    const answer = await promptDialog({ title: 'Entry date', label: 'Date for new entries (DD-MM-YYYY). Leave it empty for today.', value: entryDay ? entryDay.split('-').reverse().join('-') : '' });
    if (answer === null) return;
    const t = answer.trim();
    if (!t) { entryDay = null; gateway(); return; }
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t) || null;
    const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (/^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null);
    const d = iso ? new Date(`${iso}T00:00:00`) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)) { toast('Type the date as DD-MM-YYYY, for example 15-11-2026'); return; }
    const today = new Date(); const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (iso > todayIso) { toast('That date has not come yet'); return; }
    entryDay = iso === todayIso ? null : iso;
    gateway();
  }

  async function askSignOut() {
    if (!await confirmDialog({ title: 'Sign out?', text: 'Press Y to sign out, N to stay.' })) return;
    try { await api.auth.signOut(); } catch (e) { /* already signed out */ }
    session = null; signInScreen();
  }

  window.CashDeskApp = {
    api, h, Keys, F, show, toast, gateway, confirmDialog, promptDialog, choiceDialog, themeButton, restoreFromFile,
    session: () => session, entryDay: () => entryDay,
  };

  // ---- Lock screen ------------------------------------------------------------------------------------------
  let lockOverlay = null;
  async function lockNow() { try { await api.auth.lock(); } catch (e) { toast(e.message); return; } showLock(); }

  function showLock() {
    if (locked || !session) return;
    locked = true;
    for (const cancel of [...dialogs]) cancel();
    const error = h('div', { class: 'error', role: 'alert' });
    const input = h('input', { type: 'password', autocomplete: 'off', data: { field: '1' } });
    const unlockBtn = h('button', { class: 'primary', type: 'button' }, 'Unlock');
    const outBtn = h('button', { type: 'button' }, 'Sign out');
    async function unlock() {
      unlockBtn.disabled = true; error.textContent = '';
      try { await api.auth.unlock(input.value); Keys.setModal(null); lockOverlay.remove(); lockOverlay = null; locked = false; }
      catch (e) { error.textContent = withWait(e).message; input.value = ''; input.focus(); }
      finally { unlockBtn.disabled = false; }
    }
    async function out() {
      Keys.setModal(null); lockOverlay.remove(); lockOverlay = null; locked = false;
      try { await api.auth.signOut(); } catch (e) { /* ignore */ }
      session = null; signInScreen();
    }
    unlockBtn.addEventListener('click', unlock);
    outBtn.addEventListener('click', out);
    lockOverlay = h('div', { class: 'overlay' },
      h('div', { class: 'block dialog' }, h('h2', {}, 'Locked'), h('p', {}, `${session.username}, enter your password to continue.`),
        h('label', { class: 'field' }, h('span', {}, 'Password or PIN'), input), error, h('div', { class: 'row card' }, unlockBtn, outBtn)));
    document.body.append(lockOverlay);
    input.focus();
    Keys.setModal({
      onKey(name) {
        if (name === 'Enter' && document.activeElement === input) { unlock(); return true; }
        return false;
      },
    });
  }

  // ---- Activity reporting for auto-lock ---------------------------------------------------------------------
  function ping() {
    if (!session || locked) return;
    const now = Date.now();
    if (now - lastPing < 5000) return;
    lastPing = now;
    api.auth.touch().catch(() => {});
  }
  ['keydown', 'mousedown', 'mousemove', 'wheel'].forEach((t) => document.addEventListener(t, ping, true));
  api.onLocked(() => showLock());

  // ---- Start ------------------------------------------------------------------------------------------------
  (async function start() {
    try {
      const { theme } = await api.appearance.get();
      setTheme(theme);
      const status = await api.auth.status();
      if (status.setupRequired) setupScreen();
      else if (status.signedIn) { session = status.user; gateway(); if (status.locked) showLock(); }
      else signInScreen();
    } catch (e) {
      show(h('div', { class: 'screen entry' }, h('div', { class: 'block card' }, h('h2', {}, 'Cash Desk cannot start'), h('p', { class: 'error' }, e.message))));
    }
  })();
})();
