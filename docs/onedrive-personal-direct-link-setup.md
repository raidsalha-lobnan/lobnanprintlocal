# OneDrive Personal — direct Excel link import for Al-Ayham

## What works without any Microsoft registration

If a personal OneDrive share link provides anonymous XLSX content, the app downloads the workbook **in memory** over HTTPS, checks its size and ZIP signature, then imports only the worksheet row numbers selected by the operator. Nothing is written to the source and it is not saved into Downloads.

For owner Excel Online links such as \`onedrive.live.com/personal/.../doc2.aspx?...redeem=...\`, the app normalizes the embedded \`1drv.ms/x/c/...\` link. Both links receive the *same* import-file identifier so old row receipts remain valid.

**Anonymous share access is not guaranteed**: a link that opens the editor in a signed-in browser does not necessarily allow server-side anonymous binary downloads.

## Register the publisher app ONCE (not for each operator)

This is a **publisher/admin** task, NOT something the person importing Excel should do:

1. In Microsoft Entra > App registrations create a public client app ("Al-Ayham OneDrive Reader"). Supported account type: **Personal Microsoft accounts only**, or all Microsoft accounts if that's essential.
2. Configure the **mobile/desktop public client** using Microsoft's supported **device code flow** (enable *Allow public client flows*).
3. Under Microsoft Graph delegated permissions add **Files.Read**; the device code request also asks for \`offline_access\`.
4. Copy the **Application (client) ID**, which is a public UUID and **not** a client secret. Do not create, bundle or distribute any client secret.
5. In the GitHub repository settings, under Actions **Variables**, create \`MICROSOFT_ONEDRIVE_PUBLIC_CLIENT_ID\` with the public UUID. The official Windows installer workflow reads it and embeds it in \`electron/onedrive-ms-public-client.cjs\` **only in the packaged installer**. Re-run the Windows installer workflow and verify a fresh release is published before directing users to update.
6. At first sign-in, the user presses the existing import button. The official \`microsoft.com/devicelogin\` page opens. Microsoft may reuse their browser session; the user grants read access there. The app NEVER asks for their Microsoft password.

**Without step 5, the app must not pretend that OAuth sign-in works without registration.** It can still import genuinely anonymous public links and use the manually configured public Client ID where authorized.

## User workflow

1. Open **Sales > Excel / OneDrive invoice drafts > Import from OneDrive link**.
2. Keep the original OneDrive Personal Excel share URL; enter **Excel's real 1-based worksheet row numbers** (e.g., \`17750-17817\`).
3. Press **Fetch and match drafts now**.
4. Anonymous direct read is attempted first. If Microsoft requires authentication, sign in on Microsoft's own page.
5. After consent, press **Import selected rows from the same OneDrive link**. There is **no second file search or picker**.
6. Imported rows stay drafts until reviewed and approved. A row with the same share source + RowID / physical row will not be created twice. Modified rows are flagged for review instead of overwriting approved invoices.

## Data usage and limits

- OneDrive Personal **Excel workbook REST range APIs are not supported**. Direct authenticated reads use Microsoft Graph \`GET /shares/{encodedSharingUrl}/driveItem/content\` with **Files.Read** to fetch the XLSX **into memory**, never onto disk.
- Only selected rows are converted/imported; Microsoft Graph may transfer the full workbook in the initial read. To prevent unintended data usage, the link mode **does not poll every five minutes**.
- A strict **20 MiB** size cap applies. The app streams content with a hard byte cap, rejects HTML/login pages, disallows private-network URLs and third-party download redirects, and never forwards the bearer token to a OneDrive download redirect.
- Refresh grants are encrypted by Electron safeStorage under the bound Windows profile. Never store OAuth access/refresh tokens in React, localStorage, URLs or clipboard.
- For personal OneDrive shared-link Graph calls, signed-in users still need actual access to the source; a 403 is reported rather than trying to bypass access control.
- No database migration, source workbook write-back, or automatic posting of invoices is performed.
