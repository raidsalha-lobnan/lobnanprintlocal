# Unified payment beneficiary selection

The payment voucher modal keeps the **same screen and fields** when the beneficiary type is changed between **supplier, customer, employee and expense**.

## Directory and selection contract
- The supplier list shows every locally synchronized supplier or dual-role party, ordered by the permanent business code. It includes the protected general cash supplier as a **disabled, explained option**, because a standalone debt-settlement voucher is not an authorized cash-supplier operation.
- The customer list shows registered main customers (including a disabled explanatory cash-customer row); the employee list shows recorded employees and prevents choosing terminated staff; the expense list shows only posted, unreversed bills with a balance due.
- The list always opens unfiltered on demand, can search by name or code, and never creates a missing party directly from a payment voucher. The data source is the existing accounting context, not a fabricated local catalog.
- Switching the beneficiary type resets the selected record, amount, linked purchase, currency, exchange rate, discount, method, treasury, notes and errors. Editing the input text clears a previously selected record, to avoid silently paying the wrong ID.

## Financial posting contract
- Supplier: unchanged PostgreSQL-confirmed atomic supplier payment, including discount and linked foreign-currency purchase.
- Customer: unchanged PostgreSQL-confirmed atomic customer payment in ILS, no settlement discount.
- Employee: existing recoverable advance posting, not an invented PAY voucher or salary; salaries stay within payroll sheets.
- Expense: existing expense settlement against the outstanding amount and historical accounting rate, not an additional standalone PAY voucher.
- Cash must use the official main cashbox; bank transfer must select an active non-cash account in the correct currency. Cheques remain supplier-only as in the previous workflow.
- Print/PDF is available only where an actual official payment voucher is returned. A failed or ambiguous financial operation is never represented as saved.

## Test coverage
- `tests/payment-voucher-recipient-picker.test.ts`: supplier default visibility, real suppliers and children, customer/employee/expense options, disabled records and shared modal accounting routes.
- `tests/commercial-cash-party-numbering.test.ts`: reserved identifiers and full dropdown source.
- Existing Telegram voucher and accounting test suites verify reuse and posting contracts.
- This change does not migrate or manufacture missing supplier records. Unsynchronized records must be investigated per device and pending outbox before correction.
