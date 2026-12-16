'use strict';
// Bank deposit: notes taken to the bank. Optional and any amount up to the deposit limit (20 lakh unless changed in
// Settings): type the amount and the notes are filled in from the drawer, or use the suggestion (Alt+S), or count by hand.
(function () {
  const A = window.CashDeskApp;
  const { h, api, F, Keys } = A;
  const { countGrid, piecesText, page } = window.CashDeskShared;

  async function open() {
    let sug;
    try { sug = await api.deposit.suggest(); } catch (e) { A.toast(e.message); return; }
    if (!sug.banks.length) { A.toast('Add a bank account first (Settings)'); return; }

    const bank = h('select', { 'aria-label': 'Bank', data: { field: '1' } }, sug.banks.map((b) => h('option', { value: String(b.id) }, `${b.name} · ${F.inr(b.balance)}`)));
    const Dep = window.CashDeskDeposit;
    const amount = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Amount to deposit', data: { field: '1' } });
    const note = h('p', { class: 'hint deposit-note' });
    // The counts are the record (the page never sends a total); the amount box fills them in and follows them.
    const grid = countGrid({ onChange: (t) => { if (document.activeElement !== amount) amount.value = t ? F.inr(t, { symbol: false }) : ''; } });
    const readAmount = () => Number(F.digitsOnly(amount.value) || 0);
    amount.addEventListener('input', () => { amount.value = F.digitsOnly(amount.value).slice(0, 9); note.className = 'hint deposit-note'; note.textContent = ''; });
    // Typed amount -> notes from the drawer, biggest first; what the drawer does not show is made up the same way.
    function fillFromAmount() {
      const want = readAmount();
      note.className = 'hint deposit-note';
      if (!want) { note.textContent = ''; return false; }
      if (want > sug.max) { note.className = 'hint deposit-note warn'; note.textContent = `One deposit can be at most ${F.inr(sug.max)}.`; return false; }
      const f = Dep.fill({ stock: sug.stock, amount: want, ids: sug.ids });
      grid.set(f.pieces);
      amount.value = F.inr(want, { symbol: false });
      if (f.beyond) { note.className = 'hint deposit-note warn'; note.textContent = `Cash Desk shows only ${F.inr(want - f.beyond)} of these notes in the drawer, so ${F.inr(f.beyond)} is counted as extra notes. Change the counts to the notes you take.`; }
      else note.textContent = 'Notes filled in from the drawer, biggest first. Change any count if you take different notes.';
      return true;
    }
    function useSuggested() {
      if (!sug.total) { note.className = 'hint deposit-note'; note.textContent = 'No suggestion: the drawer is at or under the cash kept back.'; return true; }
      grid.set(sug.pieces);
      amount.value = F.inr(sug.total, { symbol: false });
      note.className = 'hint deposit-note'; note.textContent = 'Suggested notes filled in. Change them if you take a different amount.';
      return true;
    }
    const reference = h('input', { type: 'text', autocomplete: 'off', data: { field: '1' } });
    const remark = h('input', { type: 'text', autocomplete: 'off', data: { field: '1' } });
    const error = h('div', { class: 'error', role: 'alert' });
    let busy = false;
    async function submit() {
      if (busy) return;
      error.textContent = '';
      const total = grid.total();
      if (total < 1) { error.textContent = 'Type the amount, or count the notes you are depositing.'; return; }
      if (total > sug.max) { error.textContent = `One deposit can be at most ${F.inr(sug.max)}. This count is ${F.inr(total)}.`; return; }
      busy = true;
      try {
        const name = bank.selectedOptions[0].textContent.split(' · ')[0];
        const lines = [['Bank', name], ['Deposit', F.inr(total)], ['Notes', piecesText(grid.pieces())]];
        if (reference.value.trim()) lines.push(['Reference', reference.value.trim()]);
        if (remark.value.trim()) lines.push(['Remark', remark.value.trim()]);
        if (!await A.confirmDialog({ title: 'Save this deposit?', lines, yesLabel: 'Save' })) return;
        const r = await api.deposit.save({ bankAccountId: Number(bank.value), pieces: grid.pieces(), reference: reference.value, remark: remark.value });
        A.toast(`Deposited ${F.inr(r.amount)} to ${r.bankName}`);
        A.gateway();
      } catch (e) { error.textContent = e.message; } finally { busy = false; }
    }
    const node = page({
      title: 'Bank deposit',
      hints: ['↑ ↓ change bank', 'Enter on the amount: fill the notes', 'Alt+S suggested', 'Enter next', 'Enter on the last: save', 'Esc back'],
      body: h('div', { class: 'cols' },
        h('div', { class: 'block panel' }, h('h3', {}, 'Bank and amount'),
          h('label', { class: 'field' }, h('span', {}, 'Bank'), bank),
          h('div', { class: 'deposit-amount' },
            h('label', { class: 'field' }, h('span', {}, `Amount to deposit (₹, up to ${F.inr(sug.max, { symbol: false })})`), amount),
            h('button', { type: 'button', on: { click: useSuggested } }, 'Suggested (Alt+S)')),
          note,
          h('p', { class: 'hint' }, sug.total
            ? `A deposit is up to you. Type any amount, or press Alt+S for the suggested ${F.inr(sug.total)} (big notes only, keeping the float in the drawer).`
            : 'A deposit is up to you. Type any amount, or count the notes yourself.')),
        h('div', { class: 'block panel' }, h('h3', {}, 'Notes to deposit'), grid.node,
          h('label', { class: 'field', style: 'margin-top:16px' }, h('span', {}, 'Reference no. (optional)'), reference),
          h('label', { class: 'field' }, h('span', {}, 'Remark (optional)'), remark), error,
          h('div', { class: 'row card' }, h('button', { class: 'primary', type: 'button', on: { click: submit } }, 'Review and save')))),
    });
    A.show(node);
    Keys.setScreen({ root: node, onSubmit: submit, onEsc: () => A.gateway(),
      hotkeys: {
        'Alt+S': useSuggested,
        // Enter on the amount: fill the notes and go on to the reference. Empty amount: count the notes by hand.
        Enter: () => { if (document.activeElement !== amount || !readAmount()) return false; if (fillFromAmount()) { reference.focus(); } return true; },
      } });
    Keys.focusFirst(node);
  }

  window.CashDeskScreens.deposit = { open };
})();
