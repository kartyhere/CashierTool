# Cash Desk

A portable Windows app for the head-office cashier, built for data entry. Enter payment vouchers and cash receipts with every note and coin counted, keep a running balance for each person, record bank deposits and exchanges, and see where the cash went in the cash book. Nothing has to be reconciled or closed. Separate from BOH: its own database and its own login. Everything works from the keyboard, in the style of Tally.

**Latest version: 0.26.1.** See CHANGES.md for what changed in each version.

## Download

Open the repo's **Releases** page and download the `.exe` from the newest release (tag `vX.Y.Z`). It is a portable Windows app: no installer, just run it. Your data stays in `%APPDATA%\Cash Desk`, so a new version opens with everything you had.

All screenshots below use dummy data (invented names and amounts).

| | |
|---|---|
| ![Home, dark](docs/screens/gateway-dark.png) | ![Home, light](docs/screens/gateway-light.png) |
| ![Voucher, payout choices](docs/screens/voucher-payout-dark.png) | ![Voucher, notes and coins](docs/screens/voucher-notes-dark.png) |
| ![Cash book](docs/screens/cashbook-dark.png) | ![Entries, light](docs/screens/entries-light.png) |

## What it does

- **Voucher (F5 / V):** find the person, enter the amount, pick one of three rounded payouts (to ₹10; the difference stays as that person's balance), see the notes to give, split into expense lines, confirm. The drawer may go short: a real payment can always be entered.
- **Cash in (F6 / I), Bank deposit (F4 / D), Exchange (X):** every note and coin counted; the drawer and the bank balances move with them. A deposit is any amount you type (Enter fills the notes, Alt+S the suggestion), up to ₹20,00,000 by default.
- **Update cash balance (U):** count the notes and coins in hand at any time; that count becomes the cash balance, replacing what Cash Desk had. Saved as one Cash balance update entry today.
- **Damaged notes (A):** type how many damaged notes you keep aside (an amount box checks the counts). They count in the cash balance, so it matches Tally, but are never paid out or deposited. They carry over each day until changed; fewer asks whether they were exchanged for good notes (into the drawer, balance the same) or left the cash (balance goes down, with a remark).
- **People balances (L, or U on People):** every person in one list with one box each; type the new balances and save them together. Each change is a balance correction today; no cash moves.
- **Start-up check:** on the first open of each day Cash Desk asks whether to update the cash balance, the people balances, or both. It can be turned off in Settings.
- **Tally check (T):** type Tally's cash balance and count the cash in hand; Cash Desk says whether they match and by how much they differ. Nothing is saved.
- **Entries (E):** the day's entries. Enter shows one in full, E edits a voucher's expense split, Delete removes an entry (it is kept in the database, marked deleted, and leaves every total).
- **Entry date (F2 on the home screen):** enter a slip found later on its own earlier date. New entries go on that date until you go back to today. A date that has not come yet is refused.
- **People (P):** everyone with their balance; add, rename, settle, or correct a balance.
- **Cash book (B):** one day or several: every entry in order with the cash balance after it, opening to closing; print (Ctrl+P, landscape or portrait, through the Windows print box), PDF and Excel.
- **Reports (R):** cash book, denomination report (opening, in, out and closing for each note and coin), day entries, voucher register, payments by person, expense summary, receipts by source, bank deposits, person balances. Each as PDF or Excel.
- **Service payment (F):** load the party codes Excel once, then each month's Excel file. Shows what to pay each bank account, matches the bank's UTR file, searches an invoice number and copies its UTR, and exports Excel / PDF.
- **Number register (N):** every numbered entry of every series (payment vouchers, cash receipts, contra entries per bank account) in one table; filter, sort, PDF and Excel.
- **Settings (S, admin; an auditor may look):** limits, users (admin, cashier, auditor), hide notes and coins, lists, backups, voucher and receipt number formats.

### The look

Each note and coin keeps its real colour everywhere it appears (₹500 stone grey, ₹200 yellow, ₹100 lavender, ₹50 blue, ₹20 lime, ₹10 brown, coins in metal tones). Titles and big figures are Plus Jakarta Sans, text and tables Inter, key caps Geist Mono. Dark and light themes; the button at the bottom of the menu switches.

## Keys

| Key | Does |
|---|---|
| Enter / Backspace on an empty box | next field / previous field |
| Esc | back (or cancel a box) |
| Letters on the home screen | jump to that item (V, I, D, X, E, B, N, P, U, L, T, R, F, S) |
| F2 on the home screen | entry date for new entries |
| In Entries: Enter, E, Delete | full details, edit a voucher's split, delete |
| F5, F6, F4 | voucher, cash in, bank deposit |
| Ctrl+L | lock |
| Alt+P / Alt+X | export the report as PDF / Excel |
| Alt+Left / Alt+Right | change tab in Settings |

## Data and backups

- Data is in `%APPDATA%\Cash Desk`, sealed with AES-256-GCM. The key belongs to the Windows account, so the data folder does not open on another PC.
- Backups are the way to move or recover the data. Set a backup password in Settings, Backup. A backup is made when you quit (newest 30 kept, in the data folder's `backups` unless you choose another). A backup restores on any PC with that password. Write the password down: it cannot be recovered.
- Money is whole rupees. The drawer and every balance are added up from the entries, never stored as totals. A deleted entry stays in the database, marked deleted, and is left out of every total; the database refuses to remove entry rows.

## License key

- On first start, before the data opens, Cash Desk asks for a license key made in Key Admin (keys start with `CSH-`). A key works on one PC only; a new PC needs a new key.
- The key is checked online once, then the app opens offline. Each start checks the key online once in the background, and it renews once a day. It keeps opening for 7 days without the internet, but never past the key's own end date.
- Key Admin can make 1 day and 1 week keys for trials. When a key ends or is cancelled, Cash Desk notices within a minute while it is open: it hides its window and shows the key window. A new key brings the window back; closing the key window closes Cash Desk.
- A reinstall, or a deleted license file, finds the key again: Cash Desk asks the key server whether a key is already active on this computer and opens without the key being typed again. The key window has Check again.
- The check lives in `src/license/` (the same drop-in as Bank Receipt Check and CSD Receipt, from the AuthApp repo). `src/license/config.json` holds the key server address and its public key; empty values switch the check off.
- The key window is the one thing that goes online, from the main process; the app's own window still has every web request blocked.

## Running and building

- `npm start` runs from source (it needs Windows account storage; for tests on other systems see `CASHDESK_TEST_KEYSTORE`).
- `npm test` runs the tests.
- `npm run dist:win` builds the portable .exe. GitHub Actions also builds it on every push to main. A commit with `[skip ci]` in its message (like README-only changes) builds nothing.
- A push to main with a new version in `package.json` also publishes a GitHub release (tag `vX.Y.Z`) with the .exe and that version's CHANGES.md notes. A version that already has a release is left as it is.
- Before a release: bump the version, add a CHANGES.md entry, run `python3 -I scripts-security-csp.py` and the tests.
- `scripts/ui-smoke*.cjs` drive the real app with Playwright (they set `LICENSE_TEST_OFF`, unpackaged runs only); `scripts/license-smoke.cjs` checks the key window against a stand-in key server; `scripts/demo-shots.cjs` makes the screenshots above.

## Not built

- Editing amounts or notes of a saved entry: delete it and enter it again (a voucher's expense split and remark can be edited).
- The yearly archive (moving the year before last into a sealed archive file).

Records from before 0.22 (day closes, tally checks, start counts, voucher versions and the audit log) are kept in the database but no longer shown or used.

See CHANGES.md for the history.
