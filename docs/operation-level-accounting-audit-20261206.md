# Operation-by-operation accounting audit — agreed rule

Date: 2026-12-06. Workspace: lobnan_main.
The owner confirmed that the objective is to verify **every posted operation**, not to
make every stored account balance positive or require all historic openings first.

## Acceptance conditions

For each sales invoice, receipt, purchase, payment, expense, credit note,
return, clearance and correction, prove:
1. Source record is live, valid and finalized (do not post quotations).
2. Each required journal is present exactly once, signed and balanced.
3. Individual cash/bank ledger legs match the native-currency movement,
   accounting-base amount, treasury account, exchange rate and transaction type.
4. Receivable/payable/employee subledger effect uses the correct party and sign.
5. Discounts/tax/FX/COGS are supported by the source calculation and
   not double-posted.
6. Independent vouchers and embedded payment evidence follow their separate
   accounting identities (no duplicated receipt/payment journal).
7. Linked returns and corrections preserve history, reverse only the approved
   effect and do not overwrite historic cost.
8. No item is classified as an accounting discrepancy solely for being negative
   or for missing/unfinalized old opening balances.

Every confirmed exception must include stable document ID, expected and actual
ledger effect, its source evidence and recommended resolution; never auto-post
balancing journals.

## Confirmed first code-audit weakness

In financial-chain-audit.mjs, VOUCHER_TREASURY_CARDINALITY previously skipped
a voucher with relatedDocId, even when it was an independent supplier payment
with postingVersion=2 and relatedDocType=purchase_settlement. Consequently a
linked supplier payment with no own bank withdrawal could evade this check.
This was an **auditor coverage gap**, not proof of an incorrect production
payment.

The revised auditor now explicitly requires a standalone supplier settlement
to have its own referenced treasury movement. For independent customer
receipts and server-posted supplier payments with one matched journal and
treasury movement, it also checks native amount, base cash-book amount,
currency, FX rate, withdrawal/deposit direction, target treasury and the
cash/bank journal leg. Where party attribution is recorded on the subledger
line, a wrong party is separately flagged.

Regression fixtures include: legitimate standalone supplier and customer
receipt with discount, missing/duplicated or altered bank movements, altered
cash-book amount, mismatched party assignment, and a legitimate internal
purchase payment which MUST NOT receive an extra journal or movement.

## Still to prove on production records (read-only)

- All posted invoices: journal identities, sale split, VAT, discounts,
  later settlements, corrections and intended customer/employee/supplier.
- Independent receipts, all payments, expenses and original-vs-subsequent
  treasury deposits/withdrawals; per-transaction duplicate protection.
- Purchases, returns, credit notes, debt clearings and revised invoices.
- Payroll, advances, employee receivables and stock cost/quantity movements.
- Report only unexplained operation-level defects; separate opening-balance
  setup/incomplete historic stock as independent informational work.
- Live pending offline commands/synchronization need per-device evidence;
  do not assume health check implies full synchronization.

No accounting balances, invoices, historical entries, offline queues or
production data are changed by this audit-only hardening.
