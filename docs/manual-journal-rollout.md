# Manual journals: central-posting staging contract

Status: **DRAFT ONLY — not approved for production rollout**.

## Supported workflow
For an authorized user, a manual journal is one operation with a stable `manual-journal-mj-<UUID>` command ID. The client builds one balanced `journalEntries` record plus affected `accounts` balances in the same IndexedDB transaction, then sends only this command via the existing SyncCoordinator. PostgreSQL recomputes the EXACT expected effect from its current journal/accounts records under the workspace transaction lock and checks versions and every changed record. Retry of an acknowledged command is idempotent.

The UI must distinguish **saved on device** from **approved on PostgreSQL**. Never show a server confirmation before ACK. Failure keeps the form open; no screen may maintain independent account balances or send a second journal snapshot.

## Not supported by this route
Manual journals may not directly touch cash/bank GL controls (1101/1102), customer/supplier ledgers (1201/2101), stock/inventory controls, cheque suspense, opening equity, FX adjustments, or any `isSystem` GL account. Route cash/bank through approved receipt/payment/treasury workflows and inventory through approved invoice/stock workflows. Posted journals are immutable and require a documented reversal contract, not deletion.

This restriction is intentional to prevent a manual journal from changing the chart of accounts without the corresponding cash, stock, supplier or customer subsidiary ledger.

## Safety checks before any merge or rollout
1. **Offline legacy pending queues**: inventory legacy manual entries on *each relevant client*. For backward compatibility, old commands without a paired account adjustment are **still accepted by the legacy route** until an explicit production cutover. This is NOT yet a guarantee for every legacy action. First inventory, reconcile and drain each device's old pending manual commands; then enable server rejection of the legacy route with an approved, separately tested migration. Never delete the outbox or silently replay as a new journal.
2. **Historical ledger baseline**: audit all affected accounts against their posted journals. Where inconsistent, block new manual posting and ask for a verified correction. Do not auto-rewrite historical balances.
3. **Identity/numbering policy**: review whether `JV-mj-UUID` is acceptable as a permanent unique entry reference or whether server-side sequential display numbers need an additional zero-risk migration before release.
4. Run TS + browser + Windows SQLite/staging + isolated PostgreSQL tests on final SHA and verify old workflows aren't broken.
5. Perform a controlled single-device staging smoke test, backup/restore rehearsal, and explicit release approval. No production database writes from development.

## Accounting guarantees
- One logical action = one local IndexedDB command = one versioned PostgreSQL transaction.
- Exactly one new journal; affected GL account balances are adjusted in that same atomic batch.
- Duplicate command IDs do not create additional entries or balance effects.
- Stale account versions reject the whole batch without partial writes.
- No auxiliary cash/bank/party/stock ledger can be changed by this route.

## Read-only device preflight (added to the accounting screen)
The **فحص القيود القديمة على هذا الجهاز** control scans the current device's local outbox, counts legacy manual commands, reports pending and blocked commands, and counts version-1 atomic journal commands. It does **not** read private journal contents, fetch other computers, retry, acknowledge, discard, clear, reconcile, or rewrite any local/server financial record. A zero count on one device never proves the other devices are clean.

Before permitting a production cutover, collect the read-only count from every active device and reconcile all outstanding historical manual journals with their authoritative PostgreSQL versions and account balances. If any device is inaccessible or still contains an unresolved command, leave the compatibility mode enabled and this PR unmerged.

The dropdown now uses the *same* eligibility helper as the posting builder; protected GL control accounts cannot accidentally appear as valid manual posting targets.


## Observed read-only production baseline (15 Dec 2026)
The operator's count-only PostgreSQL query against workspace `lobnan_main` returned **28 active account records, 2,694 journal records, 28 protected accounts, 0 invalid accounts, 0 duplicate codes, and 0 eligible manual-posting accounts**. This explains zero matching/mismatching eligible accounts in the original UI: **no accounts were examined by that comparison**. It does NOT mean all 28 balances match historical journals. These counts are one point-in-time observation only.

**CUTOVER STILL BLOCKED.** No journal should be inserted just to get a nonzero audit. Existing protected accounts must be reviewed using their dedicated cash, party, stock, treasury and other appropriate workflows, with count-only read diagnostics and independent historical baseline, before a production decision. Existing protected accounts must never be unprotected merely to allow manual posting. Keep all legacy journal outboxes and PostgreSQL history intact; require review of every active device, a tested backup restore, an approved reversal/numbering contract, and staged smoke test.


## Follow-up protected-account snapshot (15 Dec 2026)
The operator ran the authenticated read-only report after upgrading the local API and Windows to revision `f5b0cbe406262bfcfa9c6d06bed3a65bbcf3f641` / desktop v1.1.704. It returned 28 active accounts, 2,694 journal entries, all 28 protected, 14 protected accounts arithmetically matching journal lines, 0 preliminary protected differences, and 14 protected accounts **without comparable journal evidence**. The same report found 0 malformed/unbalanced entries, 0 duplicate account codes, 0 orphan codes, and 0 invalid balances.

**This is not accounting approval.** The 14 no-evidence accounts may be unused with zero balances or contain balances whose history was not captured; distinguish these by a count-only read before deciding a historical review is complete. Do not invent historical entries or modify account protection flags. The 14 matched accounts still require appropriate subsidiary-ledger checks for cash, banks, parties, stock, treasury, etc. Also there are **zero eligible non-system accounts for manual journal posting** in this snapshot; the new manual journal route cannot be treated as a working production feature for existing protected GL accounts. Record pending/blocked legacy manual queue counts for every used device, verify a backup restore, numbering/reversal policy, and staging smoke test before any PR #198 deployment. No automatic cutover.


## Follow-up zero-balance classification and device queue (15 Dec 2026)
After the above protected-account count audit, the operator ran a separate read-only SQL query over the `lobnan_main` workspace: **14 account codes without journal line evidence**, of which **14 have zero numeric balances**, **0 nonzero balances**, and **0 invalid/NULL balance values**. This count matches the prior 14 no-evidence protected accounts, but the SQL checks presence of any journal line regardless of the journal's validity; it is evidence coverage, not proof of completeness of historical books or of subsidiary ledger reconciliation. Preserve the original records and never seed historical postings to fill this category.

The operator also ran the existing **read-only manual journal outbox audit on the current device**, resulting in **0 legacy manual commands (0 pending; 0 blocked/rejected)** and **0 atomic V1 manual commands**. This result applies **only to the scanned device**; any other used Windows/browser/Telegram/local outbox still requires independent review.

**Release gates remain unresolved**: (1) count-only read-only checks of customers and suppliers versus GL controls, cash/treasury and inventory subsidiary ledgers as appropriate; (2) confirm old manual-command outboxes on every relevant active device, including offline browsers; (3) test backup restoration against isolated storage; (4) decide manual journal numbering and immutable reversals; (5) ensure the staging/manual-journal UI cannot claim a functional posting path when there are 0 eligible GL accounts (all 28 are protected), and explicitly choose whether this functionality should remain unavailable or require approved new non-control accounts. Preserve PR #198 in draft. No automatic cutover, balance edits or outbox deletions.


## Subsidiary finding counts (15 Dec 2026)
The operator executed the new `GET /api/v1/admin/subledger-audit-counts` from Windows 1.1.705 with local API at revision `50fd1404cc54a8d6283268730af61f7d38b58d74`. The read-only snapshot had **28 account records, 110 parties, 2,694 journals, 1,227 invoices, 32 vouchers, 6 treasuries, 46 inventory records and 2,298 stock movements**. It detected **3 high-severity financial-chain findings**: **1 attached to an accounts record, 1 to a vouchers record and 1 to a stock movement**; plus **3 operational findings** (may overlap those financial findings). No amounts or record identities were sent to this review. This audit does **not** identify the exception kinds or prove that the affected account balances were changed. PR #210 adds a fixed, privacy-safe type-count classification to narrow the follow-up; PR #211 fails closed if desktop and API versions differ. **PR #198 remains blocked** pending root-cause review for all high-severity findings, subsidiary-ledger evidence, other-device queues, backup restore, and approved journal numbering/reversal policy. No automatic accounting correction or historical repost.


## Classified subsidiary findings (15 Dec 2026)
The operator executed the authenticated **read-only** `GET /api/v1/admin/subledger-audit-counts` after Windows/API update. The 3 high financial findings are exactly:
- `PARTY_CONTROL_ACCOUNT_MISMATCH` (1, `accounts`): GL party-control total vs party-card balance mismatch. The report alone cannot distinguish customer 1201 from supplier 2101, or explain whether an opening balance, historical link or other condition caused it.
- `STOCK_SOURCE_INVOICE_MISSING` (1, `stockMovements`): a stock-movement sourceInvoiceId has no *live* matching invoice. Confirm deletion/tombstone/correction provenance before judging validity.
- `VOUCHER_JOURNAL_CARDINALITY` (1, `vouchers`): a non-exempt voucher does not have exactly one journal matching its own ID and type; can be 0 or more than 1, not proven yet.
The 3 operational findings are `EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING` (1) and `JOURNAL_INVOICE_ID_NOT_FOUND` (2). These may overlap the stock issue or represent distinct deleted/missing invoice references; do **not** add the 3 financial and 3 operational counts as six independent transactions.

**Next diagnostic must be read-only and privacy-safe**: classify the control discrepancy by customer/supplier without amounts, voucher as zero/multiple matching journals, missing stock invoice as live/deleted/missing provenance, orphan journal entries by `pos_invoice` vs `cogs`, and count whether references overlap. Prefer the existing `assessFinancialChains` / `assessWorkspaceRecords` functions so the targeted diagnostic matches the UI; never print row IDs, names, invoice/voucher numbers, reference strings, amounts, or entire findings. Cross-device outbox reviews, isolated restore test, and subsidiary-ledger certification remain outstanding. Keep PR #198 draft, and do not automatically fix any history.


## Count-only subdiagnosis, deletion-proof audit integration (15 Dec 2026)

On local PostgreSQL `lobnan_main`, a read-only operator check narrowed the original six overlapping findings to:
- one `PARTY_CONTROL_ACCOUNT_MISMATCH` **customer** control (not supplier);
- one **receipt** `VOUCHER_JOURNAL_CARDINALITY` with **zero matching voucher-type journals** (not duplicate journals);
- one stock movement referring to a missing invoice, which is the **same movement** reported operationally; **one `pos_invoice`** journal and **one `cogs`** journal also point to the **same missing invoice ID**.

All counts were returned without record IDs, names or amounts. This points to **three review clusters**, not six independent affected transactions. The missing invoice MAY have an authenticated deletion tombstone and a valid historical reversal, but its status is not yet verified. The read-only audit in main (PR #212) now consults the existing **strict deleted-invoice proof**, suppressing orphan status ONLY for proven tombstone+balanced correction; it also displays aggregate categories for unproved tombstones, soft-deleted references and missing records. Await a fresh production read-only audit result after API+Windows update before changing conclusions.

The **customer** control mismatch requires investigation of opening/legacy party evidence and the **receipt** needs independent cash/ledger chain investigation. Do not add a balancing journal, copy a receipt, restore/delete an invoice, or rewrite stock solely because these reports have nonzero counts. Keep PR #198 draft, preserve historical postings and local queues, and require separate review of all devices, isolated backup restore, and approved numbering/reversal policy.


## Production re-audit after deletion proof (15 Dec 2026)

The operator upgraded desktop and the private API to main `2c12773ae8fca0933b9911fa95b9563a0a393565` (Windows 1.1.708), then reran the authenticated count-only financial-chain audit. Snapshot: **28 accounts, 110 parties, 2,694 journals, 1,227 live invoices, 32 vouchers, 6 treasuries, 46 inventory items, 2,298 stock movements**. The strict deleted-invoice evidence check now reports **1 verified deletion with complete original/reversing journal and stock evidence**, **0 unverified tombstone references, 0 unverified soft-deleted invoice references, and 0 references with no invoice record**. The stock-source and pos_invoice/COGS missing-invoice warnings are no longer raised: **0 operational findings**, **0 stock findings**.

**Only two high-severity financial chain findings remain**, one `PARTY_CONTROL_ACCOUNT_MISMATCH` for **customer/AR** (not supplier/AP), and one `VOUCHER_JOURNAL_CARDINALITY` for a **receipt** with **zero matching receipt journals** (no duplicates observed). Do not assume independence: a missing AR credit for a receipt might contribute to the customer control discrepancy; this is a hypothesis requiring a **read-only, same-snapshot comparison** of signed gap vs the affected receipt's correctly classified receivable relief (including any discount, FX and cash/sub-customer rules), plus checks for treasury movement and any embedded source-document proof. A numerical match is not sufficient proof of posting; it must be verified against source receipts, prior balance, all journal and cash/treasury evidence. Existing atomic receipt service creates voucher + journal + party + treasury + GL together for NEW receipts, so legacy cases are not safe to reissue blindly.

**Accounting cutover decision: BLOCKED.** Never backfill a voucher journal, adjust the AR control, re-post an opening balance, delete legacy sync commands or reverse receipt effects solely to clear the audit. Verify every other active device's pending/legacy queue, perform an isolated backup restoration, verify number/reversal policy, and complete customer/receipt evidence review before merging PR #198.


## Receipt versus customer-control cross-check (15 Dec 2026)

After the documented deletion proof resolved stock/invoice references, the operator ran a separate PostgreSQL `REPEATABLE READ READ ONLY` customer-control/receipt investigation and reported **one customer control gap**, **one receipt voucher with zero matching journals**, `accountCode='1201'`, **zero treasury movements** referencing that voucher, and **zero other journals** referencing the voucher. The control gap **did not equal the negative of the receipt's expected receivable relief including discount**, so the receipt alone does not numerically explain the global customer-control difference. This comparison does not rule out other overlapping historic effects and is not authority to backfill.

Required next steps: classify the voucher's state, related-document/embed eligibility, and the presence/absence of an actual cash/bank receipt in the original transaction evidence; count historically unposted and manually corrected customer openings versus the GL control, without disclosing names, IDs, invoice/voucher numbers or amounts externally. Confirm whether the receipt represented cash actually received; if not, a new journal and new treasury movement would be materially false. If cash was received, independently reconcile the financial facts, original documents, cash movement and prior customer postings before seeking explicit approval for any correction. All diagnostic snapshots must be read-only and avoid returning private financial details in chat. **No automatic posting, no outbox deletion, PR #198 stays draft** until fully reviewed and other cutover gates are satisfied.


## Clarification: invoice-revision voucher references (15 Dec 2026)

The single receipt-shaped voucher flagged as `VOUCHER_JOURNAL_CARDINALITY` has an internal `REV-...-CASH-1106` number and `relatedDocType: 'invoice_revision'`, with a related invoice reference and no public status set. **This is an internal invoice-revision settlement record, NOT proof of a standalone customer cash receipt or an independently missing receipt journal.** The invoice revision builder intentionally creates a voucher alongside an `invoice_correction` financial journal and a treasury movement referencing the **invoice ID** and `notes: 'revision-'+commandId`, not the voucher ID; therefore the prior query reporting 0 treasury movements for `voucherId` cannot establish that there is no associated treasury adjustment. The regular audit exempts the voucher *only* after verifying the matching invoice, command+treasury key, exactly one revision treasury movement, exactly one approved financial correction journal, matching cash direction/amount, no duplicate voucher and matching GL liquid leg. A high-level `VOUCHER_JOURNAL_CARDINALITY` result means this strict proof was NOT completed (or an independent matching journal is absent), not that an arbitrary journal should be created. Re-run a targeted read-only proof classifier keyed by invoice and revision group with no IDs or amounts returned, then investigate whichever exact check fails. No 'receipt missing' backfill or treasury mutation may be performed until source evidence establishes a true financial defect.


## Invoice-revision two-journal proof incorporated (15 Dec 2026)

The operator's read-only invoice-revision audit reported an existing invoice, valid internal voucher identity, **one exact treasury movement with matching direction/currency/amount**, exactly one internal voucher, and **two approved financial correction journals**, so the previous audit's exactly-one-`invoice_correction` condition could not recognize this valid cross-party revision. The existing integration regression with the same correction command ID confirms the approved bundle intentionally contains one debtor reclassification journal and one settlement journal.

PR #213 (merged as `1eb47f01cfde9c4371c73c8a43ef9acd2a083fb7`) updates the **read-only auditor only**: it accepts exactly one approved settlement and optionally one verified debtor-transfer journal with distinct official IDs, exact account sides, matching party identity/roles and treasury leg. Extra, altered or missing financial evidence remains flagged; multiple fail-closed tests and Windows staging passed. No production recheck has occurred on the merged code yet; do not assert that the voucher warning cleared until the operator updates the private API and runs the same count-only audit.

The **customer control-account mismatch** is still an independent outstanding finding. Keep this PR **draft and blocked** for financial cutover until actual evidence reconciles customer cards against 1201, all used-device queues are reviewed, isolated backup restoration is verified and reversal/numbering policy is approved. Never write a balancing entry purely to reach a zero-error dashboard.

## Post-1.1.709 operator confirmation: one remaining AR control gap (15 Dec 2026)

The operator updated private API to main `1eb47f01cfde9c4371c73c8a43ef9acd2a083fb7` and Windows to desktop 1.1.709, then reran the authenticated **read-only** PostgreSQL subsidiary-chain audit. It now reports **one** high-priority financial finding, `PARTY_CONTROL_ACCOUNT_MISMATCH` for **customer AR control 1201**, **zero voucher findings**, **zero inventory findings**, **zero operational findings**, **one strictly verified deleted invoice and zero unverified/missing invoice references**. The two-journal invoice-revision settlement is now recognized correctly, without creating any journal or modifying data.

The code checks signed card sums of all active `type==='customer'` parties against stored asset account 1201 independently of the journal-net/GL-card integrity test. The mismatch's cause has **not** yet been established. Next safe diagnosis: in one PostgreSQL read-only snapshot, count customers with nonzero stored opening balances, opening journal evidence and missing opening journal evidence, compare the signed sum of unposted documented opening balances to the control gap **without disclosing names, account IDs or amounts**. Equality is a clue, NOT approval to backfill. Preserve prior approved opening entries (including existing OPEN journals). If the gap is not explained by unposted documented openings, investigate historic card-to-transaction linkage and customer posting paths, not an indiscriminate GL balancing journal. **PR #198 remains draft; no financial cutover until complete AR evidence, other-device outboxes, isolated backup restore, numbering and reversal policy sign-off.**


## Verified opening-count preflight; remaining AR discrepancy (15 Dec 2026)

From an operator-run PostgreSQL `REPEATABLE READ READ ONLY` audit: **103 active customer cards**, **24 customers with nonzero opening balances**, **24 customers with at least one attached opening-journal source**, **14 grouped opening journal records**, **0 customers with a nonzero opening lacking a linked opening-source ID**, **0 invalid opening-source structures under the narrow count-only check**, **customer GL account 1201 exactly matches journal net**, yet **sum of customer card balances does not match 1201**; the control gap does NOT equal the sum of unposted opening balances (the latter is zero).

**Critical scope:** "24 with posted opening" proves presence of references, NOT exact per-customer opening-amount equality; no source-amount/card comparison was executed yet. GL-to-journal equality likewise does not prove all party balances follow those journal lines. Next step is a read-only, count-only comparison of signed stored openings to cumulative `openingSources.signedMinor`, including corrected openings; classification counts for permanent cash customer `CUST-0001` and registered sub-customer balances; journal AR-line owner coverage. Never expose names, account IDs, amounts or reconciliation deltas externally. Do not infer fault or make a balancing journal based on aggregate equality alone. **PR #198 remains blocked in draft**, with outbox/backup/policy gates pending.


## Customer AR source-classification follow-up (15 Dec 2026)

Operator executed another PostgreSQL `REPEATABLE READ READ ONLY` source-count check. Active customer cards: **103** = **94 ordinary + 1 permanent cash + 8 registered subcustomers**. Neither cash-plus-subcustomer balances nor ordinary-only balances reconcile with GL control `1201`; there is no proven single-group explanation. Journal `1201` lines *without direct `line.counterpartyId/partyId`* were classified **1,204 `pos_invoice`**, **134 `invoice_correction`**, **12 `receipt/payment`**, **14 other**. This is **1,364 journal lines, NOT 1,364 unmatched customers/transactions**: source documents often own the party reference while GL lines do not. No opening amount/card mismatch or unposted opening evidence was identified in the prior count-only review; GL account 1201 matches posted journal net.

**Next safe targeted check:** in a single read-only snapshot, use exact journal reference IDs to classify source-document existence, customer ownership (parent/sub), reversal/transfer correction provenance, missing references, and line types with count-only output. Do NOT infer the current owner from a corrected invoice's latest customer ID for historical sales: the original ownership may differ. Any per-party reconstruction must verify original and transfer journals and exclude uncertain allocations. An unapportioned GL journal is not proof of financial corruption. Keep no-write and no-cutover guards; do not backfill customer cards or GL to force equality.


## Cash-parent hierarchy and previously resolved Muhannad invoice — 15 Dec 2026

The operator clarified **two material facts** about the local UI reconciliation showing 2 mismatched primary customer cards (cash parent and Muhannad):
1. **Permanent cash customer `CUST-0001` may have one or more subsidiary customers whose payments/balances are not fully included by the main-card reconciliation**. The current `BalanceReconciliationModal` explicitly filters out `isSubCustomer` records when presenting counts, and `getPartyBalanceReconciliation` invokes `generateAccountStatement` without supplying the available `subCustomers` collection. Parent-linked invoices may already be counted under the parent by `invoiceParentCustomerId`, whereas vouchers directly owned by child IDs are not necessarily aggregated in the main view. Consequently, merely adding all child balances to the parent's computed total could **double-count** invoices and/or payments. Verify cash-parent registered children and historical invoice-only subcustomers, their invoice/voucher links, and source provenance in a **count-only, read-only test** before any UI total adjustments. Cash parent stored balance must not be overwritten simply to match the display.
2. **Muhannad Al-Gharbawi's invoice `INV-00001178` was previously diagnosed and repaired**. The earlier source problem was a poster quantity initially 7,000 and correctly revised to 15; operator-confirmed quantities were 28 board, 15 posters and 2 stickers. Prior repair evidence: corrected invoice amount **₪540**, version 2, two correction entries and no additional stock issue. Earlier verification recorded the correct customer card without forcing a new opening. The UI discrepancy for the other primary customer is **₪540**, which numerically equals this historical invoice amount, but equality **does not prove** the invoice fix failed or that a new posting is needed. Check once whether the current account statement counts that already-corrected invoice twice or omits its revised effects, including source/invoice IDs, correction references, sub/customer ownership and current card postings, **without editing the invoice or replaying any old corrections**.

The local UI's two discrepancies are NOT in one-to-one correspondence with the remaining single PostgreSQL control account `1201` finding. **Do not merge, backfill, delete, post or auto-set a balance based on these UI amounts.** The next step should be a read-only, record-safe diagnosis of the cash parent/subhierarchy and the existing corrected invoice, displaying only aggregated booleans/counts while keeping names, IDs and amounts private to the user's machine. All financial cutover/backup/outbox gates remain in place.


## User-confirmed negative opening 342 and unresolved 540 card difference (15 Dec 2026)

The operator confirmed that **342 ILS is an existing signed credit/negative founding opening balance on the affected customer's card**. The local balance review figures are therefore fully explained at the statement level: `11,134 invoices - 5,534 receipts - 342 documented negative opening = 5,258 statement closing`. The customer's stored card remains `4,718`, leaving **540 ILS difference**. **The 342 is NOT an unexplained journal, cheque or missing receipt**, contrary to an earlier synthetic example that used a cheque adjustment. That example is being replaced with a negative-opening regression in PR #216.

PR #215 only fixed the read-only drawer to SHOW the actual carried-forward opening (the old row incorrectly displayed zero), and display all already-included movement categories. It did not reconcile the 540 difference, alter a cash/party balance, change invoice INV-00001178, or authorize a backfill. The 540 equals the numerically previously corrected invoice amount, but **numeric equality is not authoritative evidence** that the customer's stored card should be raised or the invoice posted again. Check the historical invoice's existing party-card delta and accounting correction evidence separately in a strict read-only case audit before making any production decision.

The customer card-vs-statement discrepancy is also **NOT a substitute** for the independent PostgreSQL GL-1201-vs-customer-cards gap. Remain in **NO CUTOVER / draft PR #198** until the AR gap and other-device queues, isolated backup restore, and numbering/reversal policy are verified.
