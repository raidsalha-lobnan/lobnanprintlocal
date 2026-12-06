# Permanent evidence rules for read-only accounting audits

Date: 2026-12-06. Repository: raidsalha-lobnan/lobnanprintlocal.
Scope: prevent proven false positives in diagnostics without deleting or
editing historical records, suppressing actual defects or changing postings.

## 1. Unposted quotation is not posted revenue

The invoice data may contain a quotation such as QUO-0001 with
isAccountingPosted=false and an ordinary "unpaid" status. Do not compare its
total with the sales journal as if it were a finalized invoice.

- INVOICES_VS_REVENUE audits records with posting evidence or
  isAccountingPosted=true.
- UNPOSTED_NON_QUOTATION_INVOICES reports an unposted non-QUO invoice.
- QUOTATION_UNEXPECTED_LEDGER flags a QUO record with a sales journal.
- A posted invoice missing a journal remains a genuine mismatch.

This is a rule for all records, not an exception for one ID or amount.

## 2. Null values in sync_records are deletion tombstones

Rows with value IS NULL are historical deletion markers, not live inventory
movements or invoices. Document checks use live source rows; a live movement
pointing at a removed inventory item is still flagged.

In-memory operational and financial audits filter null/marked-deleted records
before checking active data. The recognized marker is _deleted=true.

Historical markers remain in the database; no deletion/backfill is performed.

## 3. Embedded immediate purchase payment is not a standalone voucher

A purchase-generated voucher is embedded evidence only when ALL hold:

- The source is an existing live purchase; voucher ID, party, method match.
- No independent journal or treasury movement uses the voucher ID.
- Exactly one matching purchase-sourced withdrawal exists in the correct
  treasury, with matching voucher number, amounts, currency and rate.
- Exactly one balanced purchase journal exists, with matched cash/bank credits.
- Source purchase's base paid total less subsequent vouchers equals all
  linked immediate purchase payments.
- No duplicate cash/bank member is accepted.

Only then does VOUCHER_POSTING_MISMATCH exempt the embedded voucher.
COUNT_VERIFIED_EMBEDDED_PURCHASE provides a non-error explanation count.
Standalone vouchers retain their independent journal and treasury checks.

## Repeatable verification

1. npm run lint; npm test.
2. Node local-server financial/operational audit unit tests.
3. On the authorized Windows development machine with PostgreSQL binaries:
   powershell.exe -NoProfile -File scripts/test-accounting-audits-isolated.ps1
   This uses a temporary loopback-only PostgreSQL cluster and synthetic data
   in its own postgres database, then stops its own test cluster.
4. Local Sync API Checks CI runs the fixture integration test against its
   isolated CI PostgreSQL database, with a connection-local TEMP table.
5. Authorized production audits must force default_transaction_read_only=on,
   use the checked READ ONLY SQL scripts and not pass production URLs into
   TEST_DATABASE_URL.

## Still needing separate review

Customer-card distribution, inventory item quantity differences, negative
inventory valuation, pending sync operations and Telegram live health were
not corrected here. Never post balancing entries solely to make audit
summaries display zero.
