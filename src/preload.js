'use strict';
// The only bridge between the page and the main process. The page gets window.cashdesk with named calls;
// it never gets ipcRenderer itself. A sandboxed preload cannot load other files, so this stays one file.
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, payload) {
  const reply = await ipcRenderer.invoke(channel, payload);
  if (reply && reply.ok) return reply.data;
  // contextBridge keeps only the message of a thrown Error, so the code travels on a plain object instead.
  const error = { message: (reply && reply.message) || 'The request failed.', code: (reply && reply.code) || 'ERROR' };
  if (reply && reply.until) error.until = reply.until;
  if (reply && reply.triesLeft !== undefined) error.triesLeft = reply.triesLeft;
  throw error;
}

contextBridge.exposeInMainWorld('cashdesk', {
  app: {
    info: () => call('app.info'),
  },
  appearance: {
    get: () => call('appearance.get'),
    set: (theme) => call('appearance.set', { theme }),
  },
  auth: {
    status: () => call('auth.status'),
    setup: (username, password) => call('auth.setup', { username, password }),
    signIn: (username, password) => call('auth.signIn', { username, password }),
    signOut: () => call('auth.signOut'),
    lock: () => call('auth.lock'),
    unlock: (password) => call('auth.unlock', { password }),
    changePassword: (current, next) => call('auth.changePassword', { current, next }),
    touch: () => call('auth.touch'),
  },
  dashboard: { get: () => call('dashboard.get') },
  opening: { save: (pieces) => call('opening.save', { pieces }) },
  drawer: { count: (pieces) => call('drawer.count', { pieces }) },
  damaged: { save: (data) => call('damaged.save', data) },
  cashIn: { save: (data) => call('cashin.save', data) },
  entries: { list: (filter) => call('entries.list', filter || {}), remove: (id) => call('entry.delete', { id }), editVoucher: (data) => call('entry.editVoucher', data),
    detail: (id) => call('entry.detail', { id }) },
  audit: {
    serial: (series) => call('serial.get', { series: series || 'voucher' }), serials: () => call('serial.list'),
    register: (filter) => call('register.list', filter || {}), exportRegister: (data) => call('register.export', data), saveSerial: (data) => call('serial.save', data), gaps: () => call('serial.gaps'),
  },
  people: { search: (q, limit, includeInactive) => call('people.search', { q, limit, includeInactive: Boolean(includeInactive) }), save: (data) => call('people.save', data), history: (id, limit) => call('people.history', { id, limit }), correctBalance: (id, balance, reason, day) => call('people.correctBalance', { id, balance, reason, day }),
    updateBalances: (changes) => call('people.updateBalances', { changes }) },
  startup: { asked: () => call('startup.asked') },
  voucher: { preview: (data) => call('voucher.preview', data), save: (data) => call('voucher.save', data) },
  settle: { save: (data) => call('settle.save', data) },
  deposit: { suggest: () => call('deposit.suggest'), save: (data) => call('deposit.save', data) },
  exchange: { save: (data) => call('exchange.save', data) },
  settings: { get: () => call('settings.get'), save: (values) => call('settings.save', { values }) },
  users: { list: () => call('users.list'), save: (data) => call('users.save', data) },
  denominations: { list: () => call('denominations.list'), hide: (id, hidden) => call('denominations.hide', { id, hidden }) },
  backup: { status: () => call('backup.status'), setPassword: (password) => call('backup.setPassword', { password }), now: () => call('backup.now'),
    chooseFolder: () => call('backup.chooseFolder'), restore: (name, password) => call('backup.restore', { name, password }) },
  fsc: { parties: () => call('fsc.parties'), importParties: () => call('fsc.importParties'), run: () => call('fsc.run'), utr: () => call('fsc.utr'), search: (q, party) => call('fsc.search', { q, party }), copyUtr: (row) => call('fsc.copyUtr', { row }), export: (format) => call('fsc.export', { format }) },
  restore: { chooseFile: () => call('restore.chooseFile'), run: (password) => call('restore.run', { password }) },
  report: { list: () => call('report.list'), run: (data) => call('report.run', data), export: (data) => call('report.export', data), print: (data) => call('report.print', data) },
  lists: { get: () => call('lists.get'), save: (data) => call('lists.save', data) },
  // The main process locks the app after idle time and tells the page. Returns a function that stops listening.
  onLocked(callback) {
    const listener = () => callback();
    ipcRenderer.on('cashdesk:locked', listener);
    return () => ipcRenderer.removeListener('cashdesk:locked', listener);
  },
});
