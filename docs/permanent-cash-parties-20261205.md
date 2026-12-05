# Permanent cash-party identities for the commercial product

## Invariants
- Every newly initialized PostgreSQL workspace receives exactly one built-in cash customer `CUST-0001` and one built-in cash supplier `SUPP-0001`, through the trusted server before API login.
- A default is identified internally by its stable party record ID; existing cash customers with historical IDs are preserved. Neither names nor visible serial numbers are foreign keys.
- Both records have zero opening balance and zero direct balance. Ordinary users, legacy clients and Telegram cannot create, edit, delete, or duplicate the built-ins. Ordinary customers/suppliers begin at serial `0002`.
- A cash supplier is a main supplier for separately identified child suppliers; fully settled purchase documents are allowed, but standalone payable payment vouchers and credit settlement are not.
- The central PostgreSQL workspace and append-only financial documents remain authoritative. New device caches pull the server defaults through the ordinary sync event stream.
- The payment-voucher picker excludes the general cash supplier by design and shows all eligible saved suppliers on opening.

## Existing installations
- The deployed `lobnan_main` database currently has a legacy `SUPP-0001` vendor and permanent cash supplier `SUPP-0002`.
- Do not transfer journal entries, payments, invoice ownership, or party IDs. The explicit migration swaps *only* the two human-visible party codes and versions, in one locked transaction and one ordered, versioned sync event.
- Dry run: `scripts/migrate-permanent-cash-party-codes.ps1`. Apply: add `-Apply` only after a verified backup and compatibility tests. The wrapper backs up PostgreSQL with the existing approved database backup script.
- Migration aborts if either identity, original code, party state, conflicting document-code reference, or backup precondition is invalid. It is idempotent after successful application.
- Before migrating a live installation, verify local pending outboxes and the latest `main`, then deploy the new server guard. Do not drop pending local operations to make a migration pass.
- Verify cash customer ID, supplier IDs, balances, official invoices, purchase vouchers, and sync event replay after migration; do not infer Windows installation from a green web build.

## Validation
- `npm run lint`, `npm test` and `npm --prefix local-server test` (the auth integration test requires an isolated database).
- `scripts/test-isolated-cash-parties.ps1`: temporary PostgreSQL database, fresh provisioning, legacy dry-run, backed-up migration, repeat idempotency and actual authenticated API integration. Never run this test against production.
