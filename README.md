# Cash Desk

A portable Windows app for the head-office cashier. It keeps one cash drawer note by note, pays approved vouchers with a suggested breakup, keeps a running balance for each person, records cash in and bank deposits, checks the cash against Tally, closes the day with a physical count, and prints nine reports. Separate from BOH: its own database and its own login. Everything works from the keyboard, in the style of Tally.

All screenshots below use dummy data (invented names and amounts).

| | |
|---|---|
| ![Gateway, dark](docs/screens/gateway-dark.png) | ![Gateway, light](docs/screens/gateway-light.png) |
| ![Voucher, payout choices](docs/screens/voucher-payout-dark.png) | ![Day close](docs/screens/dayclose-dark.png) |
| ![Reports](docs/screens/reports-dark.png) | ![Backup settings](docs/screens/backup-light.png) |

## What it does

- **Voucher (F5 / V):** find the person, enter the amount, pick one of three rounded payouts (to ₹10; the difference stays as that person's balance), see the notes to give, split into expense lines, confirm.
- **Cash in (F6 / I), Bank deposit (F4 / D), Exchange (X):** every note and coin counted; the drawer and the bank balances move with them.
- **Tally check (T or Ctrl+T) and morning check:** compare the app with Tally at any time; from 9:15 the app asks for yesterday's Tally balance and asks again every 30 minutes until it is entered.
- **Day close (C):** count the drawer, compare with the books and Tally, close. A difference becomes an adjustment so the next day opens on the real count. An admin can reopen a day with a reason.
- **Reports (R):** cash book, denomination report, day entries, voucher register, payments by person, expense summary, receipts by source, bank deposits, person balances. Each as PDF or Excel.
- **Service payment (F):** load the party codes Excel once, then each month's Excel file. Shows what to pay each bank account (Taxable, TDS 2% rounded up, To pay), lists every row that could not be placed, flags the dealer's remarks, matches the bank's UTR file (UTR per bank account, returned payments first), searches an invoice number (or party) and copies its UTR with Enter, and exports Excel / PDF.
- **Number register (N):** every numbered entry of every series (payment vouchers, cash receipts, contra entries per bank account) in one table; filter, sort by any column, PDF and Excel.
- **Cash book (B):** one day or several: every entry in order with the cash balance after it, opening to closing; PDF and Excel for the auditors.
- **Audit (A):** nothing is ever deleted. Cancelled entries (a short list, Enter for every detail), voucher versions compared side by side, the audit log with a chain check and Excel / PDF export, month close (a closed month never reopens) and gaps in voucher numbers.
- **Settings (S, admin; an auditor may look):** limits and times, users (admin, cashier, auditor), hide notes and coins, lists, backups, voucher and receipt number formats.

### Start count (full day or half day)

Each time you take over the desk, a pop-up asks you to count the drawer by note and coin. Before 12:00 (a setting) it is a full day and the count is today's opening; after 12:00 it is a half day from the cash the cashier left. The difference from the books is recorded as "Outside Cash Desk (start count)", not as your shortage, and your own work is reconciled from your count. Asked once per stint; the Tally check follows as an optional second step. In Day close, Alt+H hands back to the cashier without closing the day.

![Half day start count](docs/screens/start-count-half-day.png)

### Audit rules

- **No delete.** In Entries, Delete *cancels*: the entry stays, marked CANCELLED, and a separate cancellation entry dated today takes its amount, notes, balance and expense lines back out. A reason is required.
- **Edits are kept.** Every voucher edit is a new version; H in Entries (or in an entry's details) compares the original with any later version, changed rows marked.
- **Auditor role.** Sees every screen, report, cancelled entry, closed month and the audit log. Cannot save, edit, cancel, close or change settings: the main process refuses every changing call from an auditor.
- **Month close.** Audit → Month close. Every day of the month must be closed and months close in order. A closed month never reopens; the database itself refuses any change dated in it.
- **Numbering.** Settings → Numbering, one series each for payment vouchers, cash receipts (Cash in, and cash collected in Settle) and contra entries of each own bank account (deposits and withdrawals): prefix, financial year in the number (restarts every 1 April) or one running series, digits, next number (forward only). A cancelled voucher keeps its number.
- **Audit log chain.** Each log line carries a hash of the one before, so a line changed or removed outside the app is found (Audit → Audit log shows the check).

![Cancelled entry in full](docs/screens/audit-cancelled-detail.png)

![Voucher versions compared](docs/screens/audit-versions.png)

## Keys

| Key | Does |
|---|---|
| Enter / Backspace on an empty box | next field / previous field |
| Esc | back (or cancel a box) |
| Letters on the Gateway | jump to that item (V, I, D, X, T, E, B, N, P, C, R, A, F, S) |
| In Entries: Enter, H, Delete | full details, compare versions, cancel (never delete) |
| F5, F6, F4 | voucher, cash in, bank deposit |
| Ctrl+T, Ctrl+L | Tally check, lock |
| Alt+P / Alt+X | export the report as PDF / Excel |
| Alt+Left / Alt+Right | change tab in Settings |

## Data and backups

- Data is in `%APPDATA%\Cash Desk`, sealed with AES-256-GCM. The key belongs to the Windows account, so the data folder does not open on another PC.
- Backups are the way to move or recover the data. Set a backup password in Settings, Backup. A backup is made after each day close and when you quit (newest 30 kept, in the data folder's `backups` unless you choose another). A backup restores on any PC with that password. Write the password down: it cannot be recovered.
- Money is whole rupees. The drawer and every balance are added up from the entries, never stored as totals. Nothing is ever deleted: a wrong entry is cancelled by a separate entry, and the database refuses deletes of entries, versions, closed months and the audit log.

## Running and building

- `npm start` runs from source (it needs Windows account storage; for tests on other systems see `CASHDESK_TEST_KEYSTORE`).
- `npm test` runs the tests (144).
- `npm run dist:win` builds the portable .exe. GitHub Actions also builds it on every push to main.
- Before a release: bump the version, add a CHANGES.md entry, run `python3 -I scripts-security-csp.py` and the tests.
- `scripts/ui-smoke*.cjs` drive the real app with Playwright; `scripts/demo-shots.cjs` makes the screenshots above.

## Not built

- Editing amounts or notes of a saved entry: cancel it and enter it again (a voucher's expense split and remark can be edited, with every version kept).
- The yearly archive (moving the year before last into a sealed archive file). Nothing can be archived before 1 April 2028, and the balances carried forward have to be exact, so it comes as its own release.
- A manager login. The day-close PDF has Cashier and Manager signature lines instead.

See CHANGES.md for the history.
