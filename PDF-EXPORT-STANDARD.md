# المرجع الموحد لحفظ PDF — برنامج الأيهم المحاسبي

حالة التنفيذ: نسخة تجريبية. الأصل المرجعي e559015. لا نشر قبل قياس الأداء على كشف فعلي.
النطاق: جميع الكشوفات والتقارير والفواتير والسندات وعروض السعر والمرتجعات والمقاصة والضريبية، على Windows والويب وتلغرام.

- المصدر المالي هو البيانات المعتمدة والفلاتر الحالية فقط؛ لا تعديلات على القيود أو الفواتير أثناء التصدير.
- مصدر التنسيق هو القالب المعتمد، مع مقاسات الورق واللغة والخطوط الأصلية. تبقى النصوص قابلة للبحث والتكبير؛ الفاتورة الضريبية اليدوية الملتزم بقالبها استثناء رسومي مقصود.
- حفظ مباشر بدون نافذة طباعة أو معاينة إضافية أو اختيار اسم. Windows يحفظ في Downloads ولا يستبدل ملفا سابقا؛ الويب يخضع لإعدادات تنزيل المتصفح؛ تلغرام يرسل الوثيقة بنفس قاعدة الاسم.
- اسم الكشف: كشف حساب تفصيلي مصور / تفصيلي / إجمالي - الاسم - من DD-MM-YYYY إلى DD-MM-YYYY.pdf. اسم التقرير: نوع التقرير - الاسم إن وجد - الفترة. اسم الفاتورة والسند: النوع - الرقم - الطرف إن وجد - التاريخ.
- الصور الأصلية تبقى محفوظة. تحسين صور الكشف فقط وفق أبعاد العرض، دون إعادة تحميل أو ضغط متكرر. يمنع إخفاء صورة مطلوبة بصمت. الترويسة والختم مقروءان.
- منع ظلال الواجهة في الطباعة. لا صفحات ختم منفصلة إذا أمكن إدراجها دون تجاوز المقاسات أو فقدان بيانات.
- محرك مشترك وسياسة موحدة؛ Windows يحتفظ بالتصدير المحلي حتى دون إنترنت، والويب وتلغرام يستخدمان مسار الخادم. لا يقتضي التوحيد إرسال كل مستند محلي إلى الإنترنت.
- معيار القبول: مقارنة كشف 4TDK من 01-11-2026 إلى 30-11-2026 بالصور وبدونها، على النسخة الحالية والتجريبية. قياس زمن النقر إلى اكتمال الحفظ، حجم الملف، الصفحات، تطابق المبالغ وعدد البنود والصور، وضوح الطباعة. أهداف تقريبية: 2–5 ثوان للملف الطويل بلا صور و5–10 ثوان مع صور محلية؛ 300–600 KB بلا صور و2–4 MB بالصور. لا ضمان قبل القياس.
- لا نشر إن تدهور زمن التصدير أو الحجم دون مبرر جودة مقبول. نقطة الرجوع e559015؛ لا استعادة لقاعدة البيانات.

## 2026-12-03 ? Original Chromium renderer restored
The approved default is direct original print output without an export-time gallery compression pass. Keep flat colors, no decorative shadows, optional PDF tagging disabled, shared naming, automatic save and original photo quality. Do not promise a size or timing improvement without measuring actual statements. This supersedes the earlier proposed automatic photo compression.

## Pending native Chromium parity update ? 2026-12-03
Windows desktop and the Windows private API use Electron 44.0.0 / Chromium 152 and native webContents.printToPDF. Provision the pinned runtime with scripts/prepare-pdf-chromium-windows.ps1 before restart. A configured native runtime must not silently fall back to a different browser; the unconfigured development/CDP path remains available for existing non-Windows tests. Preserve direct downloads, file naming, flat colors, no decorative card shadows, original images, and separate RTL item-name/note runs. No changes to accounting records. Release is pending explicit approval and actual report timing/size verification.

Tax invoice PDF also uses the shared Chromium print surface, with its existing two committed A5 raster copies and unchanged label mask in a single landscape A4 page. It no longer uses a separate jsPDF generator.
\n## Local-first browser PDF pilot\nReal server telemetry: 8,476,575 byte request received in 67.070s; decode 0.147s; Chromium render 3.175s. Local browser mode is an explicit per-device pairing to the loopback-only PDF helper on 127.0.0.1:4578, using a separate random device key and exact allowed HTTPS origins. No PostgreSQL access, no central login token, no silent internet fallback. Native Windows remains local; Telegram remains server-side. Use scripts/start-local-pdf-bridge-windows.ps1 after provisioning the pinned runtime, then enter the pairing code from the local file in general settings. Browser local-network permission may be required. Without pairing the existing web export still uses the central server; use Windows or install the helper on each device. No automatic startup installed in this pilot.\n
## Integrated export pilot (not yet published)
No separate helper or pairing is required in the integrated web path. Windows uses native offline Chromium. Web direct save sends a losslessly deduplicated snapshot through the existing authenticated server, if the server advertises support. Browser built-in print is not used for PDF save. A standalone browser cannot call Electron printToPDF without a local native component. Do not claim automatic offline browser save. No changes to report data, layout, image resolution or permissions.
