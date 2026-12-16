'use strict';
// Report -> a printable page (HTML) for the Windows print box. A4, portrait or landscape. Every page carries the report,
// the period, when it was printed and by whom, and "Page n of m"; the table headings repeat on each page.
// Plain text only: every value is escaped, the page has no script and loads nothing.
const { cell: rawCell, totalsRow } = require('./format');

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// For a CSS string in quotes ("..."): no quote, backslash or line break can end it early.
const cssText = (t) => String(t).replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n\f]+/g, ' ');
const cell = (c, v) => {
  if (typeof v === 'number' && (c.kind === 'money' || c.kind === 'int') && v < 0) return `−${rawCell(c, -v)}`;
  return rawCell(c, v);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
// 16 Dec 2026, 15:42
function stamp(d) {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Rows that are not entries (opening and closing balance) are set apart.
const BALANCE_ROWS = new Set(['Opening balance', 'Closing balance']);

function sectionHtml(section) {
  const cols = section.columns;
  const head = `<tr>${cols.map((c) => `<th class="${c.kind === 'text' ? 't' : 'n'}">${esc(c.label)}</th>`).join('')}</tr>`;
  const row = (r, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${cols.map((c) => `<td class="${c.kind === 'text' ? 't' : 'n'} k-${esc(c.key)}">${esc(cell(c, r[c.key]))}</td>`).join('')}</tr>`;
  const body = section.rows.length
    ? section.rows.map((r) => row(r, BALANCE_ROWS.has(r.type) ? 'bal' : '')).join('')
    : `<tr><td class="t empty" colspan="${cols.length}">Nothing to show for this period.</td></tr>`;
  const t = totalsRow(section);
  return `<section>${section.heading ? `<h2>${esc(section.heading)}</h2>` : ''}<table><thead>${head}</thead><tbody>${body}</tbody>${t ? `<tfoot>${row(t, 'total')}</tfoot>` : ''}</table></section>`;
}

// 2026-12-16 -> 16 Dec 2026 (in the period line)
const niceDays = (t) => String(t).replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, y, m, d) => `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`);

function toPrintHtml(report, { orientation = 'landscape', printedAt = new Date(), printedBy = '', appName = 'Cash Desk', signOff = true } = {}) {
  const landscape = orientation !== 'portrait';
  report = { ...report, subtitle: niceDays(report.subtitle) };
  const when = stamp(printedAt);
  const foot = `${appName} · ${report.title} · ${report.subtitle} · printed ${when}${printedBy ? ` by ${printedBy}` : ''}`;
  const width = landscape ? '297mm' : '210mm';
  const css = `
@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 12mm 10mm 14mm 10mm;
  @bottom-left { content: "${cssText(foot)}"; font: 7pt Arial, Helvetica, sans-serif; color: #555; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7pt Arial, Helvetica, sans-serif; color: #555; } }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #111; }
body { font: ${landscape ? '8.5pt' : '7.5pt'}/1.35 "Segoe UI", Arial, Helvetica, sans-serif; }
header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5pt solid #111; padding-bottom: 6pt; margin-bottom: 10pt; }
header .app { font-size: 7.5pt; letter-spacing: .08em; text-transform: uppercase; color: #555; }
header h1 { font-size: 16pt; margin: 2pt 0 0; font-weight: 700; }
header .sub { font-size: 9pt; margin-top: 2pt; }
header .meta { text-align: right; font-size: 8pt; color: #333; }
header .meta b { color: #111; }
h2 { font-size: 9.5pt; margin: 12pt 0 4pt; font-weight: 700; break-after: avoid; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tfoot { display: table-row-group; }
th { font-weight: 700; text-align: left; border-top: .75pt solid #111; border-bottom: .75pt solid #111; padding: 3pt 4pt; background: #eee; }
td { padding: 2.5pt 4pt; border-bottom: .4pt solid #bbb; vertical-align: top; }
tr { break-inside: avoid; }
.n { text-align: right; font-family: Consolas, "Courier New", monospace; white-space: nowrap; }
.t { text-align: left; }
th.n { font-family: inherit; }
td.k-particulars { width: 38%; }
tr.bal td { font-weight: 600; background: #f6f6f6; }
tr.total td { font-weight: 700; border-top: .75pt solid #111; border-bottom: 1.5pt double #111; }
td.empty { font-style: italic; color: #555; }
.note { margin-top: 8pt; font-size: 7.5pt; color: #444; }
.sign { display: flex; justify-content: space-between; margin-top: 36pt; break-inside: avoid; }
.sign div { width: 32%; border-top: .75pt solid #111; padding-top: 3pt; font-size: 8pt; }
@media screen {
  html { background: #8a8a8a; }
  body { width: ${width}; min-height: 100vh; margin: 16px auto; padding: 12mm 10mm; box-shadow: 0 2px 12px rgba(0,0,0,.35); }
}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(`${report.title} · ${report.subtitle} · print preview`)}</title>
<style>${css}</style></head>
<body>
<header>
  <div><div class="app">${esc(appName)}</div><h1>${esc(report.title)}</h1><div class="sub">${esc(report.subtitle)} · amounts in rupees (₹)</div></div>
  <div class="meta">Printed <b>${esc(when)}</b>${printedBy ? `<br>by <b>${esc(printedBy)}</b>` : ''}</div>
</header>
${report.sections.length ? report.sections.map(sectionHtml).join('\n') : '<p class="note">No entries on these days.</p>'}
${signOff ? '<div class="sign"><div>Cashier</div><div>Checked by</div><div>Date</div></div>' : ''}
</body></html>`;
}

module.exports = { toPrintHtml, stamp };
