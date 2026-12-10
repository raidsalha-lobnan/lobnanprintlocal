# Lobnan Accounting + Barcode Scanner – Android APK

Version **1.0.3** adds **two modes in one Android APK**: `المحاسبة الكاملة` opens the same authenticated React accounting UI as Windows, and `ماسح الهاتف` retains the independent barcode-only scanner. The POS page already includes a camera scanner for adding items to the current invoice. This app still does not embed a second accounting database or Windows Electron's local native services.

## Why it exists

A website cannot download and install an app by itself. Browser PWA install
prompts are unavailable in some QR-reader webviews and iOS browsers. Android
users who specifically want to **download a file** can install an APK instead.

The phone's operating system still asks the user to confirm installation.

## Functional scope

- Loads the official scanner HTTPS origin on first launch, with a
  **change URL** action to verify and approve other HTTPS scanner deployments.
- Requests only Android CAMERA and INTERNET permissions.
- Grants WebRTC camera only to the currently approved scanner origin.
- Rejects arbitrary external navigation inside the app.
- App's storage is **separate from Chrome**. To keep pairing and offline
  reads in the Android app, pair inside the installed Android app once.
- Share a valid QR pairing link to "ماسح لبنان", or copy the QR link and
  use the app's **لصق QR** action. Only the clean scanner URL is persisted.
- The React scanner continues to own offline queue, QR pairing, and camera
  decoding. There are no accounting or login tokens in the APK.
- Offline operation must be tested on the actual phone after a first online
  open. The app does not bundle a second independent copy of the whole
  accounting system.

## Secure build

Run `gradle :app:assembleDebug` in `android-scanner/` for CI/test only.
The workflow publishes a **clearly labeled prerelease test APK** when it runs on
`main`, without treating the test package as an approved production release.
Its download URL is:

`https://github.com/raidsalha-lobnan/lobnanprintlocal/releases/download/scanner-android-test-v1.0.3/LobnanScanner-Android-TEST-1.0.3.apk`

The scanner web page checks that this test asset actually exists before
showing an Android direct-download button. Do not use the test app for real
sales or financial operations.
Debug APKs must never be treated as production releases: the debug signing
key changes between runners, preventing safe in-place app updates.

For official release distribution, create **one** release signing key, store
it in a private, encrypted backup, and configure the following GitHub Actions
repository secrets:

- `LOBNAN_ANDROID_KEYSTORE_BASE64`: base64 of the release JKS file
- `LOBNAN_ANDROID_STORE_PASSWORD`
- `LOBNAN_ANDROID_KEY_ALIAS`
- `LOBNAN_ANDROID_KEY_PASSWORD`

Never upload any signing passwords or keystore files to public GitHub files
or paste them into chat.

Example (on a trusted PC with Android JDK tools):

```bash
keytool -genkeypair -v -keystore lobnan-scanner-release.jks \
  -alias lobnan_scanner -keyalg RSA -keysize 3072 -validity 15000
```

Keep the generated keystore offline and back it up encrypted. A key loss
prevents normal signed updates; changing the app signing identity makes
Android reject in-place installation over a previous version.

Once the four secrets exist, run GitHub Actions
**Android phone scanner APK → Run workflow** on `main` to create:

`https://github.com/raidsalha-lobnan/lobnanprintlocal/releases/download/scanner-android-v1.0.2/Lobnan-Barcode-Scanner-1.0.2.apk`

**Do not link this URL to users until the signed release asset actually
exists and its signing/sha256 checks have passed.** No signed release is
created from PRs. Any later version must increment `versionCode`, keep
the same release key, and use a new release tag/filename.

## Install limitations

Android may require enabling **Install unknown apps** for the browser used
to download the APK; the user must confirm installation. This does not
circumvent Android security.

iPhone does not accept Android APKs. iOS would need App Store/TestFlight
or another Apple-approved distribution channel.

## Privacy

The app uses `allowBackup=false` and excludes app data from system/cloud
backup because the local encrypted/account-scoped scanner token and pending
barcode readings must remain on the handset. It never exposes PostgreSQL
directly to the network.

## Android 15 status-bar safety

Version **1.0.1** reserves native safe-area insets for the notification/status bar,
landscape cutouts, navigation bar and on-screen keyboard. The scanner toolbar
and WebView are placed *inside* the unobscured area on Android 11+; Android
7-10 use the platform's default decor fitting. This is compiled and checked
by the Android APK GitHub Actions job, but should also be visually checked
on a real Android 15 handset and a notched device.

**Test app signing:** CI debug APKs are signed with ephemeral debug keys.
Android may refuse to install v1.0.1 over v1.0.0; if that happens, first
review or export any unsent scan readings, then uninstall the older test
application and reinstall, and re-pair via QR. This test build is not an
in-place update guarantee. The production version still requires a permanent
private signing key.

## تحديث APK مباشرة من داخل التطبيق (ابتداءً من 1.0.2)

تطبيق Android يفحص الإصدارات الرسمية الموقّعة عند فتحه، ومرّة أخرى
بعد مرور أربع ساعات من التشغيل، مع زر **فحص التحديث** في الشاشة نفسها.
عند توفر إصدار أحدث يظهر زر **تحديث الآن**. الضغط عليه يبدأ تنزيل
ملف APK داخل مساحة التطبيق الآمنة، ويتحقق من:

1. أن الإصدار منشور على مستودع GitHub الرسمي فقط تحت وسم
   `scanner-android-vMAJOR.MINOR.PATCH` وليس إصدار Windows أو TEST.
2. أن الملف وقيمة SHA-256 المنشورة متطابقان.
3. أن اسم حزمة APK هو نفسه تطبيق الماسح المثبت، وأن versionCode أعلى.
4. أن توقيع APK يطابق توقيع التطبيق المثبت.

بعدها يفتح مثبت Android ليؤكد المستخدم التحديث. هذه عملية تثبيت
بموافقة Android، **وليست تحديثًا صامتًا دون إذن**.

**شرط أساسي:** يجب إعداد مفتاح توقيع إصدار ثابت والاحتفاظ به، وتزويد
GitHub Actions بأسرار `LOBNAN_ANDROID_KEYSTORE_BASE64`,
`LOBNAN_ANDROID_STORE_PASSWORD`, `LOBNAN_ANDROID_KEY_ALIAS`,
`LOBNAN_ANDROID_KEY_PASSWORD` عبر إعدادات Secrets. لا ترسل هذه
الأسرار في المحادثة أو في مستودع GitHub العام. بعد الإعداد، شغّل
workflow `Android phone scanner APK` يدويًا لإنشاء أول إصدار رسمي
موقّع. الإصدارات الرسمية اللاحقة تستخدم المفتاح **نفسه** مع زيادة
`versionCode` و`versionName`.

**الترحيل لمرة واحدة:** إصدارات TEST 1.0.0 و1.0.1 و1.0.2 تستخدم
مفاتيح اختبار متغيرة، وقد لا يمكن ترقيتها مباشرة إلى الإصدار الرسمي؛
وهذا سبب عدم ظهور زر تحديث رسمي فيها. راجع أي قراءات معلقة قبل
إزالة إصدار TEST، ثم اقترن من جديد في أول إصدار رسمي فقط. من تلك
اللحظة تعمل ترقيات الإصدار الرسمي مباشرة من داخل التطبيق طالما
استُخدم المفتاح نفسه.

هذا المسار معد للتوزيع المباشر خارج Google Play. إذا تغيرت سياسة
التوزيع إلى Google Play، يجب استبدال آلية APK الداخلية بآلية تحديث
Play المعتمدة ومراجعة قيود `REQUEST_INSTALL_PACKAGES`.
