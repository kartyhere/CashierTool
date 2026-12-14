'use strict';
// Prints the CHANGES.md section for one version, for the GitHub release:  node scripts/release-notes.cjs 0.23.0
const fs = require('node:fs');
const path = require('node:path');

const ver = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(ver || '')) { console.error('Usage: release-notes.cjs X.Y.Z'); process.exit(2); }
const text = fs.readFileSync(path.join(__dirname, '..', 'CHANGES.md'), 'utf8');
const lines = text.split(/\r?\n/);
const start = lines.findIndex((l) => l.startsWith(`## ${ver} `) || l === `## ${ver}`);
if (start < 0) { console.error(`No CHANGES.md entry for ${ver}`); process.exit(1); }
let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
if (end < 0) end = lines.length;
const title = lines[start].replace(/^## [^ ]+\s*[—-]?\s*/, '');
const body = lines.slice(start + 1, end).join('\n').trim();
process.stdout.write(`${title ? `**${title}**\n\n` : ''}${body}\n\nDownload **Cash-Desk-${ver}-portable.exe** below and run it on Windows 10 or 11. It asks for a license key (CSH-) the first time it starts on a PC.\n`);
