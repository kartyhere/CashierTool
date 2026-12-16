'use strict';
// Which notes to take to the bank. Pure: no database, no UI.
// Only ₹500, ₹200 and ₹100 notes are deposited, largest first, never coins or small notes.
// The drawer keeps at least `float` rupees (the small notes and coins stay, plus any big notes not taken).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./denoms'));
  else root.CashDeskDeposit = factory(root.CashDeskDenoms);
})(typeof self !== 'undefined' ? self : this, function (Denoms) {
  const { DENOMS } = Denoms;
  const BIG = ['N500', 'N200', 'N100'];

  function suggest({ stock, float = 5000 }) {
    const value = Object.fromEntries(DENOMS.map((d) => [d.id, d.value]));
    let left = DENOMS.reduce((t, d) => t + d.value * (stock[d.id] || 0), 0);
    const pieces = {};
    let total = 0;
    for (const id of BIG) {
      const k = Math.min(stock[id] || 0, Math.max(0, Math.floor((left - float) / value[id])));
      if (k > 0) { pieces[id] = k; total += k * value[id]; left -= k * value[id]; }
    }
    return { pieces, total };
  }

  // Any amount the cashier types: the notes are taken from the drawer first, biggest first. Whatever the drawer cannot
  // cover (the books may be behind the real cash) is made up of the biggest pieces again, so the count always comes to
  // exactly the amount. `ids` limits which pieces may be used (hidden ones never are). beyond = rupees not in the drawer.
  function fill({ stock, amount, ids = DENOMS.map((d) => d.id) }) {
    const allowed = new Set(ids);
    const use = DENOMS.filter((d) => allowed.has(d.id));
    const pieces = {};
    let left = Math.max(0, Math.floor(Number(amount) || 0));
    for (const d of use) {
      const k = Math.min(Math.max(0, stock[d.id] || 0), Math.floor(left / d.value));
      if (k > 0) { pieces[d.id] = k; left -= k * d.value; }
    }
    let beyond = 0;
    for (const d of use) {
      const k = Math.floor(left / d.value);
      if (k > 0) { pieces[d.id] = (pieces[d.id] || 0) + k; left -= k * d.value; beyond += k * d.value; }
    }
    const total = DENOMS.reduce((t, d) => t + d.value * (pieces[d.id] || 0), 0);
    return { pieces, total, beyond, short: left };
  }

  return { suggest, fill };
});
