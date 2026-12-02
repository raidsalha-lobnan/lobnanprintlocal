# PDF gallery optimization rollback
Baseline revision: e89916aab9a291bd77cc681fb20e9281873dc778

The default browser snapshot and trusted server PDF gallery policy is 320 px maximum edge and JPEG quality 0.72. Native Windows PDF uses the original direct print path without runtime gallery recompression. Small photos stay original; transparent photos retain alpha with PNG. Other images (including headers and stamps), physical print, and financial data are not changed. Browser export serializes the compact bitmap directly without replacing live DOM image sources. Server-only report markup can use the compact copy. Conversion caches are scoped to each export.

## Rollback without modifying any financial records
- Client (Web; Windows native already uses original quality): set the per-device localStorage key lobnan.pdf.gallery.original to 1; remove the key to re-enable. The build-time VITE_PDF_GALLERY_OPTIMIZE=0 also disables the feature.
- Trusted server/Telegram export: set LOBNAN_PDF_GALLERY_OPTIMIZE=0 in the server process environment, then restart using the approved service procedure. Remove it to re-enable.
- Permanent rollback on all builds: revert only the PDF optimization commit, rebuild and republish. Keep the preceding accounting and report formatting commits. Never reset or restore the database for this UI-only change.

The server print path explicitly disables optional PDF semantic tagging and document outlines to match native Chromium print output. Visible text and graphics remain searchable and unchanged; PDF accessibility structure is not included. Chrome remains isolated per server export. No persistent photo cache or browser pooling is introduced. End-to-end performance depends on original attachment retrieval, number of pages and network speed.
