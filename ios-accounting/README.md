# Lobnan Print Mobile — Unified Accounting + Camera Scanner

## Architecture (one database / one business logic)

Android, iPhone/iPad and Windows **share the same React accounting frontend and the
authenticated PostgreSQL sync service**. The native mobile shells do not
recalculate balances, post invoices, maintain a second server, or access
PostgreSQL directly. Accounting endpoints keep the existing login, roles,
transaction guards and server-side validations.

- Accounting: https://lobnanprintlocal.vercel.app/
- Camera barcode in the **same mobile invoice**: existing
  `src/components/PosView.tsx`, `PosInlineBarcodeScanner.tsx`, and
  `BarcodeScannerModal.tsx`.
- Standalone phone-to-other-cashier scanner: `/barcode-remote.html`,
  with existing trusted pairing and offline scan queue.
- Secure shared API: configured by `VITE_PUBLIC_SYNC_API_URL`, HTTPS only.
- APK native mode controls are in `android-scanner/.../ScannerActivity.java`.
- iOS SwiftUI + WKWebView shell: `ios-accounting/`.

**No second financial database is created on either handset.**

## Android

The existing Android scanner app is upgraded to an accounting + scanner
shell with visible **المحاسبة الكاملة** and **ماسح الهاتف** modes. The
scanner is still available, and its saved pairing lives in this app's
WebView storage. An existing debug APK is not guaranteed to accept a new
debug APK signed by a different ephemeral key; never uninstall until all
pending offline scans have been confirmed.

Source build/test:
`cd android-scanner && gradle :app:assembleDebug :app:testDebugUnitTest`.
The Android workflow publishes an isolated TEST APK, not an approved
production release.

In the accounting tab, users log in with the same server-authorized
credentials as Windows. The POS already has a camera scanner for adding
barcode items directly to **the mobile invoice**. File upload is handled by
Android's user-selectable document picker.

Permanent Android installation and in-app updates require the same private
signing key for every official APK. Owner-controlled Windows preparation:
`powershell -ExecutionPolicy Bypass -File scripts/prepare-android-release-signing.ps1`.
The script does not publish or expose key material; it saves a private key
to the owner's Documents folder, verifies it interactively and uploads
encrypted secrets through the authenticated GitHub CLI. **Back up the
keystore in two separate encrypted locations before releasing a public APK.**
An Android system install prompt still requires user consent.

## iPhone / iPad

The **accounting PWA is already usable immediately** via Safari on the
HTTPS site. Choose Share → Add to Home Screen; open the full accounting
system and use the POS camera scanner. This does *not* require an APK, and
uses the same financial server. Browser/installed PWA storage may be
isolated from another app; verify existing offline drafts before changing
install methods.

The native iOS SwiftUI/Xcode project lives under `ios-accounting/`.
It embeds only the trusted HTTPS application, has the same accounting and
standalone scanner buttons, and uses WKWebView's persistent website data
store. App data is not copied from Safari or Android. QR pairing links can
be pasted by explicit user action, and a changed host must pass the live
standalone scanner verification. There is no JavaScript bridge that
circumvents the accounting login. Camera access is restricted to the
approved HTTPS origin, subject to iOS permission.

Generate and verify without a signing team on macOS:
```sh
brew install xcodegen
cd ios-accounting
xcodegen generate
xcodebuild -project LobnanAccountingMobile.xcodeproj -scheme LobnanAccountingMobile \
  -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

**TestFlight/App Store installation requires** an Apple Developer account,
a configured Bundle ID, App Store Connect app, an Apple signing team,
provisioning profile and Apple review. Simulator CI only checks compilation;
it does not create a signed, installable IPA.

## Functional parity acceptance gates (do not assume all are finished)

| Module | Shared accounting web client | Native mobile validation |
| --- | --- | --- |
| Login / user roles / branches | Existing secure web flow | Must verify on real phones |
| Customer/supplier balances and journals | Same server and code | Must verify |
| Cashier / invoices / receipts / purchases | Same React app | Must verify each posting |
| Inventory / barcode add-to-invoice | Existing POS camera scanner | Must verify phone cameras |
| Phone-to-Windows barcode relay | Existing trusted scanner | Verify pairing/reconnect |
| Reports / PDFs | Web renderer is shared | Native print/save/share differs |
| Hardware receipt printers / cash drawers | Windows-specific | Not yet ported |
| Desktop SQLite / native Drive backup | Electron-specific | **Not present on mobile** |
| Offline accounting / financial posting | Browser cache/drafts exist | **No promise of safe offline posting** |
| Android in-place APK update | Verified updater code | Needs stable signing key |
| iOS native release | SwiftUI source + CI | Needs Apple signing/distribution |

The app is **not** considered financially production-ready on phones until
this matrix is tested end-to-end against a staging database. The real
production database, customer balances and invoices must never be used
for exploratory testing. Test once on Android and once on iPhone, both
online and after reconnecting, ensuring no duplicate sales or vouchers.

## Privacy and origin controls

Only verified HTTPS origins should load inside native WebViews. External
sites open outside. An authenticated role is required for accounting
functions; the barcode-only pairing capability is limited to the separate
scanner route. Do not put database credentials or signing secrets in the
APK, iOS project, PWA or Git repo.
