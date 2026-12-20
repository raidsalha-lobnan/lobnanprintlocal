# Correction of historical stale subcustomer assignment

The old posted-invoice revision could omit the cleared subcustomer fields in
JSON and then inherit those fields from the original invoice even though the
party balances were calculated using the cleared proposal.

The server now saves the same ownership snapshot it uses to calculate deltas.
A stale historical ownership record blocks subsequent revisions until reviewed
to prevent moving its original balance a second time.

## Server operator procedure (PostgreSQL, lobnan_main)

1. Back up PostgreSQL, update the server to the approved revision, let all
   devices finish syncing, and pause new cashier edits.
2. From the updated repository root with Node and local-server dependencies
   installed, set PGPASSWORD locally (do not print/share it). Run this
   read-only preview:

   `node local-server/invoice-subcustomer-repair-cli.mjs`

3. Review the result. VERIFIED means the latest revision receipt and sync
   event agree, the original invoice version and exact party balance deltas
   are proved, and no linked voucher/return/settlement/order requires review.
   REVIEW means no write is permitted by this tool. Do not force a correction
   or add a compensating journal on the basis of a name match.
4. If all devices are synced and the backup is verified, set
   SUBCUSTOMER_REPAIR_ALL_DEVICES_SYNCED=YES and
   SUBCUSTOMER_REPAIR_APPROVAL=VERIFIED-ONLY in the local shell, then run:

   `node local-server/invoice-subcustomer-repair-cli.mjs --apply`

The apply rechecks evidence under the same PostgreSQL workspace transaction.
It writes only invoice identity metadata/status audit via a versioned sync
event. Any unexpected secondary change rolls back. Running it again cannot
write the corrected invoice a second time. No new journal, payment, inventory
movement or party balance update is created. Old name-only records or
ambiguous/repeated transfers without sufficient documentary evidence require
manual accounting review; they are never inferred from a customer name.
Unsetting PGPASSWORD and the two approval flags after use is recommended.
