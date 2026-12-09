# Portable phone barcode scanner deployment

The program must not be permanently tied to a particular website, Vercel project,
domain, or tunnel address. A new approved frontend deployment can host the same
cashier and mobile scanner without a code edit.

## Scanner origin selection
1. Cashier operators may set an explicit HTTPS *origin* in the "ماسح الهاتف"
   dialog and press "فحص الرابط واعتماده". The verified origin is remembered
   locally in `lobnan_barcode_scanner_origin_v2`.
2. For a web cashier without an explicit preference, the origin of the page
   currently running the cashier is checked. A deployed alternate hostname
   therefore normally works without additional settings.
3. An optional build configuration `VITE_PUBLIC_SCANNER_ORIGIN` may supply a
   trusted origin for the Windows `file://` client or a kiosk installation.
4. The authenticated API's `/api/v1/barcode-bridge/owner/start` response
   suggests `scannerOrigins` from `SYNC_ALLOWED_ORIGINS`, plus a
   `scannerPreferredOrigin` from `SYNC_PUBLIC_SCANNER_ORIGIN` if explicitly
   configured, or the first approved HTTPS origin by default. The Windows
   client automatically tries the published approved sites in priority order,
   without asking users to type a URL. Every candidate is verified before
   QR pairing; an origin merely being allowlisted is not sufficient.
5. Every candidate must pass an anonymous CORS GET to
   `/barcode-remote.html?scanner-check=1`. The response must be HTTP 200
   text/html and contain the actual Vite scanner entrypoint and
   `remote-barcode-root`. The request contains **no** customer data,
   account session, barcode, or pairing secret. SPA `index.html` fallbacks
   are rejected. No QR is shown before verification.

The pairing token appears only in the `#fragment` of the eventual phone URL
and is removed from the phone's address bar after successful pairing.

## Deployment requirements for a new frontend URL
- Publish the Vite multi-entry build: both `dist/index.html` and
  `dist/barcode-remote.html` and their asset bundles.
- Allow GET `/barcode-remote.html` and serve it as `text/html`, rather than
  rewrite it to the SPA. The optional `/barcode-scanner` alias may point
  to the scanner HTML; it is not used for QR pairing.
- For cross-origin checks (Windows/Electron, alternate web domain), configure
  `Access-Control-Allow-Origin: *` **on the public scanner HTML only**, with
  `Cache-Control: no-store`. Do **not** add wildcard CORS for private API
  endpoints.
- HTTPS with a valid trusted certificate is needed for the phone camera.
- Add the approved origin to the server's `SYNC_ALLOWED_ORIGINS` via the
  existing `-FrontendOrigin` Windows startup scripts, then restart only the
  API at a safe time. Do not expose PostgreSQL or change the financial data.
- For a new separate synchronization server, configure the frontend build's
  `VITE_PUBLIC_SYNC_API_URL` to its approved HTTPS origin; this is a
  **separate** deployment setting from the scanner-page origin.
- Set GitHub Actions repository variable `SCANNER_PRODUCTION_ORIGIN` to
  the currently deployed approved HTTPS frontend origin (or enter an origin
  with workflow_dispatch). The deployment check uses this configuration
  rather than any hostname embedded in source code.

If the Windows client was already installed, a new scanner site can be verified
from its cashier UI without rebuilding that Windows binary, provided the
already configured API remains reachable and its CORS rules permit that site.
For automatic discovery from API-authorized origins, deploy the API update
which adds optional `scannerOrigins` and `scannerPreferredOrigin`. Until
then, the Windows release gets its deployment-time starter URL from
`SCANNER_PRODUCTION_ORIGIN` (the installer build variable). This is not a
runtime source-code constant.

## Failure handling
- `SCANNER_HOST_ACCOUNTING_APP`: site returns the normal accounting
  `index.html` instead of the scanner; publish the missing static page.
- `SCANNER_HOST_FETCH_UNAVAILABLE`: check HTTPS, connectivity and CORS
  header on the public scanner HTML. Do not publish a QR without verification.
- Multiple API-approved sites: the approved primary site is tried first,
  followed by other explicitly allowlisted sites if the primary scanner page
  is not serving correctly. Configure `SYNC_PUBLIC_SCANNER_ORIGIN` on the API
  to select a different primary domain. The cashier always displays the
  verified QR destination and permits an operator override.
- A verified page can still have an offline backend; phone join and a
  real barcode scan require a separately operating, authorized API relay.

This scanner-host validation is not a cryptographic attestation of the remote
frontend code. Operators must use approved deployments they control; do not
enter arbitrary unknown websites.
