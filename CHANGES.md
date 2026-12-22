# Cash Desk changes

## 0.26.1 — License key checked while Cash Desk is open
- **A key that ends is noticed while Cash Desk is open.** Key Admin can now make 1 day and 1 week keys for trials. When a key ends, or is cancelled, Cash Desk notices within a minute: it hides its window and shows the key window. A new key brings the window back; closing the key window closes Cash Desk. Before, it was noticed only at the next start.
- **Each start checks the key online once,** in the background. Offline, Cash Desk opens as before. The 7 offline days never reach past a key's end, so a short key stops on time without internet too.
- **A reinstall finds the key again.** If the license file is deleted or Cash Desk is reinstalled, it asks the key server whether a key is already active on this computer and opens without the key being typed again. The key window has Check again.
- `src/license/` is copied unchanged from the AuthApp repo, the same copy Bank Receipt Check uses. Checked: unit tests that run without packages (license, core, engine, nav, design, package). Not checked here: the window tests and the .exe on Windows.

## 0.26.0 — Damaged notes
- **Damaged notes (A on the home screen).** Type how many damaged notes you keep aside, note by note. You can type the amount too, and Cash Desk checks that the notes add up to it before saving. These notes are added to the cash balance, so Cash Desk's balance matches Tally's even though they are not in the drawer.
- **They are never paid out or deposited.** The drawer, payout suggestions and bank deposits use only the good notes. The home screen shows the drawer, the damaged notes kept aside, and the cash balance with both. The day's Closing includes them.
- **They carry over from day to day** until you change them. Open A again and type the new counts: more notes are added to the cash balance. Fewer notes ask where they went: E exchanged for good notes (the same value goes into the drawer, the balance stays the same) or R gone from cash (deposited, returned or written off: the balance goes down, with a remark).
- **Update cash balance (U)** now counts the drawer only. Leave the damaged notes out of the count; they stay in the cash balance.
- **Tally check (T)** adds the damaged notes to the cash you count, and says so.
- Each change is a "Damaged notes" entry today in Entries, the cash book and the day entries report. The denomination report lists the damaged notes kept aside. Delete in Entries takes a change back out.
- Database version 10 adds a table for the damaged notes. Nothing else in the data changes.

## 0.25.0 — Start-up check, people balances, printing and bigger deposits
- **Start-up check.** On the first open of each day Cash Desk asks whether to update balances before you start: Y cash and people, C cash only, P people only, Esc not now. "Cash and people" opens Update cash balance first, then People balances. It asks once a day, and you can turn it off in Settings.
- **People balances (L on the home screen, or U on People).** Every active person in one list, one box each, the way the cash count works. Type the new balance (a minus sign for what the person owes you), leave a box empty to keep it, Enter or the arrow keys move to the next person, / finds a person, Ctrl+S saves. Each change is saved as a balance correction today and moves no cash.
- **Print the cash book (Ctrl+P in Cash book).** Pick landscape (L) or portrait (P), then the normal Windows print box opens to pick the printer. Every page shows the dates, when it was printed, who printed it and Page n of m, with lines to sign at the bottom. PDF and Excel export stay as they were.
- **Bank deposit is any amount you want.** The note grid now starts empty. Type the amount and press Enter to fill the notes from the drawer, or press Alt+S for the suggested amount. One deposit can be up to ₹20,00,000 (it was ₹10,00,000), and Settings has "Largest bank deposit" to change that.

## 0.24.0 — Update cash balance and Tally check
- **Update cash balance (U on the home screen).** Count the notes and coins you have now, at any time, and that count becomes the cash balance. Whatever balance Cash Desk had before (for example ₹11,00,000 carried from earlier days) is replaced by your count (for example ₹2,00,000), and work goes on from there. Nothing asks where the difference went.
- It is saved as one **Cash balance update** entry today, so the drawer, the home screen and the reports show the new balance. Earlier entries stay as they are. Delete in Entries takes an update back out. With no opening count yet, the first update is the opening count.
- **Tally check (T on the home screen).** Type the cash balance Tally shows, then count the notes and coins in hand. Cash Desk says "Tallied" or by how much the cash is more or less than Tally. It is only a check: nothing is saved. An auditor can use it too.

## 0.23.0 — License key
- **Cash Desk now asks for a license key** the first time it starts on a PC, before your data opens. Make the key in Key Admin (Cash Desk keys start with CSH-). Each key works on one PC only; a new PC needs a new key.
- The key is checked online once. After that Cash Desk opens without the internet, renews the key in the background once a day and keeps opening for 7 days offline.
- Closing the key window without a key closes Cash Desk. Your data is not touched.
- Nothing else changed: entries, people, the cash book and backups work as in 0.22.0.

## 0.22.0 — Data entry first, and a new look
- **Nothing to reconcile or close.** Day close, the Tally check and its morning pop-up, the start count, month close and the audit screens are gone. Entries are never blocked by a closed day, a closed month or the PC's clock (a clock behind the last entry is only a warning).
- **Delete is a real delete for you.** In Entries, Delete removes an entry from every screen, total and report. The row stays in the database, marked deleted, so old data stays readable. A cancellation pair from before 0.22 is deleted together.
- **The drawer may go short.** A voucher is saved as entered even if the drawer shows fewer notes; payout suggestions then say "more notes than the drawer shows". No limit or "enter it again" questions.
- **Entry date (F2 on the home screen):** enter a slip on an earlier date; a date that has not come yet is refused.
- **Denomination report:** opening, in, out and closing for each note and coin (no counted or difference columns).
- **The audit log is no longer written** and voucher edits no longer keep versions. A backup is still made when you quit.
- **New look:** each note and coin keeps its real colour everywhere (swatches, the drawer bar, count grids). Soft cards, rounded fields, sentence-case labels, a sidebar menu on the home screen with figure tiles, money in green and money out in coral, key caps in the hint bars. Fonts: Plus Jakarta Sans for titles and figures, Inter for text, Geist Mono for keys.
- Database version 9 removes the triggers that refused changes in closed months and turns the morning check off. No table is dropped and no record is deleted: day closes, tally checks, start counts, versions and the audit log stay in the file.
- GitHub Actions keeps a build for 5 days.

## 0.21.2 — Audit log you can read
- **The list:** a new "What changed" column says in words what each line did ("Remark: — → split corrected; Version: — → 2", "Name: Ravi Kumar; Department: Sales"). Long text wraps inside its column instead of pushing the table off the screen. Dates and short columns stay on one line.
- **The filter bar:** From, To, User, Action and the Show / Excel / PDF buttons now sit on one line at the same height, and wrap neatly on a narrow window.
- **Enter on a line** opens a full page instead of the small box that squeezed raw data: every field with Before and After side by side, changed ones marked CHANGED. A cancellation shows what was cancelled and the cancellation in two separate tables. Esc goes back to the same line.
- The Excel and PDF exports have the "What changed" column too, with local times.

## 0.21.1 — Confirmation boxes: you can see which answer is chosen
- **Fixed:** in confirmation boxes ("Leave this voucher?" and all the others), the main button was filled when it was NOT chosen, and the other one was filled when it WAS chosen. After pressing → both looked the same, so you could not tell what Enter would do.
- Now only the chosen button is filled, with a blue ring. The other is an outline, and the mouse hovering over a button no longer fills it.
- The buttons show their keys, e.g. "Leave (Y)" and "No (N)", and a line under them reads: Y leave · N or Esc no · ← → choose · Enter the highlighted one.
- The main button anywhere in the app (Save, Show…) now keeps its fill when chosen and gets the blue ring, instead of turning dark.

## 0.21.0 — One number per voucher, cash brought on every card, balance correction, Tally pop-up off
- **One payment voucher number for each voucher.** When a person brings several vouchers and they are paid out together, each voucher gets its own number (3 vouchers → CD/26-27/0001, 0002, 0003). Entries and the Cash book show them as CD/26-27/0001–0003. The Number register lists one row per number, with the cash paid shown once on the first row ("Voucher 2 of 3 paid together…"). Vouchers saved before 0.21 keep the single number they were given.
- **Cash brought is added to every payout card,** not only the exact one. So you can keep a small balance and still take cash. Example: vouchers 732, keep 2, he hands over 300 → the first card is ₹1,030 (₹730 + ₹300 brought, ₹300 comes back, then you owe ₹2). The suggested card stays first. A typed amount (O) also adds the cash brought. The exact card is now tagged "Exact".
- **Correct a person's balance: People → B.** Type the correct balance (+ you owe them, − they owe you) and a reason. No cash moves. It is kept as its own entry ("Balance corrected from X to Y: reason"), shows in the person's history and the audit log, and can be cancelled like any entry. Admins, and cashiers with "May edit entries".
- **The Tally pop-up is off.** Turn it back on in Settings → General → "Tally check pop-up" (1 = on). The start count is not affected. Ctrl+T still opens the Tally check whenever you want it.
- Database version 8: an `entry_numbers` table (one row per number, never deleted or changed); existing numbers copied in.

## 0.20.1 — Settings: nothing opens by itself
- **Fixed:** in Settings, ← and → on the tab bar opened each section as the cursor passed it. Passing over Lists threw you into a separate Lists screen with no keyboard way back to the other sections.
- Now ← → only **move** the cursor (outlined) along the tab bar. **Enter** opens the section under the cursor. Enter on the open section, or ↓, goes into it. **Alt+↑** comes back to the tab bar from anywhere. Alt+1 to 6 still open a section directly.
- **Lists is now a normal Settings section**, with the tab bar above it. Its own tabs (Departments, Branches, Expense types, Bank accounts) work the same way: ← → move, Enter opens, ↓ goes to the rows, Alt+↓ goes back to the list tabs.

## 0.20.0 — Contra series per bank, and the Number register
- **Contra entries are numbered, one series per own bank account.** Cash deposited into a bank and cash withdrawn from it get the next number of that bank's series (CT1/26-27/0001 for bank 1 until you set a prefix such as HDFC). A bank withdrawal is now a contra entry, not a cash receipt.
- **Series now:** payment vouchers (CD), cash receipts (RC: Cash in, and cash collected in Settle) and one contra series per bank account. Settings → Numbering (Alt+6) has a panel for each one. Every series needs its own prefix.
- **Number register (N on the menu).** Every numbered entry of every series in one table: series, number, date, time, kind, payee / received from, department, amount, cash paid, cash received, reference / remark, status, entered by.
  - A summary per series: entries, first and last number, cancelled, missing numbers, amount (cancelled entries left out).
  - Filters: series, dates (this month by default), words (number, payee, reference, remark…), active or cancelled, amount from / up to.
  - Sort by any column: Enter or a click on its heading; again to reverse.
  - Enter on a row shows the entry in full. Alt+P / Alt+X save exactly what is shown as PDF / Excel. An auditor can open it.

## 0.19.0 — Receipt numbers
- **A receipt series, next to the voucher series.** Every Cash in and every cash collected from a person in Settle gets the next receipt number, e.g. RC/26-27/0001. Paying a person in Settle is not a receipt and gets no number. Vouchers keep their own series (CD/26-27/…).
- **Settings → Numbering (Alt+6)** has both series side by side: prefix, financial year in the number (restarts every 1 April) or one running series, digits, next number (forward only). The two prefixes must differ, so a number can never belong to both. Every change is in the audit log.
- Receipt numbers show in the Cash in and Settle messages, in Entries, in the Cash book (No. column), in cancelled entries and in the number-gap check. A cancelled receipt keeps its number.

## 0.18.0 — Cash book, entry by entry
- **Cash book on the menu (B).** Pick one day or a range of days (From / To). For each day: the opening balance, then every entry in the order it was made (time, voucher number, type, who or what it was for, who entered it, receipt, payment) with the cash balance after it, start counts ("Drawer counted ₹…"), differences found outside Cash Desk, and the closing balance with whether the day was closed. Receipts and payments are totalled per day; several days add a period summary.
- Alt+← / Alt+→ move a day, Alt+T today, Alt+M this month. Alt+P saves a PDF and Alt+X an Excel file for the auditors. An auditor can open it too.
- The same report is in Reports as "Cash book, entry by entry"; the old day-totals cash book is still there as "Cash book (day totals)".

## 0.17.0 — Start count: full day or half day
The regular cashier also pays and receives cash outside Cash Desk, so the drawer can no longer be expected to follow on from the last closing.
- **Start count pop-up.** Each time you take over the desk, the app asks you to count the drawer by note and coin.
  - Opened **before 12:00**: a **full day**. The count is today's opening.
  - Opened **after 12:00**: a **half day**, from the cash the cashier left.
  - The cut-off is a setting: Settings → General → "Start count".
- **Not your shortage.** The difference between the books and your count is recorded on its own line, "Outside Cash Desk (start count)", as a count adjustment flagged as changes made outside Cash Desk. It shows on the menu, in Entries, Day close and the morning check, and in the audit log (start_count). Your own work is reconciled from your count.
- **Asked once per stint.** Closing and reopening the app does not ask again. It asks again only after a hand back or the next day. "Later" waits 10 minutes. An auditor is never asked, and the day the opening count is entered is not asked either.
- **Days nobody closed.** Earlier days left open (the cashier came back, nobody counted at the end) are closed by the start count as the books stand. Any difference shows in your count.
- **Tally check.** The morning Tally check is now the optional second step, after the count.
- **Hand back (optional).** In Day close, a panel shows your stint: start count, your receipts, payments and deposits, and what should be in the drawer. Count, then Alt+H hands back without closing the day. A difference at hand back is yours, and is recorded as "hand back". Closing the day also ends the stint.
- Database version 7: a `stints` table (never deleted).

## 0.16.1 — Cash brought by the person comes after all the vouchers
- The "Cash brought by the person" box no longer sits beside Voucher 1. It appears only after the voucher list ends (Enter on the empty next voucher box, which then goes away). Enter on it, empty or filled, shows the payout choices. Backspace on it, empty, goes back to the last voucher.
- The total line shows the result as you type: total of all vouchers, and with cash brought, what the drawer pays (total + brought) and what comes back.
- With cash brought, the Custom card (total + brought, brought comes back) is already chosen. Its text now reads "₹263 + ₹7 brought · ₹7 comes back"; the confirm box shows notes given, back, and the net paid.
- Checked: the brought amount was, and is, added to the total of all the vouchers (not to voucher 1); the person is paid the total and their balance does not move. New test with two vouchers.

## 0.16.0 — Audit: nothing is deleted, auditor role, month close, voucher numbers
- **Cancel instead of delete.** Delete in Entries now cancels. The entry stays, marked CANCELLED. A separate cancellation entry, dated the day you cancel, takes its cash, notes, person balance, bank balance and expense lines back out, so closed days keep their figures. A reason is required. A cancellation cannot itself be cancelled or edited.
- **Audit → Cancelled entries.** First a short list (cancelled on, number, type, issued to, amount, cancelled by). Enter shows everything: the voucher's own date and time, who entered it, amounts, notes and coins, expense lines, remark, who cancelled it, when and why, and the cancellation entry. Entries deleted with the old Delete key show here as "deleted before audit", with who deleted them and when.
- **Edits keep every version.** A voucher's first version is kept when it is saved (or, for older vouchers, just before the first edit). H compares the original with any later version, changed rows marked CHANGED.
- **Auditor role.** Settings → Users: R cycles admin → cashier → auditor; a new user can be made an auditor. An auditor sees the read-only menu (Entries, People, Day close, Reports, Audit, Service payment, Settings) and every detail, and the main process refuses every changing call.
- **Month close (Audit → Month close).** Only a month that has ended, with every day closed, in order. It never reopens: its days cannot be reopened and the database refuses any entry, edit, expense line or day change dated in it. A mistake found later is corrected with a cancellation dated today. A backup is made after a month close.
- **Voucher numbers.** Every new voucher gets the next number, e.g. CD/26-27/0001. Settings → Voucher numbers (Alt+6): prefix, financial year in the number (restarts every 1 April) or one running series, 3–8 digits, next number (forward only, never reused). Audit → Voucher number gaps lists any skipped numbers.
- **Audit log chain and screen.** Every log line carries a hash of the line before it; lines written before 0.16 are chained once at start-up. Audit → Audit log shows the check result, filters by date, user and action, shows before and after for a line, and exports to Excel or PDF. Sign-ins and wrong sign-ins are in it.
- **Database upgrade (version 6).** The users table is rebuilt to allow the auditor role (every user and id kept, links checked before saving). New: serial, cancellation link, versions, month closes, audit hashes, and triggers that refuse deletes.
- Not yet: the yearly archive (see README, Not built).

## 0.15.2 — Dealer remarks flagged only when the dealer wrote one
- Only the "Service DLR Remarks" column is read. A plain "Remarks" or "Remark" column (which belongs to someone else and is often filled on most rows) is ignored.
- Filler in the dealer's column (blank, -, NA, nil, none, 0) is not a remark. A row is flagged only when the dealer wrote real text.

## 0.15.1 — Dealer code and location in the search
- The invoice search lines now show the dealer code (Service_DlrCd) and the location (Service_Loc) from the monthly file. The invoice detail table, Excel and PDF carry both columns too.

## 0.15.0 — Service payment: invoice search that copies the UTR
- **Search at the top of the Service payment screen.** After the monthly file and the UTR file are loaded the cursor goes to the Invoice number box. Type any part of the GST lot number (slashes and spaces are ignored); the matching invoices are listed with party, account number, amount to pay and UTR.
- **Up / Down** choose a line. **Enter copies that invoice's UTR** to the clipboard and keeps the cursor in the box with the text selected, so the next invoice number replaces it. The toast shows what was copied.
- **Right arrow** (from the end of the box) moves to the "Copy UTR" button on the chosen line, Enter copies, **Left** goes back to the box. Up / Down on the button move to the next line.
- **Party name filter** is the box beside it (Tab). It can narrow the invoice search or be used alone. Enter in it goes back to the invoice box.
- If an account has a paid and a returned row, the paid UTR is copied. A returned payment, a missing UTR or an unreadable account says so in red and copies nothing.
- Esc clears the box; Esc on an empty box goes back. Alt+F jumps to the search box. P and U shortcuts do not fire while typing in a box; Alt+U loads the UTR file from anywhere.
- Only the UTR text is copied, and only for an invoice in the list; the screen never sends arbitrary text to the clipboard.

## 0.14.0 — Service payment: bank UTR file
- After the monthly report, press U (or the UTR file button) and choose the bank's UTR Excel file. The tool finds the header row and the columns (bank account number, UTR, Status, Amount, Name) by their headings.
- **Heads-up first:** if any row in the UTR file has a Return status, a red line says how many and the total, and a table "RETURNED payments in the UTR file" is listed first: party, name in the UTR file, account number, IFSC, bank, return amount, UTR, status, and whether the account is in this month's list.
- **UTR lookup by bank account:** each bank account in the report gets its UTR number(s), the amount the bank paid and a status: Paid, RETURNED (paid then returned), CHECK STATUS (anything not Paid or Return) or NO UTR. A UTR amount that is different from the amount to pay is flagged. If the bank file has an account number with a missing leading zero, it is still matched and says so.
- The summary also counts accounts with a UTR, without a UTR, and with a return. The Excel and PDF now carry all of it.
- Nothing is saved from the UTR file; it is read, matched, and used for this report only.

## 0.13.2 — Dealer remarks flagged
- Service payment reads the "Service DLR Remarks" column. Every row with a remark is listed under "Things to look at" with its account number and the dealer's words, the remark is shown on the bank account line (DEALER REMARK) and next to the invoice in the detail table and Excel. The tool never edits an account number: you read the remark and decide.

## 0.13.1 — Party codes file
- The party codes Excel is read by its headers "Selling_parent" (code) and "Real Name" (name), on the first sheet that has them.

## 0.13.0 — Service payment (free service payment tool)
- **New Gateway tile: Service payment (F).** Load the party codes Excel once (P), then each month choose the monthly Excel file (Enter). The report shows what to pay each bank account.
- Finds the header row by itself, so rearranged columns, title rows and hidden columns (Tax_Amt) are fine. Party name is looked up from Service_parent in your party codes list.
- Per invoice: Taxable = Lot amount − Tax amount; TDS = 2% of Taxable, always rounded UP to a whole rupee; To pay = Lot amount − TDS. The invoice number is the GST lot number. Status is not filtered.
- Grouped by bank account number only (one party can have many accounts). Account numbers are kept as text, leading zeros kept; IFSC and bank name come from the rows.
- Nothing is left behind: a row with no usable account number (or an account Excel has turned into 1.23E+11) is listed as NOT PAID, and a "Does it add up?" table reconciles every row of the file against the payment list.
- Checks flagged: missing tax, bad or missing IFSC, same account with different IFSC, duplicate GST lot number, party code not found, and differences from the file's own TDS / Payable columns.
- Alt+X saves Excel (two sheets: Pay by account, Invoices), Alt+P saves PDF.
- Database upgrades to version 5 (party codes table; new table only).

## 0.12.0 — Split each voucher, edit the day's entries, restore from a file
- **No limit on vouchers.** After each amount Enter adds the next box; Enter on an empty box, or typing 0, ends the list. The TOTAL (the amount to hand over) shows in large type from the first amount.
- **Split per voucher.** The expense step now shows one section per voucher ("Voucher 2 of 3 · ₹143"). Each voucher's lines must add up to that voucher on its own. The payout, notes and balance still work on the combined total. Lines are saved with their voucher number.
- **Split later (F8).** No time at the window? Press F8 on the split step to save the voucher without a split. A banner on the Gateway counts vouchers not split yet, and Entries marks them "NOT SPLIT YET".
- **Edit the split afterwards.** Entries: choose a voucher, press E, fix the lines and remark, Enter on the remark saves. Only on a day that is not closed. Money, notes and balances are never changed by an edit (to change those, delete the entry and enter it again). Every edit is written to the audit log.
- **Who may edit.** Admins always. For a cashier, Settings → Users → press E on the user to give or take away "May edit entries" (the default is yes).
- **Restore from a backup file.** Settings → Backup has a "Restore from a backup file (O)" button: pick any .cdbak file (USB stick, another PC) and type the backup password. On a brand new PC the first-run screen has the same button (F9), so you can restore before creating any login. After restoring, this PC makes backups with the same password straight away.
- The notes screen now explains Give and Back: Back is notes and coins the person hands back to you.
- Database upgrades to version 4 by itself (new columns only; old vouchers keep working, an old single voucher has its lines as voucher 1).
- Removed: the remark text "Vouchers 120 + 143". The amounts are now stored properly and shown in Entries.

## 0.11.0 — Several vouchers from one person
- Voucher screen: after the first amount, press Enter and a "Voucher 2" box appears below it. Fill it and press Enter for a third, and so on (up to 10). Press Enter on an empty box to carry on. Backspace on an empty box removes it.
- The vouchers are added into one total. You get one payout, one set of notes and one set of expense lines (they start from the total).
- The entry keeps the separate amounts in its remark, for example "Vouchers 120 + 143 · tea". The confirm box lists them too.
- One extra Enter for a single voucher: type the amount, Enter, Enter again on the empty box.
- Brought-by-receiver applies to the total.

## 0.10.0 — Easier navigation
- Gateway is now one vertical list. Up and Down move one line at a time (before, the two columns made the cursor jump sideways).
- Settings opens with the cursor on the tab bar, not in the first box. Left and Right change tab, Down or Enter go into the page, Alt+Up comes back to the tabs. After an action inside a tab (adding a user, backing up) the cursor stays in the page.
- The key-hint line at the bottom of every screen is bold.

## 0.9.0 — Cash brought by the receiver
- Voucher screen has a new box next to the amount: "Brought by receiver (₹)". Press Tab to reach it, Enter in either box carries on. Leave it empty for the usual flow.
- The third payout card is now "Custom": it pays voucher + brought, and the receiver hands the brought cash back. The person's balance does not change. Example: voucher ₹263, receiver brings ₹7, you give ₹270 and take ₹7 back.
- On the notes screen, the Back column is pre-filled with the brought cash (largest notes first). Change it if the receiver gave different notes or coins.
- The confirm box shows "Brought by receiver". Saved entries are unchanged in format: net paid is still given minus received.
- With the box empty, the third card is the exact voucher amount.

## 0.8.1 — Gateway selection is now easy to see
- The tile you are on (keyboard or mouse) now turns into a solid block like the buttons do. Before, its text went pale on a pale background and looked faded, especially in Light.

## 0.8.0 — Phase 7: polish, roles check, README
- Checked every screen in Dark and Light, including Tally check, Day close, Reports, Settings and Backup. README now has screenshots made from dummy data (`scripts/demo-shots.cjs`).
- A cashier cannot open Settings, change users, restore a backup or reopen a day. This is enforced on the server and tested.
- README rewritten: what each screen does, key map, data and backups, build steps, and what is not built.

## 0.7.0 — Phase 6: settings, users, backups
- Settings (S, admin only) with tabs (Alt+Left / Alt+Right, or Alt+1 to 5): General, Lists, Users, Notes and coins, Backup.
- General: rounding step, balance limit, largest entry, cash kept after a deposit, deposit banner amount and time, morning check time and repeat, idle lock. Each change is checked and written to the audit log with before and after.
- Users: add users (admin or cashier), set a new password, switch on or off. The last active admin cannot be switched off, and you cannot change your own role.
- Notes and coins: hide a note or coin so it is never suggested (payouts, deposits). Pieces already in the drawer are still counted.
- Backup: set a backup password (P), choose a folder (F), back up now (B), restore (select a backup, Enter). A backup is made automatically after each day close and when you quit (skipped if nothing changed). The newest 30 are kept. Backups are sealed with the backup password, so they restore on any PC. A safety copy of the current data is made before every restore. The Gateway warns an admin until a backup password is set.
- A cashier cannot open Settings, users, backups or reopen a day (checked on the server, not only hidden).
- Bank deposit suggestions now respect hidden notes and coins.
- Fixed: Esc inside Lists returns to Settings.
- New packages: exceljs and jspdf are now inside the app (already used by 0.6.0).

## 0.6.0 — Phase 5: reports and exports
- Reports (R): nine reports for one day or a date range, shown on screen and exported as PDF (Alt+P) or Excel (Alt+X). Cash book, Denomination report (with Cashier and Manager signature lines on the PDF), Day entries, Voucher register, Payments by person, Expense summary, Receipts by source, Bank deposits, Person balances.
- Screen, PDF and Excel come from the same tables, so their totals always agree. Excel keeps numbers as numbers. PDF is A4 landscape with page numbers (amounts are written as plain rupees; the PDF font has no rupee sign).
- Files are named like CashDesk-CashBook-2026-11-16.pdf. The save box remembers the last folder.
- Payments by person can be filtered to one person, Bank deposits to one bank. Person balances can be shown as at any date.
- Fixed: the Phase 1 smoke test was out of date (the T key now opens Tally check).

## 0.5.0 — Phase 4: Tally check, morning check, day close
- Tally check (T or Ctrl+T from any screen, except in the middle of a voucher): enter Tally's cash balance, optionally count the drawer. Shows the difference (app − Tally) and keeps a list of today's checks.
- Morning check: from 09:15 a pop-up shows the last working day (opening, receipts, payments and deposits, closing) and asks for Tally's closing balance. Later or Esc asks again after 30 minutes.
- Day close (C): count each note and coin against the books, add Tally's balance and a remark, close. A difference needs a second confirmation and is recorded as an adjustment entry, so the drawer matches the count. A closed day takes no new entries. Alt+E fills the counts from the books.
- Admin can reopen a closed day (Alt+R, a reason is required and logged); the day's adjustment is cancelled.
- Close the earlier day first: new entries on a later day are refused while an earlier day is open. An admin can go on with a written reason, which is logged. The Gateway shows a warning.
- Fixed (affects 0.2.0 to 0.4.0): "Save anyway" prompts (bank below zero, voucher over the limit) never appeared in the real app because the window bridge dropped the error code. It now keeps it.

## 0.4.0 — Phase 3: bank deposit and exchange
- Bank deposit (F4 or D): choose the bank, the notes are suggested (₹500, ₹200, ₹100 only, largest first, never coins, the drawer keeps at least the ₹5,000 float) and can be changed. Reference number and remark are optional. Cash goes down, the bank balance goes up, and the day's Deposits figure moves.
- The Gateway shows a deposit banner when cash reaches ₹5,00,000 and it is past 12:00, with the suggested amount.
- Exchange (X): notes out and notes in, side by side. It can only be saved when both sides are equal and the drawer has what goes out. The drawer total does not change.
- Entries show deposits (with bank and reference) and exchanges. Both can be deleted unless the drawer would go below zero.

## 0.3.0 — Phase 2b: voucher, rounding, people balances, note breakup
- Voucher (F5 or V), all by keyboard: person, amount, payout, notes to give, expense lines, remark, confirmation.
  - Person search ignores case, spaces and dots ("k.ravi" finds "K Ravi") and also finds near spellings. Alt+C adds a new person on the spot.
  - Payout choices are rounded to ₹10 and carry the difference as the person's balance (+ you owe them, − they owe you). The balance is included in the next voucher. Left / Right choose, O types any other amount.
  - Notes to give are suggested from the notes actually in the drawer, using the fewest pieces and avoiding coins. A cycles other breakups. An optional "Back" column takes change back. The net must equal the payout.
  - Expense lines split the voucher amount (a type can repeat); a new type can be added from the list. One voucher is one cash book entry.
  - A balance outside ±₹10 needs a second Yes and is marked "over limit" in Entries.
- People (P): everyone with balance, department and history. S settles (pay what you owe, or collect what they owe), A adds, R renames, Space switches on / off. A new person can be given the balance they have today.
- Entries now show vouchers and settlements. Deleting one gives the notes and the balance back, and is blocked if the drawer would go below zero.
- Database upgrades to version 3 (over-limit flag). Existing data is kept (tested).

## 0.2.0 — Phase 2a: drawer, cash in, entries, lists
- Gateway now shows the drawer by note and coin, today's opening, receipts, payments, deposits and closing, and the bank balances.
- Opening count (key O on the Gateway until it is entered): count all 11 notes and coins once. A mistake is fixed by deleting it in Entries and entering it again.
- Cash in (F6 or I): source customer, branch, department, bank withdrawal or other. Branches and departments can be added on the spot with "+ New…". The amount always comes from the notes and coins counted. A bank withdrawal lowers that bank's balance and asks before taking it below zero. A confirmation is shown before saving.
- Entries (E): everything on a day with the day's figures; Left / Right change the day, Delete removes an entry. Deleting only marks it deleted and is blocked if the drawer would go below zero. Both are written to the audit log.
- Settings (S): add, rename and switch off departments, branches, expense types and bank accounts. Starter expense types and two banks are included.
- Entries cannot go on a closed day, or when the PC date is earlier than the last entry.
- Database upgrades itself to version 2 (starter lists). Existing data is kept.

## 0.1.0 — Phase 1: Skeleton
- App shell (Electron + sql.js), Block design from BOH (Dark and Light), Archivo / Inter / Geist Mono bundled.
- First run creates the admin login. Sign in with username and password or PIN.
- Wrong password: generic message, global counter; the 5th wrong try locks for 1 minute, doubling up to 15 minutes. The lock also blocks the correct password and survives a restart.
- Auto-lock after 10 minutes idle, when Windows locks or sleeps, or with Ctrl+L. Unlock needs the password.
- Database is encrypted on disk (AES-256-GCM, key wrapped by the Windows account). A damaged or unprotected file is never overwritten.
- Gateway menu with Tally-style keys (arrows, letter jump, Enter, Esc to sign out). Menu items are placeholders until their phase.
- Portable .exe build config and GitHub Actions workflow.
