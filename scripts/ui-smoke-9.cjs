'use strict';
// Gateway is one vertical list; Settings opens on the tab bar; hint bar is bold.
//   NODE_PATH=/path/to/node_modules SHOTS=/tmp/shots xvfb-run -a node scripts/ui-smoke-9.cjs
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const out = process.env.SHOTS || path.join(os.tmpdir(), 'cashdesk-shots9');
fs.mkdirSync(out, { recursive: true });
const shot = (page, n) => page.screenshot({ path: path.join(out, n + '.png') });
const focusedText = (page) => page.evaluate(() => (document.activeElement.textContent || document.activeElement.getAttribute('aria-label') || '').trim());

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-ud9-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [root, '--no-sandbox', '--disable-gpu'], env: { ...process.env, CASHDESK_USER_DATA: userData, CASHDESK_TEST_KEYSTORE: '1', LICENSE_TEST_OFF: process.env.LICENSE_TEST_OFF ?? '1' } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.error('PAGE ERROR', e); process.exitCode = 1; });
  await page.waitForSelector('.screen');
  await page.fill('#u', 'karthik'); await page.fill('#p', '1234'); await page.fill('#p2', '1234'); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu');

  // one column: every tile has the same left edge, each below the last
  const boxes = await page.$$eval('.menu button', (b) => b.map((x) => { const r = x.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) }; }));
  assert.equal(boxes.length, 14);
  assert.equal(new Set(boxes.map((b) => b.x)).size, 1, 'all tiles share one left edge');
  assert.ok(boxes.every((b, i) => i === 0 || b.y > boxes[i - 1].y), 'each tile is below the one before');
  assert.match(await focusedText(page), /VOUCHER|Voucher/i);
  await page.keyboard.press('ArrowDown'); assert.match(await focusedText(page), /Cash in/i);
  await page.keyboard.press('ArrowDown'); assert.match(await focusedText(page), /Bank deposit/i);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  assert.match(await focusedText(page), /Settings/i, 'Up from the first tile wraps to the last');   // Settings is the last tile
  await shot(page, 'g1-gateway');

  // key hints show their keys as key caps
  assert.ok(await page.$$eval('.statusbar kbd', (k) => k.length) >= 4);

  // Settings opens on the tab bar, not in a text box
  await page.keyboard.press('s');
  await page.waitForSelector('.tabs');
  assert.equal(await page.evaluate(() => document.activeElement.closest('.tabs') !== null), true, 'focus is on the tab bar');
  assert.match(await focusedText(page), /General/);
  await shot(page, 'g2-settings-tabs');
  // ← → only MOVE the cursor on the tab bar: nothing opens until Enter
  const onTab = () => page.evaluate(() => document.querySelector('.tabs button.on').textContent);
  const focusedTab = () => page.evaluate(() => document.activeElement.closest('.tabs') ? document.activeElement.textContent : null);
  await page.keyboard.press('ArrowRight');
  assert.match(await focusedTab(), /Lists/); assert.match(await onTab(), /General/, 'Lists is not opened by the arrow');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  assert.match(await focusedTab(), /Notes and coins/); assert.match(await onTab(), /General/);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  assert.match(await focusedTab(), /Numbering/, 'Left wraps');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');   // wraps to General, then Lists
  // Enter opens Lists, still inside Settings, cursor still on the tab bar
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Lists/.test(document.querySelector('.tabs button.on').textContent));
  assert.match(await focusedTab(), /Lists/);
  assert.match(await page.textContent('.page'), /Departments/);
  // ↓ goes to the list tabs; → moves to Branches without opening it; Enter opens it; ↓ the rows
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.closest('.subtabs') !== null), true);
  await page.keyboard.press('ArrowRight');
  assert.match(await page.evaluate(() => document.activeElement.textContent), /Branches/);
  assert.match(await page.evaluate(() => document.querySelector('.subtabs button.on').textContent), /Departments/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Expense types/.test(document.querySelector('.subtabs button.on').textContent));
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TR');
  await shot(page, 'g3-settings-lists');
  // Alt+↑ back to the main tab bar, then move to Users and open it with Enter: the way out of Lists, keyboard only
  await page.keyboard.press('Alt+ArrowUp');
  assert.match(await focusedTab(), /Lists/);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Users/.test(document.querySelector('.tabs button.on').textContent));
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Notes and coins/.test(document.querySelector('.tabs button.on').textContent));
  await page.keyboard.press('ArrowDown');                    // into the page: first row
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TR');
  await page.keyboard.press('Alt+ArrowUp');                  // back to the tab bar
  assert.equal(await page.evaluate(() => document.activeElement.closest('.tabs') !== null), true);
  await page.keyboard.press('Alt+1'); await page.waitForSelector('input[data-field]');
  assert.equal(await page.evaluate(() => document.activeElement.closest('.tabs') !== null), true, 'General opens on the tab bar too');
  await page.keyboard.press('ArrowDown');                    // into the first box
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'INPUT');
  await app.close(); console.log('Gateway and Settings navigation UI smoke OK. Screenshots in', out);
})().catch((e) => { console.error(e); process.exit(1); });
