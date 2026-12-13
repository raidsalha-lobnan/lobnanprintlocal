# Safe sync Gzip – isolated staging checklist

This feature changes HTTP wire bytes only. It does **not** modify command IDs,
the offline IndexedDB/SQLite queue, PostgreSQL schema, receipt content, invoice
posting, ledger versions or financial constraints. It is **disabled by default**.

## Opt in / roll back

* On an **isolated staging PostgreSQL API** only, configure
  `SYNC_GZIP_PUSH_ENABLED=1` in that server's environment and restart it.
* Production must keep the variable unset or `0` until a separately approved
  deployment, device verification and operator outbox review.
* `GET /api/v1/health` should advertise `features.gzipPushV1: true` only on
  the opt-in server. Clients without the capability send the exact old JSON.
* To roll back, set `SYNC_GZIP_PUSH_ENABLED=0` and restart staging server.
  A connected client that gets HTTP 415 retries the identical command as JSON;
  a reopened client no longer negotiates Gzip.

## Pre-release tests

1. Verify `npm.cmd run lint` and `npm.cmd test` on the development checkout.
2. Verify `node --test local-server/tests/sync-gzip-push.test.mjs local-server/tests/chunked-sync-ingest.test.mjs`.
3. On Windows/Electron, verify the native IPC allowlist passes
   `Content-Encoding: gzip` only for `POST /api/v1/push`, while other
   headers and endpoints remain restricted. The dedicated test is
   `tests/desktop-sync-gzip-header.test.ts`.
4. With a test server on loopback (no production database), run
   `node --import tsx --test tests/sync-http-gzip-integration.test.ts`.
   Compare **wire body bytes**, JSON body bytes and identical command values
   for text-heavy and base64-like records. Note that image-dominated traffic
   compresses far less than repeated textual fixtures.
5. Validate real browser CORS preflight for the explicit
   `Content-Encoding` request header and Windows packaged-app IPC against
   the **staging** server, never against production as a test.
6. Check a queued command with a deliberately lost ACK uses the same command
   ID on retry and cannot generate a second financial posting. Confirm with
   a test database only.
7. Verify old clients, old servers, tiny requests, 413 chunked fallback,
   corrupted gzip, decompressed size limits and interrupted uploads.
8. Read-only review of pending, rejected and conflicting operations on all
   in-scope devices. Never discard pending commands to make a test green.

## Evidence needed before production activation

- Actual request count and HTTP body bytes for **the same representative
  staging operations**, first with Gzip disabled then with it enabled.
- For each command, compare the exact command ID, payload SHA256, accounting
  receipt, authoritative invoice version, and number of financial postings.
- Record platform (Windows/browser), API build SHA, timestamps, success/error
  rate and retry count. Collect counts/bytes only; do not log customer data,
  credentials, invoice contents or token headers.
- Explicitly distinguish **upload** compression (this feature) from download,
  receipts, photos stored on disk or overall internet consumption. No claim
  of a fixed 94.83% production saving should be made.

Do not merge this draft PR or publish the Windows installer on the strength of
synthetic compression percentages alone.
