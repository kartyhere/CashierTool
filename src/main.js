'use strict';
// Cash Desk main process: one window, one database, one preload.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, safeStorage, session } = require('electron');

const { createVault } = require('./security/vault');
const { createGuard } = require('./security/guard');
const { Store } = require('./db/store');
const { createRepo } = require('./db/repo');
const { AuthService } = require('./auth/service');
const { LedgerService } = require('./ledger/service');
const { BackupService } = require('./backup/service');
const { registerIpc } = require('./ipc');
const { ensureLicensed } = require('./license/gate.cjs');

const APP_ID = 'com.karthik.cashdesk';
const BACKGROUND = { dark: '#121316', light: '#f2f1ee' };

// Test hooks. They only work in an unpackaged run (npm start), never in the built .exe.
if (!app.isPackaged && process.env.CASHDESK_USER_DATA) app.setPath('userData', process.env.CASHDESK_USER_DATA);
// Tests can move the app's clock (unpackaged runs only), to see a morning check without waiting for tomorrow.
const clockOffset = !app.isPackaged ? Number(process.env.CASHDESK_CLOCK_OFFSET_MS || 0) || 0 : 0;
const useTestKeystore = !app.isPackaged && process.env.CASHDESK_TEST_KEYSTORE === '1';

// Stand-in for Windows account storage, for running the app on a machine that has none (tests on Linux).
const testKeystore = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`TEST:${text}`),
  decryptString: (bytes) => bytes.toString().replace(/^TEST:/, ''),
};

let mainWindow = null;
let store = null;
let backups = null;
let idleTimer = null;
// False until the main window exists. Before that the only window is the license key window, and
// closing it after a key is accepted must not quit the app on its way to the main window.
let started = false;

function fatal(title, error) {
  dialog.showErrorBox(title, error && error.message ? error.message : String(error));
  app.exit(1);
}

async function openStore(userDataDir) {
  const vault = createVault({ userDataDir, safeStorage: useTestKeystore ? testKeystore : safeStorage });
  const initSqlJs = require('sql.js');
  const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  return Store.open({ SQL, vault, now: () => new Date(Date.now() + clockOffset) });
}

function createWindow(repo) {
  const theme = repo.getSetting('theme', 'dark');
  mainWindow = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: BACKGROUND[theme] || BACKGROUND.dark,
    title: 'Cash Desk',
    icon: path.join(__dirname, 'assets', 'app-icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  const reveal = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    mainWindow.maximize();
    mainWindow.show();
  };
  mainWindow.once('ready-to-show', reveal);
  setTimeout(reveal, 8000).unref();
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

// Print a page made in the main process (src/export/print.js). It opens in its own window, which shows the pages as they
// will print, and the Windows print box opens over it (printer, copies, pages, orientation). The window has no script,
// no preload and loads nothing; it closes when the print box is closed. Tests (unpackaged only) get a PDF of the same page.
function printPage({ html, landscape, name }) {
  return new Promise((resolve) => {
    const testDir = !app.isPackaged ? process.env.CASHDESK_PRINT_DIR : null;
    const win = new BrowserWindow({
      show: false, parent: mainWindow || undefined, width: landscape ? 1180 : 860, height: 900,
      title: 'Print preview', backgroundColor: '#ffffff', autoHideMenuBar: true, icon: path.join(__dirname, 'assets', 'app-icon.ico'),
      webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      if (!win.isDestroyed()) win.destroy();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
      resolve(result);
    };
    win.on('closed', () => finish({ printed: false }));
    win.webContents.once('did-fail-load', () => finish({ printed: false, error: 'The page to print could not be made.' }));
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      if (done) return;
      if (testDir) {
        try {
          const pdf = await win.webContents.printToPDF({ landscape, pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
          const file = path.join(testDir, `${name}-${landscape ? 'landscape' : 'portrait'}.pdf`);
          fs.writeFileSync(file, pdf);
          fs.writeFileSync(file.replace(/\.pdf$/, '.html'), html);
          finish({ printed: true, test: file });
        } catch (error) { finish({ printed: false, error: error.message }); }
        return;
      }
      win.show();
      win.webContents.print({ silent: false, printBackground: true, landscape, pageSize: 'A4' }, (printed, reason) => {
        finish(printed ? { printed: true } : { printed: false, cancelled: reason === 'cancelled' || reason === 'Print job canceled', error: reason && !/cancel/i.test(reason) ? reason : undefined });
      });
    }, 150));
    win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
  });
}

function tellPageLocked() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('cashdesk:locked');
}

async function boot() {
  Menu.setApplicationMenu(null); // no menu: no reload or developer-tools shortcuts, and the function keys stay ours
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

  const guard = createGuard({ appRoot: __dirname, page: 'ui/index.html' });
  app.on('web-contents-created', (_event, contents) => guard.protectContents(contents, { isPackaged: app.isPackaged }));
  guard.protectSession(session.defaultSession);

  // License key: asked for once per computer, before the data file is opened (src/license/).
  // The check goes out from the main process (Node's fetch), not through the page session, so the
  // request block above still stops every web request from a window; nothing else goes online.
  const allowed = await ensureLicensed({
    appId: 'cash-desk', appName: 'Cash Desk', icon: path.join(__dirname, 'assets', 'app-icon.ico'), contact: 'Ask Karthik for one.',
  });
  if (!allowed) { app.quit(); return; }

  try {
    store = await openStore(app.getPath('userData'));
  } catch (error) {
    fatal('Cash Desk cannot open its data', error);
    return;
  }
  const repo = createRepo(store);
  const auth = new AuthService({ store, repo });
  const ledger = new LedgerService({ store, repo, auth });
  const keystore = useTestKeystore ? testKeystore : safeStorage;
  backups = new BackupService({ store, repo, safeStorage: keystore, userDataDir: app.getPath('userData'),
    defaultDir: path.join(app.getPath('userData'), 'backups'), now: () => new Date(Date.now() + clockOffset) });

  nativeTheme.themeSource = repo.getSetting('theme', 'dark');
  registerIpc({
    ipcMain, guard, auth, ledger, repo, store,
    appInfo: { name: app.getName(), version: app.getVersion() },
    onThemeChange: (theme) => { nativeTheme.themeSource = theme; },
    printPage,
    backups,
    copyText: (text) => clipboard.writeText(String(text)),
    chooseFolder: async ({ current }) => {
      if (!app.isPackaged && process.env.CASHDESK_BACKUP_DIR) return process.env.CASHDESK_BACKUP_DIR; // tests
      const r = await dialog.showOpenDialog(mainWindow, { title: 'Backup folder', defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
    },
    chooseBackupFile: async ({ folder }) => {
      if (!app.isPackaged && process.env.CASHDESK_RESTORE_FILE) return process.env.CASHDESK_RESTORE_FILE; // tests
      const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a Cash Desk backup file', defaultPath: folder, properties: ['openFile'], filters: [{ name: 'Cash Desk backup', extensions: ['cdbak'] }, { name: 'All files', extensions: ['*'] }] });
      return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
    },
    chooseExcelFile: async ({ which, folder }) => {
      if (!app.isPackaged) { const f = which === 'parties' ? process.env.CASHDESK_PARTY_FILE : which === 'utr' ? process.env.CASHDESK_UTR_FILE : process.env.CASHDESK_FSC_FILE; if (f) return f; }   // tests
      const r = await dialog.showOpenDialog(mainWindow, {
        title: which === 'parties' ? 'Choose the party codes Excel file' : which === 'utr' ? 'Choose the bank UTR Excel file' : 'Choose the monthly service payment Excel file',
        defaultPath: folder || app.getPath('documents'), properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      });
      return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
    },
    afterRestore: () => setTimeout(() => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload(); }, 400),
    chooseSavePath: async ({ defaultName, format, folder }) => {
      // Tests (unpackaged only) save into a folder instead of opening the Windows save box.
      if (!app.isPackaged && process.env.CASHDESK_EXPORT_DIR) return require('node:path').join(process.env.CASHDESK_EXPORT_DIR, defaultName);
      const r = await dialog.showSaveDialog(mainWindow, {
        title: 'Save report', defaultPath: require('node:path').join(folder || app.getPath('documents'), defaultName),
        filters: [format === 'pdf' ? { name: 'PDF', extensions: ['pdf'] } : { name: 'Excel', extensions: ['xlsx'] }],
      });
      return r.canceled ? null : r.filePath;
    },
  });

  // Lock after idle time (the page reports activity), and when Windows itself is locked or goes to sleep.
  idleTimer = setInterval(() => { if (auth.checkIdle()) tellPageLocked(); }, 5000);
  const lockNow = () => { try { auth.lock('manual'); tellPageLocked(); } catch { /* nobody signed in */ } };
  powerMonitor.on('lock-screen', lockNow);
  powerMonitor.on('suspend', lockNow);

  createWindow(repo);
  started = true;
}

if (!app.requestSingleInstanceLock()) {
  // A second copy would overwrite the first one's data file. The first copy comes to the front instead.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(boot).catch((error) => fatal('Cash Desk cannot start', error));
  // Before the main window opens, the license window closing is handled by boot() itself.
  app.on('window-all-closed', () => { if (started) app.quit(); });
  app.on('before-quit', () => {
    if (idleTimer) clearInterval(idleTimer);
    if (backups && store) backups.auto('quit'); // a failed backup never stops the app from closing
    try { if (store) store.close(); } catch (error) { console.error('Could not save on exit:', error); }
  });
}
