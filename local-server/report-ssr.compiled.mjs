var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/utils/paginatePartyStatementPrint.ts
async function paginatePartyStatementPrint(root) {
  const doc = root.ownerDocument;
  const table = root.querySelector("table.report-table[data-statement-opening-balance]");
  if (!table) return 0;
  if (root.dataset.statementPaginated === "true")
    return root.querySelectorAll(".statement-printed-page").length;
  await Promise.race([doc.fonts.ready, new Promise((resolve) => setTimeout(resolve, 1e4))]);
  await Promise.all(Array.from(root.querySelectorAll("img")).map(async (img) => {
    if (!img.complete || !img.naturalWidth)
      await Promise.race([img.decode().catch(() => {
      }), new Promise((resolve) => setTimeout(resolve, 9e3))]);
  }));
  const originalParent = table.parentElement;
  const section = originalParent?.parentElement;
  if (!originalParent || !section) throw Error("STATEMENT_PRINT_STRUCTURE_INVALID");
  const rootChildren = Array.from(root.children);
  const idx = rootChildren.indexOf(section);
  if (idx < 0) throw Error("STATEMENT_PRINT_BODY_NOT_FOUND");
  const before = rootChildren.slice(0, idx).map((e) => e.cloneNode(true));
  const after = [
    ...Array.from(section.children).filter((e) => e !== originalParent),
    ...rootChildren.slice(idx + 1)
  ].map((e) => e.cloneNode(true));
  const titleRowSelector = "tr[data-statement-transaction]";
  const itemRowSelector = "table[data-statement-item-subtable] > tbody > tr[data-statement-item]";
  const normalBody = Array.from(table.tBodies).find((t) => !t.classList.contains("statement-final-summary"));
  const summaryBody = Array.from(table.tBodies).find((t) => t.classList.contains("statement-final-summary"));
  if (!normalBody || !table.tHead) throw Error("STATEMENT_PRINT_TABLE_INVALID");
  const openingRow = normalBody.querySelector("tr[data-statement-opening-row]");
  const transactionRows = Array.from(normalBody.children).filter((x) => x.tagName === "TR");
  const openingBalance = Number(table.dataset.statementOpeningBalance);
  if (!Number.isFinite(openingBalance)) throw Error("STATEMENT_PRINT_OPENING_INVALID");
  const groups = [];
  let current;
  for (const tr of transactionRows) {
    if (tr === openingRow) continue;
    if (tr.matches(titleRowSelector)) {
      const debit = Number(tr.dataset.statementDebit);
      const credit = Number(tr.dataset.statementCredit);
      const balance = Number(tr.dataset.statementBalance);
      if (![debit, credit, balance].every(Number.isFinite)) throw Error("STATEMENT_PRINT_AMOUNTS_INVALID");
      current = { rows: [tr], debit, credit, balance, itemCount: 0, detailRowIndex: -1 };
      groups.push(current);
    } else if (current) {
      current.rows.push(tr);
    } else {
      current = {
        rows: [tr],
        debit: 0,
        credit: 0,
        balance: openingBalance,
        itemCount: 0,
        detailRowIndex: -1
      };
      groups.push(current);
    }
  }
  for (const g of groups) {
    const type = g.rows[0]?.dataset.statementDocumentType;
    if (type !== "invoice" && type !== "purchase") continue;
    const index = g.rows.findIndex((row) => row.hasAttribute("data-statement-items-detail-row"));
    if (index < 0) continue;
    const n = g.rows[index].querySelectorAll(itemRowSelector).length;
    if (n > 0) {
      g.detailRowIndex = index;
      g.itemCount = n;
    }
  }
  const sourceClass = originalParent.className;
  root.replaceChildren();
  root.classList.add("statement-paged-print");
  const pages = [];
  const mm = 96 / 25.4;
  const hasRoom = (p2) => {
    const maxHeight = (297 - (pages.indexOf(p2) === 0 ? 0 : 8) - 16) * mm;
    return p2.body.getBoundingClientRect().height <= maxHeight + 0.5;
  };
  const newPage = () => {
    const page = doc.createElement("section");
    page.className = "statement-printed-page" + (pages.length === 0 ? " statement-first-page" : " statement-follow-page");
    page.setAttribute("dir", "rtl");
    const body = doc.createElement("div");
    body.className = "statement-printed-content";
    page.appendChild(body);
    const footer = doc.createElement("div");
    footer.className = "statement-page-footer";
    footer.setAttribute("dir", "rtl");
    page.appendChild(footer);
    root.appendChild(page);
    if (pages.length === 0) for (const e of before) body.appendChild(e.cloneNode(true));
    const wrap = doc.createElement("div");
    wrap.className = sourceClass;
    wrap.classList.add("statement-page-table-wrap");
    const copy = table.cloneNode(false);
    copy.appendChild(table.tHead.cloneNode(true));
    copy.appendChild(doc.createElement("tbody"));
    wrap.appendChild(copy);
    body.appendChild(wrap);
    const p2 = {
      page,
      body,
      table: copy,
      debit: 0,
      credit: 0,
      balance: pages.length === 0 ? openingBalance : pages.at(-1).balance,
      hasTransaction: false
    };
    pages.push(p2);
    return p2;
  };
  const plainBody = (group) => {
    const body = doc.createElement("tbody");
    body.className = "statement-page-transaction";
    for (const tr of group.rows) body.appendChild(tr.cloneNode(true));
    return body;
  };
  const invoicePart = (group, start, end) => {
    if (!(group.itemCount > 0 && start >= 0 && end > start && end <= group.itemCount))
      throw Error("STATEMENT_PRINT_INVALID_ITEM_SPAN");
    const body = doc.createElement("tbody");
    body.className = "statement-page-transaction statement-page-invoice-part";
    body.dataset.statementInvoicePart = start === 0 ? "first" : "continued";
    for (const [rowIndex, original] of group.rows.entries()) {
      if (start > 0 && rowIndex !== 0 && rowIndex !== group.detailRowIndex) continue;
      const row = original.cloneNode(true);
      if (start > 0 && rowIndex === 0) {
        row.removeAttribute("data-statement-transaction");
        row.removeAttribute("data-statement-debit");
        row.removeAttribute("data-statement-credit");
        row.removeAttribute("data-statement-balance");
        row.setAttribute("data-statement-continuation", "true");
        if (row.cells[0]) row.cells[0].textContent = "-";
        for (let k = 3; k <= 5; k++) if (row.cells[k]) row.cells[k].textContent = "-";
        const name = row.querySelector("[data-statement-main-title]");
        if (name && !name.textContent?.startsWith("\u062A\u0627\u0628\u0639 ")) name.textContent = "\u062A\u0627\u0628\u0639 " + (name.textContent || "\u0641\u0627\u062A\u0648\u0631\u0629");
      }
      if (rowIndex === group.detailRowIndex) {
        const inner = row.querySelector("table[data-statement-item-subtable]");
        if (!inner) throw Error("STATEMENT_PRINT_INVOICE_TABLE_MISSING");
        const items = Array.from(inner.querySelectorAll("tbody > tr[data-statement-item]"));
        if (items.length !== group.itemCount) throw Error("STATEMENT_PRINT_INVOICE_ITEMS_MISMATCH");
        for (let i = 0; i < items.length; i++) if (i < start || i >= end) items[i].remove();
        if (end < group.itemCount) {
          inner.querySelector("tfoot")?.remove();
          row.querySelector("[data-statement-invoice-financial]")?.remove();
          row.querySelector("[data-statement-invoice-photos]")?.remove();
        }
      }
      body.appendChild(row);
    }
    return body;
  };
  const book = (p2, g, first) => {
    p2.hasTransaction = true;
    if (first) {
      p2.debit += g.debit;
      p2.credit += g.credit;
      p2.balance = g.balance;
    }
  };
  const appendMeasured = (p2, body) => {
    p2.table.appendChild(body);
    const fits2 = hasRoom(p2);
    if (!fits2) body.remove();
    return fits2;
  };
  let p = newPage();
  if (openingRow) p.table.tBodies[0].appendChild(openingRow.cloneNode(true));
  for (const group of groups) {
    if (appendMeasured(p, plainBody(group))) {
      book(p, group, true);
      continue;
    }
    if (group.itemCount === 0) {
      if (!p.hasTransaction && pages.length === 1 && openingRow)
        throw Error("STATEMENT_PRINT_FIRST_TRANSACTION_TOO_TALL");
      if (!p.hasTransaction) throw Error("STATEMENT_PRINT_TRANSACTION_TOO_TALL");
      p = newPage();
      if (!appendMeasured(p, plainBody(group)))
        throw Error("STATEMENT_PRINT_TRANSACTION_TOO_TALL");
      book(p, group, true);
      continue;
    }
    let start = 0;
    let booked = false;
    while (start < group.itemCount) {
      if (start > 0) {
        const fullRemainder = invoicePart(group, start, group.itemCount);
        if (appendMeasured(p, fullRemainder)) {
          book(p, group, false);
          start = group.itemCount;
          break;
        }
      }
      let largest = 0;
      let low = start + 1;
      let high = group.itemCount - 1;
      while (low <= high) {
        const end = Math.floor((low + high) / 2);
        const candidate = invoicePart(group, start, end);
        if (appendMeasured(p, candidate)) {
          largest = end;
          candidate.remove();
          low = end + 1;
        } else {
          high = end - 1;
        }
      }
      if (largest > start) {
        const partial = invoicePart(group, start, largest);
        if (!appendMeasured(p, partial)) throw Error("STATEMENT_PRINT_FRAGMENT_UNSTABLE");
        book(p, group, !booked);
        booked = true;
        start = largest;
        p = newPage();
        continue;
      }
      if (p.hasTransaction || pages.length === 1) {
        p = newPage();
        if (start === 0 && appendMeasured(p, plainBody(group))) {
          book(p, group, true);
          start = group.itemCount;
          break;
        }
        if (start > 0) continue;
        continue;
      }
      throw Error("STATEMENT_PRINT_ONE_ITEM_TOO_TALL");
    }
  }
  const finalBlocks = [];
  if (summaryBody) {
    const last = doc.createElement("div");
    last.className = "statement-final-summary-wrap";
    const totalTable = table.cloneNode(false);
    totalTable.appendChild(summaryBody.cloneNode(true));
    last.appendChild(totalTable);
    finalBlocks.push(last);
  }
  finalBlocks.push(...after);
  for (const block of finalBlocks) {
    p.body.appendChild(block);
    if (!hasRoom(p)) {
      block.remove();
      p = newPage();
      p.body.appendChild(block);
      if (!hasRoom(p)) throw Error("STATEMENT_PRINT_FINAL_BLOCK_TOO_TALL");
    }
  }
  const fixed = (n) => Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page.hasTransaction && i > 0) page.balance = pages[i - 1].balance;
    const footer = page.page.querySelector(".statement-page-footer");
    const fields = [
      "\u0627\u0644\u0635\u0641\u062D\u0629 \u0631\u0642\u0645 " + (i + 1) + " \u0645\u0646 " + pages.length,
      "\u0625\u062C\u0645\u0627\u0644\u064A \u062F\u0627\u0626\u0646 \u0627\u0644\u0635\u0641\u062D\u0629: " + fixed(page.credit),
      "\u0625\u062C\u0645\u0627\u0644\u064A \u0645\u062F\u064A\u0646 \u0627\u0644\u0635\u0641\u062D\u0629: " + fixed(page.debit),
      "\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0641\u062D\u0629: " + fixed(page.balance)
    ];
    for (const field of fields) {
      const span = doc.createElement("span");
      span.textContent = field;
      footer.appendChild(span);
    }
  }
  const expectedTransactions = groups.filter((g) => g.rows[0].hasAttribute("data-statement-transaction")).length;
  if (root.querySelectorAll("tr[data-statement-transaction]").length !== expectedTransactions)
    throw Error("STATEMENT_PRINT_DUPLICATE_TRANSACTION");
  const expectedItems = groups.reduce((n, g) => n + g.itemCount, 0);
  if (root.querySelectorAll(itemRowSelector).length !== expectedItems)
    throw Error("STATEMENT_PRINT_MISSING_INVOICE_ITEM");
  if (groups.reduce((n, g) => n + Math.round(g.debit * 100), 0) !== pages.reduce((n, x) => n + Math.round(x.debit * 100), 0) || groups.reduce((n, g) => n + Math.round(g.credit * 100), 0) !== pages.reduce((n, x) => n + Math.round(x.credit * 100), 0))
    throw Error("STATEMENT_PRINT_DUPLICATE_LEDGER_AMOUNT");
  root.dataset.statementPaginated = "true";
  return pages.length;
}
var init_paginatePartyStatementPrint = __esm({
  "src/utils/paginatePartyStatementPrint.ts"() {
  }
});

// local-server/pdf-snapshot-dictionary.mjs
function packPdfSnapshot(snapshot) {
  const assets = [], indices = /* @__PURE__ */ new Map();
  function visit(n) {
    if (typeof n === "string") return n;
    const attrs = { ...n.attrs };
    if (n.tag === "img" && typeof attrs.src === "string" && IMAGE.test(attrs.src)) {
      let i = indices.get(attrs.src);
      if (i === void 0) {
        i = assets.length;
        indices.set(attrs.src, i);
        assets.push(attrs.src);
      }
      attrs.src = "";
      return { tag: n.tag, attrs, asset: i, children: n.children.map(visit) };
    }
    return { tag: n.tag, attrs, children: n.children.map(visit) };
  }
  return { encoding: "image-dictionary-v1", snapshot: { ...snapshot, tree: visit(snapshot.tree) }, assets };
}
var IMAGE;
var init_pdf_snapshot_dictionary = __esm({
  "local-server/pdf-snapshot-dictionary.mjs"() {
    IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$/i;
  }
});

// src/sync-next/requestDeadline.ts
var init_requestDeadline = __esm({
  "src/sync-next/requestDeadline.ts"() {
  }
});

// src/services/secureAuth.ts
function secureLoginEnabled() {
  return import.meta.env?.VITE_SYNC_LOGIN_MODE === "users";
}
function publicSyncApiUrl() {
  const configured = String(import.meta.env?.VITE_PUBLIC_SYNC_API_URL || "").trim();
  const url = (configured || FALLBACK_API).replace(/\/+$/, "");
  if (!/^https:\/\//.test(url)) throw new Error("SECURE_SYNC_API_MUST_USE_HTTPS");
  return url;
}
function getCurrentSessionToken() {
  try {
    const expiry = Number(sessionStorage.getItem(TOKEN_EXPIRY_KEY) || 0);
    if (Date.now() >= expiry) {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      return "";
    }
    return sessionStorage.getItem(AUTH_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}
function isZrokApi(url) {
  try {
    return new URL(url).hostname.endsWith(".shares.zrok.io");
  } catch {
    return false;
  }
}
function authHeaders(url, token = getCurrentSessionToken()) {
  return {
    ...token ? { Authorization: "Bearer " + token } : {},
    ...isZrokApi(url) ? { "skip_zrok_interstitial": "1" } : {}
  };
}
var AUTH_TOKEN_KEY, TOKEN_EXPIRY_KEY, FALLBACK_API, LOCAL_CREDENTIAL_MAX_AGE;
var init_secureAuth = __esm({
  "src/services/secureAuth.ts"() {
    init_requestDeadline();
    AUTH_TOKEN_KEY = "lobnan_postgres_user_session";
    TOKEN_EXPIRY_KEY = "lobnan_postgres_user_session_expires";
    FALLBACK_API = "https://lobnan-api.shares.zrok.io";
    LOCAL_CREDENTIAL_MAX_AGE = 30 * 24 * 60 * 60 * 1e3;
  }
});

// src/utils/browserPrintSurfacePdf.ts
var browserPrintSurfacePdf_exports = {};
__export(browserPrintSurfacePdf_exports, {
  buildBrowserPrintSnapshot: () => buildBrowserPrintSnapshot,
  encodePdfSnapshotTransport: () => encodePdfSnapshotTransport,
  renderBrowserPrintPdf: () => renderBrowserPrintPdf
});
function asData(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(Error("PRINT_IMAGE_READ_FAILED"));
    r.readAsDataURL(blob);
  });
}
async function inlineImage(img) {
  const url = img.currentSrc || img.src;
  if (imgData.test(url)) return url;
  if (!img.naturalWidth || !img.naturalHeight) throw Error("\u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0625\u062D\u062F\u0649 \u0635\u0648\u0631 \u0627\u0644\u0645\u0633\u062A\u0646\u062F.");
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15e3) });
    if (res.ok) {
      const blob = await res.blob();
      if (/^image\/(png|jpeg|gif|webp)$/i.test(blob.type) && blob.size <= 24e6) return await asData(blob);
    }
  } catch {
  }
  if (img.naturalWidth * img.naturalHeight > 4e7) throw Error("PRINT_IMAGE_TOO_LARGE");
  const canvas = img.ownerDocument.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("PRINT_IMAGE_CONTEXT");
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
async function buildBrowserPrintSnapshot(doc) {
  const css2 = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    if (sheet.disabled) continue;
    try {
      const rules = Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n");
      const media = sheet.media.mediaText;
      css2.push(media && media !== "all" ? "@media " + media + " {\n" + rules + "\n}" : rules);
    } catch {
      if (sheet.href && /^(chrome-extension|moz-extension|safari-web-extension):/i.test(sheet.href)) continue;
      throw Error("\u062A\u0639\u0630\u0651\u0631 \u0642\u0631\u0627\u0621\u0629 \u062A\u0646\u0633\u064A\u0642 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0623\u0635\u0644\u064A. \u062D\u062F\u0651\u062B \u0627\u0644\u0635\u0641\u062D\u0629 \u062B\u0645 \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629\u060C \u0623\u0648 \u0627\u0633\u062A\u062E\u062F\u0645 \u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u062A\u0642\u0631\u064A\u0631.");
    }
  }
  for (const sheet of doc.adoptedStyleSheets || []) css2.push(Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n"));
  const imageCache = /* @__PURE__ */ new Map();
  let nodes = 0;
  const visit = async (node) => {
    if (++nodes > 15e4) throw Error("PRINT_TREE_LIMIT");
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return null;
    const el = node;
    if (el.matches(omit)) return null;
    const raw = el.localName.toLowerCase();
    if (raw === "input" && ["password", "file", "hidden"].includes(el.type)) return null;
    const tag = raw === "canvas" ? "img" : safeTags.has(raw) ? raw : "span";
    const attrs = {};
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || /^(src|srcset|action|formaction|target|ping|integrity|nonce)$/i.test(attr.name)) continue;
      if (/^(href|xlink:href)$/i.test(attr.name) && !(raw === "use" && attr.value.startsWith("#"))) continue;
      attrs[attr.name] = attr.value;
    }
    if (raw === "img") {
      const img = el, key = img.currentSrc || img.src;
      if (!imageCache.has(key)) imageCache.set(key, inlineImage(img));
      attrs.src = await imageCache.get(key);
    } else if (raw === "canvas") {
      const canvas = el;
      attrs.src = canvas.toDataURL("image/png");
      attrs.width = String(canvas.width);
      attrs.height = String(canvas.height);
    } else if (raw === "input") {
      const input = el;
      attrs.value = input.value;
      if (input.checked) attrs.checked = "";
      else delete attrs.checked;
    } else if (raw === "option") {
      if (el.selected) attrs.selected = "";
      else delete attrs.selected;
    }
    const children = [];
    if (raw === "textarea") children.push(el.value);
    else for (const child of Array.from(el.childNodes)) {
      const result = await visit(child);
      if (result !== null) children.push(result);
    }
    return { tag, attrs, children };
  };
  const tree = await visit(doc.body);
  if (!tree || typeof tree === "string") throw Error("PRINT_SURFACE_MISSING");
  const htmlAttrs = { class: doc.documentElement.className, style: doc.documentElement.getAttribute("style") || "", dir: doc.documentElement.dir || "rtl", lang: doc.documentElement.lang || "ar" };
  return { tree, css: css2.join("\n"), htmlAttrs };
}
async function encodePdfSnapshotTransport(body) {
  if (typeof CompressionStream === "undefined") return body;
  try {
    const zipped = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    if (zipped.size * 1.34 + 100 >= new Blob([body]).size * 0.95) return body;
    const dataUrl = await asData(zipped);
    return JSON.stringify({ encoding: "gzip-base64-v1", data: dataUrl.slice(dataUrl.indexOf(",") + 1) });
  } catch {
    return body;
  }
}
async function renderBrowserPrintPdf(doc) {
  const token = getCurrentSessionToken();
  if (!token) throw Error("\u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0642\u0628\u0644 \u062D\u0641\u0638 PDF \u0645\u0646 \u0627\u0644\u0645\u062A\u0635\u0641\u062D.");
  if (!navigator.onLine) throw Error("\u0627\u0644\u062D\u0641\u0638 \u0627\u0644\u0645\u0628\u0627\u0634\u0631 \u0645\u0646 \u0627\u0644\u0645\u062A\u0635\u0641\u062D \u064A\u062D\u062A\u0627\u062C \u0627\u062A\u0635\u0627\u0644\u064B\u0627 \u0628\u062E\u0627\u062F\u0645 \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C.");
  const api = publicSyncApiUrl();
  const start = performance.now();
  const snapshot = await buildBrowserPrintSnapshot(doc);
  const body = JSON.stringify(snapshot);
  if (new Blob([body]).size > 64e6) throw Error("\u062D\u062C\u0645 \u0627\u0644\u0645\u0633\u062A\u0646\u062F \u064A\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u062D\u062F \u0627\u0644\u0645\u0633\u0645\u0648\u062D \u0644\u0644\u062D\u0641\u0638.");
  const originalBytes = new Blob([body]).size;
  const preparedAt = performance.now();
  let compressed = false, dictionary = false;
  try {
    const health = await fetch(api + "/api/v1/health", { cache: "no-store", signal: AbortSignal.timeout(4e3), headers: authHeaders(api, "") });
    if (health.ok) {
      const features = (await health.json())?.features;
      compressed = features?.pdfSnapshotGzipV1 === true;
      dictionary = features?.pdfSnapshotImageDictionaryV1 === true;
    }
  } catch {
  }
  const compact = dictionary ? JSON.stringify(packPdfSnapshot(snapshot)) : body;
  const representation = compact.length < body.length ? compact : body;
  const wire = compressed ? await encodePdfSnapshotTransport(representation) : representation;
  const sentAt = performance.now();
  let response;
  try {
    response = await fetch(api + "/api/v1/reports/print-surface-pdf", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(12e4),
      headers: { ...authHeaders(api, token), "Content-Type": "application/json", "Accept": "application/pdf" },
      body: wire
    });
  } catch (error) {
    console.warn("PDF_EXPORT_NETWORK_FAILURE", { prepareMs: Math.round(preparedAt - start), wireBytes: new Blob([wire]).size, requestMs: Math.round(performance.now() - sentAt) });
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw Error("\u0627\u0646\u062A\u0647\u062A \u0645\u0647\u0644\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u0627\u062F\u0645 PDF. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0623\u0648 \u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0646\u0633\u062E\u0629 Windows \u0644\u0644\u062D\u0641\u0638 \u0627\u0644\u0645\u062D\u0644\u064A.");
    throw error;
  }
  if (!response.ok) {
    if (response.status === 404) throw Error("\u062E\u062F\u0645\u0629 \u0627\u0644\u062D\u0641\u0638 \u0627\u0644\u0645\u0628\u0627\u0634\u0631 \u062A\u062D\u062A\u0627\u062C \u062A\u062D\u062F\u064A\u062B \u0627\u0644\u062E\u0627\u062F\u0645 \u0627\u0644\u0645\u062D\u0644\u064A.");
    if (response.status === 401 || response.status === 403) throw Error("\u062C\u0644\u0633\u0629 \u0627\u0644\u062F\u062E\u0648\u0644 \u0623\u0648 \u0635\u0644\u0627\u062D\u064A\u0629 \u0627\u0644\u062D\u0641\u0638 \u063A\u064A\u0631 \u0645\u062A\u0627\u062D\u0629.");
    if (response.status === 429) throw Error("\u0627\u0644\u062E\u0627\u062F\u0645 \u0645\u0646\u0634\u063A\u0644 \u0628\u0625\u0646\u0634\u0627\u0621 PDF \u0622\u062E\u0631. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629.");
    throw Error("\u062A\u0639\u0630\u0651\u0631 \u0625\u0646\u0634\u0627\u0621 PDF \u0645\u0646 \u0642\u0627\u0644\u0628 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 (" + response.status + ").");
  }
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    console.warn("PDF_EXPORT_DOWNLOAD_FAILURE", { requestMs: Math.round(performance.now() - sentAt) });
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw Error("\u0627\u0646\u062A\u0647\u062A \u0645\u0647\u0644\u0629 \u062A\u0646\u0632\u064A\u0644 \u0645\u0644\u0641 PDF \u0645\u0646 \u0627\u0644\u062E\u0627\u062F\u0645. \u064A\u0631\u062C\u0649 \u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629.");
    throw error;
  }
  if (bytes.length < 100 || bytes.length > 15e7 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw Error("PRINT_PDF_INVALID");
  console.info("PDF_EXPORT_TIMING", { prepareMs: Math.round(preparedAt - start), transportMs: Math.round(sentAt - preparedAt), requestMs: Math.round(performance.now() - sentAt), originalBytes, wireBytes: new Blob([wire]).size, pdfBytes: bytes.length });
  return bytes;
}
var omit, safeTags, imgData;
var init_browserPrintSurfacePdf = __esm({
  "src/utils/browserPrintSurfacePdf.ts"() {
    init_pdf_snapshot_dictionary();
    init_secureAuth();
    omit = '[data-lobnan-pdf-exclude],script,style,link,iframe,object,embed,meta,base,template,noscript,.print\\:hidden,.no-print,[data-no-print="true"],[data-pdf-action]';
    safeTags = new Set("body main section article header footer aside div span p h1 h2 h3 h4 h5 h6 table thead tbody tfoot tr th td colgroup col br hr b bdi strong i em small label ul ol li dl dt dd figure figcaption address pre code sup sub input textarea select option img svg g path rect circle ellipse line polyline polygon text tspan defs clippath lineargradient radialgradient stop use symbol title desc a form button".split(" "));
    imgData = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;
  }
});

// src/utils/reportPdfEngine.ts
function scopeOriginalPrint(root) {
  const doc = root.ownerDocument;
  const surface = root.closest(".reports-dashboard,.print-area,.print-modal-container") || root;
  const changes = [];
  const mark = (el, name) => {
    changes.push({ el, name, old: el.getAttribute(name) });
    el.setAttribute(name, "true");
  };
  mark(surface, "data-lobnan-pdf-surface");
  for (let el = surface; el && el !== doc.body; el = el.parentElement) {
    const parent = el.parentElement;
    if (!parent) break;
    if (parent !== doc.body) mark(parent, "data-lobnan-pdf-ancestor");
    for (const sibling of Array.from(parent.children)) {
      if (sibling !== el && !sibling.matches("style,link,script")) mark(sibling, "data-lobnan-pdf-exclude");
    }
  }
  mark(doc.body, "data-lobnan-pdf-active");
  const style = doc.createElement("style");
  style.textContent = "@media print {body[data-lobnan-pdf-active] [data-lobnan-pdf-exclude]{display:none!important;}body[data-lobnan-pdf-active] [data-lobnan-pdf-ancestor]{display:block!important;visibility:visible!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;transform:none!important;}body[data-lobnan-pdf-active] [data-lobnan-pdf-surface]{visibility:visible!important;}body[data-lobnan-pdf-active] [data-pdf-action]{display:none!important;}}";
  doc.head.appendChild(style);
  const previousTitle = doc.title;
  return { surface, doc, restore: () => {
    style.remove();
    doc.title = previousTitle;
    for (const { el, name, old } of changes.reverse()) old === null ? el.removeAttribute(name) : el.setAttribute(name, old);
  } };
}
async function waitOriginalPrintResources(surface) {
  const doc = surface.ownerDocument;
  const timeout = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await Promise.race([doc.fonts?.ready || Promise.resolve(), timeout(1e4)]);
  const images = Array.from(surface.querySelectorAll("img")).filter((img) => !img.closest('.print\\:hidden,.no-print,[data-no-print="true"]'));
  await Promise.all(images.map(async (img) => {
    if (!img.complete || !img.naturalWidth) await Promise.race([img.decode().catch(() => {
    }), timeout(15e3)]);
  }));
  if (images.some((img) => !img.complete || !img.naturalWidth)) throw Error("\u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0625\u062D\u062F\u0649 \u0635\u0648\u0631 \u0627\u0644\u0645\u0633\u062A\u0646\u062F. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F \u062A\u062D\u0645\u064A\u0644\u0647\u0627.");
}
async function downloadOriginalPdf(bytes, filename) {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw Error("PRINT_PDF_INVALID");
  const api = nativePrintApi();
  if (api?.savePdfDownload) {
    await api.savePdfDownload({ filename, bytes });
    return;
  }
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
}
async function openReportPdfForPrint(bytes) {
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw Error("PRINT_PDF_INVALID");
  const native2 = nativePrintApi();
  if (native2?.openPdfForPrint) {
    await native2.openPdfForPrint({ bytes: bytes.slice() });
    return;
  }
  if (native2?.isElectron) throw Error("PDF_PRINT_VIEWER_UNAVAILABLE");
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const viewer = window.open(url, "_blank");
  if (!viewer) {
    URL.revokeObjectURL(url);
    throw Error("PDF_PRINT_POPUP_BLOCKED");
  }
  setTimeout(() => URL.revokeObjectURL(url), 15 * 60 * 1e3);
}
function openOriginalBrowserPrint(doc) {
  const view = doc.defaultView;
  if (!view) throw Error("PRINT_WINDOW_UNAVAILABLE");
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      view.removeEventListener("afterprint", finish);
      resolve();
    };
    const timer = setTimeout(finish, 12e4);
    view.addEventListener("afterprint", finish, { once: true });
    try {
      view.focus();
      view.print();
    } catch (error) {
      clearTimeout(timer);
      view.removeEventListener("afterprint", finish);
      reject(error);
    }
  });
}
async function printReportSurface(root) {
  if (savingPrintDocument) throw Error("\u0647\u0646\u0627\u0643 \u0645\u0633\u062A\u0646\u062F \u0642\u064A\u062F \u0627\u0644\u062D\u0641\u0638 \u0623\u0648 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u062D\u0627\u0644\u064A\u064B\u0627.");
  if (!root.isConnected) throw Error("\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u062A\u0646\u062F \u0645\u0641\u062A\u0648\u062D \u0644\u0644\u0637\u0628\u0627\u0639\u0629.");
  savingPrintDocument = true;
  let scoped;
  try {
    scoped = scopeOriginalPrint(root);
    await waitOriginalPrintResources(scoped.surface);
    await openOriginalBrowserPrint(scoped.doc);
  } finally {
    scoped?.restore();
    savingPrintDocument = false;
  }
}
async function renderScopedPdf(doc) {
  const api = nativePrintApi();
  if (api?.renderPrintPdf) {
    const other = doc !== document;
    const windowName = other ? doc.defaultView?.name : void 0;
    if (other && !windowName) throw Error("PRINT_WINDOW_UNAVAILABLE");
    return api.renderPrintPdf({ windowName });
  }
  if (api?.isElectron) throw Error("\u064A\u0631\u062C\u0649 \u062A\u062D\u062F\u064A\u062B \u0646\u0633\u062E\u0629 Windows \u0644\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062D\u0641\u0638 \u0627\u0644\u0645\u0637\u0627\u0628\u0642 \u0644\u0644\u0637\u0628\u0627\u0639\u0629.");
  const { renderBrowserPrintPdf: renderBrowserPrintPdf2 } = await Promise.resolve().then(() => (init_browserPrintSurfacePdf(), browserPrintSurfacePdf_exports));
  return renderBrowserPrintPdf2(doc);
}
async function renderOriginalReportBytes(root, title) {
  if (savingPrintDocument) throw Error("PRINT_DOCUMENT_BUSY");
  if (!root.isConnected) throw Error("PRINT_DOCUMENT_NOT_MOUNTED");
  savingPrintDocument = true;
  let scoped;
  let statementShell;
  try {
    let printable = root;
    if (root.querySelector("table.report-table[data-statement-opening-balance]")) {
      const doc = root.ownerDocument;
      statementShell = doc.createElement("div");
      statementShell.className = "reports-dashboard statement-clone-shell";
      statementShell.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;width:210mm;pointer-events:none";
      printable = root.cloneNode(true);
      statementShell.appendChild(printable);
      doc.body.appendChild(statementShell);
      try {
        await paginatePartyStatementPrint(printable);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (!/^STATEMENT_PRINT_(?:FIRST_TRANSACTION_TOO_TALL|TRANSACTION_TOO_TALL|FINAL_BLOCK_TOO_TALL)$/.test(message)) throw cause;
        console.warn("STATEMENT_PAGINATION_FALLBACK", message);
        printable = root.cloneNode(true);
        statementShell.replaceChildren(printable);
      }
    }
    scoped = scopeOriginalPrint(printable);
    await waitOriginalPrintResources(scoped.surface);
    if (title) scoped.doc.title = title;
    const bytes = await renderScopedPdf(scoped.doc);
    if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw Error("PRINT_PDF_INVALID");
    return bytes;
  } finally {
    scoped?.restore();
    statementShell?.remove();
    savingPrintDocument = false;
  }
}
async function renderReportSurfacePdf(root) {
  const bytes = await renderOriginalReportBytes(root);
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
async function saveReportPdf(root, options) {
  const name = (options.filename || "\u0645\u0633\u062A\u0646\u062F").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/\.pdf$/i, "") + ".pdf";
  const bytes = await renderOriginalReportBytes(root, name.replace(/\.pdf$/i, ""));
  await downloadOriginalPdf(bytes, name);
}
function requirePdfRoot(selector, scope = document) {
  const roots = Array.from(scope.querySelectorAll(selector));
  const root = roots.at(-1);
  if (!root) throw Error("\u0644\u0627 \u064A\u0648\u062C\u062F \u062A\u0642\u0631\u064A\u0631 \u0623\u0648 \u0645\u0633\u062A\u0646\u062F \u0645\u0641\u062A\u0648\u062D \u0644\u0644\u062D\u0641\u0638.");
  return root;
}
var nativePrintApi, savingPrintDocument;
var init_reportPdfEngine = __esm({
  "src/utils/reportPdfEngine.ts"() {
    init_paginatePartyStatementPrint();
    nativePrintApi = () => globalThis.electronAPI;
    savingPrintDocument = false;
  }
});

// src/utils/invoiceQr.ts
import QRCode from "qrcode";

// src/utils/unitsOfMeasure.ts
function isSquareMeterUnit(unit, calculationType) {
  if (calculationType === "area") return true;
  if (!unit) return false;
  const clean5 = unit.trim().toLowerCase();
  return clean5 === "\u0645\xB2" || clean5 === "\u06452" || clean5 === "\u0645\u062A\u0631 \u0645\u0631\u0628\u0639" || clean5 === "\u0645\u062A\u0631 \u0645\u0631\u0628\u0639 (\u0645\xB2)" || clean5 === "\u0645\u062A\u0631\xB2" || clean5 === "\u0645\u062A\u06312" || clean5 === "\u0645.\u0645" || clean5 === "sqm" || clean5 === "m2" || clean5 === "square meter" || clean5.includes("\u0645\u062A\u0631 \u0645\u0631\u0628\u0639") || clean5.includes("\u0645\xB2");
}

// src/utils/invoiceDimensions.ts
function isDimensionalInvoiceItem(item) {
  if (item.hasDimensions === false) return false;
  if (item.hasDimensions === true) return true;
  return isSquareMeterUnit(item.unit, item.unitCalculationType);
}
function hasVisibleInvoiceDimensions(item) {
  return isDimensionalInvoiceItem(item) && (Number(item.length || 0) > 0 || Number(item.width || 0) > 0);
}
function displayDimension(value, isDimensional) {
  return isDimensional && value != null && Number(value) > 0 ? String(value) : "-";
}

// src/utils/thermalReceipt.ts
function receiptPayment(invoice, treasuries = []) {
  if (!(Number(invoice.paidAmount || 0) > 0)) return null;
  const bank = Number(invoice.bankPaidAmount || 0) > 0, cash = Number(invoice.cashPaidAmount || 0) > 0;
  const bankOnly = !cash && (bank || invoice.paymentMethod === "bank_transfer" || invoice.paymentMethod === "card");
  const code = invoice.bankTreasuryCode || invoice.treasuryAccountCode;
  return {
    bankOnly,
    method: bankOnly ? "\u0628\u0646\u0643\u064A" : bank && cash ? "\u0646\u0642\u062F\u064A \u0648\u0628\u0646\u0643\u064A" : invoice.paymentMethod === "cash" || cash ? "\u0646\u0642\u062F\u064B\u0627" : "",
    treasury: bankOnly ? treasuries.find((t) => t.accountCode === code)?.name || code || "" : "",
    note: bankOnly ? (invoice.paymentNotes || "").trim() : ""
  };
}

// src/utils/documentNumberDisplay.ts
function displayDocumentNumber(value) {
  const s = String(value || "");
  return s.replace(/^(INV|PUR)-([0-9]{1,8})$/, (_, prefix, serial) => prefix + "-" + serial.padStart(8, "0"));
}
function displayDocumentReference(value) {
  return String(value || "").replace(/(^|[-\s])(INV|PUR)-([0-9]{1,8})(?![0-9]|-[0-9])/g, (_, lead, prefix, serial) => lead + prefix + "-" + serial.padStart(8, "0"));
}

// src/utils/dateUtils.ts
var formatDateDisplay = (dateStr) => {
  if (!dateStr) return "";
  const cleanDate = dateStr.includes("T") ? dateStr.split("T")[0] : dateStr;
  const normalized = cleanDate.replace(/[\/\.]/g, "-");
  const parts = normalized.split("-");
  if (parts.length === 3) {
    let day = "";
    let month = "";
    let year = "";
    if (parts[0].length === 4) {
      year = parts[0];
      month = parts[1];
      day = parts[2];
    } else if (parts[2].length === 4) {
      day = parts[0];
      month = parts[1];
      year = parts[2];
    } else {
      return cleanDate;
    }
    const dStr = day.padStart(2, "0");
    const mStr = month.padStart(2, "0");
    return `${dStr}/${mStr}/${year}`;
  }
  return dateStr;
};

// src/utils/invoiceStatusUtils.ts
function isInvoiceAccountingEligible(status) {
  if (!status) return true;
  return status === "new" || status === "ready" || status === "delivered";
}
function getInvoiceWorkflowStatusMeta(status) {
  const getRaw = () => {
    switch (status) {
      case "draft":
        return {
          id: "draft",
          label: "\u0645\u0633\u0648\u062F\u0629 \u0645\u062D\u0641\u0648\u0638\u0629 \u{1F4DD}",
          badgeBg: "bg-amber-100",
          badgeText: "text-amber-900",
          badgeBorder: "border-amber-400",
          isAccounting: false,
          description: "\u0645\u0633\u0648\u062F\u0629 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u062D\u0641\u0648\u0638\u0629 \u0644\u0644\u0645\u0631\u0627\u062C\u0639\u0629 \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F"
        };
      case "new":
        return {
          id: "new",
          label: "\u062C\u062F\u064A\u062F (\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u064A\u0639 \u0645\u0628\u0627\u0634\u0631\u0629)",
          badgeBg: "bg-blue-100",
          badgeText: "text-blue-900",
          badgeBorder: "border-blue-300",
          isAccounting: true,
          description: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u0627\u0634\u0631\u0629 \u062A\u062F\u062E\u0644 \u0645\u0628\u0627\u0634\u0631\u0629 \u0636\u0645\u0646 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629"
        };
      case "quotation":
        return {
          id: "quotation",
          label: "\u0639\u0631\u0636 \u0633\u0639\u0631",
          badgeBg: "bg-teal-100",
          badgeText: "text-teal-900",
          badgeBorder: "border-teal-300",
          isAccounting: false,
          description: "\u0644\u0627 \u064A\u0638\u0647\u0631 \u0625\u0644\u0627 \u0628\u0627\u0644\u0643\u0627\u0634\u064A\u0631 \u0648\u0644\u0627 \u064A\u062A\u0645 \u0627\u0639\u062A\u0645\u0627\u062F\u0647 \u062F\u0627\u062E\u0644 \u0623\u064A \u062D\u0633\u0627\u0628\u0627\u062A \u0623\u0648 \u0635\u0631\u0641 \u0645\u062E\u0632\u0648\u0646"
        };
      case "design":
      case "designing":
        return {
          id: "design",
          label: "\u062A\u0635\u0645\u064A\u0645",
          badgeBg: "bg-purple-100",
          badgeText: "text-purple-900",
          badgeBorder: "border-purple-300",
          isAccounting: false,
          description: "\u062A\u0630\u0647\u0628 \u0644\u0644\u0645\u0635\u0645\u0645 \u062F\u0648\u0646 \u0623\u0646 \u062A\u062F\u062E\u0644 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u062D\u062A\u0649 \u062A\u062D\u0648\u064A\u0644\u0647\u0627 \u0644\u062C\u0627\u0647\u0632\u0629 \u0644\u0644\u062A\u0633\u0644\u064A\u0645"
        };
      case "pending_approval":
        return {
          id: "pending_approval",
          label: "\u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F",
          badgeBg: "bg-amber-100",
          badgeText: "text-amber-900",
          badgeBorder: "border-amber-300",
          isAccounting: false,
          description: "\u062A\u0646\u062A\u0638\u0631 \u0645\u0648\u0627\u0641\u0642\u0629 \u0627\u0644\u0632\u0628\u0648\u0646 \u062F\u0648\u0646 \u062F\u062E\u0648\u0644 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629"
        };
      case "print_external":
      case "in_progress_external":
        return {
          id: "print_external",
          label: "\u0637\u0628\u0627\u0639\u0629 \u062E\u0627\u0631\u062C\u064A",
          badgeBg: "bg-sky-100",
          badgeText: "text-sky-900",
          badgeBorder: "border-sky-300",
          isAccounting: false,
          description: "\u0642\u064A\u062F \u0627\u0644\u062A\u0646\u0641\u064A\u0630 \u062E\u0627\u0631\u062C \u0627\u0644\u0645\u0637\u0628\u0639\u0629 (\u0623\u0645\u0631 \u062A\u0648\u0631\u064A\u062F \u062E\u0627\u0631\u062C\u064A)"
        };
      case "print_internal":
      case "in_progress_internal":
      case "in_progress":
        return {
          id: "print_internal",
          label: "\u0637\u0628\u0627\u0639\u0629 \u062F\u0627\u062E\u0644\u064A",
          badgeBg: "bg-indigo-100",
          badgeText: "text-indigo-900",
          badgeBorder: "border-indigo-300",
          isAccounting: false,
          description: "\u0642\u064A\u062F \u0627\u0644\u062A\u0646\u0641\u064A\u0630 \u062F\u0627\u062E\u0644 \u0648\u0631\u0634\u0629 \u0627\u0644\u0645\u0637\u0628\u0639\u0629 \u062F\u0648\u0646 \u062D\u0633\u0627\u0628\u0627\u062A \u062D\u062A\u0649 \u062A\u062C\u0647\u0632"
        };
      case "ready":
        return {
          id: "ready",
          label: "\u062C\u0627\u0647\u0632 \u0644\u0644\u062A\u0633\u0644\u064A\u0645",
          badgeBg: "bg-emerald-100",
          badgeText: "text-emerald-900",
          badgeBorder: "border-emerald-300",
          isAccounting: true,
          description: "\u062A\u062F\u062E\u0644 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629 \u062D\u062A\u0649 \u0644\u0648 \u0644\u0645 \u062A\u0643\u0646 \u0645\u062F\u0641\u0648\u0639\u0629 \u0648\u0636\u0645\u0646 \u0627\u0633\u0645 \u0627\u0644\u0632\u0628\u0648\u0646"
        };
      case "delivered":
        return {
          id: "delivered",
          label: "\u062A\u0645 \u0627\u0644\u062A\u0633\u0644\u064A\u0645",
          badgeBg: "bg-slate-200",
          badgeText: "text-slate-900",
          badgeBorder: "border-slate-400",
          isAccounting: true,
          description: "\u062A\u062E\u0631\u062C \u0645\u0646 \u0623\u0648\u0627\u0645\u0631 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0648\u062A\u062F\u062E\u0644 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629"
        };
      case "deferred":
        return {
          id: "deferred",
          label: "\u0645\u0624\u062C\u0644",
          badgeBg: "bg-orange-100",
          badgeText: "text-orange-900",
          badgeBorder: "border-orange-300",
          isAccounting: false,
          description: "\u0644\u0627 \u062A\u062F\u062E\u0644 \u0627\u0644\u0642\u064A\u0648\u062F \u0648\u062A\u0638\u0647\u0631 \u0641\u0642\u0637 \u0641\u064A \u0643\u0634\u0641 \u0627\u0644\u062D\u0627\u0644\u0627\u062A"
        };
      case "paused":
        return {
          id: "paused",
          label: "\u0645\u062A\u0648\u0642\u0641",
          badgeBg: "bg-rose-100",
          badgeText: "text-rose-900",
          badgeBorder: "border-rose-300",
          isAccounting: false,
          description: "\u062A\u0648\u0642\u0641 \u0627\u0644\u0639\u0645\u0644 \u0628\u0647\u0627"
        };
      case "editing":
        return {
          id: "editing",
          label: "\u062A\u0639\u062F\u064A\u0644",
          badgeBg: "bg-yellow-100",
          badgeText: "text-yellow-900",
          badgeBorder: "border-yellow-300",
          isAccounting: false,
          description: "\u0645\u062A\u0648\u0642\u0641\u0629 \u0644\u0644\u062A\u0639\u062F\u064A\u0644"
        };
      case "cancelled":
        return {
          id: "cancelled",
          label: "\u0625\u0644\u063A\u0627\u0621",
          badgeBg: "bg-gray-200",
          badgeText: "text-gray-800",
          badgeBorder: "border-gray-400",
          isAccounting: false,
          description: "\u0645\u0644\u063A\u0627\u0629"
        };
      default:
        return {
          id: "new",
          label: "\u062C\u062F\u064A\u062F (\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u064A\u0639 \u0645\u0628\u0627\u0634\u0631\u0629)",
          badgeBg: "bg-blue-100",
          badgeText: "text-blue-900",
          badgeBorder: "border-blue-300",
          isAccounting: true,
          description: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u0627\u0634\u0631\u0629 \u062A\u062F\u062E\u0644 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629"
        };
    }
  };
  const raw = getRaw();
  return {
    ...raw,
    bgColor: raw.badgeBg,
    color: raw.badgeText,
    borderColor: raw.badgeBorder
  };
}
function getInvoicePrintTitle(status, isDraft = false, saleTitle = "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A") {
  const meta = getInvoiceWorkflowStatusMeta(status);
  const title = meta.id === "new" ? saleTitle : meta.id === "draft" ? "\u0645\u0633\u0648\u062F\u0629" : meta.label;
  return isDraft && meta.id === "new" ? title + " (\u0645\u0633\u0648\u062F\u0629)" : title;
}

// src/utils/invoiceQr.ts
var clean = (value) => String(value ?? "").replace(/[\r\n\t]+/g, " ").trim();
var money = (value) => value != null && Number.isFinite(Number(value)) ? Number(value).toFixed(2) : "-";
var isolate = (text) => "\u2066" + text + "\u2069";
var auto = (text) => "\u2068" + text + "\u2069";
var rtlFields = (fields) => "\u2067" + fields.map(isolate).join(" | ") + "\u2069";
var INVOICE_QR_MAX_VERSION = 23;
var CHUNK_BYTES = 500;
var encoder = new TextEncoder();
var INVOICE_QR_QUIET_ZONE = 4;
function invoiceQrText(invoice, settings, customerName, isDraft = false, treasuries = []) {
  const inv = invoice;
  const currency = clean(inv.currencySymbol || inv.currency || settings.currency);
  const total = money(inv.totalAmount), subtotal = money(inv.subtotal), discount = money(inv.discountTotal), paid = money(inv.paidAmount), remaining = money(inv.remainingAmount);
  const line = (name, value) => clean(value) ? name + clean(value) : "";
  const addresses = (settings.addresses?.length ? settings.addresses : [settings.address]).filter(Boolean).map(clean).join(" / ");
  const phones = (settings.phones?.length ? settings.phones : [settings.phone]).filter(Boolean).map(clean).join(" / ");
  const payment = receiptPayment(inv, treasuries);
  const title = getInvoicePrintTitle(inv.workflowStatus, isDraft, "\u0641\u0627\u062A\u0648\u0631\u0629");
  const items = (inv.items || []).flatMap((it, i) => {
    const name = clean(it.itemName), note = clean(it.notes) || clean(it.description);
    const dim = hasVisibleInvoiceDimensions(it);
    return [
      String(i + 1) + "- " + name + " / " + (note && note !== name ? auto(note) : "-"),
      rtlFields([displayDimension(it.length, dim), displayDimension(it.width, dim), displayDimension(it.count, dim), clean(it.quantity), money(it.unitPrice), money(it.total)]),
      ...Number(it.discount) || Number(it.tax) ? ["\u062E\u0635\u0645 \u0627\u0644\u0628\u0646\u062F: " + money(it.discount) + " | \u0636\u0631\u064A\u0628\u062A\u0647: " + money(it.tax)] : []
    ];
  });
  return [
    clean(settings.businessName || settings.name),
    clean(settings.businessNameEn),
    addresses,
    phones,
    settings.showTaxNumberInPrints && settings.taxNumber ? line("\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0636\u0631\u064A\u0628\u064A: ", settings.taxNumber) : "",
    settings.showCrNumberInPrints && settings.crNumber ? line("\u0627\u0644\u0633\u062C\u0644: ", settings.crNumber) : "",
    title + " " + displayDocumentNumber(inv.invoiceNumber),
    "\u0627\u0644\u0627\u0633\u0645 / " + clean(customerName) + "    \u0627\u0644\u062A\u0627\u0631\u064A\u062E: " + formatDateDisplay(inv.date).replace(/\//g, "-"),
    line("\u0645\u0644\u0627\u062D\u0638\u0627\u062A: ", inv.notes),
    "----",
    ...items,
    "----",
    "\u0639\u062F\u062F \u0627\u0644\u0628\u0646\u0648\u062F: " + (inv.items || []).length,
    "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A: " + subtotal + " " + currency + " | \u0627\u0644\u062E\u0635\u0645: " + discount,
    "\u0627\u0644\u0645\u062F\u0641\u0648\u0639: " + paid + " | \u0627\u0644\u0628\u0627\u0642\u064A: " + remaining,
    ...Number(inv.taxAmount) || total !== subtotal ? ["\u0627\u0644\u0636\u0631\u064A\u0628\u0629: " + money(inv.taxAmount) + " | \u0627\u0644\u0635\u0627\u0641\u064A: " + total + " " + currency] : [],
    payment?.method ? line("\u0627\u0644\u062F\u0641\u0639: ", payment.method) : "",
    payment?.bankOnly ? line("\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0625\u064A\u0635\u0627\u0644: ", payment.note) : "",
    payment?.bankOnly ? line("\u0627\u0644\u0635\u0646\u062F\u0648\u0642: ", payment.treasury) : "",
    ...inv.currency && inv.currency !== "ILS" && inv.baseTotalAmount != null ? ["\u0627\u0644\u0645\u0642\u0627\u0628\u0644 \u0628\u0627\u0644\u0634\u064A\u0643\u0644: " + money(inv.baseTotalAmount)] : []
  ].filter(Boolean).join("\n");
}
function matrix(text) {
  return QRCode.create(text, { errorCorrectionLevel: "M", version: void 0 });
}
function fits(text) {
  try {
    return matrix(text).version <= INVOICE_QR_MAX_VERSION;
  } catch {
    return false;
  }
}
function makePart(text, index, count) {
  const qr = matrix(text), m = qr.modules;
  if (qr.version > INVOICE_QR_MAX_VERSION) throw Error("INVOICE_QR_CAPACITY");
  let path = "";
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; ) {
    if (!m.get(y, x)) {
      x++;
      continue;
    }
    const start = x;
    while (x < m.size && m.get(y, x)) x++;
    const width = x - start;
    path += "M" + (start + INVOICE_QR_QUIET_ZONE) + " " + (y + INVOICE_QR_QUIET_ZONE) + "h" + width + "v1h-" + width + "z";
  }
  return { text, path, modules: m.size, index, count };
}
function buildInvoiceQrParts(invoice, settings, customerName, isDraft = false, treasuries = []) {
  const text = invoiceQrText(invoice, settings, customerName, isDraft, treasuries);
  if (fits(text)) return [makePart(text, 1, 1)];
  const prefix = (i, n) => "\u0641\u0627\u062A\u0648\u0631\u0629 " + displayDocumentNumber(invoice.invoiceNumber) + " | " + i + "/" + n + "\n";
  const header = prefix(999999, 999999);
  const units = Array.from(text), chunks = [];
  const budget = CHUNK_BYTES - encoder.encode(header).length;
  if (budget < 40) throw Error("INVOICE_QR_CAPACITY");
  let offset = 0;
  while (offset < units.length) {
    let end = offset, bytes = 0, lastLine = -1;
    while (end < units.length) {
      const unit = units[end], n = encoder.encode(unit).length;
      if (bytes + n > budget) break;
      bytes += n;
      end++;
      if (unit === "\n" && bytes >= budget * 0.55) lastLine = end;
    }
    if (end === offset) throw Error("INVOICE_QR_CAPACITY");
    if (end < units.length && lastLine > offset) end = lastLine;
    chunks.push(units.slice(offset, end).join(""));
    offset = end;
  }
  return chunks.map((chunk, i) => makePart(prefix(i + 1, chunks.length) + chunk, i + 1, chunks.length));
}

// src/components/common/InvoiceQrCode.tsx
import { jsx, jsxs } from "react/jsx-runtime";
function InvoiceQrCode({ part, size }) {
  const n = part.modules + 8;
  return /* @__PURE__ */ jsxs("div", { className: "invoice-data-qr", "data-invoice-qr-part": part.index, "data-invoice-qr-count": part.count, dir: "ltr", style: { width: size || Math.max(26, (part.modules + 8) * 0.36) + "mm", flexShrink: 0 }, children: [
    /* @__PURE__ */ jsxs("svg", { role: "img", "aria-label": "QR " + part.index + "/" + part.count, viewBox: "0 0 " + n + " " + n, width: "100%", height: "100%", style: { display: "block", aspectRatio: "1 / 1", background: "#ffffff" }, xmlns: "http://www.w3.org/2000/svg", children: [
      /* @__PURE__ */ jsx("rect", { x: "0", y: "0", width: n, height: n, fill: "#ffffff" }),
      /* @__PURE__ */ jsx("path", { d: part.path, fill: "#000000" })
    ] }),
    part.count > 1 && /* @__PURE__ */ jsxs("div", { className: "invoice-data-qr-caption", dir: "rtl", children: [
      "\u0627\u0644\u062C\u0632\u0621 ",
      part.index,
      " / ",
      part.count
    ] })
  ] });
}
function InvoiceQrAppendix({ parts, number: number2, paper = "a4" }) {
  if (parts.length <= 1) return null;
  const perPage = paper === "a5" ? 6 : paper === "thermal" ? parts.length : 12;
  const pages = Array.from({ length: Math.ceil(parts.length / perPage) }, (_, i) => parts.slice(i * perPage, (i + 1) * perPage));
  return /* @__PURE__ */ jsx("div", { className: "invoice-qr-appendix invoice-qr-appendix-" + paper, "data-invoice-qr-appendix": "true", dir: "rtl", children: pages.map((page, i) => /* @__PURE__ */ jsxs("section", { className: "invoice-qr-sheet", children: [
    /* @__PURE__ */ jsxs("div", { className: "invoice-qr-sheet-heading", children: [
      /* @__PURE__ */ jsx("strong", { children: "\u0645\u0644\u062D\u0642 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629" }),
      /* @__PURE__ */ jsx("bdi", { dir: "ltr", children: number2 }),
      /* @__PURE__ */ jsxs("span", { children: [
        "\u0627\u0645\u0633\u062D \u0627\u0644\u0631\u0645\u0648\u0632 \u0628\u0627\u0644\u062A\u0631\u062A\u064A\u0628 \u2014 ",
        parts.length,
        " \u062C\u0632\u0621"
      ] })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "invoice-qr-sheet-grid", children: page.map((part) => /* @__PURE__ */ jsx(InvoiceQrCode, { part, size: "38mm" }, part.index)) })
  ] }, i)) });
}
function InvoiceQrPaperCenter({ parts, scale = 1 }) {
  if (parts.length !== 1) return null;
  const part = parts[0];
  const mm = Math.max(24, (part.modules + 8) * 0.32) / scale;
  return /* @__PURE__ */ jsx("div", { className: "invoice-paper-qr-center", children: /* @__PURE__ */ jsx(InvoiceQrCode, { part, size: mm.toFixed(2) + "mm" }) });
}

// local-server/pdf-filename-policy.mjs
var cleanPdfPart = (value) => String(value ?? "").replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
var pdfDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value.split("-").reverse().join("-") : String(value || "");
function reportPdfFilename({ label: label2, name, secondaryName, fromDate, toDate, today }) {
  const now = /* @__PURE__ */ new Date();
  const localToday = today || [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  const period = "\u0645\u0646 " + (pdfDate(fromDate) || "\u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u062A\u0639\u0627\u0645\u0644") + " \u0625\u0644\u0649 " + pdfDate(toDate || localToday);
  const title = cleanPdfPart(label2) || "\u062A\u0642\u0631\u064A\u0631";
  const primary = cleanPdfPart(name), secondary = cleanPdfPart(secondaryName);
  const prefix = [title, primary, secondary !== primary ? secondary : ""].filter(Boolean).join(" - ");
  return prefix.slice(0, Math.max(1, 185 - period.length - 3)).trim() + " - " + period + ".pdf";
}
function statementPdfFilename(input) {
  const label2 = input.kind === "employee" ? "\u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0645\u0648\u0638\u0641" : "\u0643\u0634\u0641 \u062D\u0633\u0627\u0628";
  const mode = input.showItemDetails === false ? "\u0625\u062C\u0645\u0627\u0644\u064A" : input.showImages === true ? "\u062A\u0641\u0635\u064A\u0644\u064A \u0645\u0635\u0648\u0631" : "\u062A\u0641\u0635\u064A\u0644\u064A";
  return reportPdfFilename({ ...input, label: input.kind === "employee" && input.showItemDetails === void 0 ? "\u0643\u0634\u0641 \u0645\u0627\u0644\u064A \u062A\u0641\u0635\u064A\u0644\u064A" : label2 + " " + mode, name: input.primaryName || "\u0628\u062F\u0648\u0646 \u0627\u0633\u0645" });
}
var reportLabels = {
  customer_items: "\u0643\u0634\u0641 \u0623\u0635\u0646\u0627\u0641 \u0639\u0645\u064A\u0644",
  supplier_items: "\u0643\u0634\u0641 \u0623\u0635\u0646\u0627\u0641 \u0645\u0648\u0631\u062F",
  receipt_vouchers: "\u0643\u0634\u0641 \u0633\u0646\u062F\u0627\u062A \u0642\u0628\u0636",
  payment_vouchers: "\u0643\u0634\u0641 \u0633\u0646\u062F\u0627\u062A \u0635\u0631\u0641",
  payroll_sheets: "\u0643\u0634\u0641 \u0627\u0644\u0631\u0648\u0627\u062A\u0628",
  treasuries_movement: "\u0643\u0634\u0641 \u062D\u0631\u0643\u0629 \u0627\u0644\u062E\u0632\u0627\u0626\u0646",
  income: "\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062F\u062E\u0644",
  balance_sheet: "\u0627\u0644\u0645\u064A\u0632\u0627\u0646\u064A\u0629 \u0627\u0644\u0639\u0645\u0648\u0645\u064A\u0629",
  vat: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0636\u0631\u064A\u0628\u0629",
  purchases_report: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A",
  sales_report: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A",
  inventory_report: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0645\u062E\u0632\u0648\u0646",
  expenses_report: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A"
};
function periodReportPdfFilename(type, input = {}) {
  return reportPdfFilename({ ...input, label: reportLabels[type] || "\u062A\u0642\u0631\u064A\u0631 \u0645\u062D\u0627\u0633\u0628\u064A" });
}
function documentPdfFilename(label2, number2, name, date) {
  const value = [label2, number2, name, pdfDate(date)].map(cleanPdfPart).filter(Boolean).join(" - ");
  return (value || "\u0645\u0633\u062A\u0646\u062F").slice(0, 185).trim() + ".pdf";
}

// local-server/report-ssr-entry.tsx
import React14 from "react";
import { renderToStaticMarkup } from "react-dom/server";

// src/utils/expenseForm.ts
var expenseCategories = {
  maintenance: { label: "\u0635\u064A\u0627\u0646\u0629 \u0648\u0642\u0637\u0639 \u063A\u064A\u0627\u0631", code: "5203" },
  rent: { label: "\u0625\u064A\u062C\u0627\u0631\u0627\u062A \u0648\u0645\u0642\u0631\u0627\u062A", code: "5202" },
  utilities: { label: "\u0643\u0647\u0631\u0628\u0627\u0621 \u0648\u0645\u064A\u0627\u0647 \u0648\u0625\u0646\u062A\u0631\u0646\u062A \u0648\u0648\u0642\u0648\u062F", code: "5204" },
  marketing: { label: "\u062A\u0633\u0648\u064A\u0642 \u0648\u062F\u0639\u0627\u064A\u0629", code: "5205" },
  hospitality: { label: "\u0636\u064A\u0627\u0641\u0629 \u0648\u0628\u0648\u0641\u064A\u0647", code: "5205" },
  supplies: { label: "\u0623\u062F\u0648\u0627\u062A \u0648\u0645\u0647\u0645\u0627\u062A \u0645\u0643\u062A\u0628\u064A\u0629", code: "5205" },
  other: { label: "\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0645\u062A\u0646\u0648\u0639\u0629", code: "5205" }
};

// src/utils/invoicePaymentEvidence.ts
function invoiceVoucherOrigin(v) {
  if (!v) return void 0;
  const relation = v.relatedDocType || "", id = v.id || "", number2 = v.voucherNumber || "";
  if (relation === "purchase_settlement" || relation === "invoice_settlement" || relation === "sale_settlement") return void 0;
  if (relation === "invoice_revision" && v.relatedDocId) return "revision";
  if (v.type === "receipt") {
    if (v.relatedDocId && ["sale", "pos_sale", "invoice"].includes(relation)) return "sale";
    if (!relation && (id.startsWith("vch-inv-") || number2.startsWith("RCT-INV-"))) return "sale";
  }
  if (v.type === "payment") {
    if (v.relatedDocId && relation === "purchase") return "purchase";
    if (!relation && id.startsWith("vch-pur-") && number2.startsWith("PAY-PUR-")) return "purchase";
  }
  return void 0;
}
var isInvoicePaymentEvidence = (v) => invoiceVoucherOrigin(v) !== void 0;

// src/utils/businessDocumentProjection.ts
var cents = (v) => Math.round(v * 100);
var sum = (a, b) => (cents(a) + cents(b)) / 100;
var close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && cents(a) === cents(b);
function businessClearings(rows) {
  const hidden = /* @__PURE__ */ new Set();
  for (const r of rows) {
    if (!r.reversesId || r.transferVersion !== 2) continue;
    const o = rows.find((x) => x.id === r.reversesId && x.transferVersion === 2 && !x.reversesId);
    if (o && rows.filter((x) => x.reversesId === o.id).length === 1 && close(r.amount, o.amount) && r.currency === o.currency && r.customerId === o.supplierId && r.supplierId === o.customerId && r.creditPartyType === o.debitPartyType && r.debitPartyType === o.creditPartyType && (r.creditSubCustomerId || "") === (o.debitSubCustomerId || "") && (r.debitSubCustomerId || "") === (o.creditSubCustomerId || "")) {
      hidden.add(r.id);
      hidden.add(o.id);
    }
  }
  return rows.filter((r) => !hidden.has(r.id));
}
var businessExpenses = (rows) => rows.filter((e) => e.status !== "reversed");
var businessPayrolls = (rows) => rows.filter((s) => s.status !== "reversed");
function businessVouchers(rows, expenses = [], payrolls = []) {
  const cancelledPayroll = new Set(payrolls.filter((s) => s.status === "reversed").map((s) => s.id));
  const correctedExpense = new Set(expenses.filter((e) => e.status === "reversed" && e.reversalKind === "entry_error").map((e) => e.id));
  return rows.filter((v) => v.relatedDocType !== "invoice_revision" && !(v.relatedDocType === "payroll_reversal" || v.relatedDocType === "payroll" && cancelledPayroll.has(v.relatedDocId || "")) && !(v.relatedDocType === "expense_error_reversal" || v.relatedDocType === "expense_settlement" && correctedExpense.has(v.relatedDocId || "")));
}
function independentVouchers(rows, expenses = [], payrolls = []) {
  return businessVouchers(rows, expenses, payrolls).filter((v) => !isInvoicePaymentEvidence(v) && v.expensePaymentOrigin !== "initial");
}
var direction = (t) => t.type === "deposit" || t.type === "transfer_in" ? 1 : -1;
var native = (t) => Math.abs(Number(t.actualAmount ?? t.amount));
var curr = (t) => t.currency || t.actualCurrency || "ILS";
var base = (t) => Math.abs(Number(t.baseAmount ?? native(t) * (t.exchangeRate || 1)));
var sameEffect = (a, b) => a.treasuryId === b.treasuryId && curr(a) === curr(b) && direction(a) === -direction(b) && close(native(a), native(b)) && close(base(a), base(b));
var correctionTypes = /* @__PURE__ */ new Set(["invoice_delete", "purchase_delete", "purchase_correction", "sales_return_correction", "purchase_return_correction"]);
function projectBusinessTreasury(t, vouchers = [], expenses = [], payrolls = []) {
  const raw = t.transactions || [], hidden = /* @__PURE__ */ new Set(), replaced = /* @__PURE__ */ new Map();
  for (const r of raw) {
    if (!r.originalTransactionId || !correctionTypes.has(String(r.referenceType))) continue;
    const o = raw.find((x) => x.id === r.originalTransactionId);
    if (o && !hidden.has(o.id) && !hidden.has(r.id) && r.referenceId === o.referenceId && sameEffect(o, r)) {
      hidden.add(o.id);
      hidden.add(r.id);
    }
  }
  const visibleVoucherIds = new Set(businessVouchers(vouchers, expenses, payrolls).map((v) => v.id));
  const excluded = new Set(vouchers.filter((v) => !visibleVoucherIds.has(v.id) && v.relatedDocType !== "invoice_revision").map((v) => v.id));
  const groups = /* @__PURE__ */ new Map(), voucherById = new Map(vouchers.map((v) => [v.id, v]));
  for (const x of raw) {
    if (hidden.has(x.id)) continue;
    const v = voucherById.get(x.referenceId || "");
    if (!v || !excluded.has(v.id) || !v.relatedDocId) continue;
    const key = v.relatedDocId + "|" + curr(x);
    groups.set(key, [...groups.get(key) || [], x]);
  }
  for (const rows2 of groups.values()) {
    if (rows2.length < 2) continue;
    const n = rows2.reduce((s, x) => s + direction(x) * cents(native(x)), 0), b = rows2.reduce((s, x) => s + direction(x) * cents(base(x)), 0);
    if (n === 0 && b === 0) for (const x of rows2) hidden.add(x.id);
  }
  const revisions = raw.filter((x) => !hidden.has(x.id) && x.referenceId && x.referenceType === "invoice" && String(x.notes || "").startsWith("revision-"));
  const keys = new Set(revisions.map((x) => x.referenceId + "|" + curr(x)));
  for (const key of keys) {
    const group = raw.filter((x) => !hidden.has(x.id) && x.referenceId + "|" + curr(x) === key && (["pos_sale", "sale"].includes(String(x.referenceType)) || x.referenceType === "invoice"));
    const originals = group.filter((x) => !revisions.includes(x));
    if (originals.length > 1 || !group.length || group.some((x) => !Number.isFinite(native(x)) || !Number.isFinite(base(x)))) continue;
    const n = group.reduce((s, x) => s + direction(x) * cents(native(x)), 0), b = group.reduce((s, x) => s + direction(x) * cents(base(x)), 0);
    if (n < 0 || b < 0 || !n !== !b) continue;
    const first = originals[0] || group[0];
    group.forEach((x) => hidden.add(x.id));
    if (n) {
      hidden.delete(first.id);
      replaced.set(first.id, { ...first, type: "deposit", amount: n / 100, actualAmount: n / 100, baseAmount: b / 100, exchangeRate: b / n, description: first.voucherNumber || first.referenceId || first.description });
    }
  }
  const rows = raw.filter((x) => !hidden.has(x.id)).map((x) => replaced.get(x.id) || x);
  const sorted = rows.map((x, i) => ({ x, i })).sort((a, b) => b.x.date.localeCompare(a.x.date) || a.i - b.i);
  let balance = t.balance;
  return sorted.map(({ x }) => {
    const projected = { ...x, balanceAfter: balance };
    balance = sum(balance, -direction(x) * base(x));
    return projected;
  });
}

// src/utils/operationalReportData.ts
var inReportPeriod = (date, fromDate, toDate) => (!fromDate || date >= fromDate) && (!toDate || date <= toDate);
function purchasesForReport(rows, fromDate, toDate) {
  return rows.filter((r) => inReportPeriod(r.date, fromDate, toDate)).sort((a, b) => b.date.localeCompare(a.date) || b.invoiceNumber.localeCompare(a.invoiceNumber));
}
function inventoryShortagesForReport(rows) {
  return rows.filter((r) => r.category !== "copy_scan" && r.category !== "services" && r.id !== "srv-delivery" && r.stockQuantity <= r.minAlertQuantity).sort((a, b) => a.code.localeCompare(b.code));
}
function expensesForReport(rows, fromDate, toDate, category = "all", query = "") {
  const q = query.trim().toLowerCase();
  return businessExpenses(rows).filter((r) => inReportPeriod(r.date, fromDate, toDate) && (category === "all" || r.category === category) && (!q || [r.invoiceNumber, r.taxInvoiceNumber, r.categoryName, r.expenseAccountName, r.beneficiary, r.notes, r.paymentReceiptNote, ...(r.expenseDetails || []).flatMap((l) => [l.description, l.notes]), ...(r.items || []).flatMap((l) => [l.itemName, l.notes])].join(" ").toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
}
var sumReportAmounts = (rows, amount2) => rows.reduce((total, row) => total + (Number(amount2(row)) || 0), 0);

// src/utils/voucherNumbering.ts
function voucherSequence(number2, prefix) {
  const m = /^(RCT|PAY)-(?:\d{4}-)?(\d{1,8})$/.exec(String(number2 || ""));
  if (!m || prefix && m[1] !== prefix) return null;
  const n = Number(m[2]);
  return n > 0 && n <= 99999999 ? n : null;
}
function formatVoucherSequence(prefix, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 99999999) throw Error("VOUCHER_SERIAL_EXHAUSTED");
  return prefix + "-" + String(n).padStart(8, "0");
}
function displayVoucherNumber(v, rows) {
  const match = /^(RCT|PAY)-[0-9]{4}-[0-9]+$/.exec(v.voucherNumber);
  if (!match) return v.voucherNumber;
  const prefix = match[1], seq = voucherSequence(v.voucherNumber, prefix);
  if (seq === null || rows.some((r) => r.id !== v.id && voucherSequence(r.voucherNumber, prefix) === seq)) return v.voucherNumber;
  return formatVoucherSequence(prefix, seq);
}

// src/utils/financialStatementTotals.ts
var sum2 = (rows) => rows.reduce((n, a) => {
  if (!Number.isFinite(a.balance) || !Number.isSafeInteger(Math.round(a.balance * 100)) || Math.abs(a.balance * 100 - Math.round(a.balance * 100)) > 1e-5) throw Error("FINANCIAL_STATEMENT_INVALID_BALANCE:" + a.code);
  return n + Math.round(a.balance * 100);
}, 0) / 100;
var money2 = (n) => Math.round(n * 100) / 100;
function financialStatementTotals(accounts) {
  const all = accounts.filter((a) => !a._deleted);
  const of = (type) => all.filter((a) => a.type === type);
  const revenue = of("revenue"), expenses = of("expense"), assets = of("asset"), liabilities = of("liability"), equity = of("equity");
  const fxGains = revenue.filter((a) => a.code === "4198"), fxLosses = expenses.filter((a) => a.code === "5298");
  const sales = revenue.filter((a) => ["4101", "4102", "4103"].includes(a.code));
  const otherRevenue = revenue.filter((a) => !["4101", "4102", "4103", "4198"].includes(a.code));
  const cogs = expenses.filter((a) => a.code.startsWith("51"));
  const operating = expenses.filter((a) => !a.code.startsWith("51") && !["5298", "5299"].includes(a.code));
  const settlementDiscounts = expenses.filter((a) => a.code === "5299");
  const assetFixed = assets.filter((a) => a.code.startsWith("15"));
  const assetCurrent = assets.filter((a) => ["1101", "1102", "1201", "1301", "1302"].includes(a.code) || /^1[1234]/.test(a.code));
  const otherAssets = assets.filter((a) => !assetCurrent.includes(a) && !assetFixed.includes(a));
  const totalRevenue = sum2(revenue), totalExpense = sum2(expenses), netProfit = money2(totalRevenue - totalExpense);
  const grossProfit = money2(sum2(sales) - sum2(cogs));
  const totalAssets = sum2(assets), totalLiabilities = sum2(liabilities), totalEquity = money2(sum2(equity) + netProfit);
  return {
    sales,
    otherRevenue,
    cogs,
    operating,
    settlementDiscounts,
    fxGains,
    fxLosses,
    assetCurrent,
    assetFixed,
    otherAssets,
    liabilities,
    equity,
    salesRevenue: sum2(sales),
    otherRevenueTotal: sum2(otherRevenue),
    cogsTotal: sum2(cogs),
    operatingTotal: sum2(operating),
    settlementDiscountTotal: sum2(settlementDiscounts),
    fxGainTotal: sum2(fxGains),
    fxLossTotal: sum2(fxLosses),
    totalRevenue,
    totalExpense,
    grossProfit,
    netProfit,
    currentAssets: sum2(assetCurrent),
    fixedAssets: sum2(assetFixed),
    otherAssetTotal: sum2(otherAssets),
    totalAssets,
    totalLiabilities,
    totalEquity,
    balanceDifference: money2(totalAssets - totalLiabilities - totalEquity)
  };
}

// src/utils/cashSupplier.ts
var CASH_SUPPLIER_ID = "pt-cash-supplier";
function isCashSupplier(p) {
  return p?.id === CASH_SUPPLIER_ID;
}

// src/components/ReportsView.tsx
init_reportPdfEngine();
import React9, { useState as useState5, useMemo as useMemo2, useEffect as useEffect6, useRef as useRef7 } from "react";

// src/utils/accountStatementPdf.ts
function accountStatementPdfFilename(input) {
  return statementPdfFilename(input);
}

// src/components/ReportsExactPdfPreview.tsx
init_reportPdfEngine();
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ZoomIn, ZoomOut, LoaderCircle } from "lucide-react";

// src/utils/statementPrintReadiness.ts
var STATEMENT_PRINT_PREPARE_EVENT = "lobnan:prepare-statement-originals";
async function waitForStatementPrintPhotos(timeoutMs = 18e3) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(STATEMENT_PRINT_PREPARE_EVENT));
  const started = Date.now();
  while (document.querySelector('[data-statement-photo-status="loading"]')) {
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  const incomplete = document.querySelector(
    'img[data-statement-original-expected="true"]:not([data-statement-photo-status="original"])'
  );
  if (incomplete) return false;
  const photos = Array.from(document.querySelectorAll(
    'img[data-statement-photo-status="original"]'
  ));
  await Promise.all(photos.map((img) => img.decode().catch(() => {
  })));
  return photos.every((img) => img.complete && img.naturalWidth > 0);
}

// src/components/ReportsExactPdfPreview.tsx
import { jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
var ReportsExactPdfPreview = ({ reportKey, children, onReady, onFailure }) => {
  const sourceRef = useRef(null);
  const stageRef = useRef(null);
  const scrollRef = useRef(null);
  const canvasRef = useRef(null);
  const callbacksRef = useRef({ onReady, onFailure });
  callbacksRef.current = { onReady, onFailure };
  const workQueue = useRef(Promise.resolve());
  const [pdf, setPdf] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(false);
  const [toolbar, setToolbar] = useState(null);
  const [size, setSize] = useState({ width: 720, height: 800 });
  const [pageCount, setPageCount] = useState(1);
  const [renderedPage, setRenderedPage] = useState(0);
  const pageRef = useRef(1), countRef = useRef(1), wheelRef = useRef(0);
  const loadingRef = useRef(null);
  const activeDocumentRef = useRef(null);
  useLayoutEffect(() => {
    setToolbar(document.getElementById("reports-pager-toolbar"));
    const stage = stageRef.current;
    if (!stage) return;
    const resize = new ResizeObserver(() => setSize({ width: Math.max(100, stage.clientWidth), height: Math.max(100, stage.clientHeight) }));
    resize.observe(stage);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setError("");
    setPdf(null);
    setRenderedPage(0);
    setPage(1);
    setZoom(1);
    setPageCount(1);
    pageRef.current = 1;
    countRef.current = 1;
    const timer = window.setTimeout(() => {
      workQueue.current = workQueue.current.catch(() => void 0).then(async () => {
        if (!active) return;
        let loaded;
        let task;
        try {
          const root = sourceRef.current?.querySelector(".report-a4-container");
          if (!root || !root.isConnected) throw new Error("REPORT_SOURCE_NOT_MOUNTED");
          const picturesReady = await waitForStatementPrintPhotos();
          if (!picturesReady) throw new Error("REPORT_PHOTOS_NOT_READY");
          if (!active) return;
          const blob = await renderReportSurfacePdf(root);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (!active) return;
          const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
          pdfjs.GlobalWorkerOptions.workerSrc = new URL("../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
          task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true });
          loaded = await task.promise;
          if (!active) {
            await task.destroy();
            return;
          }
          loadingRef.current = task;
          activeDocumentRef.current = loaded;
          countRef.current = loaded.numPages;
          setPageCount(loaded.numPages);
          setPdf(loaded);
          setBusy(false);
          callbacksRef.current.onReady(reportKey, bytes);
        } catch (cause) {
          if (!active) return;
          const message = cause instanceof Error ? cause.message : String(cause);
          setError(message);
          setBusy(false);
          callbacksRef.current.onFailure(reportKey, message);
          if (task) void task.destroy();
        }
      });
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (loadingRef.current) {
        void loadingRef.current.destroy();
        loadingRef.current = null;
      }
      activeDocumentRef.current = null;
    };
  }, [reportKey]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdf || !canvas) return;
    setRenderedPage(0);
    let closed = false;
    let task;
    void (async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        if (closed) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const fit = Math.min((size.width - 24) / natural.width, (size.height - 20) / natural.height);
        const fitX = (size.width - 24) / natural.width;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const viewport = pdfPage.getViewport({ scale: Math.max(0.15, (fitWidth ? fitX : fit) * zoom) * ratio });
        const offscreen = document.createElement("canvas");
        offscreen.width = Math.ceil(viewport.width);
        offscreen.height = Math.ceil(viewport.height);
        const offscreenCtx = offscreen.getContext("2d", { alpha: false });
        if (!offscreenCtx) return;
        task = pdfPage.render({ canvasContext: offscreenCtx, canvas: offscreen, viewport });
        await task.promise;
        if (closed) return;
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;
        canvas.width = offscreen.width;
        canvas.height = offscreen.height;
        canvas.style.width = Math.ceil(viewport.width / ratio) + "px";
        canvas.style.height = Math.ceil(viewport.height / ratio) + "px";
        ctx.drawImage(offscreen, 0, 0);
        setRenderedPage(page);
      } catch (cause) {
        if (!closed && !(cause instanceof Error && cause.name === "RenderingCancelledException"))
          setError(cause instanceof Error ? cause.message : "\u062A\u0639\u0630\u0631 \u0639\u0631\u0636 \u0635\u0641\u062D\u0629 PDF");
      }
    })();
    return () => {
      closed = true;
      task?.cancel();
    };
  }, [pdf, page, size.width, size.height, zoom, fitWidth]);
  const goTo = useCallback((requested) => {
    const next = Math.max(1, Math.min(countRef.current, requested));
    if (next !== pageRef.current) setRenderedPage(0);
    pageRef.current = next;
    setPage(next);
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = 0;
      scrollRef.current.scrollTop = 0;
    }
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const wheel = (event) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (Math.abs(event.deltaY) < 5) return;
      const now = performance.now();
      if (now - wheelRef.current < 180) return;
      wheelRef.current = now;
      goTo(pageRef.current + Math.sign(event.deltaY));
    };
    stage.addEventListener("wheel", wheel, { passive: false });
    return () => stage.removeEventListener("wheel", wheel);
  }, [goTo]);
  return /* @__PURE__ */ jsxs2("div", { className: "reports-official-preview-stage", ref: stageRef, "data-pdf-preview-key": reportKey, children: [
    toolbar && createPortal(/* @__PURE__ */ jsxs2("div", { className: "report-pager-controls print:hidden", dir: "rtl", "aria-live": "polite", children: [
      /* @__PURE__ */ jsx2("button", { type: "button", disabled: !pdf || page <= 1, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0623\u0648\u0644\u0649", onClick: () => goTo(1), children: /* @__PURE__ */ jsx2(ChevronsRight, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx2("button", { type: "button", disabled: !pdf || page <= 1, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629", onClick: () => goTo(page - 1), children: /* @__PURE__ */ jsx2(ChevronRight, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsxs2("span", { className: "reports-page-label tabular-nums", children: [
        "\u0635\u0641\u062D\u0629 ",
        page,
        " \u0645\u0646 ",
        pageCount
      ] }),
      /* @__PURE__ */ jsx2("button", { type: "button", disabled: !pdf || page >= pageCount, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629", onClick: () => goTo(page + 1), children: /* @__PURE__ */ jsx2(ChevronLeft, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx2("button", { type: "button", disabled: !pdf || page >= pageCount, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0623\u062E\u064A\u0631\u0629", onClick: () => goTo(pageCount), children: /* @__PURE__ */ jsx2(ChevronsLeft, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx2("button", { type: "button", title: "\u0627\u062D\u062A\u0648\u0627\u0621 \u0627\u0644\u0648\u0631\u0642\u0629", disabled: !pdf, onClick: () => {
        setRenderedPage(0);
        setZoom(1);
        setFitWidth(false);
      }, children: "\u0639\u0631\u0636" }),
      /* @__PURE__ */ jsx2("button", { type: "button", title: "\u0627\u062D\u062A\u0648\u0627\u0621 \u0627\u0644\u0639\u0631\u0636", disabled: !pdf, onClick: () => {
        setRenderedPage(0);
        setZoom(1);
        setFitWidth(true);
      }, children: "\u0627\u0644\u0639\u0631\u0636" }),
      /* @__PURE__ */ jsx2("button", { type: "button", title: "\u062A\u0643\u0628\u064A\u0631", disabled: !pdf || zoom >= 3, onClick: () => {
        setRenderedPage(0);
        setZoom((v) => Math.min(3, +(v + 0.25).toFixed(2)));
      }, children: /* @__PURE__ */ jsx2(ZoomIn, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx2("button", { type: "button", title: "\u062A\u0635\u063A\u064A\u0631", disabled: !pdf || zoom <= 0.5, onClick: () => {
        setRenderedPage(0);
        setZoom((v) => Math.max(0.5, +(v - 0.25).toFixed(2)));
      }, children: /* @__PURE__ */ jsx2(ZoomOut, { className: "h-4 w-4" }) })
    ] }), toolbar),
    error ? /* @__PURE__ */ jsxs2("div", { className: "reports-preview-notice", role: "alert", children: [
      "\u062A\u0639\u0630\u0631 \u0625\u0646\u0634\u0627\u0621 \u0645\u0639\u0627\u064A\u0646\u0629 PDF \u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629 \u0644\u0644\u0637\u0628\u0627\u0639\u0629: ",
      error
    ] }) : null,
    /* @__PURE__ */ jsxs2("div", { ref: scrollRef, className: "reports-official-canvas", style: { position: "relative" }, tabIndex: 0, "aria-label": "\u0645\u0639\u0627\u064A\u0646\u0629 \u0635\u0641\u062D\u0627\u062A PDF \u0627\u0644\u0641\u0639\u0644\u064A\u0629", children: [
      pdf ? /* @__PURE__ */ jsx2("canvas", { ref: canvasRef, "data-rendered-page": renderedPage, style: { visibility: renderedPage === page ? "visible" : "hidden" }, "aria-label": "\u0635\u0641\u062D\u0629 " + page + " \u0645\u0646 " + pageCount }) : /* @__PURE__ */ jsxs2("div", { className: "flex gap-2 items-center text-slate-600 text-sm", role: "status", children: [
        busy ? /* @__PURE__ */ jsx2(LoaderCircle, { className: "h-4 w-4 animate-spin" }) : null,
        busy ? "\u062A\u062C\u0647\u064A\u0632 \u0635\u0641\u062D\u0627\u062A PDF..." : "\u0644\u0627 \u062A\u062A\u0648\u0641\u0631 \u0645\u0639\u0627\u064A\u0646\u0629 \u0645\u0637\u0627\u0628\u0642\u0629 \u062D\u0627\u0644\u064A\u064B\u0627"
      ] }),
      pdf && renderedPage !== page && !error ? /* @__PURE__ */ jsx2("div", { style: { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)" }, role: "status", children: "\u062C\u0627\u0631\u064D \u0639\u0631\u0636 \u0627\u0644\u0635\u0641\u062D\u0629..." }) : null
    ] }),
    /* @__PURE__ */ jsx2("div", { ref: sourceRef, className: "reports-original-print-document", "aria-hidden": "true", children })
  ] });
};

// src/components/ReportsPreviewFirstStatement.tsx
init_paginatePartyStatementPrint();
import { useCallback as useCallback2, useEffect as useEffect2, useLayoutEffect as useLayoutEffect2, useRef as useRef2, useState as useState2 } from "react";
import { createPortal as createPortal2 } from "react-dom";
import { ChevronLeft as ChevronLeft2, ChevronRight as ChevronRight2, ChevronsLeft as ChevronsLeft2, ChevronsRight as ChevronsRight2, ZoomIn as ZoomIn2, ZoomOut as ZoomOut2, LoaderCircle as LoaderCircle2 } from "lucide-react";

// src/utils/paginateGenericA4Report.ts
async function paginateGenericA4Report(root) {
  const doc = root.ownerDocument;
  if (root.dataset.genericPaginated === "true")
    return root.querySelectorAll(".report-generic-page").length;
  await Promise.race([doc.fonts.ready, new Promise((r) => setTimeout(r, 1e4))]);
  await Promise.all(Array.from(root.querySelectorAll("img")).map((img) => img.decode().catch(() => void 0)));
  const blocks = Array.from(root.children);
  root.replaceChildren();
  root.classList.add("report-generic-paged");
  const mm = 96 / 25.4;
  const pages = [];
  const newPage = () => {
    const page = doc.createElement("section");
    page.className = "report-generic-page" + (pages.length ? " report-generic-follow" : " report-generic-first");
    page.setAttribute("dir", "rtl");
    const body = doc.createElement("div");
    body.className = "report-generic-content";
    page.appendChild(body);
    const footer = doc.createElement("footer");
    footer.className = "report-generic-footer";
    page.appendChild(footer);
    root.appendChild(page);
    const info = { page, body };
    pages.push(info);
    return info;
  };
  let p = newPage();
  const fits2 = () => {
    const limit = (297 - (pages.length === 1 ? 0 : 8) - 16) * mm;
    return p.body.getBoundingClientRect().height <= limit + 0.35;
  };
  const excluded = (el) => el.matches('.print\\:hidden,.no-print,[data-no-print="true"],[data-lobnan-pdf-exclude]');
  const fail = (reason) => {
    throw Error("REPORT_GENERIC_" + reason);
  };
  const appendWhole = (src) => {
    const el = src.cloneNode(true);
    p.body.appendChild(el);
    if (fits2()) return true;
    el.remove();
    return false;
  };
  const makeTableFragment = (block, original) => {
    let wrap = block === original ? doc.createElement("div") : block.cloneNode(false);
    let cursor = wrap;
    const chain = [];
    for (let el = original.parentElement; el && el !== block; el = el.parentElement) chain.unshift(el);
    for (const ancestor of chain) {
      const cloned = ancestor.cloneNode(false);
      cursor.appendChild(cloned);
      cursor = cloned;
    }
    const table = original.cloneNode(false);
    for (const child of Array.from(original.children)) {
      if (child.tagName === "COLGROUP" || child.tagName === "THEAD") table.appendChild(child.cloneNode(true));
    }
    cursor.appendChild(table);
    const section = doc.createElement("tbody");
    section.className = "report-generic-rows";
    table.appendChild(section);
    return { wrap, table, section };
  };
  const appendTable = (block, sourceTable) => {
    const fragments = Array.from(sourceTable.tBodies);
    const rows = fragments.flatMap((tbody) => Array.from(tbody.rows));
    const tail = sourceTable.tFoot;
    let frag = makeTableFragment(block, sourceTable);
    p.body.appendChild(frag.wrap);
    let rowCount = 0;
    const tryRow = (row) => {
      const clone = row.cloneNode(true);
      frag.section.appendChild(clone);
      if (fits2()) {
        rowCount++;
        return true;
      }
      clone.remove();
      return false;
    };
    for (const row of rows) {
      if (tryRow(row)) continue;
      const wasEmpty = rowCount === 0;
      if (wasEmpty) {
        frag.wrap.remove();
        if (p.body.childElementCount === 0) fail("TABLE_ROW_TOO_TALL");
      }
      p = newPage();
      frag = makeTableFragment(block, sourceTable);
      p.body.appendChild(frag.wrap);
      rowCount = 0;
      if (!tryRow(row)) fail("TABLE_ROW_TOO_TALL");
    }
    if (rowCount === 0 && rows.length === 0 && tail) {
      frag.table.appendChild(tail.cloneNode(true));
      if (!fits2()) {
        frag.wrap.remove();
        p = newPage();
        frag = makeTableFragment(block, sourceTable);
        p.body.appendChild(frag.wrap);
        frag.table.appendChild(tail.cloneNode(true));
        if (!fits2()) fail("TABLE_FOOTER_TOO_TALL");
      }
    } else if (tail) {
      frag.table.appendChild(tail.cloneNode(true));
      if (!fits2()) {
        frag.table.tFoot?.remove();
        p = newPage();
        frag = makeTableFragment(block, sourceTable);
        p.body.appendChild(frag.wrap);
        frag.table.appendChild(tail.cloneNode(true));
        if (!fits2()) fail("TABLE_FOOTER_TOO_TALL");
      }
    }
    if (rows.length === 0 && !tail) {
      if (!fits2()) fail("TABLE_EMPTY_TOO_TALL");
    }
  };
  const appendBlock = (src, depth = 0) => {
    if (excluded(src)) return;
    if (appendWhole(src)) return;
    if (depth > 10) fail("BLOCK_TOO_DEEP");
    const element = src;
    const tables = element.matches("table") ? [element] : Array.from(element.querySelectorAll("table"));
    if (tables.length === 1) {
      const table = tables[0];
      const outerText = (element.textContent || "").trim();
      const tableText = (table.textContent || "").trim();
      if (outerText === tableText) {
        appendTable(element, table);
        return;
      }
    }
    if (p.body.childElementCount) {
      p = newPage();
      if (appendWhole(src)) return;
    }
    const parts = Array.from(src.children);
    if (!parts.length) fail("UNSPLITTABLE_BLOCK");
    let shell = src.cloneNode(false);
    p.body.appendChild(shell);
    for (const child of parts) {
      if (excluded(child)) continue;
      shell.appendChild(child.cloneNode(true));
      if (fits2()) continue;
      shell.lastElementChild?.remove();
      if (shell.childElementCount === 0) shell.remove();
      p = newPage();
      shell = src.cloneNode(false);
      p.body.appendChild(shell);
      shell.appendChild(child.cloneNode(true));
      if (fits2()) continue;
      shell.lastElementChild?.remove();
      if (shell.childElementCount === 0) shell.remove();
      appendBlock(child, depth + 1);
    }
  };
  for (const block of blocks) appendBlock(block);
  while (pages.length > 1 && pages.at(-1).body.children.length === 0) {
    pages.pop().page.remove();
  }
  const approvedFooterNote = root.dataset.reportFooterNote?.trim() || "";
  for (let i = 0; i < pages.length; i++) {
    const physical = pages[i];
    const limit = (297 - (i === 0 ? 0 : 8) - 16) * mm;
    if (physical.body.getBoundingClientRect().height > limit + 0.5) fail("PAGE_OVERFLOW");
    const footer = physical.page.querySelector(".report-generic-footer");
    const label2 = doc.createElement("span");
    label2.textContent = "\u0635\u0641\u062D\u0629 " + (i + 1) + " \u0645\u0646 " + pages.length;
    footer.appendChild(label2);
    if (approvedFooterNote) {
      const note = doc.createElement("span");
      note.textContent = approvedFooterNote;
      note.className = "report-generic-footer-note";
      footer.appendChild(note);
    }
  }
  const sourceText = blocks.map((e) => e.textContent || "").join(" ").replace(/\s+/g, " ");
  const outputText = root.textContent || "";
  if (sourceText.length > 20 && outputText.length < sourceText.length * 0.78)
    fail("MISSING_DOCUMENT_CONTENT");
  root.dataset.genericPaginated = "true";
  return pages.length;
}

// src/components/ReportsPreviewFirstStatement.tsx
import { jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
var A4_WIDTH = 210 * 96 / 25.4;
var A4_HEIGHT = 296.6 * 96 / 25.4;
var ReportsPreviewFirstStatement = ({ reportKey, children, onReady, onFailure, toolbarId = "reports-pager-toolbar" }) => {
  const sourceRef = useRef2(null);
  const hostRef = useRef2(null);
  const stageRef = useRef2(null);
  const scrollRef = useRef2(null);
  const callbacksRef = useRef2({ onReady, onFailure });
  callbacksRef.current = { onReady, onFailure };
  const pageRef = useRef2(1);
  const countRef = useRef2(1);
  const wheelRef = useRef2(0);
  const [ready, setReady] = useState2(false);
  const [error, setError] = useState2("");
  const [page, setPage] = useState2(1);
  const [count, setCount] = useState2(1);
  const [zoom, setZoom] = useState2(1);
  const [fitWidth, setFitWidth] = useState2(false);
  const [toolbar, setToolbar] = useState2(null);
  const [stageSize, setStageSize] = useState2({ width: 720, height: 800 });
  const fit = Math.min(1, (stageSize.width - 26) / A4_WIDTH, (stageSize.height - 26) / A4_HEIGHT);
  const fitX = Math.min(1.8, (stageSize.width - 26) / A4_WIDTH);
  const scale = Math.max(0.15, (fitWidth ? fitX : fit) * zoom);
  const goTo = useCallback2((requested) => {
    const next = Math.max(1, Math.min(countRef.current, requested));
    const root = hostRef.current?.querySelector(".statement-paged-print,.report-generic-paged");
    if (!root) return;
    root.querySelectorAll(".statement-printed-page,.report-generic-page").forEach((item, i) => {
      if (i === next - 1) item.dataset.currentPreviewPage = "true";
      else delete item.dataset.currentPreviewPage;
    });
    pageRef.current = next;
    setPage(next);
    if (scrollRef.current) {
      scrollRef.current.scrollLeft = 0;
      scrollRef.current.scrollTop = 0;
    }
  }, []);
  useLayoutEffect2(() => {
    setToolbar(document.getElementById(toolbarId));
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => setStageSize({
      width: Math.max(100, stage.clientWidth),
      height: Math.max(100, stage.clientHeight)
    }));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [toolbarId]);
  useEffect2(() => {
    let alive = true;
    let timer = 0;
    setReady(false);
    setError("");
    pageRef.current = 1;
    countRef.current = 1;
    setPage(1);
    setCount(1);
    setZoom(1);
    setFitWidth(false);
    const work = document.createElement("div");
    work.className = "reports-dashboard reports-preview-first-measure";
    work.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;visibility:hidden;pointer-events:none;z-index:-1";
    document.body.appendChild(work);
    timer = window.setTimeout(() => {
      void (async () => {
        try {
          const source = sourceRef.current?.querySelector(".report-a4-container");
          if (!source || !source.isConnected) throw Error("REPORT_SOURCE_NOT_MOUNTED");
          const photosReady = await waitForStatementPrintPhotos();
          if (!photosReady) throw Error("REPORT_PHOTOS_NOT_READY");
          if (!alive) return;
          const clone = source.cloneNode(true);
          work.appendChild(clone);
          let number2 = 1;
          if (clone.querySelector("table.report-table[data-statement-opening-balance]")) {
            number2 = await paginatePartyStatementPrint(clone);
          } else {
            number2 = await paginateGenericA4Report(clone);
          }
          if (!alive) return;
          if (number2 < 1) throw Error("STATEMENT_PAGE_LAYOUT_EMPTY");
          const host = hostRef.current;
          if (!host) throw Error("REPORT_PREVIEW_UNMOUNTED");
          host.replaceChildren(clone);
          countRef.current = number2;
          setCount(number2);
          setReady(true);
          rootPage(clone, 1);
          callbacksRef.current.onReady(reportKey, clone);
        } catch (cause) {
          if (!alive) return;
          const message = cause instanceof Error ? cause.message : String(cause);
          setError(message);
          setReady(false);
          hostRef.current?.replaceChildren();
          callbacksRef.current.onFailure(reportKey, message);
        } finally {
          work.remove();
        }
      })();
    }, 50);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      work.remove();
      hostRef.current?.replaceChildren();
    };
  }, [reportKey]);
  const wheel = useCallback2((event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || !ready) return;
    if (Math.abs(event.deltaY) < 8) return;
    const now = performance.now();
    if (now - wheelRef.current < 160) return;
    wheelRef.current = now;
    goTo(pageRef.current + Math.sign(event.deltaY));
  }, [ready, goTo]);
  return /* @__PURE__ */ jsxs3("div", { ref: stageRef, className: "reports-preview-first-stage", "data-preview-kind": "html-a4", "data-preview-key": reportKey, children: [
    toolbar && createPortal2(/* @__PURE__ */ jsxs3("div", { className: "report-pager-controls print:hidden", dir: "rtl", "aria-live": "polite", children: [
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || page <= 1, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0623\u0648\u0644\u0649", onClick: () => goTo(1), children: /* @__PURE__ */ jsx3(ChevronsRight2, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || page <= 1, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629", onClick: () => goTo(page - 1), children: /* @__PURE__ */ jsx3(ChevronRight2, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsxs3("span", { className: "reports-page-label tabular-nums", children: [
        "\u0635\u0641\u062D\u0629 ",
        page,
        " \u0645\u0646 ",
        count
      ] }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || page >= count, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629", onClick: () => goTo(page + 1), children: /* @__PURE__ */ jsx3(ChevronLeft2, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || page >= count, title: "\u0627\u0644\u0635\u0641\u062D\u0629 \u0627\u0644\u0623\u062E\u064A\u0631\u0629", onClick: () => goTo(count), children: /* @__PURE__ */ jsx3(ChevronsLeft2, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsxs3("button", { type: "button", disabled: !ready, title: "\u0645\u0644\u0627\u0621\u0645\u0629 \u0627\u0644\u0635\u0641\u062D\u0629", onClick: () => {
        setFitWidth(false);
        setZoom(1);
      }, children: [
        Math.round(scale * 100),
        "%"
      ] }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready, title: "\u0645\u0644\u0627\u0621\u0645\u0629 \u0627\u0644\u0639\u0631\u0636", onClick: () => {
        setFitWidth(true);
        setZoom(1);
      }, children: "\u0639\u0631\u0636" }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || zoom >= 3, title: "\u062A\u0643\u0628\u064A\u0631", onClick: () => setZoom((v) => Math.min(3, +(v + 0.25).toFixed(2))), children: /* @__PURE__ */ jsx3(ZoomIn2, { className: "h-4 w-4" }) }),
      /* @__PURE__ */ jsx3("button", { type: "button", disabled: !ready || zoom <= 0.5, title: "\u062A\u0635\u063A\u064A\u0631", onClick: () => setZoom((v) => Math.max(0.5, +(v - 0.25).toFixed(2))), children: /* @__PURE__ */ jsx3(ZoomOut2, { className: "h-4 w-4" }) })
    ] }), toolbar),
    error ? /* @__PURE__ */ jsxs3("div", { role: "alert", className: "reports-preview-notice", children: [
      "\u062A\u0639\u0630\u0631\u062A \u0645\u0639\u0627\u064A\u0646\u0629 \u0627\u0644\u0643\u0634\u0641: ",
      error
    ] }) : null,
    /* @__PURE__ */ jsxs3(
      "div",
      {
        ref: scrollRef,
        className: "reports-preview-first-scroll",
        tabIndex: 0,
        "aria-label": "\u0627\u0644\u0645\u0639\u0627\u064A\u0646\u0629 \u0627\u0644\u0645\u0628\u0627\u0634\u0631\u0629 \u0644\u0644\u0643\u0634\u0641",
        onWheel: wheel,
        onKeyDown: (e) => {
          if (!ready) return;
          if (e.key === "PageDown" || e.key === "ArrowLeft") {
            e.preventDefault();
            goTo(pageRef.current + 1);
          } else if (e.key === "PageUp" || e.key === "ArrowRight") {
            e.preventDefault();
            goTo(pageRef.current - 1);
          } else if (e.key === "Home") {
            e.preventDefault();
            goTo(1);
          } else if (e.key === "End") {
            e.preventDefault();
            goTo(countRef.current);
          }
        },
        children: [
          /* @__PURE__ */ jsx3("div", { className: "reports-preview-first-paper", style: { width: A4_WIDTH * scale, height: A4_HEIGHT * scale }, children: /* @__PURE__ */ jsx3("div", { ref: hostRef, className: "reports-preview-first-physical", style: { transform: "scale(" + scale + ")" } }) }),
          !ready && !error ? /* @__PURE__ */ jsxs3("div", { className: "reports-preview-first-wait", role: "status", children: [
            /* @__PURE__ */ jsx3(LoaderCircle2, { className: "h-4 w-4 animate-spin" }),
            "\u062A\u0647\u064A\u0626\u0629 \u0635\u0641\u062D\u0627\u062A \u0627\u0644\u0643\u0634\u0641 \u0627\u0644\u0645\u0628\u0627\u0634\u0631\u0629..."
          ] }) : null
        ]
      }
    ),
    /* @__PURE__ */ jsx3("div", { ref: sourceRef, className: "reports-original-print-document reports-preview-first-source", "data-no-print": "true", "aria-hidden": "true", children })
  ] });
};
function rootPage(root, current) {
  root.querySelectorAll(".statement-printed-page,.report-generic-page").forEach((item, i) => {
    if (i === current - 1) item.dataset.currentPreviewPage = "true";
    else delete item.dataset.currentPreviewPage;
  });
}

// src/components/common/DateInput.tsx
import { useEffect as useEffect3 } from "react";
import { jsx as jsx4 } from "react/jsx-runtime";
var DateInput = ({ value, onChange, className, allowEmpty = false, ...rest }) => {
  const getTodayIso = () => (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
  useEffect3(() => {
    if (!value && !allowEmpty) {
      onChange({ target: { value: getTodayIso() } });
    }
  }, []);
  return /* @__PURE__ */ jsx4(
    "input",
    {
      type: "date",
      lang: "en-GB",
      value: value || "",
      onChange: (e) => onChange({ target: { value: e.target.value } }),
      className: `${className || ""} hide-calendar-indicator text-center font-mono`,
      style: {
        direction: "ltr"
      },
      ...rest
    }
  );
};

// src/components/useReportsSidebarFit.ts
import { useLayoutEffect as useLayoutEffect3, useRef as useRef3 } from "react";
function useReportsSidebarFit() {
  const sidebarRef = useRef3(null);
  const sidebarContentRef = useRef3(null);
  useLayoutEffect3(() => {
    const sidebar = sidebarRef.current;
    const content = sidebarContentRef.current;
    if (!sidebar || !content) return;
    sidebar.dataset.density = "readable";
    content.style.zoom = "1";
    content.style.width = "100%";
    content.style.transform = "";
  }, []);
  return { sidebarRef, sidebarContentRef };
}

// local-server/report-snapshot-context.ts
var useAccounting = () => globalThis.__reportSnapshot ?? {};

// src/components/ReportsView.tsx
import {
  BarChart3,
  Printer,
  FileSpreadsheet,
  TrendingUp,
  Percent,
  Users,
  Truck as Truck2,
  Boxes,
  Wallet,
  Receipt,
  UserCheck as UserCheck2,
  Landmark,
  Download,
  Image as ImageIcon,
  X as X2
} from "lucide-react";

// src/utils/subCustomerIdentity.ts
function normalizeSubCustomerName(input) {
  return String(input || "").normalize("NFKC").replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "\u0627").replace(/ى/g, "\u064A").replace(/\s+/g, " ").trim().toLocaleLowerCase("ar");
}
function cleanSubCustomerName(input) {
  return String(input || "").replace(/(?:\+?\d[\d\s-]{7,14}\d)/g, " ").replace(/\s+/g, " ").trim();
}
function getInvoiceSubCustomerName(inv) {
  return cleanSubCustomerName(inv.subCustomerName || inv.customCustomerText || "");
}
function invoiceParentCustomerId(inv) {
  if (inv.counterpartyType && inv.counterpartyType !== "customer") return "";
  return String(inv.customerId || inv.counterpartyId || "");
}
function subCustomerParentId(party) {
  return party.parentPartyId || party.parentCustomerId || "";
}

// src/utils/invoiceConfirmation.ts
var isConfirmedSalesInvoice = (invoice) => {
  if (invoice.workflowStatus === "quotation") return false;
  const number2 = String(invoice.invoiceNumber || "").trim();
  return /^INV-\d+$/.test(number2) && (invoice.isOfficial !== false || invoice.isAccountingPosted === true);
};

// src/utils/statementChronology.ts
function documentSequence(value) {
  const normalized = String(value || "").replace(/^(?:PAY-|DISB-)/, "");
  const match = normalized.match(/^(.+?)(\d+)$/);
  if (!match) return null;
  const parsed = Number(match[2]);
  if (!Number.isSafeInteger(parsed)) return null;
  return { prefix: match[1], number: parsed };
}
function createdTime(value) {
  if (!value || !/\d{4}-\d\d-\d\dT/.test(value)) return null;
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? ts : null;
}
function compareStatementChronology(a, b) {
  if (a.type === "opening" && b.type !== "opening") return -1;
  if (b.type === "opening" && a.type !== "opening") return 1;
  const firstDate = String(a.date || "").slice(0, 10);
  const secondDate = String(b.date || "").slice(0, 10);
  const dated = firstDate.localeCompare(secondDate);
  if (dated) return dated;
  if (a.sourceInvoiceId && a.sourceInvoiceId === b.id) return 1;
  if (b.sourceInvoiceId && b.sourceInvoiceId === a.id) return -1;
  const aTime = createdTime(a.createdAt), bTime = createdTime(b.createdAt);
  if (aTime !== null && bTime !== null && aTime !== bTime) return aTime - bTime;
  const aSeq = documentSequence(a.refNum), bSeq = documentSequence(b.refNum);
  if (aSeq && bSeq && aSeq.prefix === bSeq.prefix && aSeq.number !== bSeq.number)
    return aSeq.number - bSeq.number;
  if (aSeq && bSeq && aSeq.prefix === bSeq.prefix) {
    if (a.sourceInvoiceId === b.id) return 1;
    if (b.sourceInvoiceId === a.id) return -1;
    if (a.sourceInvoiceId && b.sourceInvoiceId === a.sourceInvoiceId)
      return a.id.localeCompare(b.id);
    if (a.sourceInvoiceId && !b.sourceInvoiceId) return 1;
    if (!a.sourceInvoiceId && b.sourceInvoiceId) return -1;
  }
  const typeOrder = a.type.localeCompare(b.type);
  return typeOrder || a.refNum.localeCompare(b.refNum, "en", { numeric: true }) || a.id.localeCompare(b.id);
}

// src/utils/statementGenerator.ts
function isMiniExpenseCounterpartyJournal(entry) {
  return entry.referenceType === "expense" && String(entry.referenceId || "").startsWith("exp-mini-") && entry.id === "je-mini-" + String(entry.referenceId).slice(9) && entry.miniExpenseCounterpartyVersion === 1;
}
var miniExpenseCounterparty = (line) => line;
function generateAccountStatement(params) {
  const {
    party,
    fromDate,
    toDate,
    subCustomerId,
    subCustomers = [],
    invoices = [],
    purchases = [],
    purchaseReturns = [],
    salesReturns = [],
    vouchers = [],
    treasuries = [],
    printOrders = [],
    journalEntries = [],
    debtClearings = []
  } = params;
  const allTx = [];
  const supplierMode = party.type === "supplier" || params.supplierHierarchy === true;
  const children = subCustomers.filter((p) => p.type === "supplier" && p.isSubCustomer && p.parentPartyId === party.id);
  const supplierTargets = supplierMode ? subCustomerId === "all" ? [party, ...children] : subCustomerId ? children.filter((p) => p.id === subCustomerId) : [party] : [];
  const supplierIds = new Set(supplierTargets.map((p) => p.id));
  const directParty = (id) => supplierMode ? supplierIds.has(id || "") : id === party.id;
  const targetSubCustObj = subCustomerId && subCustomerId !== "all" ? subCustomers.find((s) => s.id === subCustomerId || s.code === subCustomerId) || (party.isSubCustomer ? party : null) : party.isSubCustomer ? party : null;
  const targetSubCustName = targetSubCustObj?.name?.trim().toLowerCase();
  const matchesSubCust = (invSubCustId, invSubCustName, customText) => {
    if (!subCustomerId || subCustomerId === "all") return true;
    if (invSubCustId && (invSubCustId === subCustomerId || targetSubCustObj && invSubCustId === targetSubCustObj.id)) return true;
    if (targetSubCustName) {
      if (invSubCustName && normalizeSubCustomerName(invSubCustName) === normalizeSubCustomerName(targetSubCustName)) return true;
      if (customText && normalizeSubCustomerName(getInvoiceSubCustomerName({ subCustomerName: invSubCustName, customCustomerText: customText })) === normalizeSubCustomerName(targetSubCustName)) return true;
    }
    return false;
  };
  let initialBal = targetSubCustObj ? Number(targetSubCustObj.openingBalance || 0) : Number(party.openingBalance || 0);
  const initBalType = targetSubCustObj ? targetSubCustObj.openingBalanceType : party.openingBalanceType;
  if (initBalType === "credit") {
    initialBal = -Math.abs(initialBal);
  }
  if (supplierMode) initialBal = supplierTargets.reduce((n, p) => n + (p.openingBalanceType === "credit" ? -Math.abs(Number(p.openingBalance || 0)) : Number(p.openingBalance || 0)), 0);
  invoices.forEach((inv) => {
    if (!isConfirmedSalesInvoice(inv)) return;
    if (!isInvoiceAccountingEligible(inv.workflowStatus)) {
      return;
    }
    const isMainCustMatch = invoiceParentCustomerId(inv) === party.id;
    const linkedParentId = subCustomerParentId(party);
    const belongsToParent = party.isSubCustomer && Boolean(linkedParentId) && invoiceParentCustomerId(inv) === linkedParentId;
    const sameWalkInName = belongsToParent && normalizeSubCustomerName(getInvoiceSubCustomerName(inv)) === normalizeSubCustomerName(party.name);
    const isTarget = supplierMode ? (inv.counterpartyType === "supplier" || !inv.counterpartyType) && directParty(inv.counterpartyId || inv.customerId) : party.isSubCustomer ? belongsToParent && (inv.subCustomerId === party.id || sameWalkInName) : isMainCustMatch && matchesSubCust(inv.subCustomerId, inv.subCustomerName, inv.customCustomerText);
    if (isTarget) {
      const subCustNote = !party.isSubCustomer && (inv.subCustomerName || inv.customCustomerText) ? ` [\u0627\u0644\u0632\u0628\u0648\u0646 \u0627\u0644\u0641\u0631\u0639\u064A: ${inv.subCustomerName || inv.customCustomerText}]` : "";
      const itemsDetail = (inv.items || []).map((it) => {
        const itAny = it;
        return {
          itemId: it.itemId,
          itemCode: itAny.itemCode || itAny.item?.code || "",
          itemName: it.itemName,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          total: it.total,
          length: it.length,
          width: it.width,
          count: it.count,
          hasDimensions: itAny.hasDimensions,
          unitCalculationType: itAny.unitCalculationType,
          discount: it.discount || 0,
          unit: it.unit,
          notes: itAny.notes || it.description,
          description: it.description,
          imageThumbnail: itAny.imageThumbnail || itAny.item?.imageUrl || "",
          attachments: it.attachments || []
        };
      });
      allTx.push({
        id: inv.id,
        date: inv.date,
        refNum: inv.invoiceNumber,
        createdAt: inv.createdAt,
        type: "invoice",
        category: "withdrawal",
        typeLabel: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A",
        description: inv.notes ? `${inv.notes}${subCustNote}` : subCustNote ? subCustNote.trim() : "",
        invoiceNotes: inv.notes || "",
        subtotal: inv.subtotal,
        discountTotal: inv.discountTotal || 0,
        taxAmount: inv.taxAmount || 0,
        totalAmount: inv.totalAmount,
        paidAmount: inv.paidAmount || 0,
        remainingAmount: inv.remainingAmount ?? Number(inv.totalAmount || 0) - Number(inv.paidAmount || 0),
        currencySymbol: inv.currencySymbol,
        subCustomerName: inv.subCustomerName || inv.customCustomerText,
        items: itemsDetail,
        debit: inv.baseTotalAmount || inv.totalAmount,
        credit: 0
      });
      const rawPaid = inv.basePaidAmount !== void 0 ? inv.basePaidAmount : inv.paidAmount || 0;
      const linkedAtomicPaid = Number(inv.receiptVoucherTotalBase || 0);
      const paidInInv = Math.max(0, Number((Number(rawPaid) - linkedAtomicPaid).toFixed(2)));
      if (paidInInv > 0) {
        const pmtMethodLabel = inv.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B (\u0627\u0644\u0635\u0646\u062F\u0648\u0642)" : inv.paymentMethod === "card" ? "\u0628\u0637\u0627\u0642\u0629/\u0634\u0628\u0643\u0629" : inv.paymentMethod === "bank_transfer" ? "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A" : inv.paymentMethod === "cheque" ? "\u0634\u064A\u0643 \u0628\u0646\u0643\u064A" : "\u0633\u062F\u0627\u062F \u0645\u0639 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629";
        allTx.push({
          id: `${inv.id}-pmt`,
          date: inv.date,
          refNum: inv.invoiceNumber,
          createdAt: inv.createdAt,
          sourceInvoiceId: inv.id,
          type: "receipt",
          category: "receipt",
          typeLabel: "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A",
          description: `\u0633\u062F\u0627\u062F \u0642\u064A\u0645\u0629 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 (${pmtMethodLabel})`,
          paymentMethod: inv.paymentMethod,
          paymentMethodLabel: pmtMethodLabel,
          voucherNotes: inv.paymentNotes || inv.receiptNotes || "",
          subCustomerName: inv.subCustomerName || inv.customCustomerText,
          debit: 0,
          credit: paidInInv
        });
      }
    }
  });
  printOrders.forEach((job) => {
    if (directParty(job.customerId)) {
      if (job.status !== "delivered") {
        return;
      }
      const alreadyHasInvoice = invoices.some(
        (inv) => inv.printJobId === job.id || Boolean(job.associatedInvoiceId) && inv.id === job.associatedInvoiceId
      );
      if (alreadyHasInvoice) {
        return;
      }
      allTx.push({
        id: job.id,
        date: job.deliveryDate || job.createdAt,
        refNum: job.orderNumber,
        createdAt: job.createdAt,
        type: "invoice",
        category: "withdrawal",
        typeLabel: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A",
        description: `\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A - \u0623\u0645\u0631 \u062A\u0634\u063A\u064A\u0644 \u0645\u0637\u0628\u0639\u0629: ${job.title} (${job.quantity} \u0646\u0633\u062E\u0629)${job.paperType ? ` - \u0648\u0631\u0642: ${job.paperType}` : ""}`,
        items: [
          {
            itemName: job.title,
            quantity: job.quantity,
            unitPrice: job.quantity > 0 ? job.totalPrice / job.quantity : job.totalPrice,
            total: job.totalPrice,
            unit: job.dimensions || "\u0648\u062D\u062F\u0629",
            notes: job.notes
          }
        ],
        debit: job.totalPrice,
        credit: 0
      });
      if (job.depositPaid > 0) {
        const hasMatchingVoucher = vouchers.some(
          (v) => directParty(v.partyId) && (v.voucherNumber === `DEP-${job.orderNumber}` || v.description && v.description.includes(job.orderNumber))
        );
        if (!hasMatchingVoucher) {
          allTx.push({
            id: `${job.id}-dep`,
            date: job.createdAt,
            refNum: `DEP-${job.orderNumber}`,
            createdAt: job.createdAt,
            sourceInvoiceId: job.id,
            type: "receipt",
            category: "receipt",
            typeLabel: "\u0633\u0646\u062F \u0642\u0628\u0636",
            description: `\u0639\u0631\u0628\u0648\u0646 \u0645\u0633\u062A\u0644\u0645 \u0644\u0623\u0645\u0631 \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0645\u0633\u0644\u0651\u0645 ${job.orderNumber}`,
            debit: 0,
            credit: job.depositPaid
          });
        }
      }
    }
  });
  purchases.forEach((pur) => {
    if (pur.counterpartyType !== "employee" && directParty(pur.counterpartyId || pur.supplierId)) {
      const purItems = (pur.items || []).map((it) => ({
        itemName: it.itemName,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.total,
        length: it.length,
        width: it.width,
        count: it.count,
        hasDimensions: it.hasDimensions,
        unitCalculationType: it.unitCalculationType,
        discount: 0,
        notes: it.notes || it.description,
        unit: it.unit
      }));
      allTx.push({
        id: pur.id,
        date: pur.date,
        refNum: pur.invoiceNumber,
        createdAt: pur.createdAt,
        type: "purchase",
        category: "withdrawal",
        // For supplier, supplies/purchases
        typeLabel: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A",
        description: pur.notes || (pur.supplierInvoiceNumber ? `\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0648\u0631\u062F #${pur.supplierInvoiceNumber}` : ""),
        invoiceNotes: pur.notes || "",
        subtotal: pur.subtotal,
        discountTotal: 0,
        taxAmount: pur.taxAmount || 0,
        totalAmount: pur.totalAmount,
        items: purItems,
        debit: 0,
        credit: pur.baseTotalAmount ?? pur.totalAmount * (pur.exchangeRate || 1)
      });
      const paidInPur = Math.max(0, Number(((pur.basePaidAmount ?? (pur.paidAmount || 0) * (pur.exchangeRate || 1)) - Number(pur.paymentVoucherTotalBase || 0)).toFixed(2)));
      if (paidInPur > 0) {
        allTx.push({
          id: `${pur.id}-pmt`,
          date: pur.date,
          refNum: pur.invoiceNumber,
          createdAt: pur.createdAt,
          sourceInvoiceId: pur.id,
          type: "payment",
          category: "disbursement",
          typeLabel: "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A",
          description: `\u0633\u062F\u0627\u062F \u0642\u064A\u0645\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0644\u0644\u0637\u0631\u0641 (${pur.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A"})`,
          paymentMethod: pur.paymentMethod,
          paymentMethodLabel: pur.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B (\u0627\u0644\u0635\u0646\u062F\u0648\u0642)" : "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A",
          voucherNotes: pur.notes,
          debit: paidInPur,
          credit: 0
        });
      }
    }
  });
  purchaseReturns.forEach((ret) => {
    if (ret.counterpartyType !== "employee" && directParty(ret.counterpartyId || ret.supplierId)) {
      allTx.push({
        id: ret.id,
        date: ret.date,
        refNum: ret.returnNumber,
        createdAt: ret.createdAt,
        type: "purchase_return",
        category: "receipt",
        typeLabel: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A",
        description: `\u0645\u0631\u062A\u062C\u0639 \u062E\u0627\u0645\u0627\u062A \u0644\u0644\u0637\u0631\u0641 (${ret.items.map((i) => `${i.itemName} \xD7 ${i.quantity}`).join("\u060C ")})${ret.notes ? ` - ${ret.notes}` : ""}`,
        invoiceNotes: ret.notes,
        subtotal: ret.totalAmount,
        totalAmount: ret.totalAmount,
        debit: ret.baseTotalAmount ?? ret.totalAmount * (ret.exchangeRate || 1),
        credit: ret.counterpartyType && ret.settlementType !== "credit_balance" ? ret.baseTotalAmount ?? ret.totalAmount * (ret.exchangeRate || 1) : 0
      });
    }
  });
  salesReturns.forEach((ret) => {
    if (directParty(ret.customerId)) {
      allTx.push({
        id: ret.id,
        date: ret.date,
        refNum: ret.returnNumber,
        createdAt: ret.createdAt,
        type: "sales_return",
        category: "receipt",
        typeLabel: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0628\u064A\u0639\u0627\u062A",
        description: `\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A \u0644\u0644\u0639\u0645\u064A\u0644${ret.invoiceNumber ? ` (\u0639\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 ${ret.invoiceNumber})` : ""}: ${ret.items.map((i) => `${i.itemName} \xD7 ${i.quantity}`).join("\u060C ")}`,
        invoiceNotes: ret.notes,
        voucherNotes: ret.notes,
        subtotal: ret.subtotal,
        taxAmount: ret.taxAmount,
        totalAmount: ret.totalAmount,
        items: ret.items.map((it) => ({
          itemId: it.itemId,
          itemName: it.itemName,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          total: it.total,
          notes: it.reason
        })),
        debit: ret.postingVersion === 2 && ret.settlementType !== "credit_balance" ? ret.baseTotalAmount ?? ret.totalAmount * (ret.exchangeRate || 1) : 0,
        credit: ret.postingVersion === 2 ? ret.baseTotalAmount ?? ret.totalAmount * (ret.exchangeRate || 1) : ret.totalAmount
      });
    }
  });
  independentVouchers(vouchers).forEach((vch) => {
    const subTarget = party.isSubCustomer ? party : targetSubCustObj;
    const parentId = party.isSubCustomer ? subCustomerParentId(party) : party.id;
    const matchSub = !!subTarget && (vch.partyId === subTarget.id || vch.partyId === parentId && (vch.subCustomerId ? vch.subCustomerId === subTarget.id : !!vch.subCustomerName && normalizeSubCustomerName(vch.subCustomerName) === normalizeSubCustomerName(subTarget.name)));
    const isTarget = supplierMode ? directParty(vch.partyId) : party.isSubCustomer ? matchSub : vch.partyId === party.id && (!subCustomerId || subCustomerId === "all" || matchSub);
    if (isTarget) {
      const vchNote = vch.notes || vch.description;
      const treasuryCode = vch.treasuryAccountCode || vch.accountCode;
      const treasury = treasuries.find((t) => t.accountCode === treasuryCode || t.id === treasuryCode);
      const treasuryName2 = String(treasury?.name || "").trim();
      const walletName = treasuryName2.includes("\u062C\u0648\u0627\u0644 \u0628\u0627\u064A") && treasuryName2.includes("\u0637\u0644\u0629 \u0644\u0628\u0646\u0627\u0646") ? "\u062C\u0648\u0627\u0644 \u0628\u0627\u064A \u0637\u0644\u0629 \u0644\u0628\u0646\u0627\u0646" : treasuryName2;
      const isWallet = treasury?.type === "digital_wallet" || vch.paymentMethod === "e_wallet" || vch.paymentMethod === "electronic";
      const paymentMethodLabel = vch.paymentMethod === "cash" ? `\u0646\u0642\u062F\u0627\u064B${treasuryName2 ? " - " + treasuryName2 : ""}` : vch.paymentMethod === "cheque" ? `\u0634\u064A\u0643 \u0628\u0646\u0643\u064A${treasuryName2 ? " - " + treasuryName2 : ""}` : isWallet ? `\u062D\u0648\u0627\u0644\u0629 \u0645\u0627\u0644\u064A\u0629 \u0639\u0644\u0649 \u062D\u0633\u0627\u0628 ${walletName || treasuryCode || "\u0627\u0644\u0645\u062D\u0641\u0638\u0629 \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A\u0629"}` : vch.paymentMethod === "bank_transfer" ? `\u062D\u0648\u0627\u0644\u0629 \u0628\u0646\u0643\u064A\u0629 \u0639\u0644\u0649 \u062D\u0633\u0627\u0628 ${treasuryName2 || treasuryCode || "\u0627\u0644\u0628\u0646\u0643"}` : vch.paymentMethod === "card" || vch.paymentMethod === "pos" ? `\u062F\u0641\u0639 \u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A${treasuryName2 ? " - " + treasuryName2 : ""}` : treasuryName2 || vch.paymentMethod || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F\u0629";
      if (vch.type === "receipt") {
        const cashBase = Number(vch.baseAmount ?? vch.amount);
        const rebateBase = Number(vch.baseDiscountAmount ?? Number(vch.discountAmount || 0) * Number(vch.exchangeRate || 1));
        const receiptCredit = Number((Number(vch.receivableReliefBase ?? cashBase) + rebateBase).toFixed(2));
        allTx.push({
          id: vch.id,
          date: vch.date,
          refNum: displayVoucherNumber(vch, vouchers),
          createdAt: vch.createdAt,
          type: "receipt",
          category: "receipt",
          typeLabel: "\u0633\u0646\u062F \u0642\u0628\u0636",
          description: vch.description || "\u0633\u0646\u062F \u0642\u0628\u0636 \u0648\u062A\u062D\u0635\u064A\u0644 \u062F\u0641\u0639\u0629 \u0645\u0646 \u0627\u0644\u0639\u0645\u064A\u0644",
          voucherNotes: vchNote,
          paymentNotes: vch.paymentNotes || vch.transferReference || "",
          paymentMethod: vch.paymentMethod,
          paymentMethodLabel,
          receiptAmount: cashBase,
          receiptDiscount: rebateBase,
          treasuryName: treasuryName2,
          chequeNumber: vch.chequeNumber,
          chequeBank: vch.chequeBank,
          chequeDueDate: vch.chequeDueDate,
          transferReference: vch.transferReference,
          accountCode: vch.treasuryAccountCode || vch.accountCode,
          subCustomerName: vch.subCustomerName,
          debit: 0,
          credit: receiptCredit
        });
      } else {
        const isCust = party.type === "customer";
        allTx.push({
          id: vch.id,
          date: vch.date,
          refNum: displayVoucherNumber(vch, vouchers),
          createdAt: vch.createdAt,
          type: "payment",
          category: "disbursement",
          typeLabel: "\u0633\u0646\u062F \u0635\u0631\u0641",
          description: vch.description || (isCust ? "\u0633\u0646\u062F \u0635\u0631\u0641 \u0648\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0644\u0644\u0639\u0645\u064A\u0644" : "\u0633\u0646\u062F \u0635\u0631\u0641 \u0648\u0633\u062F\u0627\u062F \u062F\u0641\u0639\u0629 \u0644\u0644\u0645\u0648\u0631\u062F"),
          voucherNotes: vchNote,
          paymentMethod: vch.paymentMethod,
          paymentMethodLabel,
          chequeNumber: vch.chequeNumber,
          chequeBank: vch.chequeBank,
          chequeDueDate: vch.chequeDueDate,
          transferReference: vch.transferReference,
          accountCode: vch.treasuryAccountCode || vch.accountCode,
          subCustomerName: vch.subCustomerName,
          debit: Number(((vch.payableReliefBase ?? vch.baseAmount ?? vch.amount) + Number(vch.baseDiscountAmount ?? Number(vch.discountAmount || 0) * Number(vch.exchangeRate || 1))).toFixed(2)),
          credit: 0
        });
      }
    }
  });
  journalEntries.filter((e) => e.referenceType === "cheque").forEach((entry) => {
    const customerChequeLine = entry.lines.filter((l) => l.accountCode === "1201");
    const supplierChequeLine = entry.lines.filter((l) => l.accountCode === "2101");
    const relevant = supplierMode ? supplierChequeLine : customerChequeLine;
    relevant.forEach((line, lIdx) => {
      const entityLine = line;
      const who = entityLine.counterpartyId;
      const inScope = supplierMode ? directParty(who) : party.isSubCustomer ? who === party.id : subCustomerId && subCustomerId !== "all" ? who === subCustomerId : who === party.id || subCustomerId === "all" && subCustomers.some((p) => p.id === who && subCustomerParentId(p) === party.id);
      if (!who || !inScope) return;
      const raw = entry;
      const partyRate = supplierMode && raw.endorsementExchangeRate ? raw.endorsementExchangeRate : raw.exchangeRate ?? 1;
      const movementBase = Number(line.debit || 0) + Number(line.credit || 0);
      const ref = entry.entryNumber.replace(/^JE-/, "").replace(/-\d{2}$/, "");
      allTx.push({
        id: entry.id + "-" + who + "-" + lIdx,
        date: entry.date,
        refNum: ref,
        createdAt: entry.createdAt,
        type: "journal",
        category: line.debit > 0 ? supplierMode ? "disbursement" : "withdrawal" : "receipt",
        typeLabel: line.debit > 0 ? "\u062A\u0633\u0648\u064A\u0629 \u0634\u064A\u0643 / \u0625\u0639\u0627\u062F\u0629 \u0630\u0645\u0629" : "\u0627\u0633\u062A\u0644\u0627\u0645 \u0623\u0648 \u0631\u062C\u0648\u0639 \u0634\u064A\u0643",
        description: entry.description + (raw.currency && Number.isFinite(raw.amount) ? " \u2014 \u0645\u0628\u0644\u063A \u0627\u0644\u0634\u064A\u0643 \u0627\u0644\u0623\u0635\u0644\u064A: " + raw.amount + " " + raw.currency + "\u060C \u0633\u0639\u0631 \u062D\u0631\u0643\u0629 \u0627\u0644\u0637\u0631\u0641: " + partyRate + " \u0634\u064A\u0643\u0644 \u0644\u0643\u0644 \u0648\u062D\u062F\u0629" : ""),
        voucherNotes: "\u062D\u0631\u0643\u0629 \u0634\u064A\u0643 \u0645\u0648\u062B\u0642\u0629: " + entry.entryNumber + (raw.currency && Number.isFinite(raw.amount) ? " | \u0645\u0628\u0644\u063A \u062D\u0631\u0643\u0629 \u0647\u0630\u0627 \u0627\u0644\u0637\u0631\u0641: " + movementBase + " \u20AA" : ""),
        paymentMethod: "cheque",
        paymentMethodLabel: "\u0634\u064A\u0643 \u2014 \u062F\u0641\u062A\u0631 \u0627\u0644\u0634\u064A\u0643\u0627\u062A",
        chequeNumber: raw.chequeNumber,
        accountCode: line.accountCode,
        debit: Number(line.debit || 0),
        credit: Number(line.credit || 0)
      });
    });
  });
  journalEntries.filter(isMiniExpenseCounterpartyJournal).forEach((entry) => {
    entry.lines.forEach((line, index) => {
      const leg = miniExpenseCounterparty(line);
      const expected = leg.counterpartyType === "supplier" ? "2101" : leg.counterpartyType === "customer" ? "1201" : "";
      if (!expected || leg.accountCode !== expected || !directParty(leg.counterpartyId) || !supplierMode && subCustomerId && subCustomerId !== "all" && subCustomerId !== party.id) return;
      allTx.push({
        id: entry.id + "-" + index,
        date: entry.date,
        refNum: entry.entryNumber.replace(/^JE-/, ""),
        createdAt: entry.createdAt,
        type: "journal",
        category: "withdrawal",
        typeLabel: "\u0630\u0645\u0629 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0635\u0631\u0648\u0641",
        description: entry.description,
        accountCode: line.accountCode,
        debit: line.debit,
        credit: line.credit
      });
    });
  });
  journalEntries.filter((e) => !e.referenceType || e.referenceType === "manual").forEach((entry) => {
    entry.lines.forEach((line, lIdx) => {
      const supplierCounterparty = line.counterpartyId;
      const nameMatch = (name) => !!name && (line.description && line.description.includes(name) || entry.description && entry.description.includes(name) || line.accountName && line.accountName.includes(name));
      const isMatch = supplierMode ? supplierCounterparty ? directParty(supplierCounterparty) : supplierTargets.some((p) => nameMatch(p.name)) : nameMatch(party.name);
      if (isMatch) {
        allTx.push({
          id: `${entry.id}-${lIdx}`,
          date: entry.date,
          refNum: entry.entryNumber,
          createdAt: entry.createdAt,
          type: "journal",
          category: line.debit > 0 ? "withdrawal" : "receipt",
          typeLabel: "\u0642\u064A\u062F \u064A\u0648\u0645\u064A\u0629 \u062A\u0633\u0648\u064A\u0629",
          description: `${line.description || entry.description} [\u062D\u0633\u0627\u0628: ${line.accountName}]`,
          voucherNotes: entry.notes || entry.description,
          accountCode: line.accountCode,
          debit: line.debit,
          credit: line.credit
        });
      }
    });
  });
  const clearingLegMatches = (parentId, subId) => {
    if (supplierMode) return directParty(subId || parentId);
    if (party.isSubCustomer) return subId ? subId === party.id && parentId === subCustomerParentId(party) : parentId === party.id;
    if (parentId !== party.id) return false;
    return !subCustomerId || subCustomerId === "all" || subId === (targetSubCustObj?.id || subCustomerId);
  };
  businessClearings(debtClearings).forEach((clr) => {
    if (clearingLegMatches(clr.customerId, clr.creditSubCustomerId) && clr.creditPartyType !== "employee" && clr.creditPartyType !== "expense") {
      allTx.push({
        id: `${clr.id}-cust`,
        date: clr.date,
        refNum: clr.clearingNumber,
        createdAt: clr.createdAt,
        type: "clearance",
        category: "receipt",
        typeLabel: "\u0645\u0642\u0627\u0635\u0629",
        description: `\u0645\u0642\u0627\u0635\u0629 \u062A\u0633\u0648\u064A\u0629 \u0645\u0639 ${clr.supplierName} - ${clr.reason || "\u062A\u0633\u0648\u064A\u0629 \u0623\u0631\u0635\u062F\u0629 \u0645\u062A\u0628\u0627\u062F\u0644\u0629"}`,
        voucherNotes: clr.notes,
        counterPartyName: clr.supplierName + (clr.debitSubCustomerName ? " / " + clr.debitSubCustomerName : ""),
        subCustomerName: clr.creditSubCustomerName,
        reason: clr.reason,
        debit: 0,
        credit: clr.amount
      });
    }
    if (clearingLegMatches(clr.supplierId, clr.debitSubCustomerId) && clr.debitPartyType !== "employee" && clr.debitPartyType !== "expense") {
      allTx.push({
        id: `${clr.id}-supp`,
        date: clr.date,
        refNum: clr.clearingNumber,
        createdAt: clr.createdAt,
        type: "clearance",
        category: "disbursement",
        typeLabel: "\u0645\u0642\u0627\u0635\u0629",
        description: `\u0645\u0642\u0627\u0635\u0629 \u062A\u0633\u0648\u064A\u0629 \u0645\u0639 ${clr.customerName} - ${clr.reason || "\u062A\u0633\u0648\u064A\u0629 \u0623\u0631\u0635\u062F\u0629 \u0645\u062A\u0628\u0627\u062F\u0644\u0629"}`,
        voucherNotes: clr.notes,
        counterPartyName: clr.customerName + (clr.creditSubCustomerName ? " / " + clr.creditSubCustomerName : ""),
        subCustomerName: clr.debitSubCustomerName,
        reason: clr.reason,
        debit: clr.amount,
        credit: 0
      });
    }
  });
  allTx.sort(compareStatementChronology);
  let periodOpeningBalance = initialBal;
  const filteredTx = [];
  allTx.forEach((tx) => {
    if (fromDate && tx.date < fromDate) {
      periodOpeningBalance += tx.debit - tx.credit;
    } else if (!toDate || tx.date <= toDate) {
      filteredTx.push(tx);
    }
  });
  let running = periodOpeningBalance;
  const rows = [];
  let totalDebit = 0;
  let totalCredit = 0;
  let totalWithdrawals = 0;
  let totalReceipts = 0;
  let totalDisbursements = 0;
  filteredTx.forEach((tx) => {
    running += tx.debit - tx.credit;
    totalDebit += tx.debit;
    totalCredit += tx.credit;
    if (tx.category === "withdrawal") {
      totalWithdrawals += tx.debit;
    } else if (tx.category === "receipt") {
      totalReceipts += tx.credit;
    } else if (tx.category === "disbursement") {
      totalDisbursements += tx.debit;
    }
    rows.push({
      id: tx.id,
      date: tx.date,
      referenceNumber: tx.refNum,
      type: tx.type,
      category: tx.category,
      typeLabel: tx.typeLabel,
      description: tx.description,
      invoiceNotes: tx.invoiceNotes,
      voucherNotes: tx.voucherNotes,
      paymentNotes: tx.paymentNotes,
      subtotal: tx.subtotal,
      discountTotal: tx.discountTotal,
      discountAmount: tx.discountTotal,
      taxAmount: tx.taxAmount,
      totalAmount: tx.totalAmount,
      paidAmount: tx.paidAmount,
      remainingAmount: tx.remainingAmount,
      currencySymbol: tx.currencySymbol,
      paymentMethod: tx.paymentMethod,
      paymentMethodLabel: tx.paymentMethodLabel,
      receiptAmount: tx.receiptAmount,
      receiptDiscount: tx.receiptDiscount,
      chequeNumber: tx.chequeNumber,
      chequeBank: tx.chequeBank,
      chequeDueDate: tx.chequeDueDate,
      transferReference: tx.transferReference,
      accountCode: tx.accountCode,
      treasuryName: tx.treasuryName,
      counterPartyName: tx.counterPartyName,
      reason: tx.reason,
      subCustomerName: tx.subCustomerName,
      items: tx.items,
      debit: tx.debit,
      credit: tx.credit,
      runningBalance: running
    });
  });
  const closingBalance = running;
  const creditLimit = Number(party.creditLimit || 0);
  const isCreditExceeded = creditLimit > 0 && closingBalance > creditLimit;
  const creditUsagePercentage = creditLimit > 0 ? closingBalance / creditLimit * 100 : 0;
  return {
    party,
    fromDate,
    toDate,
    openingBalance: periodOpeningBalance,
    rows,
    totalDebit,
    totalCredit,
    totalWithdrawals,
    totalReceipts,
    totalDisbursements,
    netMovement: totalDebit - totalCredit,
    closingBalance,
    creditLimit,
    isCreditExceeded,
    creditUsagePercentage,
    statementDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
  };
}
function generateEmployeeStatement(params) {
  const {
    employee,
    fromDate,
    toDate,
    vouchers = [],
    advances = [],
    deductions = [],
    incentives = [],
    invoices = [],
    purchases = [],
    purchaseReturns = [],
    salesReturns = [],
    payrollSheets = [],
    journalEntries = [],
    debtClearings = []
  } = params;
  const allTx = [];
  const approvedPayrolls = payrollSheets.filter((sheet) => sheet.status === "approved" || sheet.status === "reversed");
  const approvedPayrollIds = new Set(approvedPayrolls.map((sheet) => sheet.id));
  const approvedPayrollVoucherNumbers = new Set(
    approvedPayrolls.map((sheet) => sheet.voucherNumber).filter(Boolean)
  );
  const empId = (employee.id || "").trim();
  const empCode = (employee.code || "").trim();
  const empName = (employee.name || "").trim();
  const empPhone = (employee.phone || "").trim();
  const isMatched = (targetId, targetName, targetText, targetEmpId) => {
    if (targetId) {
      const tid = targetId.trim();
      if (tid === empId) return true;
      if (empCode && tid.toLowerCase() === empCode.toLowerCase()) return true;
    }
    if (targetEmpId) {
      const teid = targetEmpId.trim();
      if (teid === empId) return true;
      if (empCode && teid.toLowerCase() === empCode.toLowerCase()) return true;
    }
    if (targetName && empName) {
      const tname = targetName.trim().toLowerCase();
      const ename = empName.toLowerCase();
      if (tname === ename) return true;
      if (tname.includes(ename) || ename.includes(tname)) return true;
    }
    if (empPhone && targetText && targetText.includes(empPhone)) return true;
    if (targetText) {
      const textLower = targetText.toLowerCase();
      if (empCode && empCode.length >= 2) {
        const re = new RegExp(`(^|[^a-zA-Z0-9\u0600-\u06FF])${empCode}([^a-zA-Z0-9\u0600-\u06FF]|$)`, "i");
        if (re.test(textLower)) return true;
      }
      if (empName && empName.length >= 3 && textLower.includes(empName.toLowerCase())) {
        return true;
      }
    }
    return false;
  };
  (employee.paymentHistory || []).forEach((record) => {
    if (record.type !== "advance" && record.voucherNumber && approvedPayrollVoucherNumbers.has(record.voucherNumber)) return;
    if (record.type === "advance") {
      allTx.push({
        id: record.id,
        date: record.date,
        refNum: record.voucherNumber || `ADV-${record.id.slice(0, 6)}`,
        type: "advance",
        typeLabel: "\u0633\u0644\u0641\u0629 \u0646\u0642\u062F\u064A\u0629",
        description: record.notes || `\u0633\u0644\u0641\u0629 \u0646\u0642\u062F\u064A\u0629 \u0645\u0633\u062A\u0644\u0645\u0629 (${record.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : "\u062A\u062D\u0648\u064A\u0644"})`,
        entitlement: 0,
        advance: record.amount,
        deduction: 0,
        disbursement: 0,
        paymentMethod: record.paymentMethod,
        period: record.period,
        notes: record.notes
      });
    } else {
      allTx.push({
        id: record.id,
        date: record.date,
        refNum: record.voucherNumber || `PAY-${record.id.slice(0, 6)}`,
        type: "payment_disbursement",
        typeLabel: "\u0635\u0631\u0641 \u0631\u0627\u062A\u0628",
        description: record.notes || `\u0635\u0631\u0641 \u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0645\u0633\u062A\u062D\u0642 \u0639\u0646 \u0641\u062A\u0631\u0629 ${record.period || "\u0627\u0644\u0634\u0647\u0631"}`,
        entitlement: 0,
        advance: 0,
        deduction: 0,
        disbursement: record.amount,
        paymentMethod: record.paymentMethod,
        period: record.period,
        notes: record.notes
      });
    }
  });
  advances.forEach((adv) => {
    if (adv.status !== "cancelled" && adv.disbursedImmediately) {
      const matches = isMatched(adv.employeeId, adv.employeeName, adv.reason) || adv.employeeId === empId;
      if (matches) {
        const exists = allTx.some((t) => t.id === adv.id || (adv.voucherNumber ? t.refNum === adv.voucherNumber : adv.employeePostingVersion !== 3 && t.date === adv.date && t.advance === adv.amount));
        if (!exists) {
          allTx.push({
            id: adv.id,
            date: adv.date,
            refNum: adv.voucherNumber || `ADV-${adv.id.slice(0, 6)}`,
            type: "advance",
            typeLabel: "\u0633\u0644\u0641\u0629 \u0646\u0642\u062F\u064A\u0629",
            description: adv.reason || "\u0637\u0644\u0628 \u0633\u0644\u0641\u0629 \u0646\u0642\u062F\u064A\u0629 \u0645\u0639\u062A\u0645\u062F\u0629",
            entitlement: 0,
            advance: adv.amount,
            deduction: 0,
            disbursement: 0,
            notes: adv.reason
          });
        }
      }
    }
  });
  deductions.forEach((ded) => {
    if (ded.status === "deducted" && (!ded.payrollSheetId || !approvedPayrollIds.has(ded.payrollSheetId))) {
      const matches = isMatched(ded.employeeId, ded.employeeName, ded.reason) || ded.employeeId === empId;
      if (matches) {
        allTx.push({
          id: ded.id,
          date: ded.date,
          refNum: `DED-${ded.id.slice(0, 6)}`,
          type: "deduction",
          typeLabel: "\u062E\u0635\u0645 / \u0627\u0633\u062A\u0642\u0637\u0627\u0639",
          description: ded.reason || "\u062E\u0635\u0645 \u0625\u062F\u0627\u0631\u064A \u0623\u0648 \u0627\u0633\u062A\u0642\u0637\u0627\u0639 \u063A\u064A\u0627\u0628",
          entitlement: 0,
          advance: 0,
          deduction: ded.amount,
          disbursement: 0,
          notes: ded.reason
        });
      }
    }
  });
  incentives.forEach((inc) => {
    if (inc.status !== "paid" || inc.payrollSheetId && approvedPayrollIds.has(inc.payrollSheetId)) return;
    const matches = isMatched(inc.employeeId, inc.employeeName, inc.reason) || inc.employeeId === empId;
    if (matches) {
      allTx.push({
        id: inc.id,
        date: inc.date,
        refNum: `INC-${inc.id.slice(0, 6)}`,
        type: "incentive",
        typeLabel: "\u0645\u0643\u0627\u0641\u0623\u0629 \u0648\u062D\u0627\u0641\u0632",
        description: inc.reason || "\u0645\u0643\u0627\u0641\u0623\u0629 \u062A\u0645\u064A\u0632 \u0648\u062D\u0627\u0641\u0632 \u0623\u062F\u0627\u0621",
        entitlement: inc.amount,
        advance: 0,
        deduction: 0,
        disbursement: 0,
        notes: inc.reason
      });
    }
  });
  independentVouchers(vouchers).forEach((vch) => {
    if (vch.relatedDocType === "payroll" || vch.relatedDocType === "payroll_reversal") return;
    const matches = vch.partyType ? vch.partyType === "employee" && (vch.employeeId || vch.partyId) === empId : isMatched(vch.partyId, vch.partyName, vch.description, vch.employeeId);
    if (!matches) return;
    const alreadyLogged = allTx.some((t) => t.id === vch.id || t.refNum && t.refNum === vch.voucherNumber);
    if (alreadyLogged) return;
    if (vch.type === "payment") {
      const isAdvance = vch.description?.includes("\u0633\u0644\u0641\u0629") || vch.voucherNumber?.includes("ADV");
      if (isAdvance) {
        allTx.push({
          id: vch.id,
          date: vch.date,
          refNum: displayVoucherNumber(vch, vouchers),
          type: "advance",
          typeLabel: "\u0633\u0644\u0641\u0629 \u0646\u0642\u062F\u064A\u0629 (\u0633\u0646\u062F \u0635\u0631\u0641)",
          description: vch.description || `\u0633\u0646\u062F \u0635\u0631\u0641 \u0633\u0644\u0641\u0629 \u0644\u0644\u0645\u0648\u0638\u0641 ${empName}`,
          entitlement: 0,
          advance: vch.amount,
          deduction: 0,
          disbursement: 0
        });
      } else {
        allTx.push({
          id: vch.id,
          date: vch.date,
          refNum: displayVoucherNumber(vch, vouchers),
          type: "payment_disbursement",
          typeLabel: "\u0633\u0646\u062F \u0635\u0631\u0641",
          description: vch.description || `\u0633\u0646\u062F \u0635\u0631\u0641 \u0644\u0644\u0645\u0648\u0638\u0641 ${empName}`,
          entitlement: 0,
          advance: 0,
          deduction: 0,
          disbursement: vch.amount
        });
      }
    } else if (vch.type === "receipt") {
      allTx.push({
        id: vch.id,
        date: vch.date,
        refNum: displayVoucherNumber(vch, vouchers),
        type: "receipt",
        typeLabel: "\u0633\u0646\u062F \u0642\u0628\u0636 (\u062A\u0633\u062F\u064A\u062F/\u0625\u064A\u062F\u0627\u0639)",
        description: vch.description || `\u0633\u0646\u062F \u0642\u0628\u0636 \u0627\u0633\u062A\u0644\u0627\u0645 \u0645\u0627\u0644\u064A \u0645\u0646 \u0627\u0644\u0645\u0648\u0638\u0641 ${empName}`,
        entitlement: vch.amount,
        advance: 0,
        deduction: 0,
        disbursement: 0
      });
    }
  });
  invoices.forEach((inv) => {
    if (!isConfirmedSalesInvoice(inv)) return;
    if (!isInvoiceAccountingEligible(inv.workflowStatus)) return;
    const isDirectEmployeeCust = inv.counterpartyType === "employee" && inv.counterpartyId === empId || inv.employeeId === empId || inv.customerId === empId && (!inv.counterpartyType || inv.counterpartyType === "employee");
    const isLinkedByRepOrNote = !isDirectEmployeeCust && (inv.representative && isMatched(void 0, inv.representative, void 0) || isMatched(void 0, void 0, `${inv.notes || ""} ${inv.customCustomerText || ""}`));
    if (isDirectEmployeeCust) {
      const desc = inv.notes || "";
      const mappedItems = (inv.items || []).map((it) => ({
        itemId: it.itemId,
        itemCode: it.itemCode,
        itemName: it.itemName,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.total,
        length: it.length,
        width: it.width,
        count: it.count,
        hasDimensions: it.hasDimensions,
        unitCalculationType: it.unitCalculationType,
        discount: it.discount,
        unit: it.unit,
        notes: it.notes,
        description: it.description,
        imageThumbnail: it.imageThumbnail,
        attachments: it.attachments
      }));
      allTx.push({
        id: inv.id,
        date: inv.date,
        refNum: inv.invoiceNumber,
        type: "invoice",
        typeLabel: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A (\u0645\u0633\u062D\u0648\u0628\u0627\u062A \u0623\u0635\u0646\u0627\u0641)",
        description: desc,
        entitlement: 0,
        advance: 0,
        deduction: 0,
        disbursement: inv.baseTotalAmount ?? inv.totalAmount,
        notes: inv.notes,
        invoiceNotes: inv.notes,
        subtotal: inv.subtotal,
        discountTotal: inv.discountTotal,
        taxAmount: inv.taxAmount,
        additionalCharges: inv.additionalCharges,
        totalAmount: inv.totalAmount,
        paidAmount: inv.paidAmount,
        remainingAmount: inv.remainingAmount,
        invoiceCurrency: inv.currency || "ILS",
        items: mappedItems
      });
      const paidVal = inv.basePaidAmount ?? inv.paidAmount ?? 0;
      if (paidVal > 0) {
        allTx.push({
          id: `${inv.id}-pmt`,
          date: inv.date,
          refNum: inv.invoiceNumber,
          type: "receipt",
          typeLabel: "\u0633\u062F\u0627\u062F \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A",
          description: `\u0633\u062F\u0627\u062F \u0641\u0648\u0631\u064A \u0639\u0644\u0649 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A ${inv.invoiceNumber} (${inv.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : "\u062A\u062D\u0648\u064A\u0644"})`,
          entitlement: paidVal,
          advance: 0,
          deduction: 0,
          disbursement: 0
        });
      }
    } else if (isLinkedByRepOrNote) {
      const mappedItems = (inv.items || []).map((it) => ({
        itemId: it.itemId,
        itemCode: it.itemCode,
        itemName: it.itemName,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.total,
        length: it.length,
        width: it.width,
        count: it.count,
        hasDimensions: it.hasDimensions,
        unitCalculationType: it.unitCalculationType,
        discount: it.discount,
        unit: it.unit,
        notes: it.notes,
        description: it.description,
        imageThumbnail: it.imageThumbnail,
        attachments: it.attachments
      }));
      allTx.push({
        id: inv.id,
        date: inv.date,
        refNum: inv.invoiceNumber,
        type: "invoice",
        typeLabel: "\u0639\u0645\u0644\u064A\u0629 \u0645\u0628\u064A\u0639\u0627\u062A (\u0645\u0646\u062F\u0648\u0628/\u0643\u0627\u0634\u064A\u0631)",
        description: inv.notes ? inv.notes : inv.customerName ? `\u0627\u0644\u0639\u0645\u064A\u0644: ${inv.customerName}${inv.representative ? ` (\u0627\u0644\u0645\u0646\u062F\u0648\u0628: ${inv.representative})` : ""}` : "",
        entitlement: 0,
        advance: 0,
        deduction: 0,
        disbursement: 0,
        notes: inv.notes,
        invoiceNotes: inv.notes,
        subtotal: inv.subtotal,
        discountTotal: inv.discountTotal,
        taxAmount: inv.taxAmount,
        additionalCharges: inv.additionalCharges,
        totalAmount: inv.totalAmount,
        paidAmount: inv.paidAmount,
        remainingAmount: inv.remainingAmount,
        invoiceCurrency: inv.currency || "ILS",
        items: mappedItems
      });
    }
  });
  purchases.forEach((p) => {
    const isLinked = p.counterpartyType ? p.counterpartyType === "employee" && (p.counterpartyId || p.employeeId) === empId : isMatched(p.supplierId, p.supplierName, p.notes, p.employeeId);
    if (!isLinked) return;
    const desc = p.notes || "";
    const mappedItems = (p.items || []).map((it) => ({
      itemId: it.itemId || it.id || "",
      itemCode: it.itemCode || "",
      itemName: it.itemName,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: it.total,
      length: it.length,
      width: it.width,
      count: it.count,
      hasDimensions: it.hasDimensions,
      unitCalculationType: it.unitCalculationType,
      unit: it.unit || "",
      notes: it.notes || "",
      imageThumbnail: it.imageThumbnail || ""
    }));
    allTx.push({
      id: p.id,
      date: p.date,
      refNum: p.invoiceNumber,
      type: "purchase",
      typeLabel: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A / \u062A\u0648\u0631\u064A\u062F",
      description: desc,
      entitlement: p.baseTotalAmount ?? p.totalAmount * (p.exchangeRate || 1),
      advance: 0,
      deduction: 0,
      disbursement: 0,
      notes: p.notes,
      invoiceNotes: p.notes,
      items: mappedItems
    });
    const purchasePaid = p.basePaidAmount ?? (p.paidAmount || 0) * (p.exchangeRate || 1);
    if (purchasePaid > 0) {
      allTx.push({
        id: `${p.id}-pmt`,
        date: p.date,
        refNum: p.invoiceNumber,
        type: "payment_disbursement",
        typeLabel: "\u0633\u062F\u0627\u062F \u0642\u064A\u0645\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0644\u0644\u0645\u0648\u0638\u0641",
        description: `\u0633\u062F\u0627\u062F \u0648\u0635\u0631\u0641 \u0642\u064A\u0645\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A ${p.invoiceNumber}`,
        entitlement: 0,
        advance: 0,
        deduction: 0,
        disbursement: purchasePaid
      });
    }
  });
  purchaseReturns.forEach((pr) => {
    const isLinked = pr.counterpartyType ? pr.counterpartyType === "employee" && (pr.counterpartyId || pr.employeeId) === empId : isMatched(pr.supplierId, pr.supplierName, pr.notes, pr.employeeId);
    if (!isLinked) return;
    allTx.push({
      id: pr.id,
      date: pr.date,
      refNum: pr.returnNumber,
      type: "purchase",
      typeLabel: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A",
      description: `\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0631\u0642\u0645 ${pr.returnNumber} - \u0625\u062C\u0645\u0627\u0644\u064A ${pr.totalAmount.toFixed(2)}`,
      entitlement: pr.counterpartyType && pr.settlementType !== "credit_balance" ? pr.baseTotalAmount ?? pr.totalAmount * (pr.exchangeRate || 1) : 0,
      advance: 0,
      deduction: pr.baseTotalAmount ?? pr.totalAmount * (pr.exchangeRate || 1),
      disbursement: 0
    });
  });
  (payrollSheets || []).forEach((sheet) => {
    if (sheet.status !== "approved") return;
    const sheetItems = sheet.items || sheet.lines || [];
    const line = sheetItems.find(
      (l) => l.employeeId === empId || empCode && l.employeeCode?.toLowerCase() === empCode.toLowerCase()
    );
    if (!line || line.isIncluded === false) return;
    const sheetDate = String(sheet.disbursedAt || sheet.createdAt || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sheetDate)) return;
    const basicSalary = Number(line.basicSalary || 0);
    const allowances = Number(line.allowances || line.allowancesTotal || 0);
    const payrollIncentives = Number(line.incentives || 0);
    const payrollDeductions = Number(line.deductions || line.deductionsTotal || 0);
    const advancesDeducted = Number(line.advancesDeducted || 0);
    const gross = basicSalary + allowances + payrollIncentives;
    const expectedNet = Math.round((gross - payrollDeductions - advancesDeducted) * 100) / 100;
    const netSalary = line.netSalary === void 0 ? expectedNet : Number(line.netSalary);
    if ([basicSalary, allowances, payrollIncentives, payrollDeductions, advancesDeducted, netSalary].some((value) => !Number.isFinite(value) || value < 0)) return;
    allTx.push({
      id: `payroll-${sheet.id}-${empId}`,
      date: sheetDate,
      refNum: sheet.sheetNumber || `SHT-${sheet.id.slice(0, 6)}`,
      type: "payroll_sheet",
      typeLabel: "\u0645\u0633\u064A\u0631 \u0631\u0627\u062A\u0628 \u0645\u0639\u062A\u0645\u062F",
      description: `\u0631\u0627\u062A\u0628 ${sheet.period || ""} \u2014 \u0645\u0633\u062A\u062D\u0642\u0627\u062A \u0648\u0635\u0631\u0641 \u0645\u0639\u062A\u0645\u062F`,
      entitlement: gross,
      advance: 0,
      deduction: payrollDeductions,
      disbursement: netSalary,
      period: sheet.period,
      payrollDetails: {
        basicSalary,
        allowances,
        incentives: payrollIncentives,
        deductions: payrollDeductions,
        advancesDeducted,
        netSalary,
        period: String(sheet.period || ""),
        status: "approved"
      }
    });
  });
  businessClearings(debtClearings || []).forEach((dc) => {
    if (dc.transferVersion === 2) {
      const credit = dc.creditPartyType === "employee" && dc.customerId === empId;
      const debit = dc.debitPartyType === "employee" && dc.supplierId === empId;
      if (credit || debit) allTx.push({
        id: dc.id,
        date: dc.date,
        refNum: dc.clearingNumber,
        type: "debt_clearing",
        typeLabel: "\u0645\u0642\u0627\u0635\u0629",
        description: "\u0645\u0642\u0627\u0635\u0629 \u0645\u0639 " + (credit ? dc.supplierName : dc.customerName) + " - " + dc.reason,
        entitlement: credit ? dc.amount : 0,
        advance: 0,
        deduction: 0,
        disbursement: debit ? dc.amount : 0
      });
      return;
    }
    if (isMatched(dc.customerId, dc.customerName, dc.reason) || isMatched(dc.supplierId, dc.supplierName, dc.reason)) {
      allTx.push({
        id: dc.id,
        date: dc.date,
        refNum: dc.clearingNumber || `DC-${dc.id.slice(0, 6)}`,
        type: "debt_clearing",
        typeLabel: "\u0645\u0642\u0627\u0635\u0629",
        description: dc.reason || "\u062A\u0633\u0648\u064A\u0629 \u062D\u0633\u0627\u0628 \u0645\u0627\u0644\u064A \u0648\u0645\u0642\u0627\u0635\u0629",
        entitlement: dc.amount > 0 ? dc.amount : 0,
        advance: 0,
        deduction: 0,
        disbursement: dc.amount < 0 ? Math.abs(dc.amount) : 0
      });
    }
  });
  journalEntries.filter(isMiniExpenseCounterpartyJournal).forEach((entry) => {
    entry.lines.forEach((line, index) => {
      const leg = miniExpenseCounterparty(line);
      if (leg.accountCode !== "1104" || leg.counterpartyType !== "employee" || leg.counterpartyId !== empId) return;
      allTx.push({
        id: entry.id + "-" + index,
        date: entry.date,
        refNum: entry.entryNumber.replace(/^JE-/, ""),
        type: "journal_entry",
        typeLabel: "\u0630\u0645\u0629 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0635\u0631\u0648\u0641",
        description: entry.description,
        entitlement: line.credit,
        advance: 0,
        deduction: 0,
        disbursement: line.debit
      });
    });
  });
  (journalEntries || []).forEach((entry) => {
    if (entry.referenceType !== "manual" || entry.referenceId !== empId) return;
    const employeeAdvanceLines = (entry.lines || []).filter((line) => line.accountCode === "1104");
    if (!employeeAdvanceLines.length) return;
    if (allTx.some((tx) => tx.id === entry.id || tx.refNum === entry.entryNumber)) return;
    const advanceDebit = employeeAdvanceLines.reduce((sum3, line) => sum3 + Number(line.debit || 0), 0);
    const advanceCredit = employeeAdvanceLines.reduce((sum3, line) => sum3 + Number(line.credit || 0), 0);
    if (advanceDebit === 0 && advanceCredit === 0) return;
    allTx.push({
      id: entry.id,
      date: entry.date,
      refNum: entry.entryNumber,
      type: "journal_entry",
      typeLabel: "\u062A\u0633\u0648\u064A\u0629 \u064A\u062F\u0648\u064A\u0629 \u0645\u0639\u062A\u0645\u062F\u0629 \u0644\u0633\u0644\u0641\u0629 \u0645\u0648\u0638\u0641",
      description: entry.description || "\u062A\u0633\u0648\u064A\u0629 \u0633\u0644\u0641\u0629 \u0645\u0631\u062A\u0628\u0637\u0629 \u0628\u0645\u0639\u0631\u0641 \u0627\u0644\u0645\u0648\u0638\u0641",
      entitlement: advanceCredit,
      advance: 0,
      deduction: 0,
      disbursement: advanceDebit
    });
  });
  allTx.sort((a, b) => a.date.localeCompare(b.date));
  let periodOpeningBalance = 0;
  const filteredTx = [];
  allTx.forEach((tx) => {
    const netChange = tx.entitlement - (tx.advance + tx.deduction + tx.disbursement);
    if (fromDate && tx.date < fromDate) {
      periodOpeningBalance += netChange;
    } else if (!toDate || tx.date <= toDate) {
      filteredTx.push(tx);
    }
  });
  let running = periodOpeningBalance;
  let totalEntitlements = 0;
  let totalAdvances = 0;
  let totalDeductions = 0;
  let totalDisbursements = 0;
  const rows = [];
  filteredTx.forEach((tx) => {
    const netChange = tx.entitlement - (tx.advance + tx.deduction + tx.disbursement);
    running += netChange;
    totalEntitlements += tx.entitlement;
    totalAdvances += tx.advance;
    totalDeductions += tx.deduction;
    totalDisbursements += tx.disbursement;
    rows.push({
      id: tx.id,
      date: tx.date,
      referenceNumber: tx.refNum,
      type: tx.type,
      typeLabel: tx.typeLabel,
      description: tx.description,
      entitlement: tx.entitlement,
      advance: tx.advance,
      deduction: tx.deduction,
      disbursement: tx.disbursement,
      runningBalance: running,
      paymentMethod: tx.paymentMethod,
      period: tx.period,
      notes: tx.notes,
      invoiceNotes: tx.invoiceNotes,
      items: tx.items,
      subtotal: tx.subtotal,
      discountTotal: tx.discountTotal,
      taxAmount: tx.taxAmount,
      additionalCharges: tx.additionalCharges,
      totalAmount: tx.totalAmount,
      paidAmount: tx.paidAmount,
      remainingAmount: tx.remainingAmount,
      invoiceCurrency: tx.invoiceCurrency,
      payrollDetails: tx.payrollDetails
    });
  });
  const totalDue = totalEntitlements;
  const totalPaid = totalAdvances + totalDeductions + totalDisbursements;
  return {
    employee,
    fromDate,
    toDate,
    openingBalance: periodOpeningBalance,
    rows,
    totalEntitlements,
    totalAdvances,
    totalDeductions,
    totalDisbursements,
    totalDue,
    totalPaid,
    closingBalance: running,
    statementDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
  };
}

// src/components/common/PrintHeader.tsx
import { Building2, MapPin, Hash } from "lucide-react";
import { jsx as jsx5, jsxs as jsxs4 } from "react/jsx-runtime";
var PrintHeader = ({
  title,
  subtitle,
  docNumber,
  docDate,
  badge,
  badgeColor = "bg-slate-900 text-white",
  extraMeta,
  rightAction,
  qrCode,
  overrideSettings,
  className = "",
  showBorder = true
}) => {
  const { settings: contextSettings } = useAccounting();
  const settings = { ...contextSettings, ...overrideSettings || {} };
  const headerImageUrl = settings.headerImageUrl || settings.letterheadUrl || settings.headerImage || "";
  const logoUrl = settings.logoUrl || settings.logo || "";
  const businessName = settings.businessName || settings.name || "\u0627\u0644\u0645\u0646\u0634\u0623\u0629 \u0627\u0644\u062A\u062C\u0627\u0631\u064A\u0629";
  const hasFullHeader = Boolean(headerImageUrl && headerImageUrl.trim());
  const hasLogo = Boolean(logoUrl && logoUrl.trim());
  const addressesList = (settings.addresses && settings.addresses.length > 0 ? settings.addresses : settings.address ? [settings.address] : []).filter((a) => a && a.trim());
  const phonesList = (settings.phones && settings.phones.length > 0 ? settings.phones : settings.phone ? [settings.phone] : []).filter((p) => p && p.trim());
  const maxPairs = Math.max(addressesList.length, phonesList.length);
  const pairedContactLines = [];
  for (let i = 0; i < maxPairs; i++) {
    const addr = addressesList[i];
    const ph = phonesList[i];
    if (addr && ph) {
      pairedContactLines.push(`${addr} - ${ph}`);
    } else if (addr) {
      pairedContactLines.push(addr);
    } else if (ph) {
      pairedContactLines.push(ph);
    }
  }
  if (hasFullHeader) {
    return /* @__PURE__ */ jsxs4("div", { className: `print-header w-full mb-2 print:mb-1.5 print:block ${className}`, "data-component": "print-header", children: [
      /* @__PURE__ */ jsx5("div", { className: "w-full overflow-hidden rounded-lg border border-slate-200/60 print:border-none print:rounded-none bg-white", children: /* @__PURE__ */ jsx5(
        "img",
        {
          src: headerImageUrl,
          alt: businessName || "\u062A\u0631\u0648\u064A\u0633\u0629 \u0631\u0633\u0645\u064A\u0629",
          className: "w-full max-h-40 sm:max-h-48 md:max-h-56 object-contain object-center print:max-h-44 mx-auto block"
        }
      ) }),
      (title || docNumber || docDate || badge || extraMeta || qrCode) && /* @__PURE__ */ jsxs4("div", { className: `mt-1 pt-1 pb-1 flex items-center justify-between gap-2 text-xs w-full ${showBorder ? "border-b-2 border-slate-900" : ""}`, children: [
        /* @__PURE__ */ jsx5("div", { className: "w-1/3 text-right font-mono text-xs text-slate-900 font-bold truncate", children: docNumber && /* @__PURE__ */ jsxs4("div", { className: "inline-flex items-center gap-1", children: [
          /* @__PURE__ */ jsx5("span", { className: "text-slate-600 font-sans font-semibold text-xs", children: "\u0627\u0644\u0631\u0642\u0645:" }),
          /* @__PURE__ */ jsx5("strong", { className: "text-slate-950 font-black text-sm", children: docNumber })
        ] }) }),
        /* @__PURE__ */ jsxs4("div", { className: "w-1/3 flex flex-col justify-center items-center", children: [
          title && /* @__PURE__ */ jsx5("div", { className: "bg-[#2b3a67] text-white border-2 border-[#2b3a67] font-black text-xs sm:text-sm px-6 py-0.5 rounded-xl text-center whitespace-nowrap inline-block tracking-wide shadow-xs", children: title }),
          badge && /* @__PURE__ */ jsx5("span", { className: `px-2 py-0.5 rounded text-[10px] font-bold mt-1 ${badgeColor}`, children: badge })
        ] }),
        /* @__PURE__ */ jsx5("div", { className: "w-1/3 text-left font-mono text-xs text-slate-900 font-bold truncate", children: docDate && /* @__PURE__ */ jsxs4("div", { className: "inline-flex items-center gap-1", children: [
          /* @__PURE__ */ jsx5("span", { className: "text-slate-600 font-sans font-semibold text-xs", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E:" }),
          /* @__PURE__ */ jsx5("span", { className: "text-slate-950 font-bold text-xs", children: docDate })
        ] }) })
      ] })
    ] });
  }
  return /* @__PURE__ */ jsxs4("div", { className: `print-header w-full mb-2 print:mb-1.5 print:block ${showBorder ? "border-b-2 border-slate-900 pb-1.5" : ""} ${className}`, "data-component": "print-header", children: [
    /* @__PURE__ */ jsxs4("div", { className: "flex flex-col sm:flex-row justify-between items-start gap-4", children: [
      /* @__PURE__ */ jsxs4("div", { className: "flex items-start gap-3.5 flex-1 min-w-0", children: [
        hasLogo ? /* @__PURE__ */ jsx5("div", { className: "shrink-0 w-20 h-20 sm:w-24 sm:h-24 bg-white border border-slate-200 rounded-xl p-1.5 flex items-center justify-center shadow-2xs overflow-hidden", children: /* @__PURE__ */ jsx5(
          "img",
          {
            src: logoUrl,
            alt: businessName,
            className: "w-full h-full object-contain object-center"
          }
        ) }) : /* @__PURE__ */ jsxs4("div", { className: "shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex flex-col items-center justify-center font-bold text-xs p-1 shadow-2xs", children: [
          /* @__PURE__ */ jsx5(Building2, { className: "w-6 h-6 mb-0.5 text-blue-600" }),
          /* @__PURE__ */ jsx5("span", { className: "text-[9px] text-center leading-tight truncate max-w-full", children: settings.logoText || "\u0627\u0644\u0646\u0648\u0631" })
        ] }),
        /* @__PURE__ */ jsxs4("div", { className: "min-w-0 flex-1", children: [
          /* @__PURE__ */ jsx5("h1", { className: "text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-snug", children: businessName }),
          settings.businessNameEn && /* @__PURE__ */ jsx5("p", { className: "text-xs sm:text-sm text-slate-600 font-bold font-mono mt-0.5 tracking-tight", children: settings.businessNameEn }),
          (settings.activityType || settings.description) && /* @__PURE__ */ jsx5("p", { className: "text-xs text-slate-600 font-medium mt-0.5", children: settings.activityType || settings.description }),
          /* @__PURE__ */ jsxs4("div", { className: "flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-700 font-mono mt-1.5", children: [
            settings.taxNumber && settings.showTaxNumberInPrints !== false && /* @__PURE__ */ jsxs4("span", { className: "inline-flex items-center gap-1 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 font-bold", children: [
              /* @__PURE__ */ jsx5(Hash, { className: "w-3 h-3 text-slate-500" }),
              /* @__PURE__ */ jsxs4("span", { children: [
                "\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0636\u0631\u064A\u0628\u064A: ",
                settings.taxNumber
              ] })
            ] }),
            (settings.crNumber || settings.commercialRegister) && settings.showCrNumberInPrints !== false && /* @__PURE__ */ jsx5("span", { className: "inline-flex items-center gap-1 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200", children: /* @__PURE__ */ jsxs4("span", { children: [
              "\u0633.\u062A: ",
              settings.crNumber || settings.commercialRegister
            ] }) })
          ] }),
          pairedContactLines.length > 0 && /* @__PURE__ */ jsx5("div", { className: "space-y-0.5 text-[11px] text-slate-800 font-medium mt-1.5 font-sans", children: pairedContactLines.map((line, idx) => /* @__PURE__ */ jsxs4("div", { className: "flex items-center gap-1.5 leading-tight", children: [
            /* @__PURE__ */ jsx5(MapPin, { className: "w-3.5 h-3.5 text-slate-500 shrink-0" }),
            /* @__PURE__ */ jsx5("span", { children: line })
          ] }, idx)) })
        ] })
      ] }),
      (qrCode || rightAction) && /* @__PURE__ */ jsxs4("div", { className: "text-left shrink-0 flex flex-col items-end sm:min-w-[120px]", children: [
        qrCode && /* @__PURE__ */ jsx5("div", { className: "mt-1", children: qrCode }),
        rightAction && /* @__PURE__ */ jsx5("div", { className: "mt-1", children: rightAction })
      ] })
    ] }),
    (title || docNumber || docDate || badge || extraMeta) && /* @__PURE__ */ jsxs4("div", { className: "mt-1.5 pt-1 pb-0.5 flex items-center justify-between gap-2 text-xs w-full", children: [
      /* @__PURE__ */ jsx5("div", { className: "w-1/3 text-right font-mono text-xs text-slate-900 font-bold truncate", children: docNumber && /* @__PURE__ */ jsxs4("div", { className: "inline-flex items-center gap-1", children: [
        /* @__PURE__ */ jsx5("span", { className: "text-slate-600 font-sans font-semibold text-xs", children: "\u0627\u0644\u0631\u0642\u0645:" }),
        /* @__PURE__ */ jsx5("strong", { className: "text-slate-950 font-black text-sm", children: docNumber })
      ] }) }),
      /* @__PURE__ */ jsxs4("div", { className: "w-1/3 flex flex-col justify-center items-center", children: [
        title && /* @__PURE__ */ jsx5("div", { className: "bg-[#2b3a67] text-white border-2 border-[#2b3a67] font-black text-xs sm:text-sm px-6 py-0.5 rounded-xl text-center whitespace-nowrap inline-block tracking-wide shadow-xs", children: title }),
        badge && /* @__PURE__ */ jsx5("span", { className: `px-2 py-0.5 rounded text-[10px] font-bold mt-1 ${badgeColor}`, children: badge })
      ] }),
      /* @__PURE__ */ jsxs4("div", { className: "w-1/3 text-left font-mono text-xs text-slate-900 font-bold truncate", children: [
        docDate && /* @__PURE__ */ jsxs4("div", { className: "inline-flex items-center gap-1", children: [
          /* @__PURE__ */ jsx5("span", { className: "text-slate-600 font-sans font-semibold text-xs", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E:" }),
          /* @__PURE__ */ jsx5("span", { className: "text-slate-950 font-bold text-xs", children: docDate })
        ] }),
        extraMeta
      ] })
    ] })
  ] });
};

// src/components/common/ItemNameWithNote.tsx
import { jsx as jsx6, jsxs as jsxs5 } from "react/jsx-runtime";
function ItemNameWithNote({ name, notes, description, noteClassName = "", boldName = false }) {
  const note = String(notes || "").trim() || String(description || "").trim();
  const showNote = !!note && note !== String(name || "").trim();
  const label2 = /* @__PURE__ */ jsx6("bdi", { dir: "auto", "data-item-name": "true", children: name });
  return /* @__PURE__ */ jsxs5("span", { dir: "rtl", style: { unicodeBidi: "isolate" }, "data-item-name-note": "true", children: [
    boldName ? /* @__PURE__ */ jsx6("strong", { children: label2 }) : label2,
    showNote && /* @__PURE__ */ jsxs5("span", { dir: "rtl", style: { unicodeBidi: "isolate" }, className: noteClassName, children: [
      /* @__PURE__ */ jsx6("span", { "data-item-note-separator": "true", children: " / " }),
      /* @__PURE__ */ jsx6("bdi", { dir: "auto", "data-item-note": "true", children: note })
    ] })
  ] });
}

// src/components/UnifiedPartyStatementDocument.tsx
import React6 from "react";

// src/utils/tafqeet.ts
var ONES = ["", "\u0648\u0627\u062D\u062F", "\u0627\u062B\u0646\u0627\u0646", "\u062B\u0644\u0627\u062B\u0629", "\u0623\u0631\u0628\u0639\u0629", "\u062E\u0645\u0633\u0629", "\u0633\u062A\u0629", "\u0633\u0628\u0639\u0629", "\u062B\u0645\u0627\u0646\u064A\u0629", "\u062A\u0633\u0639\u0629", "\u0639\u0634\u0631\u0629", "\u0623\u062D\u062F \u0639\u0634\u0631", "\u0627\u062B\u0646\u0627 \u0639\u0634\u0631", "\u062B\u0644\u0627\u062B\u0629 \u0639\u0634\u0631", "\u0623\u0631\u0628\u0639\u0629 \u0639\u0634\u0631", "\u062E\u0645\u0633\u0629 \u0639\u0634\u0631", "\u0633\u062A\u0629 \u0639\u0634\u0631", "\u0633\u0628\u0639\u0629 \u0639\u0634\u0631", "\u062B\u0645\u0627\u0646\u064A\u0629 \u0639\u0634\u0631", "\u062A\u0633\u0639\u0629 \u0639\u0634\u0631"];
var TENS = ["", "", "\u0639\u0634\u0631\u0648\u0646", "\u062B\u0644\u0627\u062B\u0648\u0646", "\u0623\u0631\u0628\u0639\u0648\u0646", "\u062E\u0645\u0633\u0648\u0646", "\u0633\u062A\u0648\u0646", "\u0633\u0628\u0639\u0648\u0646", "\u062B\u0645\u0627\u0646\u0648\u0646", "\u062A\u0633\u0639\u0648\u0646"];
var HUNDREDS = ["", "\u0645\u0627\u0626\u0629", "\u0645\u0626\u062A\u0627\u0646", "\u062B\u0644\u0627\u062B\u0645\u0627\u0626\u0629", "\u0623\u0631\u0628\u0639\u0645\u0627\u0626\u0629", "\u062E\u0645\u0633\u0645\u0627\u0626\u0629", "\u0633\u062A\u0645\u0627\u0626\u0629", "\u0633\u0628\u0639\u0645\u0627\u0626\u0629", "\u062B\u0645\u0627\u0646\u0645\u0627\u0626\u0629", "\u062A\u0633\u0639\u0645\u0627\u0626\u0629"];
function convertGroup(num) {
  if (num === 0) return "";
  const h = Math.floor(num / 100);
  const remainder = num % 100;
  const parts = [];
  if (h > 0) {
    parts.push(HUNDREDS[h]);
  }
  if (remainder > 0) {
    if (remainder < 20) {
      parts.push(ONES[remainder]);
    } else {
      const o = remainder % 10;
      const t = Math.floor(remainder / 10);
      if (o > 0) {
        parts.push(`${ONES[o]} \u0648${TENS[t]}`);
      } else {
        parts.push(TENS[t]);
      }
    }
  }
  return parts.join(" \u0648");
}
function tafqeet(amount2, currencyName = "\u0634\u064A\u0643\u0644", fractionalName = "\u0623\u063A\u0648\u0631\u0629") {
  if (amount2 === 0) return "\u0635\u0641\u0631 " + currencyName;
  const isNegative = amount2 < 0;
  const absAmount = Math.abs(amount2);
  const integerPart = Math.floor(absAmount);
  const decimalPart = Math.round((absAmount - integerPart) * 100);
  const billions = Math.floor(integerPart / 1e9);
  const millions = Math.floor(integerPart % 1e9 / 1e6);
  const thousands = Math.floor(integerPart % 1e6 / 1e3);
  const units = integerPart % 1e3;
  const parts = [];
  if (billions > 0) {
    if (billions === 1) parts.push("\u0645\u0644\u064A\u0627\u0631");
    else if (billions === 2) parts.push("\u0645\u0644\u064A\u0627\u0631\u0627\u0646");
    else if (billions >= 3 && billions <= 10) parts.push(`${convertGroup(billions)} \u0645\u0644\u064A\u0627\u0631\u0627\u062A`);
    else parts.push(`${convertGroup(billions)} \u0645\u0644\u064A\u0627\u0631`);
  }
  if (millions > 0) {
    if (millions === 1) parts.push("\u0645\u0644\u064A\u0648\u0646");
    else if (millions === 2) parts.push("\u0645\u0644\u064A\u0648\u0646\u0627\u0646");
    else if (millions >= 3 && millions <= 10) parts.push(`${convertGroup(millions)} \u0645\u0644\u0627\u064A\u064A\u0646`);
    else parts.push(`${convertGroup(millions)} \u0645\u0644\u064A\u0648\u0646`);
  }
  if (thousands > 0) {
    if (thousands === 1) parts.push("\u0623\u0644\u0641");
    else if (thousands === 2) parts.push("\u0623\u0644\u0641\u0627\u0646");
    else if (thousands >= 3 && thousands <= 10) parts.push(`${convertGroup(thousands)} \u0622\u0644\u0627\u0641`);
    else parts.push(`${convertGroup(thousands)} \u0623\u0644\u0641`);
  }
  if (units > 0) {
    parts.push(convertGroup(units));
  }
  let result = (isNegative ? "\u0633\u0627\u0644\u0628 " : "") + "\u0641\u0642\u0637 " + parts.join(" \u0648") + " " + currencyName;
  if (decimalPart > 0) {
    result += ` \u0648${convertGroup(decimalPart)} ${fractionalName}`;
  }
  result += " \u0644\u0627 \u063A\u064A\u0631.";
  return result;
}

// src/components/common/StatementClosingTotalLine.tsx
import { jsx as jsx7, jsxs as jsxs6 } from "react/jsx-runtime";
var StatementClosingTotalLine = ({
  words,
  amount: amount2,
  currency
}) => /* @__PURE__ */ jsxs6(
  "div",
  {
    "data-statement-closing-total": true,
    dir: "rtl",
    className: "statement-closing-total flex w-full items-center justify-between gap-2 whitespace-nowrap rounded border border-slate-300 bg-white px-1.5 py-1 text-[10px] leading-tight text-slate-900 print:text-[9px]",
    children: [
      /* @__PURE__ */ jsxs6("span", { className: "min-w-0 text-right font-semibold", children: [
        /* @__PURE__ */ jsx7("strong", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0643\u0644\u0645\u0627\u062A:" }),
        " ",
        /* @__PURE__ */ jsx7("span", { className: "font-arabic", children: words })
      ] }),
      /* @__PURE__ */ jsxs6("span", { className: "shrink-0 text-left font-semibold", children: [
        /* @__PURE__ */ jsx7("strong", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0623\u0631\u0642\u0627\u0645:" }),
        " ",
        /* @__PURE__ */ jsxs6("bdi", { dir: "ltr", className: "font-mono font-black tabular-nums", children: [
          amount2,
          " ",
          currency
        ] })
      ] })
    ]
  }
);

// src/components/common/OfficialStamp.tsx
import { jsx as jsx8, jsxs as jsxs7 } from "react/jsx-runtime";
var OfficialStamp = ({
  stampUrl: propStampUrl,
  size = "4cm",
  className = "",
  rotation = -4,
  showDefaultIfEmpty = false
}) => {
  const { settings } = useAccounting();
  const stampUrl = propStampUrl ?? settings.stampUrl;
  const businessName = settings.businessName || settings.name || "\u0627\u0644\u0645\u0646\u0634\u0623\u0629 \u0627\u0644\u062A\u062C\u0627\u0631\u064A\u0629";
  if (!stampUrl && !showDefaultIfEmpty) {
    return null;
  }
  return /* @__PURE__ */ jsx8(
    "div",
    {
      className: `official-stamp inline-flex items-center justify-center relative select-none pointer-events-none rounded-full w-[4cm] h-[4cm] min-w-[4cm] min-h-[4cm] max-w-[4cm] max-h-[4cm] ${className}`,
      "data-stamp-physical-size": size,
      style: {
        transform: `rotate(${rotation}deg)`,
        mixBlendMode: "multiply"
      },
      "data-stamp-cm": "true",
      children: stampUrl ? /* @__PURE__ */ jsx8(
        "img",
        {
          src: stampUrl,
          alt: "Official Stamp",
          loading: "eager",
          decoding: "sync",
          "data-official-stamp-image": "true",
          className: "w-full h-full object-contain rounded-full filter contrast-125 saturate-110 opacity-95 mix-blend-multiply",
          style: {
            maxWidth: "100%",
            maxHeight: "100%",
            filter: "contrast(1.2) saturate(1.15)"
          }
        }
      ) : showDefaultIfEmpty ? (
        /* Authentic Generated Circular Rubber Stamp */
        /* @__PURE__ */ jsxs7("div", { className: "w-full h-full rounded-full border-[3px] border-double border-blue-900/80 text-blue-900 flex flex-col items-center justify-between p-2.5 text-center font-bold relative bg-blue-50/20 shadow-xs", children: [
          /* @__PURE__ */ jsx8("div", { className: "w-[calc(100%-8px)] h-[calc(100%-8px)] rounded-full border border-dashed border-blue-800/60 absolute inset-1 m-auto pointer-events-none" }),
          /* @__PURE__ */ jsxs7("span", { className: "text-[8.5px] font-black tracking-tight text-blue-950 uppercase mt-0.5 line-clamp-1 px-2 z-10", children: [
            "\u2605 ",
            businessName,
            " \u2605"
          ] }),
          /* @__PURE__ */ jsxs7("div", { className: "flex flex-col items-center justify-center my-auto z-10", children: [
            /* @__PURE__ */ jsx8("span", { className: "text-[11px] font-black tracking-wider text-red-700/90 border-y border-red-700/60 py-0.5 px-3 uppercase bg-white/70", children: "\u0645\u0639\u062A\u0645\u062F OFFICIAL" }),
            /* @__PURE__ */ jsx8("span", { className: "text-[7.5px] font-mono font-bold text-blue-900 mt-0.5", children: settings.taxNumber ? `\u0636\u0631\u064A\u0628\u064A: ${settings.taxNumber}` : "\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u0629 \u0648\u0627\u0644\u0645\u0627\u0644\u064A\u0629" })
          ] }),
          /* @__PURE__ */ jsx8("span", { className: "text-[7.5px] font-mono text-blue-900/80 mb-0.5 z-10", children: (/* @__PURE__ */ new Date()).toISOString().split("T")[0] })
        ] })
      ) : null
    }
  );
};

// src/utils/statementPhotoSources.ts
function splitInvoiceThumbnails(value) {
  if (!value) return [];
  const raw = value.trim();
  if (raw.startsWith("[")) {
    try {
      const array = JSON.parse(raw);
      if (Array.isArray(array)) return array.filter((s) => typeof s === "string" && s.length > 0);
    } catch {
    }
  }
  return raw ? [raw] : [];
}
function statementPhotoSources(items) {
  const photos = [];
  for (let i = 0; i < items.length; i++) {
    const seen = /* @__PURE__ */ new Set();
    const item = items[i];
    const originals = item.attachments || [];
    const thumbnails = splitInvoiceThumbnails(item.imageThumbnail);
    for (let j = 0; j < thumbnails.length; j++) {
      const preview = thumbnails[j];
      const original = originals.find((a) => a.galleryPrintIndex === j && a.type?.startsWith("image/"));
      const key = original?.driveFileId || original?.localBlobId || preview;
      if (seen.has(key)) continue;
      seen.add(key);
      photos.push({ preview, original, itemName: item.itemName, itemSeq: i + 1 });
    }
  }
  return photos;
}

// src/components/StatementPrintPhoto.tsx
import { createContext, useContext, useEffect as useEffect4, useRef as useRef4, useState as useState3 } from "react";

// src/utils/fileStorage.ts
var DB_NAME = "LobnanPrintFileStorage";
var DB_VERSION = 1;
var STORE_NAME = "original_attachments";
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}
async function getBinaryAttachment(id) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const value = req.result || null;
        db.close();
        resolve(value);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch (err) {
    console.error("Failed to retrieve binary file from IndexedDB:", err);
    return null;
  }
}

// src/services/centralAttachmentApi.ts
init_secureAuth();

// src/services/googleDriveAuth.ts
var nativeBridge = () => globalThis.electronAPI || null;
function canOfferNativeOwnerConsent() {
  return Boolean(nativeBridge()?.isElectron && nativeBridge()?.googleOwnerDriveToken);
}
var directAccess = null;
function canOfferDirectGoogleConsent() {
  if (typeof window === "undefined") return false;
  if (canOfferNativeOwnerConsent()) return true;
  const clientId = String(import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID || "").trim();
  const origin = window.location.origin;
  return Boolean(clientId && (origin.startsWith("https://") || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)));
}
function activeDirectGoogleToken() {
  if (!canOfferDirectGoogleConsent() || !directAccess || Date.now() > directAccess.expiresAt - 6e4)
    return null;
  return directAccess.token;
}

// src/services/googleDriveDirectCore.ts
var DIRECT_DRIVE_ID_PREFIX = "gd3_";
var MAX_DIRECT_BYTES = 50 * 1024 * 1024;
var FOLDER_NAME = "LobnanPrint Originals";
var GOOGLE_API = "https://www.googleapis.com/drive/v3";
var GOOGLE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
var idFormat = /^[A-Za-z0-9_-]{12,180}$/;
var isDirectDriveId = (id) => typeof id === "string" && id.startsWith(DIRECT_DRIVE_ID_PREFIX) && idFormat.test(id.slice(DIRECT_DRIVE_ID_PREFIX.length));
function rawGoogleDriveId(id) {
  if (!isDirectDriveId(id)) throw new Error("INVALID_DIRECT_DRIVE_FILE_ID");
  return id.slice(DIRECT_DRIVE_ID_PREFIX.length);
}
function mustBeGoogleUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== "www.googleapis.com" || url.username || url.password || url.hash)
    throw new Error("UNTRUSTED_DRIVE_UPLOAD_SESSION");
  return url.toString();
}
function mimeOf(file) {
  return file.type || "application/octet-stream";
}
function safeFileName(name) {
  const value = String(name || "").replace(/[\/\\\u0000-\u001f]/g, "_").trim();
  if (!value || value.length > 240) throw new Error("INVALID_ORIGINAL_ATTACHMENT_NAME");
  return value;
}
var DirectGoogleDriveClient = class {
  constructor(token, fetcher = fetch) {
    this.token = token;
    if (!token || typeof token !== "string") throw new Error("DIRECT_DRIVE_AUTH_REQUIRED");
    this.fetcher = fetcher;
  }
  async request(url, init = {}, retry = false) {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "www.googleapis.com")
      throw new Error("UNTRUSTED_GOOGLE_DRIVE_ENDPOINT");
    const headers = new Headers(init.headers || {});
    headers.set("Authorization", "Bearer " + this.token);
    const response = await this.fetcher(u.toString(), {
      ...init,
      headers,
      cache: "no-store",
      redirect: "error"
    });
    if (response.status === 401 || response.status === 403)
      throw new Error("DIRECT_DRIVE_PERMISSION_OR_TOKEN_EXPIRED");
    if (!response.ok && !retry)
      throw new Error("DIRECT_DRIVE_HTTP_" + response.status);
    return response;
  }
  async folder(configuredFolderId) {
    if (!configuredFolderId) throw new Error("LOBNAN_OWNER_DRIVE_FOLDER_NOT_CONFIGURED");
    if (configuredFolderId) {
      if (!idFormat.test(configuredFolderId)) throw new Error("INVALID_DIRECT_DRIVE_FOLDER_ID");
      const result2 = await this.request(GOOGLE_API + "/files/" + encodeURIComponent(configuredFolderId) + "?fields=id,mimeType,trashed");
      const data = await result2.json();
      if (data.mimeType !== "application/vnd.google-apps.folder" || data.trashed)
        throw new Error("DIRECT_DRIVE_TARGET_NOT_A_FOLDER");
      return configuredFolderId;
    }
    const q = "mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '" + FOLDER_NAME + "' and appProperties has { key='lobnanWorkspace' and value='lobnan_main' }";
    const url = GOOGLE_API + "/files?" + new URLSearchParams({
      q,
      fields: "nextPageToken,files(id,name)",
      pageSize: "10",
      spaces: "drive"
    });
    const list = await this.request(url);
    const result = await list.json();
    if (result.nextPageToken || (result.files?.length || 0) > 1)
      throw new Error("MULTIPLE_LOBNAN_DRIVE_FOLDERS");
    if (result.files?.[0]?.id) return result.files[0].id;
    const folder = await this.request(GOOGLE_API + "/files?fields=id", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
        appProperties: { lobnanWorkspace: "lobnan_main" }
      })
    });
    const created = await folder.json();
    if (!created.id || !idFormat.test(created.id)) throw new Error("GOOGLE_FOLDER_CREATE_INVALID");
    return created.id;
  }
  async allocateFileId() {
    const response = await this.request(GOOGLE_API + "/files/generateIds?count=1&space=drive");
    const body = await response.json();
    const id = body.ids?.[0];
    if (!id || !idFormat.test(id)) throw new Error("DIRECT_DRIVE_GENERATED_ID_INVALID");
    return id;
  }
  async upload(file, folderId, reservedId) {
    if (!(file instanceof Blob) || !file.size) throw new Error("ATTACHMENT_EMPTY");
    if (file.size > MAX_DIRECT_BYTES) throw new Error("ATTACHMENT_TOO_LARGE");
    const filename = safeFileName(file.name);
    const parent = await this.folder(folderId);
    const id = reservedId || await this.allocateFileId();
    if (!idFormat.test(id)) throw new Error("INVALID_DIRECT_DRIVE_FILE_ID");
    const init = await this.request(GOOGLE_UPLOAD + "?" + new URLSearchParams({
      uploadType: "resumable",
      fields: "id,name,size,mimeType,webViewLink"
    }), {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeOf(file),
        "X-Upload-Content-Length": String(file.size)
      },
      body: JSON.stringify({
        id,
        name: filename,
        mimeType: mimeOf(file),
        parents: [parent],
        appProperties: { lobnanWorkspace: "lobnan_main", lobnanOriginal: "true" }
      })
    }, true);
    if (init.status === 409 || init.status === 400) {
      await this.verifyOriginalBytes(file, DIRECT_DRIVE_ID_PREFIX + id);
      return {
        fileId: DIRECT_DRIVE_ID_PREFIX + id,
        name: filename,
        size: file.size,
        mimeType: mimeOf(file),
        storageType: "drive"
      };
    }
    if (!init.ok) throw new Error("DIRECT_DRIVE_RESUMABLE_INIT_HTTP_" + init.status);
    const location = init.headers.get("location");
    if (!location) throw new Error("DIRECT_DRIVE_SESSION_MISSING");
    const session = mustBeGoogleUrl(location);
    const complete = await this.request(session, {
      method: "PUT",
      headers: { "Content-Type": mimeOf(file) },
      body: file
    });
    const receipt = await complete.json();
    if (!receipt.id || receipt.id !== id || receipt.size === void 0 || Number(receipt.size) !== file.size)
      throw new Error("INVALID_DIRECT_DRIVE_UPLOAD_RECEIPT");
    await this.verifyOriginalBytes(file, DIRECT_DRIVE_ID_PREFIX + id);
    return {
      fileId: DIRECT_DRIVE_ID_PREFIX + id,
      name: filename,
      size: file.size,
      mimeType: mimeOf(file),
      storageType: "drive"
    };
  }
  async verifyOriginalBytes(original, directId) {
    const downloaded = await this.download(directId);
    if (downloaded.size !== original.size)
      throw new Error("DIRECT_DRIVE_ORIGINAL_SIZE_MISMATCH");
    const [expected, actual] = await Promise.all([
      crypto.subtle.digest("SHA-256", await original.arrayBuffer()),
      crypto.subtle.digest("SHA-256", await downloaded.arrayBuffer())
    ]);
    const a = new Uint8Array(expected), b = new Uint8Array(actual);
    if (a.length !== b.length || !a.every((part, index) => part === b[index]))
      throw new Error("DIRECT_DRIVE_ORIGINAL_HASH_MISMATCH");
  }
  async download(directId) {
    const id = rawGoogleDriveId(directId);
    const response = await this.request(GOOGLE_API + "/files/" + encodeURIComponent(id) + "?alt=media");
    return response.blob();
  }
};

// src/services/googleDriveDirect.ts
function authorizedClient() {
  const token = activeDirectGoogleToken();
  if (!token) throw new Error("DIRECT_GOOGLE_SIGN_IN_REQUIRED");
  return new DirectGoogleDriveClient(token);
}
async function downloadDirectGoogleOriginal(fileId) {
  if (!isDirectDriveId(fileId)) throw new Error("INVALID_DIRECT_DRIVE_FILE_ID");
  return authorizedClient().download(fileId);
}

// src/services/centralAttachmentApi.ts
var MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
var VALID_ID = /^[A-Za-z0-9_-]{8,200}$/;
function connection() {
  if (!secureLoginEnabled()) throw new Error("ATTACHMENTS_REQUIRE_SECURE_LOGIN");
  const token = getCurrentSessionToken();
  if (!token) throw new Error("SESSION_LOGIN_REQUIRED");
  const base2 = publicSyncApiUrl();
  return { base: base2, headers: authHeaders(base2, token) };
}
async function failure(response) {
  const result = await response.json().catch(() => ({}));
  const code = typeof result?.code === "string" ? result.code : "ATTACHMENT_HTTP_" + response.status;
  return new Error(code);
}
async function fetchCentralAttachmentBlob(fileId) {
  if (!VALID_ID.test(fileId)) throw new Error("INVALID_CLOUD_ATTACHMENT_ID");
  if (isDirectDriveId(fileId)) return downloadDirectGoogleOriginal(fileId);
  const { base: base2, headers } = connection();
  const response = await fetch(base2 + "/api/v1/attachments/content/" + encodeURIComponent(fileId), {
    headers,
    cache: "no-store"
  });
  if (!response.ok) throw await failure(response);
  return response.blob();
}

// src/components/StatementPrintPhoto.tsx
import { jsx as jsx9 } from "react/jsx-runtime";
var DeferredStatementPhotos = createContext(false);
var StatementPrintPhoto = ({
  thumbnail,
  original,
  alt,
  className,
  onClick
}) => {
  const deferred = useContext(DeferredStatementPhotos);
  const imageRef = useRef4(null);
  const inlinedOriginal = original?.data && original.type?.startsWith("image/") ? original.data : "";
  const [source, setSource] = useState3(inlinedOriginal || thumbnail);
  const [pending2, setPending] = useState3(
    Boolean(original && !inlinedOriginal && (original.driveFileId || original.localBlobId))
  );
  useEffect4(() => {
    setSource(inlinedOriginal || thumbnail);
    if (!original || inlinedOriginal || !original.driveFileId && !original.localBlobId) {
      setPending(false);
      return;
    }
    let alive = true, url = "";
    setPending(true);
    let started = false;
    let observer;
    const start = () => {
      if (started || !alive) return;
      started = true;
      observer?.disconnect();
      void (async () => {
        let blob;
        if (original.localBlobId) {
          try {
            blob = (await getBinaryAttachment(original.localBlobId))?.blob;
          } catch {
          }
        }
        if (!blob && original.driveFileId) {
          try {
            blob = await fetchCentralAttachmentBlob(original.driveFileId);
          } catch {
          }
        }
        if (!alive) return;
        if (blob && blob.type.startsWith("image/")) {
          url = URL.createObjectURL(blob);
          setSource(url);
        }
        setPending(false);
      })();
    };
    window.addEventListener(STATEMENT_PRINT_PREPARE_EVENT, start);
    if (deferred && imageRef.current && typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) start();
      }, { rootMargin: "350px" });
      observer.observe(imageRef.current);
    } else start();
    return () => {
      alive = false;
      observer?.disconnect();
      window.removeEventListener(STATEMENT_PRINT_PREPARE_EVENT, start);
      if (url) URL.revokeObjectURL(url);
    };
  }, [deferred, inlinedOriginal, thumbnail, original?.driveFileId, original?.localBlobId, original?.id]);
  return source ? /* @__PURE__ */ jsx9(
    "img",
    {
      ref: (node) => {
        imageRef.current = node;
      },
      src: source,
      alt,
      className,
      onClick: () => onClick?.(source),
      "data-statement-photo-status": pending2 ? "loading" : source === thumbnail ? "thumbnail" : "original",
      "data-statement-original-expected": original && (original.driveFileId || original.localBlobId) ? "true" : "false",
      title: pending2 ? "\u062C\u0627\u0631\u064A \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u0644\u0644\u0637\u0628\u0627\u0639\u0629" : alt,
      loading: "eager",
      decoding: "async"
    }
  ) : /* @__PURE__ */ jsx9("span", { ref: (node) => {
    imageRef.current = node;
  }, className: "block text-[9px] text-slate-400 text-center", "data-statement-photo-status": pending2 ? "loading" : "missing", children: pending2 ? "\u062C\u0627\u0631\u064A \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629" : "\u0627\u0644\u0635\u0648\u0631\u0629 \u063A\u064A\u0631 \u0645\u062A\u0627\u062D\u0629" });
};

// src/components/common/StatementSingleLineDetails.tsx
import { useLayoutEffect as useLayoutEffect4, useRef as useRef5 } from "react";
import { jsx as jsx10 } from "react/jsx-runtime";
function StatementSingleLineDetails({ text, className = "" }) {
  const outer = useRef5(null);
  const inner = useRef5(null);
  useLayoutEffect4(() => {
    const box = outer.current, content = inner.current;
    if (!box || !content) return;
    let raf = 0;
    const fit = () => {
      const available = Math.max(1, box.clientWidth - 2);
      content.style.fontSize = "11px";
      content.style.transform = "none";
      const full = content.scrollWidth || 1;
      const fontPx = Math.max(5.5, Math.min(11, 11 * available / full));
      content.style.fontSize = fontPx.toFixed(2) + "px";
      const stillTooWide = content.scrollWidth;
      if (stillTooWide > available) {
        content.style.transform = "scaleX(" + (available / stillTooWide).toFixed(4) + ")";
      }
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    };
    fit();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    observer?.observe(box);
    document.fonts?.ready.then(schedule).catch(() => {
    });
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [text]);
  return /* @__PURE__ */ jsx10(
    "div",
    {
      className: "statement-single-line-details " + className,
      ref: outer,
      dir: "rtl",
      title: text,
      "aria-label": text,
      children: /* @__PURE__ */ jsx10("span", { ref: inner, dir: "rtl", className: "statement-single-line-text", children: text })
    }
  );
}

// src/utils/statementPrintLayout.ts
var clean2 = (value) => String(value || "").trim();
function formatReceiptStatementNotes(voucherNote, treasuryName2, paymentNote) {
  const original = clean2(voucherNote);
  const voucher = original === "\u0633\u0646\u062F \u0642\u0628\u0636 \u0648\u062A\u062D\u0635\u064A\u0644 \u062F\u0641\u0639\u0629 \u0645\u0646 \u0627\u0644\u0639\u0645\u064A\u0644" ? "" : original;
  const treasury = clean2(treasuryName2);
  const settlement = clean2(paymentNote);
  return [
    voucher ? "\u0645\u0644\u0627\u062D\u0638\u0629: " + voucher : "",
    treasury ? "\u0627\u0644\u0635\u0646\u062F\u0648\u0642: " + treasury : "",
    settlement ? "\u0645\u0644\u0627\u062D\u0638\u0629: " + settlement : ""
  ].filter(Boolean).join("   |   ");
}
function formatClearanceStatementNotes(reason, note) {
  const primary = clean2(reason), secondary = clean2(note);
  return [primary, secondary].filter((value, index, list) => Boolean(value) && list.indexOf(value) === index).join(" - ");
}
function splitReceiptStatementDisplay(credit, discount, runningBalance) {
  const creditCents = Math.round((Number(credit) || 0) * 100);
  const requestedDiscount = Math.round((Number(discount) || 0) * 100);
  const discountCents = Math.max(0, Math.min(Math.max(0, creditCents), requestedDiscount));
  return {
    cashCredit: (creditCents - discountCents) / 100,
    discount: discountCents / 100,
    interimBalance: (Math.round((Number(runningBalance) || 0) * 100) + discountCents) / 100
  };
}

// src/components/UnifiedPartyStatementDocument.tsx
import { Fragment, jsx as jsx11, jsxs as jsxs8 } from "react/jsx-runtime";
var UnifiedPartyStatementDocument = ({
  partyStatement,
  isCustomer,
  settings,
  clientDisplayName,
  fromDate,
  toDate,
  showItemDetails,
  showImageThumbnailsInStatement,
  setPreviewModalImage,
  filterType = "all"
}) => {
  const partyTafqeet = tafqeet(Math.abs(partyStatement.closingBalance), "\u0634\u064A\u0643\u0644", "\u0623\u063A\u0648\u0631\u0629");
  const displayedPartyRows = partyStatement.rows.filter(
    (row) => filterType === "debit" ? row.debit > 0 : filterType === "credit" ? row.credit > 0 : true
  );
  return /* @__PURE__ */ jsxs8(Fragment, { children: [
    /* @__PURE__ */ jsx11(PrintHeader, { className: "!mb-0 print:!mb-0" }),
    /* @__PURE__ */ jsx11("div", { className: "border-b border-slate-900 pb-0.5", children: /* @__PURE__ */ jsxs8("div", { dir: "rtl", className: "statement-document-heading flex w-full items-center justify-between gap-2 py-1 text-slate-900 leading-tight print:py-0.5", children: [
      /* @__PURE__ */ jsxs8("div", { className: "min-w-0 whitespace-nowrap text-right text-[13px] font-bold print:text-[11px]", children: [
        isCustomer ? "\u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0639\u0645\u064A\u0644 \u062A\u0641\u0635\u064A\u0644\u064A:" : "\u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0645\u0648\u0631\u062F \u062A\u0641\u0635\u064A\u0644\u064A:",
        " ",
        /* @__PURE__ */ jsx11("span", { className: isCustomer ? "text-blue-900" : "text-rose-900", children: /* @__PURE__ */ jsx11("bdi", { dir: "auto", children: clientDisplayName }) })
      ] }),
      /* @__PURE__ */ jsxs8("div", { className: "shrink-0 whitespace-nowrap text-left text-[11px] font-semibold text-slate-700 print:text-[10px]", children: [
        "\u0627\u0644\u0641\u062A\u0631\u0629 \u0645\u0646 ",
        /* @__PURE__ */ jsx11("bdi", { dir: "ltr", className: "font-mono", children: fromDate || "\u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u062A\u0639\u0627\u0645\u0644" }),
        " ",
        "\u0625\u0644\u0649 ",
        /* @__PURE__ */ jsx11("bdi", { dir: "ltr", className: "font-mono", children: toDate || "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u064A\u0648\u0645" })
      ] })
    ] }) }),
    /* @__PURE__ */ jsxs8("div", { className: "space-y-3", children: [
      /* @__PURE__ */ jsx11("div", { className: "border border-slate-400 rounded-md overflow-x-auto shadow-2xs min-h-0 bg-white print:block print:overflow-visible print:border-none print:shadow-none", children: /* @__PURE__ */ jsxs8("table", { className: "w-full text-right report-table border-collapse", "data-statement-opening-balance": partyStatement.openingBalance, children: [
        /* @__PURE__ */ jsx11("thead", { children: /* @__PURE__ */ jsxs8("tr", { className: "bg-slate-800 text-white font-bold border-b border-slate-900 print:bg-slate-200 print:text-slate-900", children: [
          /* @__PURE__ */ jsx11("th", { className: "w-8 min-w-8 text-center border-l border-slate-600 print:border-slate-400", children: "\u0645" }),
          /* @__PURE__ */ jsx11("th", { className: "w-24 min-w-24 text-center border-l border-slate-600 print:border-slate-400", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E" }),
          /* @__PURE__ */ jsx11("th", { className: "border-l border-slate-600 print:border-slate-400", children: "\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0634\u0631\u062D \u0648\u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0643\u0627\u0645\u0644\u0629" }),
          /* @__PURE__ */ jsx11("th", { className: "w-[66px] min-w-[66px] text-center bg-rose-950/40 print:bg-rose-50 border-l border-slate-600 print:border-slate-400 whitespace-nowrap", children: "\u0645\u062F\u064A\u0646" }),
          /* @__PURE__ */ jsx11("th", { className: "w-[66px] min-w-[66px] text-center bg-emerald-950/40 print:bg-emerald-50 border-l border-slate-600 print:border-slate-400 whitespace-nowrap", children: "\u062F\u0627\u0626\u0646" }),
          /* @__PURE__ */ jsx11("th", { className: "w-[78px] min-w-[78px] text-center bg-slate-700 print:bg-slate-300 whitespace-nowrap", children: "\u0631\u0635\u064A\u062F" })
        ] }) }),
        /* @__PURE__ */ jsxs8("tbody", { className: "divide-y divide-slate-200 font-mono", children: [
          /* @__PURE__ */ jsxs8("tr", { "data-statement-opening-row": "true", className: "bg-slate-100/90 font-bold border-b border-slate-300 text-slate-800", children: [
            /* @__PURE__ */ jsx11("td", { className: "text-center text-slate-400 font-sans border-l border-slate-300", children: "-" }),
            /* @__PURE__ */ jsx11("td", { className: "text-center text-slate-600 font-mono border-l border-slate-300", children: fromDate || "\u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u062A\u0639\u0627\u0645\u0644" }),
            /* @__PURE__ */ jsxs8("td", { className: "font-sans text-slate-700 font-semibold border-l border-slate-300", children: [
              "\u0631\u0635\u064A\u062F \u0627\u0641\u062A\u062A\u0627\u062D\u064A \u0633\u0627\u0628\u0642 \u0645\u062F\u0648\u0631",
              fromDate ? ` \u2014 \u0627\u0644\u0631\u0635\u064A\u062F \u0645\u0627 \u0642\u0628\u0644 \u062A\u0627\u0631\u064A\u062E ${fromDate}` : " \u2014 \u0631\u0635\u064A\u062F \u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u062A\u0639\u0627\u0645\u0644"
            ] }),
            /* @__PURE__ */ jsx11("td", { className: "text-left font-bold text-slate-700 font-mono whitespace-nowrap border-l border-slate-300", children: partyStatement.openingBalance > 0 ? partyStatement.openingBalance.toFixed(2) : "-" }),
            /* @__PURE__ */ jsx11("td", { className: "text-left font-bold text-slate-700 font-mono whitespace-nowrap border-l border-slate-300", children: partyStatement.openingBalance < 0 ? Math.abs(partyStatement.openingBalance).toFixed(2) : "-" }),
            /* @__PURE__ */ jsx11("td", { className: "text-left font-black text-slate-950 bg-slate-100 font-mono whitespace-nowrap", children: partyStatement.openingBalance.toFixed(2) })
          ] }),
          displayedPartyRows.length === 0 ? /* @__PURE__ */ jsx11("tr", { children: /* @__PURE__ */ jsx11("td", { colSpan: 6, className: "py-8 text-center text-slate-400 font-sans font-bold", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u062D\u0631\u0643\u0627\u062A \u0645\u0627\u0644\u064A\u0629 \u0645\u0633\u062C\u0644\u0629 \u062E\u0644\u0627\u0644 \u0647\u0630\u0647 \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062D\u062F\u062F\u0629." }) }) : displayedPartyRows.map((row, idx) => {
            const typeLabel = row.type === "clearance" ? "\u0645\u0642\u0627\u0635\u0629" : row.typeLabel || (row.type === "invoice" ? "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A" : row.type === "receipt" ? "\u0633\u0646\u062F \u0642\u0628\u0636" : row.type === "payment" ? "\u0633\u0646\u062F \u0635\u0631\u0641" : row.type === "purchase" ? "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : row.type === "sales_return" ? "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0628\u064A\u0639\u0627\u062A" : row.type === "purchase_return" ? "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : row.type === "clearance" ? "\u0645\u0642\u0627\u0635\u0629 \u062F\u064A\u0648\u0646" : row.type === "opening" ? "\u0631\u0635\u064A\u062F \u0633\u0627\u0628\u0642" : "\u062D\u0631\u0643\u0629 \u0645\u0627\u0644\u064A\u0629");
            let note = "";
            if (row.type === "invoice") {
              if (row.invoiceNotes) {
                note = row.invoiceNotes;
                if (row.subCustomerName) note += ` [\u0627\u0644\u0632\u0628\u0648\u0646 \u0627\u0644\u0641\u0631\u0639\u064A: ${row.subCustomerName}]`;
              } else if (row.subCustomerName) {
                note = `[\u0627\u0644\u0632\u0628\u0648\u0646 \u0627\u0644\u0641\u0631\u0639\u064A: ${row.subCustomerName}]`;
              } else if (row.description) {
                const cleaned = row.description.replace(/^فاتورة مبيعات\s*(\([^)]*\))?\s*(-\s*)?/, "").replace(/-\s*إجمالي\s*[\d,.]+/gi, "").replace(/إجمالي\s*[\d,.]+/gi, "").replace(/-\s*total\s*[\d,.]+/gi, "").trim();
                note = cleaned;
              }
            } else if (row.type === "purchase") {
              if (row.invoiceNotes) {
                note = row.invoiceNotes;
              } else if (row.description) {
                const cleaned = row.description.replace(/^فاتورة مشتريات\s*(\([^)]*\))?\s*(-\s*)?/, "").replace(/-\s*إجمالي\s*[\d,.]+/gi, "").replace(/إجمالي\s*[\d,.]+/gi, "").trim();
                note = cleaned;
              }
            } else if (row.type === "receipt") {
              const rawNote = row.voucherNotes || row.description || "";
              note = rawNote.replace(/^سند قبض\s*(نقدية|شيك|تحويل)?\s*(-\s*)?/, "");
            } else if (row.type === "payment") {
              const rawNote = row.voucherNotes || row.description || "";
              note = rawNote.replace(/^سند صرف\s*(نقدية|شيك|تحويل)?\s*(-\s*)?/, "");
            } else if (row.type === "sales_return" || row.type === "purchase_return") {
              const rawNote = row.invoiceNotes || row.voucherNotes || row.description || "";
              note = rawNote.replace(/^مردودات (مبيعات|مشتريات)\s*(-\s*)?/, "");
            } else {
              note = row.description || "";
            }
            const trimmedNote = note.trim();
            const invoiceDetailText = ["invoice", "purchase"].includes(row.type) && trimmedNote ? "\u0645\u0644\u0627\u062D\u0638\u0629: " + trimmedNote : "";
            const receiptNoteText = row.type === "receipt" && row.receiptAmount !== void 0 ? formatReceiptStatementNotes(
              row.voucherNotes || row.description,
              row.treasuryName,
              row.paymentNotes || row.transferReference
            ) : "";
            const clearanceDetailText = row.type === "clearance" ? formatClearanceStatementNotes(row.reason, row.voucherNotes) : "";
            const split = splitReceiptStatementDisplay(
              row.credit,
              row.type === "receipt" && row.receiptAmount !== void 0 ? row.receiptDiscount : 0,
              row.runningBalance
            );
            const receiptRebate = split.discount;
            const receiptCashCredit = split.cashCredit;
            const receiptInterimBalance = split.interimBalance;
            const hasPaymentExtraDetails = row.type === "payment" && Boolean(
              row.chequeNumber || row.chequeBank || row.chequeDueDate || row.transferReference || row.paymentMethodLabel && row.paymentMethodLabel !== "\u0646\u0642\u062F\u0627\u064B"
            );
            return /* @__PURE__ */ jsxs8(React6.Fragment, { children: [
              /* @__PURE__ */ jsxs8(
                "tr",
                {
                  "data-statement-transaction": idx + 1,
                  "data-statement-document-type": row.type,
                  "data-statement-debit": row.debit,
                  "data-statement-credit": row.credit,
                  "data-statement-balance": row.runningBalance,
                  className: ["invoice", "receipt", "purchase", "payment", "sales_return", "purchase_return", "clearance"].includes(row.type) ? "statement-invoice-title font-bold" : "bg-white print:bg-white",
                  children: [
                    /* @__PURE__ */ jsx11("td", { className: "text-center text-slate-400 font-sans align-middle border-l border-slate-300", children: idx + 1 }),
                    /* @__PURE__ */ jsx11("td", { className: "text-slate-700 whitespace-nowrap text-center align-middle font-mono border-l border-slate-300", dir: "ltr", children: formatDateDisplay(row.date) }),
                    /* @__PURE__ */ jsxs8("td", { className: "font-sans text-slate-800 align-middle space-y-1 border-l border-slate-300", children: [
                      /* @__PURE__ */ jsxs8("div", { className: "font-bold text-slate-900 leading-tight flex flex-wrap items-center gap-1", children: [
                        /* @__PURE__ */ jsx11("span", { "data-statement-main-title": true, className: "text-slate-900 font-bold", children: typeLabel }),
                        row.referenceNumber && row.referenceNumber !== "OPENING" && /* @__PURE__ */ jsxs8(Fragment, { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-400 font-normal", children: "-" }),
                          /* @__PURE__ */ jsx11("bdi", { dir: "ltr", className: "inline-block font-mono font-bold text-slate-800", children: displayDocumentReference(row.referenceNumber) })
                        ] }),
                        row.type === "clearance" && row.counterPartyName?.trim() && /* @__PURE__ */ jsxs8(Fragment, { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-400 font-normal", children: "-" }),
                          /* @__PURE__ */ jsxs8("bdi", { dir: "auto", className: "font-semibold text-slate-800", children: [
                            "(",
                            row.counterPartyName.trim(),
                            ")"
                          ] })
                        ] }),
                        trimmedNote && !["invoice", "purchase", "receipt", "clearance"].includes(row.type) && /* @__PURE__ */ jsxs8(Fragment, { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-400 font-normal", children: "-" }),
                          /* @__PURE__ */ jsx11("bdi", { dir: "auto", className: "text-slate-700 font-medium", children: trimmedNote })
                        ] })
                      ] }),
                      hasPaymentExtraDetails && /* @__PURE__ */ jsxs8("div", { className: "mt-1 p-1 bg-amber-50/60 border border-amber-200/80 rounded text-[11px] text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1", children: [
                        row.paymentMethodLabel && row.paymentMethodLabel !== "\u0646\u0642\u062F\u0627\u064B" && /* @__PURE__ */ jsxs8("div", { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-500", children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0635\u0631\u0641: " }),
                          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-800", children: row.paymentMethodLabel })
                        ] }),
                        row.chequeNumber && /* @__PURE__ */ jsxs8("div", { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-500", children: "\u0631\u0642\u0645 \u0627\u0644\u0634\u064A\u0643: " }),
                          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-900 font-mono", children: row.chequeNumber })
                        ] }),
                        row.chequeBank && /* @__PURE__ */ jsxs8("div", { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-500", children: "\u0627\u0644\u0628\u0646\u0643: " }),
                          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-800", children: row.chequeBank })
                        ] }),
                        row.chequeDueDate && /* @__PURE__ */ jsxs8("div", { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-500", children: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0627\u0633\u062A\u062D\u0642\u0627\u0642: " }),
                          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-900 font-mono", children: row.chequeDueDate })
                        ] }),
                        row.transferReference && /* @__PURE__ */ jsxs8("div", { children: [
                          /* @__PURE__ */ jsx11("span", { className: "text-slate-500", children: "\u0631\u0642\u0645 \u0627\u0644\u062D\u0648\u0627\u0644\u0629: " }),
                          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-900 font-mono", children: row.transferReference })
                        ] })
                      ] })
                    ] }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-bold text-rose-700 font-mono align-middle whitespace-nowrap border-l border-slate-300", children: row.debit > 0 ? row.debit.toFixed(2) : "-" }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-bold text-emerald-700 font-mono align-middle whitespace-nowrap border-l border-slate-300", children: receiptCashCredit > 0 ? receiptCashCredit.toFixed(2) : "-" }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-black text-slate-900 bg-transparent font-mono align-middle whitespace-nowrap", children: (receiptRebate > 0 ? receiptInterimBalance : row.runningBalance).toFixed(2) })
                  ]
                }
              ),
              invoiceDetailText && /* @__PURE__ */ jsx11("tr", { className: "statement-detail-line statement-invoice-note-row", "data-statement-invoice-note": true, children: /* @__PURE__ */ jsx11("td", { colSpan: 6, className: "p-0 bg-white", children: /* @__PURE__ */ jsx11(StatementSingleLineDetails, { text: invoiceDetailText }) }) }),
              receiptNoteText && /* @__PURE__ */ jsx11("tr", { className: "statement-detail-line report-receipt-detail-row", "data-statement-receipt-notes": true, children: /* @__PURE__ */ jsx11("td", { colSpan: 6, className: "p-0 bg-white", children: /* @__PURE__ */ jsx11(StatementSingleLineDetails, { text: receiptNoteText }) }) }),
              receiptRebate > 0 && /* @__PURE__ */ jsxs8(
                "tr",
                {
                  className: "statement-invoice-title statement-receipt-discount-row",
                  "data-statement-receipt-discount": receiptRebate,
                  children: [
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-sans border-l border-slate-300", children: "-" }),
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono border-l border-slate-300 whitespace-nowrap", dir: "ltr", children: formatDateDisplay(row.date) }),
                    /* @__PURE__ */ jsxs8("td", { className: "font-sans font-bold border-l border-slate-300", children: [
                      "\u062E\u0635\u0645 \u0633\u0646\u062F \u0627\u0644\u0642\u0628\u0636",
                      row.referenceNumber && /* @__PURE__ */ jsxs8(Fragment, { children: [
                        " - ",
                        /* @__PURE__ */ jsx11("bdi", { dir: "ltr", children: displayDocumentReference(row.referenceNumber) })
                      ] })
                    ] }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-mono border-l border-slate-300", children: "-" }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-mono font-bold border-l border-slate-300 whitespace-nowrap", children: receiptRebate.toFixed(2) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-mono font-black whitespace-nowrap", children: row.runningBalance.toFixed(2) })
                  ]
                }
              ),
              clearanceDetailText && /* @__PURE__ */ jsx11("tr", { className: "statement-detail-line statement-clearance-note-row", "data-statement-clearance-note": true, children: /* @__PURE__ */ jsx11("td", { colSpan: 6, className: "p-0 bg-white", children: /* @__PURE__ */ jsx11(StatementSingleLineDetails, { text: clearanceDetailText }) }) }),
              row.items && row.items.length > 0 && (showItemDetails || showImageThumbnailsInStatement && statementPhotoSources(row.items).length > 0) && /* @__PURE__ */ jsx11("tr", { "data-statement-items-detail-row": true, className: "bg-white print:bg-white print-allow-break", children: /* @__PURE__ */ jsx11("td", { colSpan: 6, className: "p-0 border-b border-slate-300 print-allow-break report-subtable-cell", children: /* @__PURE__ */ jsxs8("div", { className: "w-full bg-white print:border-none print:rounded-none print:overflow-visible print:shadow-none print:block", children: [
                showItemDetails && /* @__PURE__ */ jsxs8("table", { "data-statement-item-subtable": true, className: "w-full text-right report-sub-table border-collapse", children: [
                  /* @__PURE__ */ jsx11("thead", { children: /* @__PURE__ */ jsxs8("tr", { className: "bg-slate-100 text-slate-800 font-bold border-b border-slate-300", children: [
                    /* @__PURE__ */ jsx11("th", { className: "text-center w-8 min-w-8 border-l border-slate-200", children: "\u0645" }),
                    /* @__PURE__ */ jsx11("th", { className: "border-l border-slate-200", children: "\u0627\u0644\u0635\u0646\u0641 \u0648\u0627\u0644\u0628\u064A\u0627\u0646" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-center w-12 min-w-12 border-l border-slate-200", children: "\u0627\u0644\u0637\u0648\u0644" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-center w-12 min-w-12 border-l border-slate-200", children: "\u0627\u0644\u0639\u0631\u0636" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-center w-10 min-w-10 border-l border-slate-200", children: "\u0627\u0644\u0639\u062F\u062F" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-center w-12 min-w-12 border-l border-slate-200", children: "\u0627\u0644\u0643\u0645\u064A\u0629" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-left w-16 min-w-16 border-l border-slate-200", children: "\u0627\u0644\u0633\u0639\u0631" }),
                    /* @__PURE__ */ jsx11("th", { className: "text-left w-18 min-w-18", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A" })
                  ] }) }),
                  /* @__PURE__ */ jsx11("tbody", { className: "divide-y divide-slate-200", children: row.items.map((it, iIdx) => /* @__PURE__ */ jsxs8("tr", { "data-statement-item": true, className: "hover:bg-slate-50", children: [
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono font-bold text-slate-700 border-l border-slate-200 py-1", children: iIdx + 1 }),
                    /* @__PURE__ */ jsx11("td", { className: "font-bold text-slate-900 border-l border-slate-200", children: /* @__PURE__ */ jsx11("div", { children: /* @__PURE__ */ jsx11(ItemNameWithNote, { name: it.itemName, notes: it.notes, description: it.description, noteClassName: "text-slate-600 font-medium" }) }) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono text-slate-800 border-l border-slate-200", children: displayDimension(it.length, hasVisibleInvoiceDimensions(it)) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono text-slate-800 border-l border-slate-200", children: displayDimension(it.width, hasVisibleInvoiceDimensions(it)) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono font-bold text-slate-800 border-l border-slate-200", children: displayDimension(it.count, hasVisibleInvoiceDimensions(it)) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-center font-mono font-bold text-slate-900 border-l border-slate-200", children: it.quantity }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-mono text-slate-800 border-l border-slate-200", children: it.unitPrice.toFixed(2) }),
                    /* @__PURE__ */ jsx11("td", { className: "text-left font-mono font-bold text-slate-900", children: it.total.toFixed(2) })
                  ] }, iIdx)) }),
                  Boolean(row.discountTotal && row.discountTotal > 0 || row.taxAmount && row.taxAmount > 0) && /* @__PURE__ */ jsx11("tfoot", { className: "bg-slate-50 border-t border-slate-300 font-bold", children: /* @__PURE__ */ jsx11("tr", { children: /* @__PURE__ */ jsx11("td", { colSpan: 8, className: "py-1 px-1.5 text-left font-mono", children: /* @__PURE__ */ jsxs8("div", { className: "flex items-center justify-end gap-3 text-slate-800", children: [
                    row.discountTotal !== void 0 && row.discountTotal > 0 && /* @__PURE__ */ jsxs8("span", { className: "text-rose-600 font-bold", children: [
                      "\u062E\u0635\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629: -",
                      row.discountTotal.toFixed(2)
                    ] }),
                    row.taxAmount !== void 0 && row.taxAmount > 0 && /* @__PURE__ */ jsxs8("span", { className: "text-slate-600", children: [
                      "\u0627\u0644\u0636\u0631\u064A\u0628\u0629: +",
                      row.taxAmount.toFixed(2)
                    ] })
                  ] }) }) }) })
                ] }),
                showItemDetails && row.type === "invoice" && /* @__PURE__ */ jsx11("div", { "data-statement-invoice-financial": true, className: "invoice-financial-strip grid grid-cols-6 items-center gap-x-1 border-t border-slate-300 bg-white px-1 py-1 font-bold text-slate-900", dir: "rtl", children: [
                  ["\u0642\u0628\u0644 \u0627\u0644\u062E\u0635\u0645", row.subtotal ?? row.items.reduce((total, item) => total + item.total, 0)],
                  ["\u0627\u0644\u062E\u0635\u0645", row.discountTotal ?? 0],
                  ["\u0627\u0644\u0636\u0631\u064A\u0628\u0629", row.taxAmount ?? 0],
                  ["\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A", row.totalAmount ?? row.items.reduce((total, item) => total + item.total, 0)],
                  ["\u0627\u0644\u0645\u062F\u0641\u0648\u0639", row.paidAmount ?? 0],
                  ["\u0627\u0644\u0645\u062A\u0628\u0642\u064A", row.remainingAmount ?? (row.totalAmount ?? row.items.reduce((total, item) => total + item.total, 0)) - (row.paidAmount ?? 0)]
                ].map(([label2, amount2]) => /* @__PURE__ */ jsxs8("span", { className: "inline-flex items-center gap-1 whitespace-nowrap", children: [
                  /* @__PURE__ */ jsxs8("span", { className: "text-slate-600", children: [
                    label2,
                    ":"
                  ] }),
                  /* @__PURE__ */ jsxs8("b", { className: "font-mono tabular-nums text-slate-950", dir: "ltr", children: [
                    amount2.toFixed(2),
                    " ",
                    row.currencySymbol || settings.currency
                  ] })
                ] }, label2)) }),
                showImageThumbnailsInStatement && row.items && statementPhotoSources(row.items).length > 0 && /* @__PURE__ */ jsx11("div", { "data-statement-invoice-photos": true, className: "bg-white p-2 border-t border-slate-200", children: /* @__PURE__ */ jsx11("div", { className: "grid grid-cols-7 gap-2.5 w-full print:grid-cols-7", children: statementPhotoSources(row.items).map((photo, idx2) => /* @__PURE__ */ jsx11(
                  "div",
                  {
                    className: "flex flex-col items-center bg-white border border-slate-200 hover:border-purple-500 hover:shadow-md rounded-lg p-1.5 shadow-2xs w-full cursor-pointer transition-all group",
                    title: `\u0645\u0639\u0627\u064A\u0646\u0629 \u0635\u0648\u0631\u0629 "${photo.itemName}" (\u0628\u0646\u062F #${photo.itemSeq})`,
                    children: /* @__PURE__ */ jsxs8("div", { className: "relative w-full aspect-square rounded-md overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center p-0.5", children: [
                      /* @__PURE__ */ jsxs8("span", { className: "absolute top-0.5 right-0.5 bg-slate-900/80 text-white text-[8px] font-mono font-black px-1 rounded-xs z-10 print:bg-slate-800", children: [
                        "#",
                        photo.itemSeq
                      ] }),
                      /* @__PURE__ */ jsx11(
                        StatementPrintPhoto,
                        {
                          thumbnail: photo.preview,
                          original: photo.original,
                          alt: photo.itemName,
                          onClick: (src) => setPreviewModalImage({ url: src, name: photo.itemName }),
                          className: "max-w-full max-h-full object-contain group-hover:scale-105 transition-transform duration-200 print:transform-none"
                        }
                      )
                    ] })
                  },
                  idx2
                )) }) })
              ] }) }) })
            ] }, `${row.id || "party-row"}-${idx}`);
          })
        ] }),
        /* @__PURE__ */ jsx11("tbody", { className: "statement-final-summary", children: /* @__PURE__ */ jsxs8("tr", { className: "bg-slate-100 font-bold border-t border-slate-300 text-slate-900", children: [
          /* @__PURE__ */ jsx11("td", { colSpan: 3, className: "text-left font-sans", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0639\u0627\u0645 \u0644\u0644\u062D\u0631\u0643\u0627\u062A \u0628\u0627\u0644\u0641\u062A\u0631\u0629:" }),
          /* @__PURE__ */ jsx11("td", { className: "text-left font-mono text-rose-800 font-black whitespace-nowrap", children: partyStatement.totalDebit.toFixed(2) }),
          /* @__PURE__ */ jsx11("td", { className: "text-left font-mono text-emerald-800 font-black whitespace-nowrap", children: partyStatement.totalCredit.toFixed(2) }),
          /* @__PURE__ */ jsxs8("td", { className: "text-left font-mono text-slate-900 font-black bg-slate-200/80 whitespace-nowrap", children: [
            partyStatement.closingBalance.toFixed(2),
            " ",
            settings.currency
          ] })
        ] }) })
      ] }) }),
      /* @__PURE__ */ jsxs8("div", { className: "mt-2 p-1.5 bg-slate-50 border border-slate-400 rounded-md space-y-1.5 shadow-2xs print:border-slate-300", children: [
        /* @__PURE__ */ jsxs8("div", { className: "grid grid-cols-4 gap-1.5 text-[10px]", children: [
          /* @__PURE__ */ jsxs8("div", { className: "bg-white border border-slate-300 rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs", children: [
            /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-700 text-[10px] whitespace-nowrap", children: "\u0631\u0635\u064A\u062F \u0633\u0627\u0628\u0642:" }),
            /* @__PURE__ */ jsxs8("div", { className: "font-black font-mono text-slate-900 text-[11px] flex items-center gap-1 whitespace-nowrap", children: [
              /* @__PURE__ */ jsx11("span", { children: partyStatement.openingBalance.toFixed(2) }),
              /* @__PURE__ */ jsx11("span", { className: "text-[9px] font-sans font-bold text-slate-500", children: settings.currency })
            ] })
          ] }),
          /* @__PURE__ */ jsxs8("div", { className: `bg-white border ${isCustomer ? "border-rose-300" : "border-emerald-300"} rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs`, children: [
            /* @__PURE__ */ jsx11("span", { className: `font-bold text-[10px] whitespace-nowrap ${isCustomer ? "text-rose-900" : "text-emerald-900"}`, children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0645\u062F\u064A\u0646:" }),
            /* @__PURE__ */ jsxs8("div", { className: `font-black font-mono text-[11px] ${isCustomer ? "text-rose-700" : "text-emerald-700"} flex items-center gap-1 whitespace-nowrap`, children: [
              /* @__PURE__ */ jsx11("span", { children: partyStatement.totalDebit.toFixed(2) }),
              /* @__PURE__ */ jsx11("span", { className: "text-[9px] font-sans font-bold opacity-75", children: settings.currency })
            ] })
          ] }),
          /* @__PURE__ */ jsxs8("div", { className: `bg-white border ${isCustomer ? "border-emerald-300" : "border-rose-300"} rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs`, children: [
            /* @__PURE__ */ jsx11("span", { className: `font-bold text-[10px] whitespace-nowrap ${isCustomer ? "text-emerald-900" : "text-rose-900"}`, children: "\u0625\u062C\u0645\u0627\u0644\u064A \u062F\u0627\u0626\u0646:" }),
            /* @__PURE__ */ jsxs8("div", { className: `font-black font-mono text-[11px] ${isCustomer ? "text-emerald-700" : "text-rose-700"} flex items-center gap-1 whitespace-nowrap`, children: [
              /* @__PURE__ */ jsx11("span", { children: partyStatement.totalCredit.toFixed(2) }),
              /* @__PURE__ */ jsx11("span", { className: "text-[9px] font-sans font-bold opacity-75", children: settings.currency })
            ] })
          ] }),
          /* @__PURE__ */ jsxs8("div", { className: `bg-white border rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5 shadow-2xs ${partyStatement.closingBalance > 0 ? isCustomer ? "border-amber-400 bg-amber-50/20" : "border-rose-400 bg-rose-50/20" : partyStatement.closingBalance < 0 ? isCustomer ? "border-blue-400 bg-blue-50/20" : "border-emerald-400 bg-emerald-50/20" : "border-slate-300"}`, children: [
            /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-900 text-[10px] whitespace-nowrap", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A:" }),
            /* @__PURE__ */ jsxs8("div", { className: `font-black font-mono text-[11px] flex items-center gap-1 whitespace-nowrap ${partyStatement.closingBalance > 0 ? isCustomer ? "text-amber-700" : "text-rose-700" : partyStatement.closingBalance < 0 ? isCustomer ? "text-blue-700" : "text-emerald-700" : "text-slate-800"}`, children: [
              /* @__PURE__ */ jsx11("span", { children: Math.abs(partyStatement.closingBalance).toFixed(2) }),
              /* @__PURE__ */ jsx11("span", { className: "text-[9px] font-sans font-bold opacity-75", children: settings.currency }),
              /* @__PURE__ */ jsxs8("span", { className: "text-[9.5px] font-sans font-bold", children: [
                "(",
                partyStatement.closingBalance > 0 ? "\u0645\u062F\u064A\u0646" : partyStatement.closingBalance < 0 ? "\u062F\u0627\u0626\u0646" : "\u0645\u062A\u0632\u0646",
                ")"
              ] })
            ] })
          ] })
        ] }),
        /* @__PURE__ */ jsx11(
          StatementClosingTotalLine,
          {
            words: partyTafqeet,
            amount: partyStatement.closingBalance.toFixed(2),
            currency: settings.currency
          }
        )
      ] }),
      isCustomer ? /* @__PURE__ */ jsx11("div", { className: "statement-stamp-only flex justify-start pt-3 mt-3 border-t border-slate-300", dir: "ltr", children: /* @__PURE__ */ jsxs8("div", { className: "relative w-[4.3cm] h-[4.3cm] flex items-center justify-center", dir: "rtl", children: [
        /* @__PURE__ */ jsx11("span", { className: "absolute inset-x-0 bottom-[0.85cm] z-0 text-center text-[11px] font-bold text-slate-600", children: "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639" }),
        settings.stampUrl && /* @__PURE__ */ jsx11("div", { className: "absolute inset-0 z-10 flex items-center justify-center", children: /* @__PURE__ */ jsx11(OfficialStamp, { size: "4cm" }) }),
        settings.signatureUrl && /* @__PURE__ */ jsx11(
          "img",
          {
            src: settings.signatureUrl,
            alt: "Signature",
            className: "absolute bottom-[0.8cm] left-1/2 z-20 max-h-12 max-w-[120px] -translate-x-1/2 object-contain mix-blend-multiply opacity-85 pointer-events-none"
          }
        )
      ] }) }) : /* @__PURE__ */ jsx11(Fragment, { children: /* @__PURE__ */ jsxs8("div", { className: "pt-4 border-t border-slate-300 grid grid-cols-3 gap-4 text-center text-[10px] mt-4", children: [
        /* @__PURE__ */ jsxs8("div", { className: "space-y-4 flex flex-col items-center justify-end", children: [
          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-700 block mb-auto", children: "\u0625\u0639\u062F\u0627\u062F \u0648\u062A\u062F\u0642\u064A\u0642 \u0627\u0644\u0645\u062D\u0627\u0633\u0628" }),
          /* @__PURE__ */ jsx11("div", { className: "border-b border-dashed border-slate-400 w-28 mx-auto mt-6" }),
          /* @__PURE__ */ jsx11("span", { className: "text-[10px] text-slate-400 block font-mono", children: "\u0627\u0644\u062A\u0648\u0642\u064A\u0639 \u0648\u0627\u0644\u062A\u0627\u0631\u064A\u062E" })
        ] }),
        /* @__PURE__ */ jsxs8("div", { className: "space-y-4 flex flex-col items-center justify-end", children: [
          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-700 block mb-auto", children: "\u062A\u0648\u0642\u064A\u0639 \u0648\u0645\u0637\u0627\u0628\u0642\u0629 \u0627\u0644\u0645\u0648\u0631\u062F" }),
          /* @__PURE__ */ jsx11("div", { className: "border-b border-dashed border-slate-400 w-28 mx-auto mt-6" }),
          /* @__PURE__ */ jsx11("span", { className: "text-[10px] text-slate-400 block font-mono", children: "\u0627\u0644\u0645\u0648\u0631\u062F" })
        ] }),
        /* @__PURE__ */ jsxs8("div", { className: "space-y-2 flex flex-col items-center justify-end", children: [
          /* @__PURE__ */ jsx11("span", { className: "font-bold text-slate-700 block mb-auto", children: "\u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0625\u062F\u0627\u0631\u0629 / \u0627\u0644\u062A\u0648\u0642\u064A\u0639" }),
          /* @__PURE__ */ jsx11("div", { className: "min-h-[4.2cm] flex items-center justify-center relative", children: settings.stampUrl ? /* @__PURE__ */ jsxs8("div", { className: "relative flex items-center justify-center", children: [
            /* @__PURE__ */ jsx11(OfficialStamp, { size: "4cm" }),
            settings.signatureUrl && /* @__PURE__ */ jsx11(
              "img",
              {
                src: settings.signatureUrl,
                alt: "Signature",
                className: "absolute bottom-1 max-h-12 max-w-[120px] object-contain mix-blend-multiply opacity-85 pointer-events-none"
              }
            )
          ] }) : settings.signatureUrl ? /* @__PURE__ */ jsx11(
            "img",
            {
              src: settings.signatureUrl,
              alt: "Signature",
              className: "max-h-16 max-w-[140px] object-contain mix-blend-multiply opacity-90"
            }
          ) : /* @__PURE__ */ jsx11("div", { className: "border-b border-dashed border-slate-400 w-36 mx-auto mt-10" }) }),
          /* @__PURE__ */ jsx11("span", { className: "text-[11px] text-slate-400 block font-mono mt-2", children: "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0645\u0639\u062A\u0645\u062F" })
        ] })
      ] }) })
    ] })
  ] });
};

// src/components/UnifiedEmployeeStatementDocument.tsx
import React7 from "react";
import { Fragment as Fragment2, jsx as jsx12, jsxs as jsxs9 } from "react/jsx-runtime";
var UnifiedEmployeeStatementDocument = ({
  statement,
  settings,
  fromDate,
  toDate,
  showItemDetails = true,
  filterType = "all"
}) => {
  const displayRows = statement.rows.filter((row) => {
    if (filterType === "credit") return row.entitlement > 0;
    if (filterType === "debit") return row.advance + row.deduction + row.disbursement > 0;
    return true;
  });
  const number2 = (n) => Number(n || 0).toFixed(2);
  const summary = [
    ["\u0631\u0635\u064A\u062F \u0633\u0627\u0628\u0642", statement.openingBalance],
    ["\u0627\u0633\u062A\u062D\u0642\u0627\u0642\u0627\u062A", statement.totalEntitlements],
    ["\u062E\u0635\u0648\u0645\u0627\u062A", statement.totalPaid],
    ["\u0631\u0635\u064A\u062F", Math.abs(statement.closingBalance)]
  ];
  return /* @__PURE__ */ jsxs9(Fragment2, { children: [
    /* @__PURE__ */ jsx12(PrintHeader, { className: "!mb-0 print:!mb-0" }),
    /* @__PURE__ */ jsx12("div", { className: "border-b border-slate-900 pb-0.5", children: /* @__PURE__ */ jsxs9("div", { dir: "rtl", className: "statement-document-heading flex w-full items-center justify-between gap-2 py-1 text-slate-900 leading-tight print:py-0.5", children: [
      /* @__PURE__ */ jsxs9("div", { className: "min-w-0 whitespace-nowrap text-right text-[13px] font-bold print:text-[11px]", children: [
        "\u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0645\u0648\u0638\u0641 \u062A\u0641\u0635\u064A\u0644\u064A: ",
        /* @__PURE__ */ jsx12("span", { className: "text-purple-900", children: statement.employee.name })
      ] }),
      /* @__PURE__ */ jsxs9("div", { className: "shrink-0 whitespace-nowrap text-left text-[11px] font-semibold text-slate-700 print:text-[10px]", children: [
        "\u0627\u0644\u0641\u062A\u0631\u0629 \u0645\u0646 ",
        /* @__PURE__ */ jsx12("bdi", { dir: "ltr", className: "font-mono", children: fromDate || "\u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u0639\u0645\u0644" }),
        " ",
        "\u0625\u0644\u0649 ",
        /* @__PURE__ */ jsx12("bdi", { dir: "ltr", className: "font-mono", children: toDate || "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u064A\u0648\u0645" })
      ] })
    ] }) }),
    /* @__PURE__ */ jsxs9("div", { className: "space-y-3", children: [
      /* @__PURE__ */ jsxs9("div", { className: "flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 border-b border-slate-200 py-1.5", children: [
        /* @__PURE__ */ jsxs9("span", { children: [
          "\u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0638\u0641: ",
          /* @__PURE__ */ jsx12("strong", { className: "font-mono", children: statement.employee.code || "\u2014" })
        ] }),
        /* @__PURE__ */ jsxs9("span", { children: [
          "\u0627\u0644\u0645\u0633\u0645\u0649 \u0627\u0644\u0648\u0638\u064A\u0641\u064A: ",
          /* @__PURE__ */ jsx12("strong", { children: statement.employee.jobTitle || statement.employee.position || "\u2014" })
        ] }),
        /* @__PURE__ */ jsxs9("span", { children: [
          "\u0639\u062F\u062F \u0627\u0644\u062D\u0631\u0643\u0627\u062A: ",
          /* @__PURE__ */ jsx12("strong", { children: statement.rows.length })
        ] })
      ] }),
      /* @__PURE__ */ jsx12("div", { className: "border border-slate-400 rounded-md overflow-x-auto shadow-2xs min-h-0 bg-white print:block print:overflow-visible print:border-none print:shadow-none", children: /* @__PURE__ */ jsxs9("table", { className: "w-full text-right report-table border-collapse", children: [
        /* @__PURE__ */ jsx12("thead", { children: /* @__PURE__ */ jsxs9("tr", { className: "bg-slate-800 text-white font-bold border-b border-slate-900 print:bg-slate-200 print:text-slate-900", children: [
          /* @__PURE__ */ jsx12("th", { className: "w-8 min-w-8 text-center border-l border-slate-600 print:border-slate-400", children: "\u0645" }),
          /* @__PURE__ */ jsx12("th", { className: "w-24 min-w-24 text-center border-l border-slate-600 print:border-slate-400", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E" }),
          /* @__PURE__ */ jsx12("th", { className: "border-l border-slate-600 print:border-slate-400", children: "\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0634\u0631\u062D \u0648\u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0643\u0627\u0645\u0644\u0629" }),
          /* @__PURE__ */ jsx12("th", { className: "w-[75px] min-w-[75px] text-center bg-purple-950/40 print:bg-purple-50 border-l border-slate-600 print:border-slate-400", children: "\u0627\u0633\u062A\u062D\u0642\u0627\u0642 (+)" }),
          /* @__PURE__ */ jsx12("th", { className: "w-[75px] min-w-[75px] text-center bg-rose-950/40 print:bg-rose-50 border-l border-slate-600 print:border-slate-400", children: "\u0645\u0646\u0635\u0631\u0641 / \u062E\u0635\u0645 (-)" }),
          /* @__PURE__ */ jsx12("th", { className: "w-[80px] min-w-[80px] text-center bg-slate-700 print:bg-slate-300", children: "\u0627\u0644\u0631\u0635\u064A\u062F" })
        ] }) }),
        /* @__PURE__ */ jsxs9("tbody", { className: "divide-y divide-slate-200 font-mono", children: [
          /* @__PURE__ */ jsxs9("tr", { className: "bg-slate-100/90 font-bold border-b border-slate-300", children: [
            /* @__PURE__ */ jsx12("td", { className: "text-center border-l border-slate-300", children: "\u2014" }),
            /* @__PURE__ */ jsx12("td", { className: "text-center border-l border-slate-300", children: fromDate || "\u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0633\u0627\u0628\u0642" }),
            /* @__PURE__ */ jsx12("td", { className: "border-l border-slate-300 font-sans", children: "\u0631\u0635\u064A\u062F \u0623\u0648\u0644 \u0627\u0644\u0641\u062A\u0631\u0629 / \u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0645\u0631\u062D\u0651\u0644 \u0645\u0646 \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629" }),
            /* @__PURE__ */ jsx12("td", { className: "text-left border-l border-slate-300 whitespace-nowrap", children: statement.openingBalance > 0 ? number2(statement.openingBalance) : "\u2014" }),
            /* @__PURE__ */ jsx12("td", { className: "text-left border-l border-slate-300 whitespace-nowrap", children: statement.openingBalance < 0 ? number2(-statement.openingBalance) : "\u2014" }),
            /* @__PURE__ */ jsx12("td", { className: "text-left bg-slate-100 whitespace-nowrap", children: number2(statement.openingBalance) })
          ] }),
          displayRows.length === 0 && /* @__PURE__ */ jsx12("tr", { children: /* @__PURE__ */ jsx12("td", { colSpan: 6, className: "py-8 text-center font-sans text-slate-500", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u062D\u0631\u0643\u0627\u062A \u0644\u0644\u0645\u0648\u0638\u0641 \u0641\u064A \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062D\u062F\u062F\u0629." }) }),
          displayRows.map((row, index) => {
            const paid = row.advance + row.deduction + row.disbursement;
            const notes = [row.description, row.notes && row.notes !== row.description ? row.notes : ""].filter(Boolean).join(" \u2014 ");
            return /* @__PURE__ */ jsxs9(React7.Fragment, { children: [
              /* @__PURE__ */ jsxs9("tr", { className: ["invoice", "purchase", "receipt", "payment", "payroll_sheet"].includes(row.type) ? "employee-sales-invoice-heading" : index % 2 ? "bg-slate-50/40" : "bg-white", children: [
                /* @__PURE__ */ jsx12("td", { className: "text-center text-slate-500 font-sans border-l border-slate-300", children: index + 1 }),
                /* @__PURE__ */ jsx12("td", { className: "text-center text-slate-700 whitespace-nowrap border-l border-slate-300", children: formatDateDisplay(row.date) }),
                /* @__PURE__ */ jsxs9("td", { className: "font-sans text-slate-800 border-l border-slate-300", children: [
                  /* @__PURE__ */ jsxs9("div", { className: "flex flex-wrap items-center gap-1 leading-tight", children: [
                    /* @__PURE__ */ jsx12("strong", { className: "text-slate-900", children: row.typeLabel }),
                    row.referenceNumber && /* @__PURE__ */ jsxs9("span", { className: "font-semibold text-slate-700", children: [
                      "\u2014 ",
                      /* @__PURE__ */ jsx12("bdi", { dir: "ltr", className: "inline-block font-mono", children: displayDocumentReference(row.referenceNumber) })
                    ] }),
                    notes && /* @__PURE__ */ jsxs9("span", { className: "text-slate-600", children: [
                      "\u2014 ",
                      /* @__PURE__ */ jsx12("bdi", { dir: "auto", children: notes })
                    ] })
                  ] }),
                  (row.period || row.paymentMethod) && /* @__PURE__ */ jsxs9("div", { className: "text-[10px] text-slate-500 mt-1", children: [
                    row.period && /* @__PURE__ */ jsxs9("span", { children: [
                      "\u0627\u0644\u0641\u062A\u0631\u0629: ",
                      row.period,
                      " "
                    ] }),
                    row.paymentMethod && /* @__PURE__ */ jsxs9("span", { children: [
                      "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0635\u0631\u0641: ",
                      row.paymentMethod === "cash" ? "\u0646\u0642\u062F\u064B\u0627" : "\u0628\u0646\u0643\u064A / \u0645\u062D\u0641\u0638\u0629"
                    ] })
                  ] })
                ] }),
                /* @__PURE__ */ jsx12("td", { className: "text-left font-bold text-purple-800 border-l border-slate-300 whitespace-nowrap", children: row.entitlement ? number2(row.entitlement) : "\u2014" }),
                /* @__PURE__ */ jsx12("td", { className: "text-left font-bold text-rose-800 border-l border-slate-300 whitespace-nowrap", children: paid ? number2(paid) : "\u2014" }),
                /* @__PURE__ */ jsx12("td", { className: "text-left font-black bg-slate-50 whitespace-nowrap", children: number2(row.runningBalance) })
              ] }),
              showItemDetails && !!row.items?.length && /* @__PURE__ */ jsx12("tr", { className: "bg-white print:bg-white print-allow-break", children: /* @__PURE__ */ jsx12("td", { colSpan: 6, className: "p-0 border-b border-slate-300 print-allow-break report-subtable-cell", children: /* @__PURE__ */ jsxs9("div", { className: "w-full bg-white print:border-none print:block", children: [
                /* @__PURE__ */ jsxs9("table", { className: "w-full text-right report-sub-table border-collapse", children: [
                  /* @__PURE__ */ jsx12("thead", { children: /* @__PURE__ */ jsxs9("tr", { className: "bg-slate-100 text-slate-800 font-bold border-b border-slate-300", children: [
                    /* @__PURE__ */ jsx12("th", { className: "text-center w-8 border-l border-slate-200", children: "\u0645" }),
                    /* @__PURE__ */ jsx12("th", { className: "border-l border-slate-200", children: "\u0627\u0644\u0635\u0646\u0641 \u0648\u0627\u0644\u0628\u064A\u0627\u0646" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-center w-12 border-l border-slate-200", children: "\u0627\u0644\u0637\u0648\u0644" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-center w-12 border-l border-slate-200", children: "\u0627\u0644\u0639\u0631\u0636" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-center w-10 border-l border-slate-200", children: "\u0627\u0644\u0639\u062F\u062F" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-center w-12 border-l border-slate-200", children: "\u0627\u0644\u0643\u0645\u064A\u0629" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-left w-16 border-l border-slate-200", children: "\u0627\u0644\u0633\u0639\u0631" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-left w-18", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A" })
                  ] }) }),
                  /* @__PURE__ */ jsx12("tbody", { className: "divide-y divide-slate-200", children: row.items.map((item, ii) => /* @__PURE__ */ jsxs9("tr", { children: [
                    /* @__PURE__ */ jsx12("td", { className: "text-center border-l border-slate-200 font-mono", children: ii + 1 }),
                    /* @__PURE__ */ jsx12("td", { className: "border-l border-slate-200", children: /* @__PURE__ */ jsx12(ItemNameWithNote, { name: item.itemName, notes: item.notes, description: item.description, boldName: true, noteClassName: "font-medium text-slate-600" }) }),
                    /* @__PURE__ */ jsx12("td", { className: "text-center font-mono border-l border-slate-200", children: displayDimension(item.length, hasVisibleInvoiceDimensions(item)) }),
                    /* @__PURE__ */ jsx12("td", { className: "text-center font-mono border-l border-slate-200", children: displayDimension(item.width, hasVisibleInvoiceDimensions(item)) }),
                    /* @__PURE__ */ jsx12("td", { className: "text-center font-mono border-l border-slate-200", children: displayDimension(item.count, hasVisibleInvoiceDimensions(item)) }),
                    /* @__PURE__ */ jsx12("td", { className: "text-center font-mono border-l border-slate-200 font-bold", children: item.quantity }),
                    /* @__PURE__ */ jsx12("td", { className: "text-left font-mono border-l border-slate-200", children: number2(item.unitPrice) }),
                    /* @__PURE__ */ jsx12("td", { className: "text-left font-mono font-bold", children: number2(item.total) })
                  ] }, ii)) })
                ] }),
                row.type === "invoice" && /* @__PURE__ */ jsxs9("div", { className: "invoice-financial-strip grid grid-cols-6 items-center gap-x-1 border-t border-slate-300 bg-white px-1 py-1 font-bold text-slate-900", dir: "rtl", children: [
                  [
                    ["\u0642\u0628\u0644 \u0627\u0644\u062E\u0635\u0645", row.subtotal ?? row.items.reduce((total, item) => total + item.total, 0)],
                    ["\u0627\u0644\u062E\u0635\u0645", row.discountTotal ?? 0],
                    ["\u0627\u0644\u0636\u0631\u064A\u0628\u0629", row.taxAmount ?? 0],
                    ["\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A", row.totalAmount ?? row.items.reduce((total, item) => total + item.total, 0)],
                    ["\u0627\u0644\u0645\u062F\u0641\u0648\u0639", row.paidAmount ?? 0],
                    ["\u0627\u0644\u0645\u062A\u0628\u0642\u064A", row.remainingAmount ?? (row.totalAmount ?? 0) - (row.paidAmount ?? 0)]
                  ].map(([label2, amount2]) => /* @__PURE__ */ jsxs9("span", { className: "inline-flex items-center gap-1 whitespace-nowrap text-[9px]", children: [
                    /* @__PURE__ */ jsxs9("span", { className: "text-slate-600", children: [
                      label2,
                      ":"
                    ] }),
                    /* @__PURE__ */ jsx12("span", { className: "font-mono", children: number2(amount2) })
                  ] }, label2)),
                  row.invoiceCurrency && row.invoiceCurrency !== "ILS" && /* @__PURE__ */ jsxs9("span", { className: "col-span-6 text-[9px] text-slate-500", children: [
                    "\u0642\u064A\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u0639\u0645\u0644\u0629 ",
                    row.invoiceCurrency,
                    "\u060C \u0628\u064A\u0646\u0645\u0627 \u0631\u0635\u064A\u062F \u0627\u0644\u0645\u0648\u0638\u0641 \u0645\u062D\u062A\u0633\u0628 \u0628\u0627\u0644\u0639\u0645\u0644\u0629 \u0627\u0644\u0623\u0633\u0627\u0633\u064A\u0629 \u20AA"
                  ] }),
                  row.additionalCharges !== void 0 && row.additionalCharges > 0 && /* @__PURE__ */ jsxs9("span", { className: "col-span-6 text-[9px] text-slate-600", children: [
                    "\u0625\u0636\u0627\u0641\u0627\u062A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629: ",
                    number2(row.additionalCharges)
                  ] }),
                  row.invoiceNotes && /* @__PURE__ */ jsxs9("span", { className: "col-span-6 text-[9px] font-normal text-slate-700", children: [
                    "\u0645\u0644\u0627\u062D\u0638\u0627\u062A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629: ",
                    row.invoiceNotes
                  ] })
                ] })
              ] }) }) }),
              showItemDetails && row.payrollDetails && /* @__PURE__ */ jsx12("tr", { className: "bg-white print:bg-white print-allow-break", children: /* @__PURE__ */ jsxs9("td", { colSpan: 6, className: "p-0 border-b border-slate-300 report-subtable-cell", children: [
                /* @__PURE__ */ jsxs9("table", { className: "w-full text-right report-sub-table border-collapse", children: [
                  /* @__PURE__ */ jsx12("thead", { children: /* @__PURE__ */ jsxs9("tr", { className: "bg-slate-100 text-slate-800 font-bold", children: [
                    /* @__PURE__ */ jsx12("th", { className: "w-8 text-center border-l border-slate-200", children: "\u0645" }),
                    /* @__PURE__ */ jsx12("th", { className: "border-l border-slate-200", children: "\u062A\u0641\u0627\u0635\u064A\u0644 \u0645\u0633\u064A\u0631 \u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0645\u0639\u062A\u0645\u062F" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-left w-24 border-l border-slate-200", children: "\u0627\u0633\u062A\u062D\u0642\u0627\u0642 (+)" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-left w-24 border-l border-slate-200", children: "\u0627\u0633\u062A\u0642\u0637\u0627\u0639 / \u0635\u0631\u0641 (-)" }),
                    /* @__PURE__ */ jsx12("th", { className: "text-right", children: "\u0627\u0644\u0628\u064A\u0627\u0646" })
                  ] }) }),
                  /* @__PURE__ */ jsx12("tbody", { className: "divide-y divide-slate-200 text-[10px]", children: [
                    ["\u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0623\u0633\u0627\u0633\u064A", row.payrollDetails.basicSalary, 0, "\u0627\u0633\u062A\u062D\u0642\u0627\u0642 \u0645\u0639\u062A\u0645\u062F"],
                    ["\u0627\u0644\u0628\u062F\u0644\u0627\u062A", row.payrollDetails.allowances, 0, "\u0628\u062F\u0644\u0627\u062A \u0627\u0644\u0645\u0648\u0638\u0641"],
                    ["\u0627\u0644\u062D\u0648\u0627\u0641\u0632 \u0648\u0627\u0644\u0645\u0643\u0627\u0641\u0622\u062A", row.payrollDetails.incentives, 0, "\u062D\u0648\u0627\u0641\u0632 \u0645\u0639\u062A\u0645\u062F\u0629 \u0636\u0645\u0646 \u0627\u0644\u0645\u0633\u064A\u0631"],
                    ["\u0627\u0644\u062E\u0635\u0648\u0645\u0627\u062A \u0648\u0627\u0644\u062C\u0632\u0627\u0621\u0627\u062A", 0, row.payrollDetails.deductions, "\u0627\u0633\u062A\u0642\u0637\u0627\u0639\u0627\u062A \u0645\u0633\u064A\u0631 \u0627\u0644\u0631\u0627\u062A\u0628"],
                    ["\u0635\u0631\u0641 \u0635\u0627\u0641\u064A \u0627\u0644\u0631\u0627\u062A\u0628", 0, row.payrollDetails.netSalary, "\u0645\u0628\u0644\u063A \u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0645\u0635\u0631\u0648\u0641 \u0641\u0639\u0644\u064A\u064B\u0627"],
                    [
                      "\u0627\u0644\u0633\u0644\u0641 \u0627\u0644\u0645\u0633\u062A\u0642\u0637\u0639\u0629 \u0633\u0627\u0628\u0642\u064B\u0627",
                      0,
                      0,
                      "\u0644\u0644\u0639\u0644\u0645 \u0641\u0642\u0637: " + number2(row.payrollDetails.advancesDeducted) + " \u2014 \u0627\u0644\u0633\u0644\u0641\u0629 \u0633\u064F\u062C\u0644\u062A \u0639\u0646\u062F \u0635\u0631\u0641\u0647\u0627\u060C \u0641\u0644\u0627 \u062A\u064F\u062E\u0635\u0645 \u0645\u0646 \u0631\u0635\u064A\u062F \u0627\u0644\u0645\u0648\u0638\u0641 \u0645\u0631\u0629 \u062B\u0627\u0646\u064A\u0629"
                    ]
                  ].filter(
                    ([label2, plus, minus]) => plus !== 0 || minus !== 0 || label2 === "\u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0623\u0633\u0627\u0633\u064A" || label2 === "\u0627\u0644\u0633\u0644\u0641 \u0627\u0644\u0645\u0633\u062A\u0642\u0637\u0639\u0629 \u0633\u0627\u0628\u0642\u064B\u0627" && row.payrollDetails.advancesDeducted > 0
                  ).map(([label2, plus, minus, description], ii) => /* @__PURE__ */ jsxs9("tr", { children: [
                    /* @__PURE__ */ jsx12("td", { className: "text-center font-mono border-l border-slate-200", children: ii + 1 }),
                    /* @__PURE__ */ jsx12("td", { className: "border-l border-slate-200 font-bold", children: label2 }),
                    /* @__PURE__ */ jsx12("td", { className: "text-left font-mono border-l border-slate-200 text-purple-800", children: plus ? number2(plus) : "\u2014" }),
                    /* @__PURE__ */ jsx12("td", { className: "text-left font-mono border-l border-slate-200 text-rose-800", children: minus ? number2(minus) : "\u2014" }),
                    /* @__PURE__ */ jsx12("td", { className: "text-slate-600 font-sans", children: description })
                  ] }, label2)) })
                ] }),
                /* @__PURE__ */ jsxs9("div", { className: "invoice-financial-strip bg-slate-50 border-t border-slate-200 flex flex-wrap justify-between gap-x-3 gap-y-1 p-1.5 text-[10px] font-bold", children: [
                  /* @__PURE__ */ jsxs9("span", { children: [
                    "\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u0633\u064A\u0631: ",
                    row.payrollDetails.period || "\u2014"
                  ] }),
                  /* @__PURE__ */ jsxs9("span", { children: [
                    "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0633\u062A\u062D\u0642\u0627\u062A: ",
                    number2(row.payrollDetails.basicSalary + row.payrollDetails.allowances + row.payrollDetails.incentives),
                    " ",
                    settings.currency
                  ] }),
                  /* @__PURE__ */ jsxs9("span", { children: [
                    "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u062E\u0635\u0648\u0645\u0627\u062A: ",
                    number2(row.payrollDetails.deductions),
                    " ",
                    settings.currency
                  ] }),
                  /* @__PURE__ */ jsxs9("span", { children: [
                    "\u0633\u0644\u0641 \u0633\u0627\u0628\u0642\u0629 \u0645\u0642\u062A\u0637\u0639\u0629: ",
                    number2(row.payrollDetails.advancesDeducted),
                    " ",
                    settings.currency
                  ] }),
                  /* @__PURE__ */ jsxs9("span", { children: [
                    "\u0635\u0627\u0641\u064A \u0627\u0644\u0645\u0635\u0631\u0648\u0641: ",
                    number2(row.payrollDetails.netSalary),
                    " ",
                    settings.currency
                  ] })
                ] })
              ] }) })
            ] }, row.id + "-" + index);
          })
        ] }),
        /* @__PURE__ */ jsx12("tfoot", { children: /* @__PURE__ */ jsxs9("tr", { className: "bg-slate-100 font-bold border-t border-slate-300", children: [
          /* @__PURE__ */ jsx12("td", { colSpan: 3, className: "text-left font-sans", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u062D\u0631\u0643\u0627\u062A \u0641\u064A \u0627\u0644\u0641\u062A\u0631\u0629:" }),
          /* @__PURE__ */ jsx12("td", { className: "text-left font-mono text-purple-800", children: number2(statement.totalEntitlements) }),
          /* @__PURE__ */ jsx12("td", { className: "text-left font-mono text-rose-800", children: number2(statement.totalPaid) }),
          /* @__PURE__ */ jsxs9("td", { className: "text-left font-mono font-black", children: [
            number2(statement.closingBalance),
            " ",
            settings.currency
          ] })
        ] }) })
      ] }) }),
      /* @__PURE__ */ jsxs9("div", { className: "mt-2 p-1.5 bg-slate-50 border border-slate-400 rounded-md space-y-1.5 shadow-2xs print:border-slate-300", children: [
        /* @__PURE__ */ jsx12("div", { className: "grid grid-cols-4 gap-1.5 text-[10px]", children: summary.map(([label2, value], i) => /* @__PURE__ */ jsxs9("div", { className: "bg-white border border-slate-300 rounded p-1 sm:p-1.5 flex items-center justify-center gap-1.5", children: [
          /* @__PURE__ */ jsxs9("span", { className: "font-bold text-slate-700 whitespace-nowrap", children: [
            label2,
            ":"
          ] }),
          /* @__PURE__ */ jsxs9("span", { className: "font-black font-mono text-[11px] whitespace-nowrap " + (i === 1 ? "text-purple-800" : i === 2 ? "text-rose-800" : "text-slate-900"), children: [
            number2(value),
            " ",
            /* @__PURE__ */ jsx12("span", { className: "text-[9px]", children: settings.currency })
          ] })
        ] }, label2)) }),
        /* @__PURE__ */ jsx12(
          StatementClosingTotalLine,
          {
            words: tafqeet(Math.abs(statement.closingBalance), "\u0634\u064A\u0643\u0644", "\u0623\u063A\u0648\u0631\u0629"),
            amount: number2(statement.closingBalance),
            currency: settings.currency
          }
        )
      ] }),
      /* @__PURE__ */ jsxs9("div", { className: "pt-4 border-t border-slate-300 grid grid-cols-3 gap-4 text-center text-[10px] mt-4", children: [
        /* @__PURE__ */ jsxs9("div", { className: "flex flex-col items-center gap-3", children: [
          /* @__PURE__ */ jsx12("strong", { children: "\u0625\u0639\u062F\u0627\u062F \u0648\u062A\u062F\u0642\u064A\u0642 \u0627\u0644\u0645\u062D\u0627\u0633\u0628" }),
          /* @__PURE__ */ jsx12("div", { className: "border-b border-dashed border-slate-400 w-28 mt-5" }),
          /* @__PURE__ */ jsx12("span", { className: "text-slate-400", children: "\u0627\u0644\u062A\u0648\u0642\u064A\u0639 \u0648\u0627\u0644\u062A\u0627\u0631\u064A\u062E" })
        ] }),
        /* @__PURE__ */ jsxs9("div", { className: "flex flex-col items-center gap-3", children: [
          /* @__PURE__ */ jsx12("strong", { children: "\u0627\u0637\u0644\u0627\u0639 \u0648\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0645\u0648\u0638\u0641" }),
          /* @__PURE__ */ jsx12("div", { className: "border-b border-dashed border-slate-400 w-28 mt-5" }),
          /* @__PURE__ */ jsx12("span", { className: "text-slate-400", children: statement.employee.name })
        ] }),
        /* @__PURE__ */ jsxs9("div", { className: "flex flex-col items-center gap-2", children: [
          /* @__PURE__ */ jsx12("strong", { children: "\u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0625\u062F\u0627\u0631\u0629 / \u0627\u0644\u062E\u062A\u0645" }),
          settings.stampUrl ? /* @__PURE__ */ jsx12(OfficialStamp, { size: "4cm" }) : /* @__PURE__ */ jsx12("div", { className: "border-b border-dashed border-slate-400 w-28 mt-7" })
        ] })
      ] })
    ] })
  ] });
};

// src/components/common/ReportSignatures.tsx
import { jsx as jsx13, jsxs as jsxs10 } from "react/jsx-runtime";
var ReportSignatures = ({
  columns = 2,
  rightContent,
  centerContent,
  rightLabel = "\u062A\u0648\u0642\u064A\u0639 \u0648\u062E\u062A\u0645 \u0627\u0644\u0645\u0633\u062A\u0644\u0645",
  centerLabel = "\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0639\u0645\u064A\u0644 / \u0627\u0644\u0645\u0633\u062A\u0644\u0645",
  leftLabel = "\u0627\u0644\u062E\u062A\u0645"
}) => {
  const { settings } = useAccounting();
  const overlapsStampWord = leftLabel.includes("\u0627\u0644\u062E\u062A\u0645");
  return /* @__PURE__ */ jsxs10("div", { "data-report-signatures": true, className: `pt-6 border-t border-slate-300 grid gap-6 text-center text-xs mt-6 ${centerContent ? "invoice-signatures-with-center" : columns === 2 ? "grid-cols-2" : "grid-cols-3"}`, children: [
    /* @__PURE__ */ jsxs10("div", { className: "space-y-4 flex flex-col items-center justify-end min-h-[80px]", children: [
      /* @__PURE__ */ jsx13("span", { className: "font-bold text-slate-800 text-sm block mb-auto", children: rightLabel }),
      rightContent
    ] }),
    centerContent || columns === 3 && /* @__PURE__ */ jsx13("div", { className: "space-y-4 flex flex-col items-center justify-end min-h-[80px]", children: /* @__PURE__ */ jsx13("span", { className: "font-bold text-slate-800 text-sm block mb-auto", children: centerLabel }) }),
    /* @__PURE__ */ jsxs10("div", { className: `space-y-2 flex flex-col items-center justify-end min-h-[80px] ${overlapsStampWord ? "report-stamp-column" : ""}`, children: [
      /* @__PURE__ */ jsx13("span", { className: `font-bold text-slate-800 text-sm block ${overlapsStampWord ? "report-stamp-label" : "mb-auto"}`, children: leftLabel }),
      /* @__PURE__ */ jsx13("div", { className: `min-h-[4cm] flex items-center justify-center relative ${overlapsStampWord ? "report-stamp-art" : ""}`, children: settings.stampUrl ? /* @__PURE__ */ jsxs10("div", { className: "relative flex items-center justify-center", children: [
        /* @__PURE__ */ jsx13(OfficialStamp, { size: "4cm" }),
        settings.signatureUrl && /* @__PURE__ */ jsx13(
          "img",
          {
            src: settings.signatureUrl,
            alt: "Signature",
            className: "absolute bottom-1 max-h-12 max-w-[120px] object-contain mix-blend-multiply opacity-85 pointer-events-none"
          }
        )
      ] }) : settings.signatureUrl ? /* @__PURE__ */ jsx13(
        "img",
        {
          src: settings.signatureUrl,
          alt: "Signature",
          className: "max-h-16 max-w-[140px] object-contain mix-blend-multiply opacity-90"
        }
      ) : null })
    ] })
  ] });
};

// src/components/common/AutocompleteCombobox.tsx
import { useState as useState4, useRef as useRef6, useEffect as useEffect5, useMemo, useCallback as useCallback3 } from "react";
import { createPortal as createPortal3 } from "react-dom";
import {
  Search,
  User,
  Truck,
  Package,
  UserCheck,
  Plus,
  Check,
  ChevronDown,
  X
} from "lucide-react";

// src/utils/partyUtils.ts
function comparePartiesByCode(a, b) {
  const primary = Number(isCashSupplier(b)) - Number(isCashSupplier(a));
  if (primary) return primary;
  const ca = String(a.code || "").trim();
  const cb = String(b.code || "").trim();
  if (!ca && cb) return 1;
  if (ca && !cb) return -1;
  const ma = /^([A-Za-z]+)[-_]?(\d+)$/.exec(ca);
  const mb = /^([A-Za-z]+)[-_]?(\d+)$/.exec(cb);
  if (ma && mb && ma[1].toUpperCase() === mb[1].toUpperCase()) {
    const n = Number(ma[2]) - Number(mb[2]);
    if (n) return n;
  }
  const codeOrder = ca.localeCompare(cb, "en", { numeric: true, sensitivity: "base" });
  if (codeOrder) return codeOrder;
  return String(a.name || "").localeCompare(String(b.name || ""), "ar", { numeric: true });
}
function sortPartiesByCode(items) {
  return [...items].sort(comparePartiesByCode);
}
function formatInvoiceCustomerDisplay(inv, parties) {
  if (!inv) return "\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A";
  let mainName = (inv.customerName || "").trim();
  let subName = (inv.subCustomerName || "").trim();
  if (!subName && inv.customCustomerText && inv.customCustomerText.trim()) {
    const rawCustom = inv.customCustomerText.trim();
    if (rawCustom !== mainName) {
      const phoneMatch = rawCustom.match(/(05\d{8}|01\d{8,9}|\+?\d{9,12})/);
      const extractedPhone = phoneMatch ? phoneMatch[0] : "";
      const cleanCustomName = rawCustom.replace(extractedPhone, "").trim() || rawCustom;
      if (cleanCustomName && cleanCustomName !== mainName) {
        subName = cleanCustomName;
      }
    }
  }
  if (parties && parties.length > 0) {
    if (inv.customerId) {
      const currentMain = parties.find((p) => p.id === inv.customerId);
      if (currentMain && !currentMain.isSubCustomer) mainName = currentMain.name.trim();
    }
    if (inv.subCustomerId) {
      const subParty = parties.find((p) => p.id === inv.subCustomerId);
      if (subParty) {
        subName = subParty.name.trim();
        if (subParty.parentPartyId) {
          const parent = parties.find((p) => p.id === subParty.parentPartyId);
          if (parent) mainName = parent.name.trim();
        }
      }
    } else if (inv.customerId) {
      const party = parties.find((p) => p.id === inv.customerId);
      if (party?.isSubCustomer && party.parentPartyId) {
        const parent = parties.find((p) => p.id === party.parentPartyId);
        if (parent) {
          mainName = parent.name.trim();
          subName = party.name.trim();
        }
      }
    }
  }
  if (!mainName) {
    mainName = "\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A";
  }
  if (mainName.includes(" / ")) {
    const parts = mainName.split(" / ").map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      mainName = parts[0];
      if (!subName) subName = parts.slice(1).join(" / ");
    }
  } else if (mainName.includes(" - ") && !mainName.startsWith("INV-")) {
    const parts = mainName.split(" - ").map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      mainName = parts[0];
      if (!subName) subName = parts.slice(1).join(" - ");
    }
  }
  if (subName && subName.trim() && subName.trim() !== mainName) {
    const cleanSub = subName.trim();
    if (mainName.endsWith(` / ${cleanSub}`) || mainName === cleanSub) {
      return mainName;
    }
    return `${mainName} / ${cleanSub}`;
  }
  return mainName;
}

// src/components/common/AutocompleteCombobox.tsx
import { jsx as jsx14, jsxs as jsxs11 } from "react/jsx-runtime";
function normalizeText(text) {
  if (!text) return "";
  return text.toLowerCase().trim().replace(/[\u064B-\u065F\u0670]/g, "").replace(/[إأآا]/g, "\u0627").replace(/ة/g, "\u0647").replace(/[يى]/g, "\u064A").replace(/ؤ/g, "\u0648").replace(/ئ/g, "\u064A").replace(/[-_.,()/\\]/g, " ");
}
function HighlightMatch({ text, query }) {
  if (!query.trim() || !text) return /* @__PURE__ */ jsx14("span", { children: text });
  const normalizedText = normalizeText(text);
  const normalizedQuery = normalizeText(query);
  const index = normalizedText.indexOf(normalizedQuery);
  if (index === -1) {
    return /* @__PURE__ */ jsx14("span", { children: text });
  }
  const before = text.substring(0, index);
  const match = text.substring(index, index + query.length);
  const after = text.substring(index + query.length);
  return /* @__PURE__ */ jsxs11("span", { children: [
    before,
    /* @__PURE__ */ jsx14("span", { className: "bg-amber-200/80 text-amber-900 font-bold px-0.5 rounded-xs underline decoration-amber-500", children: match }),
    after
  ] });
}
var AutocompleteCombobox = ({
  items,
  selectedId,
  value,
  onSelect,
  onChangeText,
  onQuickAdd,
  quickAddButtonLabel,
  allowQuickAdd = true,
  entityType = "customer",
  placeholder,
  disabled = false,
  required = false,
  className = "",
  inputClassName = "",
  showCode = true,
  autoFocus = false,
  clearOnFocus = false,
  showAllOnOpen = false,
  inputRef: externalInputRef,
  id,
  ariaLabel
}) => {
  const { addParty, addInventoryItem, employees, unifiedRepository, refreshEmployeeDirectory } = useAccounting();
  const [isOpen, setIsOpen] = useState4(false);
  const [showAllResults, setShowAllResults] = useState4(false);
  const [inputText, setInputText] = useState4(value || "");
  const [highlightedIndex, setHighlightedIndex] = useState4(-1);
  const [coords, setCoords] = useState4(null);
  const containerRef = useRef6(null);
  const internalInputRef = useRef6(null);
  const activeInputRef = externalInputRef || internalInputRef;
  const dropdownRef = useRef6(null);
  const employeeQuickAddInFlight = useRef6(false);
  useEffect5(() => {
    if (value !== void 0) {
      setInputText(value);
    } else if (selectedId) {
      const match = items.find((i) => i.id === selectedId);
      if (match) {
        setInputText(match.name);
      }
    }
  }, [value, selectedId, items]);
  const entityMeta = useMemo(() => {
    switch (entityType) {
      case "customer":
        return {
          label: "\u0639\u0645\u064A\u0644",
          plural: "\u0627\u0644\u0639\u0645\u0644\u0627\u0621",
          icon: User,
          defaultPlaceholder: "\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644 \u0623\u0648 \u0631\u0642\u0645\u0647 \u0644\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
          quickAddLabel: "\u0625\u0636\u0627\u0641\u0629 \u0643\u0639\u0645\u064A\u0644 \u062C\u062F\u064A\u062F"
        };
      case "supplier":
        return {
          label: "\u0645\u0648\u0631\u062F",
          plural: "\u0627\u0644\u0645\u0648\u0631\u062F\u064A\u0646",
          icon: Truck,
          defaultPlaceholder: "\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0645\u0648\u0631\u062F \u0623\u0648 \u0643\u0648\u062F\u0647 \u0644\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
          quickAddLabel: "\u0625\u0636\u0627\u0641\u0629 \u0643\u0645\u0648\u0631\u062F \u062C\u062F\u064A\u062F"
        };
      case "item":
        return {
          label: "\u0635\u0646\u0641",
          plural: "\u0627\u0644\u0623\u0635\u0646\u0627\u0641",
          icon: Package,
          defaultPlaceholder: "\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0635\u0646\u0641\u060C \u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F\u060C \u0623\u0648 \u0627\u0644\u0643\u0648\u062F...",
          quickAddLabel: "\u0625\u0636\u0627\u0641\u0629 \u0643\u0635\u0646\u0641 \u0645\u062E\u0632\u0646\u064A \u062C\u062F\u064A\u062F"
        };
      case "employee":
        return {
          label: "\u0645\u0648\u0638\u0641",
          plural: "\u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646",
          icon: UserCheck,
          defaultPlaceholder: "\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0645\u0648\u0638\u0641 \u0623\u0648 \u0648\u0638\u064A\u0641\u062A\u0647 \u0644\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
          quickAddLabel: "\u0625\u0636\u0627\u0641\u0629 \u0643\u0645\u0648\u0638\u0641 \u062C\u062F\u064A\u062F"
        };
      default:
        return {
          label: "\u0639\u0646\u0635\u0631",
          plural: "\u0627\u0644\u0639\u0646\u0627\u0635\u0631",
          icon: User,
          defaultPlaceholder: "\u0627\u0643\u062A\u0628 \u0644\u0644\u0628\u062D\u062B \u0648\u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
          quickAddLabel: "\u0625\u0636\u0627\u0641\u0629 \u062C\u062F\u064A\u062F"
        };
    }
  }, [entityType]);
  const filteredItems = useMemo(() => {
    const rawQuery = showAllResults ? "" : inputText.trim();
    if (!rawQuery) {
      const options = entityType === "customer" || entityType === "supplier" || entityType === "party" ? sortPartiesByCode(items) : items;
      return showAllOnOpen && showAllResults ? options : options.slice(0, 40);
    }
    const normQuery = normalizeText(rawQuery);
    const tokens = normQuery.split(/\s+/).filter(Boolean);
    return items.map((item) => {
      const nameNorm = normalizeText(item.name || "");
      const codeNorm = normalizeText(item.code || "");
      const subNorm = normalizeText(item.subText || "");
      const extraNorm = normalizeText(item.extraSearchCorpus || "");
      const fullCorpus = `${nameNorm} ${codeNorm} ${subNorm} ${extraNorm}`;
      const matchesAll = tokens.every((token) => fullCorpus.includes(token));
      if (!matchesAll) return null;
      let score = 10;
      if (nameNorm.startsWith(normQuery)) score += 60;
      else if (nameNorm.includes(normQuery)) score += 35;
      if (codeNorm.startsWith(normQuery)) score += 50;
      return { item, score };
    }).filter((entry) => entry !== null).sort((a, b) => b.score - a.score || (entityType === "customer" || entityType === "supplier" || entityType === "party" ? comparePartiesByCode(a.item, b.item) : 0)).map((entry) => entry.item);
  }, [items, inputText, entityType, showAllResults, showAllOnOpen]);
  const exactMatchExists = useMemo(() => {
    const norm = normalizeText(inputText);
    if (!norm) return true;
    return items.some((i) => normalizeText(i.name) === norm);
  }, [items, inputText]);
  const updatePosition = useCallback3(() => {
    if (!activeInputRef.current) return;
    const rect = activeInputRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estimatedHeight = 280;
    const showAbove = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    setCoords({
      top: showAbove ? rect.top - 6 : rect.bottom + 4,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)),
      width: Math.max(rect.width, 280),
      showAbove
    });
  }, []);
  useEffect5(() => {
    if (!isOpen) return;
    updatePosition();
    const handleResizeScroll = () => updatePosition();
    window.addEventListener("scroll", handleResizeScroll, true);
    window.addEventListener("resize", handleResizeScroll);
    return () => {
      window.removeEventListener("scroll", handleResizeScroll, true);
      window.removeEventListener("resize", handleResizeScroll);
    };
  }, [isOpen, updatePosition]);
  useEffect5(() => {
    if (!isOpen) return;
    const handleClickOutside = (e) => {
      const target = e.target;
      if (containerRef.current && !containerRef.current.contains(target) && dropdownRef.current && !dropdownRef.current.contains(target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);
  const handleSelect = (item) => {
    if (item.disabled) return;
    setInputText(item.name);
    setShowAllResults(false);
    if (onChangeText) onChangeText(item.name);
    onSelect(item);
    setIsOpen(false);
    setHighlightedIndex(-1);
  };
  const handlePerformQuickAdd = async () => {
    const trimmed = inputText.trim();
    if (!trimmed || !allowQuickAdd) return;
    if (onQuickAdd) {
      await onQuickAdd(trimmed);
      setIsOpen(false);
      return;
    }
    try {
      if (entityType === "customer" || entityType === "party") {
        const created = addParty({
          name: trimmed,
          type: "customer",
          phone: "",
          address: "",
          initialBalance: 0
        });
        const option = {
          id: created.id,
          name: created.name,
          code: created.code,
          subText: "\u0639\u0645\u064A\u0644 \u062C\u062F\u064A\u062F \u062A\u0645 \u0625\u0646\u0634\u0627\u0624\u0647 \u062A\u0644\u0642\u0627\u0626\u064A\u0627\u064B",
          raw: created
        };
        handleSelect(option);
      } else if (entityType === "supplier") {
        const created = addParty({
          name: trimmed,
          type: "supplier",
          phone: "",
          address: "",
          initialBalance: 0
        });
        const option = {
          id: created.id,
          name: created.name,
          code: created.code,
          subText: "\u0645\u0648\u0631\u062F \u062C\u062F\u064A\u062F \u062A\u0645 \u0625\u0646\u0634\u0627\u0624\u0647 \u062A\u0644\u0642\u0627\u0626\u064A\u0627\u064B",
          raw: created
        };
        handleSelect(option);
      } else if (entityType === "item") {
        const created = addInventoryItem({
          name: trimmed,
          code: "",
          category: "\u062E\u0627\u0645\u0627\u062A \u0648\u0645\u0633\u062A\u0644\u0632\u0645\u0627\u062A \u0639\u0627\u0645\u0629",
          unit: "\u0642\u0637\u0639\u0629",
          purchasePrice: 0,
          retailPrice: 0,
          wholesalePrice: 0,
          stockQuantity: 0,
          minStockLevel: 5
        });
        const option = {
          id: created.id,
          name: created.name,
          code: created.code,
          subText: "\u0635\u0646\u0641 \u062C\u062F\u064A\u062F \u0641\u064A \u0627\u0644\u0645\u062E\u0632\u0646",
          raw: created
        };
        handleSelect(option);
      } else if (entityType === "employee") {
        if (employeeQuickAddInFlight.current) return;
        if (!unifiedRepository) throw new Error("\u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646 \u0627\u0644\u0645\u062D\u0644\u064A\u0629 \u0644\u0645 \u062A\u062C\u0647\u0632\u061B \u062A\u0639\u0630\u0631 \u0627\u0644\u062D\u0641\u0638.");
        employeeQuickAddInFlight.current = true;
        try {
          const lastCode = employees.reduce((highest, e) => {
            const m = /^EMP-(\d+)$/i.exec(String(e.code || "").trim());
            return m ? Math.max(highest, Number(m[1])) : highest;
          }, 0);
          const id2 = "emp-" + crypto.randomUUID();
          const created = {
            id: id2,
            code: "EMP-" + String(lastCode + 1).padStart(3, "0"),
            name: trimmed,
            jobTitle: "\u0645\u0648\u0638\u0641",
            department: "sales_pos",
            phone: "",
            salaryType: "monthly",
            salaryAmount: 0,
            status: "active",
            hireDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0],
            paymentMethod: "cash",
            paymentHistory: []
          };
          await unifiedRepository.put(
            "employees",
            id2,
            created
          );
          try {
            await refreshEmployeeDirectory();
          } catch (error) {
            console.warn("Employee dropdown will refresh from durable repository", error);
          }
          handleSelect({ id: id2, name: created.name, code: created.code, subText: "\u0645\u0648\u0638\u0641 \u0645\u062D\u0641\u0648\u0638 \u0639\u0644\u0649 \u0627\u0644\u062C\u0647\u0627\u0632 \u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0645\u0631\u0643\u0632\u064A", raw: created });
        } finally {
          employeeQuickAddInFlight.current = false;
        }
      }
    } catch (err) {
      console.error("Error during quick add in combobox:", err);
      if (entityType === "employee") {
        window.alert("\u062A\u0639\u0630\u0631 \u062D\u0641\u0638 \u0627\u0644\u0645\u0648\u0638\u0641 \u0641\u064A \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u062C\u0647\u0627\u0632\u060C \u0648\u0644\u0645 \u064A\u064F\u0646\u0634\u0623 \u0633\u062C\u0644 \u0645\u0639\u062A\u0645\u062F. " + String(err));
        return;
      }
    }
    setIsOpen(false);
  };
  const handleKeyDown = (e) => {
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter") {
        setIsOpen(true);
        if (showAllOnOpen) setShowAllResults(true);
        updatePosition();
        return;
      }
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => {
        const max = filteredItems.length + (allowQuickAdd && !exactMatchExists && inputText.trim() ? 1 : 0);
        const next = prev + 1;
        return next >= max ? 0 : next;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => {
        const max = filteredItems.length + (allowQuickAdd && !exactMatchExists && inputText.trim() ? 1 : 0);
        const next = prev - 1;
        return next < 0 ? max - 1 : next;
      });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < filteredItems.length) {
        handleSelect(filteredItems[highlightedIndex]);
      } else if (highlightedIndex === filteredItems.length && allowQuickAdd && !exactMatchExists && inputText.trim()) {
        handlePerformQuickAdd();
      } else if (filteredItems.length === 1) {
        handleSelect(filteredItems[0]);
      } else if (allowQuickAdd && !exactMatchExists && inputText.trim()) {
        handlePerformQuickAdd();
      } else {
        setIsOpen(false);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };
  const handleClear = (e) => {
    e.stopPropagation();
    setInputText("");
    setShowAllResults(true);
    if (onChangeText) onChangeText("");
    onSelect({ id: "", name: "" });
    setIsOpen(true);
    if (activeInputRef.current) activeInputRef.current.focus();
  };
  const IconComponent = entityMeta.icon;
  return /* @__PURE__ */ jsxs11("div", { ref: containerRef, className: `relative font-sans text-xs ${className}`, children: [
    /* @__PURE__ */ jsxs11("div", { className: "relative flex items-center", children: [
      /* @__PURE__ */ jsx14("div", { className: "absolute right-2.5 text-slate-400 pointer-events-none flex items-center", children: /* @__PURE__ */ jsx14(Search, { className: "w-3.5 h-3.5" }) }),
      /* @__PURE__ */ jsx14(
        "input",
        {
          ref: activeInputRef,
          id,
          "aria-label": ariaLabel,
          type: "text",
          "data-entity-search": "true",
          value: inputText,
          disabled,
          required,
          autoFocus,
          placeholder: placeholder || entityMeta.defaultPlaceholder,
          onChange: (e) => {
            const val = e.target.value;
            setInputText(val);
            setShowAllResults(false);
            if (onChangeText) onChangeText(val);
            setIsOpen(true);
            setHighlightedIndex(-1);
            updatePosition();
          },
          onFocus: (e) => {
            if (showAllOnOpen) setShowAllResults(true);
            e.currentTarget.select();
            if (clearOnFocus || !inputText) setIsOpen(true);
            updatePosition();
          },
          onKeyDown: handleKeyDown,
          className: `w-full bg-white border border-slate-300 rounded-lg pr-8 pl-14 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all font-medium disabled:bg-slate-100 disabled:cursor-not-allowed ${inputClassName}`
        }
      ),
      /* @__PURE__ */ jsxs11("div", { className: "absolute left-1.5 flex items-center gap-0.5", children: [
        inputText && !disabled && /* @__PURE__ */ jsx14(
          "button",
          {
            type: "button",
            onClick: handleClear,
            className: "p-1 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 cursor-pointer",
            title: "\u0645\u0633\u062D",
            children: /* @__PURE__ */ jsx14(X, { className: "w-3 h-3" })
          }
        ),
        /* @__PURE__ */ jsx14(
          "button",
          {
            type: "button",
            disabled,
            onClick: () => {
              if (!disabled) {
                setIsOpen((prev) => !prev);
                if (showAllOnOpen) setShowAllResults(true);
                if (activeInputRef.current) activeInputRef.current.focus();
              }
            },
            className: "p-1 text-slate-400 hover:text-slate-600 rounded hover:bg-slate-100 cursor-pointer",
            title: `\u0639\u0631\u0636 \u0642\u0627\u0626\u0645\u0629 ${entityMeta.plural}`,
            children: /* @__PURE__ */ jsx14(ChevronDown, { className: `w-3.5 h-3.5 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}` })
          }
        )
      ] })
    ] }),
    isOpen && coords && createPortal3(
      /* @__PURE__ */ jsxs11(
        "div",
        {
          ref: dropdownRef,
          style: {
            position: "fixed",
            top: coords.showAbove ? void 0 : coords.top,
            bottom: coords.showAbove ? window.innerHeight - coords.top : void 0,
            left: coords.left,
            width: coords.width,
            zIndex: 99999
          },
          className: "bg-white rounded-xl shadow-2xl border border-slate-300 overflow-hidden flex flex-col text-xs font-sans animate-in fade-in zoom-in-95 duration-100",
          children: [
            /* @__PURE__ */ jsxs11("div", { className: "p-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-slate-600 text-[11px]", children: [
              /* @__PURE__ */ jsxs11("span", { className: "font-bold flex items-center gap-1.5", children: [
                /* @__PURE__ */ jsx14(IconComponent, { className: "w-3.5 h-3.5 text-blue-600" }),
                /* @__PURE__ */ jsx14("span", { children: "\u0646\u062A\u0627\u0626\u062C \u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629:" }),
                /* @__PURE__ */ jsx14("span", { className: "bg-blue-100 text-blue-800 font-mono px-1.5 py-0.5 rounded-full font-bold", children: filteredItems.length })
              ] }),
              allowQuickAdd && !exactMatchExists && inputText.trim() && /* @__PURE__ */ jsxs11(
                "button",
                {
                  type: "button",
                  onClick: handlePerformQuickAdd,
                  className: "text-[10px] text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 font-bold px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer transition-colors shadow-2xs",
                  title: quickAddButtonLabel ? `${quickAddButtonLabel}: ${inputText.trim()}` : `\u0625\u0636\u0627\u0641\u0629 "${inputText.trim()}" \u0645\u0628\u0627\u0634\u0631\u0629`,
                  children: [
                    /* @__PURE__ */ jsx14(Plus, { className: "w-3 h-3 text-emerald-600" }),
                    /* @__PURE__ */ jsx14("span", { children: quickAddButtonLabel || "+ \u0625\u0636\u0627\u0641\u0629 \u0645\u0628\u0627\u0634\u0631\u0629" })
                  ]
                }
              )
            ] }),
            /* @__PURE__ */ jsxs11("div", { className: "max-h-60 overflow-y-auto divide-y divide-slate-100", children: [
              filteredItems.length > 0 ? filteredItems.map((item, idx) => {
                const isSelected = item.id === selectedId;
                const isHighlighted = idx === highlightedIndex;
                return /* @__PURE__ */ jsxs11(
                  "div",
                  {
                    onClick: () => {
                      if (!item.disabled) handleSelect(item);
                    },
                    onMouseEnter: () => {
                      if (!item.disabled) setHighlightedIndex(idx);
                    },
                    "aria-disabled": item.disabled || void 0,
                    title: item.disabled ? item.subText || "\u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628 \u0645\u062D\u0645\u064A" : void 0,
                    className: `p-2 flex items-center justify-between gap-2 transition-colors ${item.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${isHighlighted ? "bg-blue-50" : isSelected ? "bg-blue-50/50 font-semibold" : "hover:bg-slate-50"}`,
                    children: [
                      /* @__PURE__ */ jsxs11("div", { className: "flex items-center gap-2 flex-1 min-w-0", children: [
                        showCode && item.code && /* @__PURE__ */ jsx14("span", { className: "font-mono text-[10px] bg-slate-100 text-slate-700 font-bold px-1.5 py-0.5 rounded border border-slate-200 shrink-0", children: item.code }),
                        /* @__PURE__ */ jsxs11("div", { className: "flex-1 min-w-0", children: [
                          /* @__PURE__ */ jsxs11("div", { className: "flex items-center gap-1.5", children: [
                            /* @__PURE__ */ jsx14("span", { className: `truncate text-xs ${isSelected ? "text-blue-700 font-bold" : "text-slate-800 font-medium"}`, children: /* @__PURE__ */ jsx14(HighlightMatch, { text: item.name, query: inputText }) }),
                            isSelected && /* @__PURE__ */ jsx14(Check, { className: "w-3 h-3 text-blue-600 shrink-0" })
                          ] }),
                          entityType !== "item" && item.subText && /* @__PURE__ */ jsx14("div", { className: "text-[9px] text-slate-400 font-light truncate mt-0.5", children: item.subText })
                        ] })
                      ] }),
                      entityType !== "item" && item.badge && /* @__PURE__ */ jsx14("span", { className: "text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 bg-slate-100 text-slate-700 border border-slate-200", children: item.badge })
                    ]
                  },
                  `ac-${item.id || idx}-${idx}`
                );
              }) : /* @__PURE__ */ jsx14("div", { className: "p-3 text-center text-slate-500", children: /* @__PURE__ */ jsxs11("p", { className: "text-xs", children: [
                "\u0644\u0627 \u064A\u0648\u062C\u062F ",
                entityMeta.label,
                " \u064A\u0637\u0627\u0628\u0642: ",
                /* @__PURE__ */ jsxs11("span", { className: "font-bold text-slate-800", children: [
                  '"',
                  inputText,
                  '"'
                ] })
              ] }) }),
              allowQuickAdd && !exactMatchExists && inputText.trim() && /* @__PURE__ */ jsx14("div", { className: "p-2 bg-emerald-50/60 border-t border-emerald-100", children: /* @__PURE__ */ jsxs11(
                "button",
                {
                  type: "button",
                  onClick: handlePerformQuickAdd,
                  className: `w-full py-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-2xs ${highlightedIndex === filteredItems.length ? "bg-emerald-700 text-white" : "bg-emerald-600 hover:bg-emerald-700 text-white"}`,
                  children: [
                    /* @__PURE__ */ jsx14(Plus, { className: "w-3.5 h-3.5" }),
                    /* @__PURE__ */ jsxs11("span", { children: [
                      "\u0625\u0636\u0627\u0641\u0629 ",
                      /* @__PURE__ */ jsxs11("strong", { className: "underline mx-1", children: [
                        '"',
                        inputText.trim(),
                        '"'
                      ] }),
                      " ",
                      entityMeta.quickAddLabel
                    ] })
                  ]
                }
              ) })
            ] })
          ]
        }
      ),
      document.body
    )
  ] });
};

// src/utils/expenseReportAmounts.ts
var expenseBaseAmount = (e) => e.baseAmount ?? Math.round(Number(e.amount || 0) * Number(e.exchangeRate || 1) * 100) / 100;

// src/components/reports/OperationalReportDocument.tsx
import { Fragment as Fragment3, jsx as jsx15, jsxs as jsxs12 } from "react/jsx-runtime";
var money3 = (v) => Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
var quantity = (v) => Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 4 });
var th = "border border-slate-300 bg-slate-100 px-1.5 py-1.5 text-[10px] font-bold text-slate-900";
var td = "border border-slate-300 px-1.5 py-1 text-[10px] text-slate-800";
var titles = { purchases_report: "\u0643\u0634\u0641 \u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A", inventory_report: "\u0643\u0634\u0641 \u0646\u0648\u0627\u0642\u0635 \u0627\u0644\u0645\u062E\u0632\u0648\u0646", expenses_report: "\u0643\u0634\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A" };
var OperationalReportDocument = ({ kind, fromDate, toDate, filteredExpenseRows, filterLabel }) => {
  const { settings, purchases, inventory, expenses } = useAccounting();
  const purchasesRows = purchasesForReport(purchases, fromDate, toDate);
  const stocks = inventoryShortagesForReport(inventory);
  const expenseRows = filteredExpenseRows ? [...filteredExpenseRows] : expensesForReport(expenses, fromDate, toDate);
  const period = kind === "inventory_report" ? "\u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u062D\u0627\u0644\u064A" : "\u0645\u0646 " + (fromDate || "\u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u0646\u0634\u0627\u0637") + " \u0625\u0644\u0649 " + (toDate || "\u0627\u0644\u0622\u0646");
  const heading = kind === "purchases_report" ? ["\u0645", "\u0627\u0644\u062A\u0627\u0631\u064A\u062E", "\u0631\u0642\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629", "\u0627\u0644\u0645\u0648\u0631\u062F", "\u0627\u0644\u0623\u0635\u0646\u0627\u0641", "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A", "\u0627\u0644\u0645\u062F\u0641\u0648\u0639", "\u0627\u0644\u0645\u062A\u0628\u0642\u064A"] : kind === "inventory_report" ? ["\u0645", "\u0643\u0648\u062F \u0627\u0644\u0635\u0646\u0641", "\u0627\u0644\u0635\u0646\u0641", "\u0627\u0644\u0648\u062D\u062F\u0629", "\u0627\u0644\u0631\u0635\u064A\u062F", "\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u062F\u0646\u0649", "\u0627\u0644\u0639\u062C\u0632", "\u0633\u0639\u0631 \u0627\u0644\u062A\u0643\u0644\u0641\u0629"] : ["\u0631\u0642\u0645 \u0627\u0644\u0645\u0635\u0631\u0648\u0641", "\u0627\u0644\u062A\u0627\u0631\u064A\u062E", "\u0627\u0644\u0646\u0648\u0639", "\u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F", "\u0627\u0644\u0628\u064A\u0627\u0646", "\u0627\u0644\u0639\u0645\u0644\u0629", "\u0627\u0644\u0635\u0627\u0641\u064A \u20AA", "\u0627\u0644\u0645\u062F\u0641\u0648\u0639 \u20AA", "\u0627\u0644\u0645\u062A\u0628\u0642\u064A \u20AA"];
  const len = kind === "purchases_report" ? purchasesRows.length : kind === "inventory_report" ? stocks.length : expenseRows.length;
  return /* @__PURE__ */ jsxs12("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 space-y-3", dir: "rtl", "data-official-report-type": kind, children: [
    /* @__PURE__ */ jsx15(PrintHeader, { title: titles[kind], subtitle: period }),
    /* @__PURE__ */ jsxs12("div", { className: "flex items-center justify-between border-b pb-2", children: [
      /* @__PURE__ */ jsx15("strong", { className: "text-sm text-slate-900", children: titles[kind] }),
      /* @__PURE__ */ jsxs12("span", { className: "text-xs text-slate-500", children: [
        period,
        filterLabel ? " | " + filterLabel : ""
      ] })
    ] }),
    /* @__PURE__ */ jsxs12("table", { className: "w-full table-fixed border-collapse text-right", children: [
      /* @__PURE__ */ jsx15("thead", { children: /* @__PURE__ */ jsx15("tr", { children: heading.map((s) => /* @__PURE__ */ jsx15("th", { className: th, children: s }, s)) }) }),
      /* @__PURE__ */ jsxs12("tbody", { children: [
        kind === "purchases_report" && purchasesRows.map((r, i) => /* @__PURE__ */ jsxs12("tr", { className: "break-inside-avoid", children: [
          /* @__PURE__ */ jsx15("td", { className: td, children: i + 1 }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.date }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.invoiceNumber }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.supplierName }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.items?.map((x) => x.itemName).filter(Boolean).join("\u060C ") || "-" }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(r.totalAmount) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(r.paidAmount) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(Math.max(0, (r.totalAmount || 0) - (r.paidAmount || 0))) })
        ] }, r.id)),
        kind === "inventory_report" && stocks.map((r, i) => /* @__PURE__ */ jsxs12("tr", { className: "break-inside-avoid", children: [
          /* @__PURE__ */ jsx15("td", { className: td, children: i + 1 }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.code }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.name }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.unit }),
          /* @__PURE__ */ jsx15("td", { className: td, children: quantity(r.stockQuantity) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: quantity(r.minAlertQuantity) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: quantity(Math.max(0, r.minAlertQuantity - r.stockQuantity)) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(r.purchasePrice) })
        ] }, r.id)),
        kind === "expenses_report" && expenseRows.map((r, i) => /* @__PURE__ */ jsxs12("tr", { className: "break-inside-avoid", children: [
          /* @__PURE__ */ jsx15("td", { className: td, children: r.invoiceNumber || i + 1 }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.date }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.categoryName }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.beneficiary }),
          /* @__PURE__ */ jsxs12("td", { className: td, children: [
            r.expenseDetails?.map((l) => l.description + " \xD7 " + l.quantity + " \xD7 " + money3(l.unitPrice) + (l.discount ? " \u2014 \u062E\u0635\u0645 " + money3(l.discount) : "") + (l.notes ? " (" + l.notes + ")" : "")).join("\u060C "),
            r.notes && /* @__PURE__ */ jsx15("div", { className: "whitespace-pre-wrap break-words", children: r.notes }),
            !r.expenseDetails?.length && !r.notes && "-"
          ] }),
          /* @__PURE__ */ jsxs12("td", { className: td, children: [
            money3(r.amount),
            " ",
            r.currency || "ILS"
          ] }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(expenseBaseAmount(r)) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.basePaidAmount === void 0 ? "\u2014" : money3(r.basePaidAmount) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: r.baseRemainingAmount === void 0 ? "\u2014" : money3(r.baseRemainingAmount) })
        ] }, r.id))
      ] }),
      /* @__PURE__ */ jsx15("tfoot", { children: /* @__PURE__ */ jsxs12("tr", { className: "break-inside-avoid bg-slate-100 font-bold", children: [
        /* @__PURE__ */ jsxs12("td", { className: th, colSpan: kind === "expenses_report" ? 6 : 5, children: [
          "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0633\u062C\u0644\u0627\u062A: ",
          len
        ] }),
        kind === "purchases_report" ? /* @__PURE__ */ jsxs12(Fragment3, { children: [
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(sumReportAmounts(purchasesRows, (r) => r.totalAmount)) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(sumReportAmounts(purchasesRows, (r) => r.paidAmount)) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(sumReportAmounts(purchasesRows, (r) => Math.max(0, (r.totalAmount || 0) - (r.paidAmount || 0)))) })
        ] }) : kind === "expenses_report" ? /* @__PURE__ */ jsxs12(Fragment3, { children: [
          /* @__PURE__ */ jsx15("td", { className: td, children: money3(sumReportAmounts(expenseRows, (r) => expenseBaseAmount(r))) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: expenseRows.some((r) => r.basePaidAmount === void 0) ? "\u2014" : money3(sumReportAmounts(expenseRows, (r) => r.basePaidAmount || 0)) }),
          /* @__PURE__ */ jsx15("td", { className: td, children: expenseRows.some((r) => r.baseRemainingAmount === void 0) ? "\u2014" : money3(sumReportAmounts(expenseRows, (r) => r.baseRemainingAmount || 0)) })
        ] }) : /* @__PURE__ */ jsx15("td", { className: td, colSpan: 3, children: kind === "inventory_report" ? "\u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0627\u0644\u0646\u0627\u0642\u0635\u0629" : money3(sumReportAmounts(expenseRows, (r) => expenseBaseAmount(r))) + " " + settings.currency })
      ] }) })
    ] }),
    /* @__PURE__ */ jsx15(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0648\u0645\u0631\u0627\u062C\u0639\u0629", centerLabel: "\u062A\u062F\u0642\u064A\u0642 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A", leftLabel: "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639" })
  ] });
};

// src/components/ReportsView.tsx
import { Fragment as Fragment4, jsx as jsx16, jsxs as jsxs13 } from "react/jsx-runtime";
var ReportsView = ({ initialReport, exportSelection }) => {
  const {
    accounts,
    settings,
    invoices: allInvoices,
    salesReturns,
    purchases,
    purchaseReturns,
    vouchers: rawVouchers,
    expenses,
    printOrders,
    parties,
    inventory,
    employees,
    payrollSheets,
    treasuries,
    journalEntries,
    currencies,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    debtClearings,
    reconcilePartyOpenings,
    currentUser,
    roles
  } = useAccounting();
  const vouchers = React9.useMemo(() => businessVouchers(rawVouchers, expenses, payrollSheets), [rawVouchers, expenses, payrollSheets]);
  const registerVouchers = React9.useMemo(() => independentVouchers(rawVouchers, expenses, payrollSheets), [rawVouchers, expenses, payrollSheets]);
  const invoices = React9.useMemo(() => allInvoices.filter((inv) => inv.workflowStatus !== "quotation"), [allInvoices]);
  const [activeReport, setActiveReport] = useState5(initialReport || "customer_statement");
  const reportsConsoleRef = useRef7(null);
  const { sidebarRef, sidebarContentRef } = useReportsSidebarFit();
  React9.useLayoutEffect(() => {
    const node = reportsConsoleRef.current;
    if (!node) return;
    const fit = () => {
      const top = node.getBoundingClientRect().top;
      node.style.height = Math.max(350, window.innerHeight - top - 7) + "px";
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  useEffect6(() => {
    if (initialReport) {
      setActiveReport(initialReport);
    }
  }, [initialReport]);
  const [fromDate, setFromDate] = useState5(exportSelection?.fromDate || "");
  const [toDate, setToDate] = useState5(exportSelection?.toDate || "");
  const [searchQuery, setSearchQuery] = useState5("");
  const [expenseCategory, setExpenseCategory] = useState5(exportSelection?.expenseCategory || "all");
  const [expenseQuery, setExpenseQuery] = useState5(exportSelection?.expenseQuery || "");
  const filteredExpenseRows = useMemo2(() => expensesForReport(expenses, fromDate, toDate, expenseCategory, expenseQuery), [expenses, fromDate, toDate, expenseCategory, expenseQuery]);
  const mainCustomers = useMemo2(() => {
    return parties.filter((p) => (p.type === "customer" || p.type === "both") && !p.parentPartyId && !p.isSubCustomer);
  }, [parties]);
  const [selectedCustomerId, setSelectedCustomerId] = useState5(() => {
    const target = parties.find((p) => p.id === exportSelection?.partyId);
    return target?.parentPartyId || target?.parentCustomerId || target?.id || mainCustomers[0]?.id || "";
  });
  const [selectedSubCustomerId, setSelectedSubCustomerId] = useState5(() => {
    const target = parties.find((p) => p.id === exportSelection?.partyId);
    return exportSelection?.subPartyId || (target?.parentPartyId || target?.parentCustomerId ? target.id : "all");
  });
  const subCustomersForSelected = useMemo2(() => {
    if (!selectedCustomerId) return [];
    const map = /* @__PURE__ */ new Map();
    parties.filter((p) => p.parentPartyId === selectedCustomerId || p.isSubCustomer && p.parentPartyId === selectedCustomerId).forEach((p) => map.set(p.id, p));
    invoices.forEach((inv) => {
      if (inv.customerId === selectedCustomerId) {
        if (inv.subCustomerId && !map.has(inv.subCustomerId)) {
          const found = parties.find((p) => p.id === inv.subCustomerId);
          if (found) map.set(found.id, found);
        }
        const subName = (inv.subCustomerName || inv.customCustomerText || "").trim();
        if (subName && !Array.from(map.values()).some((p) => p.name.trim().toLowerCase() === subName.toLowerCase())) {
          const synthId = inv.subCustomerId || `synth-sub-${subName}`;
          map.set(synthId, {
            id: synthId,
            code: synthId,
            type: "customer",
            name: subName,
            parentPartyId: selectedCustomerId,
            isSubCustomer: true,
            balance: 0
          });
        }
      }
    });
    return Array.from(map.values());
  }, [parties, invoices, selectedCustomerId]);
  const mainSuppliers = useMemo2(() => {
    return parties.filter((p) => (p.type === "supplier" || p.type === "both") && !p.parentPartyId && !p.isSubCustomer);
  }, [parties]);
  const [selectedSupplierId, setSelectedSupplierId] = useState5(() => {
    const target = parties.find((p) => p.id === exportSelection?.partyId);
    return target?.parentPartyId || target?.parentCustomerId || target?.id || mainSuppliers.find(isCashSupplier)?.id || "";
  });
  const [selectedSubSupplierId, setSelectedSubSupplierId] = useState5(() => {
    const target = parties.find((p) => p.id === exportSelection?.partyId);
    return exportSelection?.subPartyId || (target?.parentPartyId || target?.parentCustomerId ? target.id : "all");
  });
  React9.useEffect(() => {
    if (!selectedSupplierId) {
      const primary = mainSuppliers.find(isCashSupplier);
      if (primary) setSelectedSupplierId(primary.id);
    }
  }, [mainSuppliers, selectedSupplierId]);
  const subSuppliersForSelected = useMemo2(() => {
    if (!selectedSupplierId) return [];
    return parties.filter((p) => p.parentPartyId === selectedSupplierId && p.type === "supplier" && p.isSubCustomer);
  }, [parties, selectedSupplierId]);
  const customerComboboxOptions = useMemo2(() => {
    return parties.filter((p) => p.type === "customer" || p.type === "both").map((p) => {
      let badge = p.isSubCustomer ? "\u0632\u0628\u0648\u0646 \u0641\u0631\u0639\u064A" : "\u0639\u0645\u064A\u0644";
      let subText = p.phone || "";
      if (p.parentCustomerName) {
        subText = `\u062A\u0627\u0628\u0639 \u0644\u0640: ${p.parentCustomerName}${p.phone ? " | " + p.phone : ""}`;
      } else if (p.currentBalance !== void 0) {
        subText = `\u0627\u0644\u0631\u0635\u064A\u062F: ${p.currentBalance.toFixed(2)} ${settings.currency || "\u20AA"}${p.phone ? " | " + p.phone : ""}`;
      }
      return {
        id: p.id,
        name: p.name,
        code: p.code,
        subText,
        badge,
        extraSearchCorpus: `${p.name} ${p.code || ""} ${p.phone || ""} ${p.parentCustomerName || ""} ${p.city || ""}`,
        raw: p
      };
    });
  }, [parties, settings.currency]);
  const supplierComboboxOptions = useMemo2(() => {
    return parties.filter((p) => p.type === "supplier" || p.type === "both").map((p) => {
      let badge = "\u0645\u0648\u0631\u062F";
      let subText = p.phone || "";
      if (p.currentBalance !== void 0) {
        subText = `\u0627\u0644\u0645\u0633\u062A\u062D\u0642: ${p.currentBalance.toFixed(2)} ${settings.currency || "\u20AA"}${p.phone ? " | " + p.phone : ""}`;
      }
      return {
        id: p.id,
        name: p.name,
        code: p.code,
        subText,
        badge,
        extraSearchCorpus: `${p.name} ${p.code || ""} ${p.phone || ""} ${p.city || ""}`,
        raw: p
      };
    });
  }, [parties, settings.currency]);
  const employeeComboboxOptions = useMemo2(() => {
    return employees.map((emp) => ({
      id: emp.id,
      name: emp.name,
      code: emp.code || emp.id.slice(-4),
      subText: `${emp.jobTitle || "\u0645\u0648\u0638\u0641"}${emp.phone ? " | \u0647\u0627\u062A\u0641: " + emp.phone : ""}`,
      badge: emp.department || "\u0639\u0627\u0645",
      extraSearchCorpus: `${emp.name} ${emp.code || ""} ${emp.jobTitle || ""} ${emp.phone || ""} ${emp.department || ""}`,
      raw: emp
    }));
  }, [employees]);
  const [receiptTreasuryFilter, setReceiptTreasuryFilter] = useState5("all");
  const [paymentTreasuryFilter, setPaymentTreasuryFilter] = useState5("all");
  const [selectedEmpId, setSelectedEmpId] = useState5(exportSelection?.employeeId || employees[0]?.id || "");
  const [selectedTreasuryCode, setSelectedTreasuryCode] = useState5("all");
  const [showStatementItemDetails, setShowStatementItemDetails] = useState5(exportSelection?.showItemDetails ?? true);
  const [showStatementImageThumbnails, setShowStatementImageThumbnails] = useState5(exportSelection?.showImages ?? false);
  const reportDataSignature = useMemo2(() => {
    let hash = 2166136261;
    const feed = (value) => {
      const s = String(value ?? "");
      for (let i = 0; i < s.length; i++) hash = Math.imul(hash ^ s.charCodeAt(i), 16777619);
    };
    const sources = [
      allInvoices,
      rawVouchers,
      purchases,
      purchaseReturns,
      salesReturns,
      expenses,
      printOrders,
      parties,
      inventory,
      employees,
      payrollSheets,
      treasuries,
      accounts,
      journalEntries,
      currencies,
      employeeAdvances,
      employeeDeductions,
      employeeIncentives,
      debtClearings
    ];
    for (const rows of sources) {
      feed(rows.length);
      for (const value of rows) {
        const row = value;
        for (const field of ["id", "updatedAt", "date", "workflowStatus", "status", "totalAmount", "amount", "paidAmount", "remainingAmount", "balance", "notes", "name", "itemName"]) feed(row[field]);
        if (Array.isArray(row.items)) for (const item of row.items) {
          const line = item;
          for (const field of ["itemId", "itemName", "description", "quantity", "unitPrice", "total", "notes"]) feed(line[field]);
        }
      }
    }
    return (hash >>> 0).toString(36);
  }, [
    allInvoices,
    rawVouchers,
    purchases,
    purchaseReturns,
    salesReturns,
    expenses,
    printOrders,
    parties,
    inventory,
    employees,
    payrollSheets,
    treasuries,
    accounts,
    journalEntries,
    currencies,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    debtClearings
  ]);
  const reportPreviewKey = JSON.stringify([
    activeReport,
    fromDate,
    toDate,
    searchQuery,
    expenseCategory,
    expenseQuery,
    selectedCustomerId,
    selectedSubCustomerId,
    selectedSupplierId,
    selectedSubSupplierId,
    selectedEmpId,
    receiptTreasuryFilter,
    paymentTreasuryFilter,
    selectedTreasuryCode,
    showStatementItemDetails,
    showStatementImageThumbnails,
    reportDataSignature,
    settings.businessName,
    settings.currency,
    settings.headerImageUrl,
    settings.logoUrl,
    settings.stampUrl,
    settings.signatureUrl
  ]);
  const exactPdfRef = useRef7(null);
  const [exactPdfReadyKey, setExactPdfReadyKey] = useState5("");
  const [fallbackPdfPreviewKey, setFallbackPdfPreviewKey] = useState5("");
  const exactPdfReady = exactPdfReadyKey === reportPreviewKey && exactPdfRef.current?.key === reportPreviewKey;
  const onExactPdfReady = React9.useCallback((key, source) => {
    exactPdfRef.current = { key, source };
    setExactPdfReadyKey(key);
  }, []);
  const onExactPdfFailure = React9.useCallback((key, message) => {
    if (exactPdfRef.current?.key === key) exactPdfRef.current = null;
    setExactPdfReadyKey("");
    if (/^(?:STATEMENT_PRINT_(?:FIRST_TRANSACTION_TOO_TALL|TRANSACTION_TOO_TALL|FINAL_BLOCK_TOO_TALL)|REPORT_GENERIC_)/.test(message))
      setFallbackPdfPreviewKey(key);
  }, []);
  const requestPdfFromCurrentPreview = async () => {
    const snapshot = exactPdfRef.current;
    if (!snapshot || snapshot.key !== reportPreviewKey) throw Error("REPORT_PREVIEW_NOT_READY");
    if (snapshot.source instanceof Uint8Array) return snapshot.source;
    if (!snapshot.source.isConnected) throw Error("REPORT_PREVIEW_NOT_MOUNTED");
    const bytes = new Uint8Array(await (await renderReportSurfacePdf(snapshot.source)).arrayBuffer());
    if (exactPdfRef.current !== snapshot) throw Error("REPORT_PREVIEW_CHANGED_DURING_EXPORT");
    return bytes;
  };
  const handlePrint = () => {
    if (serverPdfInFlight.current) return;
    serverPdfInFlight.current = true;
    setServerPdfDownloading(true);
    try {
      void requestPdfFromCurrentPreview().then(openReportPdfForPrint).catch((error) => {
        window.alert("\u062A\u0639\u0630\u0631 \u0641\u062A\u062D \u0645\u0644\u0641 PDF \u0644\u0644\u0637\u0628\u0627\u0639\u0629: " + (error instanceof Error ? error.message : String(error)));
      }).finally(() => {
        serverPdfInFlight.current = false;
        setServerPdfDownloading(false);
      });
    } catch (error) {
      serverPdfInFlight.current = false;
      setServerPdfDownloading(false);
      window.alert("\u0645\u0639\u0627\u064A\u0646\u0629 PDF \u0644\u0645 \u062A\u062C\u0647\u0632 \u0628\u0639\u062F. " + (error instanceof Error ? error.message : String(error)));
    }
  };
  const [serverPdfDownloading, setServerPdfDownloading] = useState5(false);
  const serverPdfInFlight = useRef7(false);
  const handleDownloadDetailedStatementPdf = async () => {
    if (serverPdfInFlight.current) return;
    let filename = periodReportPdfFilename(activeReport, { fromDate, toDate });
    if (activeReport === "customer_statement" && customerStatementData.party) {
      filename = accountStatementPdfFilename({ primaryName: customerStatementData.party.name, secondaryName: selectedSubCustObj?.name, fromDate, toDate, showItemDetails: showStatementItemDetails, showImages: showStatementImageThumbnails });
    } else if (activeReport === "supplier_statement" && supplierStatementData.party) {
      filename = accountStatementPdfFilename({ primaryName: supplierStatementData.party.name, secondaryName: selectedSubSuppObj?.name, fromDate, toDate, showItemDetails: showStatementItemDetails, showImages: showStatementImageThumbnails });
    } else if (activeReport === "employee_statement") {
      const employee = employees.find((e) => e.id === selectedEmpId);
      if (employee) filename = accountStatementPdfFilename({ primaryName: employee.name, fromDate, toDate, kind: "employee", showItemDetails: showStatementItemDetails, showImages: false });
    }
    serverPdfInFlight.current = true;
    setServerPdfDownloading(true);
    try {
      await downloadOriginalPdf(await requestPdfFromCurrentPreview(), filename);
    } catch (error) {
      console.error("Original print PDF failed", error);
      alert("\u062A\u0639\u0630\u0651\u0631 \u0625\u0646\u0634\u0627\u0621 \u0645\u0644\u0641 PDF. \u0644\u0645 \u062A\u062A\u063A\u064A\u0631 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629. " + (error instanceof Error ? error.message : ""));
    } finally {
      serverPdfInFlight.current = false;
      setServerPdfDownloading(false);
    }
  };
  const downloadCSV = (filename, headers, rows) => {
    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${filename}_${(/* @__PURE__ */ new Date()).toISOString().split("T")[0]}.csv`;
    link.click();
  };
  const [previewModalImage, setPreviewModalImage] = useState5(null);
  const selectedSubCustObj = useMemo2(() => {
    if (!selectedSubCustomerId || selectedSubCustomerId === "all") return null;
    return subCustomersForSelected.find((s) => s.id === selectedSubCustomerId);
  }, [subCustomersForSelected, selectedSubCustomerId]);
  const selectedSubSuppObj = useMemo2(() => {
    if (!selectedSubSupplierId || selectedSubSupplierId === "all") return null;
    return subSuppliersForSelected.find((s) => s.id === selectedSubSupplierId);
  }, [subSuppliersForSelected, selectedSubSupplierId]);
  const customerStatementData = useMemo2(() => {
    const cust = parties.find((p) => p.id === selectedCustomerId);
    if (!cust) return { party: null, statement: null, rows: [], totalDebit: 0, totalCredit: 0, balance: 0, openingBalance: 0, fromDate, toDate };
    const statement = generateAccountStatement({
      party: cust,
      invoices,
      purchases,
      purchaseReturns,
      salesReturns,
      vouchers,
      treasuries,
      printOrders,
      journalEntries,
      debtClearings,
      fromDate,
      toDate,
      subCustomerId: selectedSubCustomerId,
      subCustomers: subCustomersForSelected
    });
    return {
      party: cust,
      statement,
      rows: statement.rows,
      totalDebit: statement.totalDebit,
      totalCredit: statement.totalCredit,
      balance: statement.closingBalance,
      openingBalance: statement.openingBalance,
      fromDate,
      toDate
    };
  }, [parties, selectedCustomerId, selectedSubCustomerId, subCustomersForSelected, invoices, purchases, purchaseReturns, salesReturns, vouchers, treasuries, printOrders, journalEntries, debtClearings, fromDate, toDate]);
  const customerItemsData = useMemo2(() => {
    const cust = parties.find((p) => p.id === selectedCustomerId);
    if (!cust) return { party: null, items: [], totalQuantity: 0, totalAmount: 0 };
    const targetCustomerIds = /* @__PURE__ */ new Set();
    targetCustomerIds.add(cust.id);
    if (selectedSubCustomerId === "all") {
      subCustomersForSelected.forEach((sub) => targetCustomerIds.add(sub.id));
    } else if (selectedSubCustomerId) {
      targetCustomerIds.clear();
      targetCustomerIds.add(selectedSubCustomerId);
    }
    const map = /* @__PURE__ */ new Map();
    invoices.forEach((inv) => {
      const isMatch = selectedSubCustomerId && selectedSubCustomerId !== "all" ? inv.subCustomerId === selectedSubCustomerId : Boolean(inv.customerId && targetCustomerIds.has(inv.customerId) || inv.subCustomerId && targetCustomerIds.has(inv.subCustomerId));
      if (!isMatch) return;
      if (fromDate && inv.date < fromDate) return;
      if (toDate && inv.date > toDate) return;
      inv.items.forEach((line, lineIndex) => {
        const linkedId = line.itemId || line.item?.id;
        const currentItem = linkedId ? inventory.find((item) => item.id === linkedId) : void 0;
        const key = linkedId || `unlinked:${inv.id}:${lineIndex}`;
        const name = currentItem?.name || line.itemName || line.item?.name || line.description || "\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u062D\u062F\u062F";
        const code = currentItem?.code || line.itemCode || line.item?.code || "-";
        const unit = line.unit || line.item?.unit || "\u0642\u0637\u0639\u0629";
        const category = line.item?.category || "\u0639\u0627\u0645";
        const qty = line.quantity || 1;
        const lineTotal = (line.unitPrice || line.item?.price || 0) * qty - (line.discount || 0);
        const noteText = line.notes || line.note || "";
        const descText = line.description && line.description !== name ? line.description : "";
        if (!map.has(key)) {
          map.set(key, {
            itemId: key,
            itemCode: code,
            itemName: name,
            description: descText,
            notes: noteText,
            unit,
            category,
            totalQuantity: qty,
            totalAmount: lineTotal,
            lastDate: inv.date,
            invoiceCount: 1
          });
        } else {
          const prev = map.get(key);
          prev.totalQuantity += qty;
          prev.totalAmount += lineTotal;
          prev.invoiceCount += 1;
          if (!prev.notes && noteText) prev.notes = noteText;
          if (!prev.description && descText) prev.description = descText;
          if (inv.date > prev.lastDate) {
            prev.lastDate = inv.date;
          }
        }
      });
    });
    const items = Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
    const totalQuantity = items.reduce((s, i) => s + i.totalQuantity, 0);
    const totalAmount = items.reduce((s, i) => s + i.totalAmount, 0);
    return {
      party: cust,
      items,
      totalQuantity,
      totalAmount
    };
  }, [parties, selectedCustomerId, selectedSubCustomerId, subCustomersForSelected, invoices, inventory, fromDate, toDate]);
  const supplierStatementData = useMemo2(() => {
    const supp = parties.find((p) => p.id === selectedSupplierId);
    if (!supp) return { party: null, statement: null, rows: [], totalDebit: 0, totalCredit: 0, balance: 0, openingBalance: 0, fromDate, toDate };
    const statement = generateAccountStatement({
      party: supp,
      supplierHierarchy: true,
      invoices,
      purchases,
      purchaseReturns,
      salesReturns,
      vouchers,
      treasuries,
      printOrders,
      journalEntries,
      debtClearings,
      fromDate,
      toDate,
      subCustomerId: selectedSubSupplierId,
      subCustomers: subSuppliersForSelected
    });
    return {
      party: supp,
      statement,
      rows: statement.rows,
      totalDebit: statement.totalDebit,
      totalCredit: statement.totalCredit,
      balance: statement.closingBalance,
      openingBalance: statement.openingBalance,
      fromDate,
      toDate
    };
  }, [parties, selectedSupplierId, selectedSubSupplierId, subSuppliersForSelected, invoices, purchases, purchaseReturns, salesReturns, vouchers, treasuries, printOrders, journalEntries, debtClearings, fromDate, toDate]);
  const supplierItemsData = useMemo2(() => {
    const supp = parties.find((p) => p.id === selectedSupplierId);
    if (!supp) return { party: null, items: [], totalQuantity: 0, totalAmount: 0 };
    const targetSuppIds = /* @__PURE__ */ new Set();
    targetSuppIds.add(supp.id);
    if (selectedSubSupplierId === "all") {
      subSuppliersForSelected.forEach((sub) => targetSuppIds.add(sub.id));
    } else if (selectedSubSupplierId) {
      targetSuppIds.clear();
      targetSuppIds.add(selectedSubSupplierId);
    }
    const map = /* @__PURE__ */ new Map();
    purchases.forEach((pur) => {
      const isMatch = pur.counterpartyType ? pur.counterpartyType === "supplier" && targetSuppIds.has(pur.counterpartyId || pur.supplierId) : pur.supplierId && targetSuppIds.has(pur.supplierId) || pur.supplierName === supp.name;
      if (!isMatch) return;
      if (fromDate && pur.date < fromDate) return;
      if (toDate && pur.date > toDate) return;
      pur.items.forEach((line) => {
        const key = line.itemId || line.itemName;
        const name = line.itemName;
        const qty = line.quantity || 1;
        const lineTotal = line.unitPrice * qty;
        const noteText = line.notes || line.note || "";
        const descText = line.description && line.description !== name ? line.description : "";
        if (!map.has(key)) {
          map.set(key, {
            itemId: key,
            itemName: name,
            description: descText,
            notes: noteText,
            totalQuantity: qty,
            totalAmount: lineTotal,
            lastDate: pur.date,
            invoiceCount: 1
          });
        } else {
          const prev = map.get(key);
          prev.totalQuantity += qty;
          prev.totalAmount += lineTotal;
          prev.invoiceCount += 1;
          if (!prev.notes && noteText) prev.notes = noteText;
          if (!prev.description && descText) prev.description = descText;
          if (pur.date > prev.lastDate) {
            prev.lastDate = pur.date;
          }
        }
      });
    });
    const items = Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
    const totalQuantity = items.reduce((s, i) => s + i.totalQuantity, 0);
    const totalAmount = items.reduce((s, i) => s + i.totalAmount, 0);
    return {
      party: supp,
      items,
      totalQuantity,
      totalAmount
    };
  }, [parties, selectedSupplierId, selectedSubSupplierId, subSuppliersForSelected, purchases, fromDate, toDate]);
  const receiptVouchersData = useMemo2(() => {
    return registerVouchers.filter((v) => {
      if (v.type !== "receipt") return false;
      if (receiptTreasuryFilter !== "all" && v.accountCode !== receiptTreasuryFilter && v.treasuryAccountCode !== receiptTreasuryFilter) return false;
      if (fromDate && v.date < fromDate) return false;
      if (toDate && v.date > toDate) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return v.voucherNumber.toLowerCase().includes(q) || displayVoucherNumber(v, rawVouchers).toLowerCase().includes(q) || v.partyName && v.partyName.toLowerCase().includes(q) || v.description && v.description.toLowerCase().includes(q);
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [registerVouchers, receiptTreasuryFilter, fromDate, toDate, searchQuery]);
  const paymentVouchersData = useMemo2(() => {
    return registerVouchers.filter((v) => {
      if (v.type !== "payment") return false;
      if (paymentTreasuryFilter !== "all" && v.accountCode !== paymentTreasuryFilter && v.treasuryAccountCode !== paymentTreasuryFilter) return false;
      if (fromDate && v.date < fromDate) return false;
      if (toDate && v.date > toDate) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return v.voucherNumber.toLowerCase().includes(q) || displayVoucherNumber(v, rawVouchers).toLowerCase().includes(q) || v.partyName && v.partyName.toLowerCase().includes(q) || v.description && v.description.toLowerCase().includes(q);
      }
      return true;
    }).sort((a, b) => b.date.localeCompare(a.date));
  }, [registerVouchers, paymentTreasuryFilter, fromDate, toDate, searchQuery]);
  const employeeStatementData = useMemo2(() => {
    const emp = employees.find((e) => e.id === selectedEmpId);
    if (!emp) return { employee: null, statement: null, rows: [], totalDue: 0, totalPaid: 0, netBalance: 0 };
    const statement = generateEmployeeStatement({
      employee: emp,
      fromDate: fromDate || void 0,
      toDate: toDate || void 0,
      vouchers,
      advances: employeeAdvances,
      deductions: employeeDeductions,
      incentives: employeeIncentives,
      invoices,
      purchases,
      purchaseReturns,
      payrollSheets,
      journalEntries,
      debtClearings
    });
    const mappedRows = statement.rows.map((r) => ({
      date: r.date,
      type: r.typeLabel,
      refNumber: r.referenceNumber,
      description: r.description,
      dueAmount: r.entitlement,
      paidAmount: r.advance + r.deduction + r.disbursement,
      runningBalance: r.runningBalance,
      notes: r.notes
    }));
    return {
      employee: emp,
      statement,
      rows: mappedRows,
      totalDue: statement.totalDue,
      totalPaid: statement.totalPaid,
      netBalance: statement.closingBalance
    };
  }, [
    employees,
    selectedEmpId,
    fromDate,
    toDate,
    vouchers,
    employeeAdvances,
    employeeDeductions,
    employeeIncentives,
    invoices,
    purchases,
    purchaseReturns,
    payrollSheets,
    journalEntries,
    debtClearings
  ]);
  const payrollSheetsData = useMemo2(() => {
    return businessPayrolls(payrollSheets || []).filter((sheet) => {
      const sheetDate = sheet.createdAt || sheet.disbursedAt || sheet.periodMonth || "";
      if (fromDate && sheetDate < fromDate) return false;
      if (toDate && sheetDate > toDate) return false;
      return true;
    }).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }, [payrollSheets, fromDate, toDate]);
  const treasuriesMovementData = useMemo2(() => {
    const targetTreasuries = selectedTreasuryCode === "all" ? treasuries : treasuries.filter((t) => t.accountCode === selectedTreasuryCode);
    const rows = [];
    const seenTxKeys = /* @__PURE__ */ new Set();
    const seenInvoiceNumbers = /* @__PURE__ */ new Set();
    const getCleanDate = (d) => {
      if (!d) return "";
      return d.split("T")[0];
    };
    for (const t of treasuries) for (const tx of t.transactions || []) {
      const num = tx.voucherNumber || tx.referenceId || tx.id;
      seenTxKeys.add(t.accountCode + "_" + num);
      if (tx.referenceId) seenTxKeys.add(t.accountCode + "_" + tx.referenceId);
      if (["pos_sale", "sale", "invoice", "invoice_delete"].includes(String(tx.referenceType))) {
        if (tx.referenceId) seenInvoiceNumbers.add(tx.referenceId);
        if (tx.voucherNumber) seenInvoiceNumbers.add(tx.voucherNumber);
      }
    }
    targetTreasuries.forEach((t) => {
      projectBusinessTreasury(t, rawVouchers, expenses, payrollSheets).forEach((tx) => {
        const cleanDate = getCleanDate(tx.date);
        const actualCurr = tx.currency || tx.actualCurrency || "ILS";
        const rate = Number(tx.exchangeRate) || 1;
        const actualAmt = Math.abs(Number(tx.actualAmount !== void 0 ? tx.actualAmount : tx.amount) || 0);
        const baseAmt = Math.abs(Number(tx.baseAmount !== void 0 ? tx.baseAmount : actualAmt * rate) || 0);
        const isIncome = tx.type === "deposit" || tx.type === "transfer_in";
        let opLabel = "\u062D\u0631\u0643\u0629 \u0645\u0627\u0644\u064A\u0629";
        if (tx.referenceType === "purchase_delete") {
          opLabel = "\u0625\u0644\u063A\u0627\u0621 \u0633\u062F\u0627\u062F \u0645\u0634\u062A\u0631\u064A\u0627\u062A";
        } else if (tx.referenceType === "invoice_delete") {
          opLabel = "\u0625\u0644\u063A\u0627\u0621 \u062A\u062D\u0635\u064A\u0644 \u0641\u0627\u062A\u0648\u0631\u0629";
        } else if (["pos_sale", "sale", "invoice"].includes(String(tx.referenceType))) {
          opLabel = "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A";
        } else if (tx.referenceType === "purchase") {
          opLabel = "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A";
        } else if (tx.type === "transfer_in") {
          opLabel = "\u062A\u062D\u0648\u064A\u0644 \u0648\u0627\u0631\u062F";
        } else if (tx.type === "transfer_out") {
          opLabel = "\u062A\u062D\u0648\u064A\u0644 \u0635\u0627\u062F\u0631";
        } else if (tx.referenceType === "receipt" || isIncome && (tx.voucherNumber?.startsWith("RCT-") || tx.voucherNumber?.startsWith("RC-"))) {
          opLabel = "\u0633\u0646\u062F \u0642\u0628\u0636";
        } else if (tx.referenceType === "payment" || !isIncome && (tx.voucherNumber?.startsWith("PV-") || tx.voucherNumber?.startsWith("PAY-"))) {
          opLabel = "\u0633\u0646\u062F \u0635\u0631\u0641";
        } else if (tx.referenceType === "expense") {
          opLabel = "\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0646\u0642\u062F\u064A\u0629";
        } else if (tx.referenceType === "payroll") {
          opLabel = "\u0635\u0631\u0641 \u0631\u0648\u0627\u062A\u0628";
        } else if (tx.referenceType === "advance") {
          opLabel = "\u0633\u0644\u0641\u0629 \u0645\u0648\u0638\u0641";
        } else {
          opLabel = isIncome ? "\u0625\u064A\u062F\u0627\u0639 \u0646\u0642\u062F\u064A" : "\u0633\u062D\u0628 \u0646\u0642\u062F\u064A";
        }
        const linkedDoc = ["pos_sale", "sale", "invoice"].includes(String(tx.referenceType)) ? invoices.find((i) => i.id === tx.referenceId)?.invoiceNumber : tx.referenceType === "purchase" ? purchases.find((p) => p.id === tx.referenceId)?.invoiceNumber : void 0;
        const sourceVoucher = rawVouchers.find((v) => v.id === tx.referenceId);
        const initialExpense = sourceVoucher?.expensePaymentOrigin === "initial" ? expenses.find((e) => e.id === sourceVoucher.relatedDocId) : void 0;
        if (initialExpense) opLabel = "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0635\u0631\u0648\u0641";
        const docNum = initialExpense?.invoiceNumber || linkedDoc || (sourceVoucher ? displayVoucherNumber(sourceVoucher, rawVouchers) : tx.voucherNumber) || tx.referenceId || tx.id.slice(0, 10);
        const party = tx.partyName || (tx.targetTreasuryName ? `\u0625\u0644\u0649/\u0645\u0646: ${tx.targetTreasuryName}` : "-");
        const isInvTx = docNum && docNum.startsWith("INV-") || tx.referenceType === "pos_sale" || tx.referenceType === "invoice";
        if (isInvTx) {
          if (docNum) seenInvoiceNumbers.add(docNum);
          if (tx.referenceId) seenInvoiceNumbers.add(tx.referenceId);
          if (tx.voucherNumber) seenInvoiceNumbers.add(tx.voucherNumber);
        }
        const uniqueKey = `${t.accountCode}_${docNum}_${cleanDate}_${baseAmt}`;
        seenTxKeys.add(uniqueKey);
        if (docNum && docNum !== "-") seenTxKeys.add(`${t.accountCode}_${docNum}`);
        rows.push({
          date: cleanDate,
          treasuryName: t.name,
          type: opLabel,
          docNumber: docNum,
          partyName: party,
          actualCurrency: actualCurr,
          actualAmount: actualAmt,
          exchangeRate: rate,
          inflow: isIncome ? baseAmt : 0,
          outflow: !isIncome ? baseAmt : 0,
          notes: tx.description || "-",
          timestamp: new Date(tx.date).getTime() || 0
        });
      });
    });
    invoices.forEach((inv) => {
      if ((inv.paidAmount || 0) <= 0 || Number(inv.basePaidAmount ?? inv.paidAmount) - Number(inv.receiptVoucherTotalBase || 0) <= 0) return;
      const docNum = inv.invoiceNumber;
      if (seenInvoiceNumbers.has(docNum) || inv.id && seenInvoiceNumbers.has(inv.id)) {
        return;
      }
      let invTreasuryCode = inv.treasuryAccountCode || (inv.paymentMethod === "cash" ? inv.cashTreasuryCode || "CASH-1101" : inv.bankTreasuryCode || "");
      if (invTreasuryCode === "1102" && !treasuries.some((tr) => tr.accountCode === "1102" || tr.id === "1102")) {
        invTreasuryCode = "1105";
      }
      const isMatch = selectedTreasuryCode === "all" || selectedTreasuryCode === invTreasuryCode;
      if (!isMatch) return;
      if (seenTxKeys.has(`${invTreasuryCode}_${docNum}`)) return;
      seenTxKeys.add(`${invTreasuryCode}_${docNum}`);
      seenInvoiceNumbers.add(docNum);
      const tObj = treasuries.find((t) => t.accountCode === invTreasuryCode || t.id === invTreasuryCode);
      const cleanDate = getCleanDate(inv.date || inv.createdAt);
      const curr2 = inv.currency || "ILS";
      const rate = Number(inv.exchangeRate) || 1;
      const baseAmt = Math.max(0, Number(inv.basePaidAmount ?? Number(inv.paidAmount || 0) * rate) - Number(inv.receiptVoucherTotalBase || 0));
      const actualAmt = baseAmt / rate;
      rows.push({
        date: cleanDate,
        treasuryName: tObj?.name || "\u0627\u0644\u0635\u0646\u062F\u0648\u0642",
        type: "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A",
        docNumber: docNum,
        partyName: formatInvoiceCustomerDisplay(inv, parties),
        actualCurrency: curr2,
        actualAmount: actualAmt,
        exchangeRate: rate,
        inflow: baseAmt,
        outflow: 0,
        notes: inv.notes || inv.paymentNotes || `\u062A\u062D\u0635\u064A\u0644 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A \u0631\u0642\u0645 ${inv.invoiceNumber}`,
        timestamp: new Date(inv.date || inv.createdAt || "").getTime() || 0
      });
    });
    vouchers.forEach((v) => {
      const vTreasuryCode = v.treasuryAccountCode || v.accountCode;
      const isMatch = selectedTreasuryCode === "all" || selectedTreasuryCode === vTreasuryCode;
      if (!isMatch) return;
      const origin = invoiceVoucherOrigin(v);
      if (v.expensePaymentOrigin === "initial" && seenTxKeys.has(vTreasuryCode + "_" + v.id)) return;
      if (origin === "revision") return;
      if (origin === "sale" && (seenInvoiceNumbers.has(v.relatedDocId || "") || seenTxKeys.has(vTreasuryCode + "_" + (v.relatedDocId || "")))) return;
      if (origin === "purchase" && seenTxKeys.has(vTreasuryCode + "_" + (v.relatedDocId || ""))) return;
      const docNum = v.expensePaymentOrigin === "initial" ? expenses.find((e) => e.id === v.relatedDocId)?.invoiceNumber || v.voucherNumber : origin === "sale" ? invoices.find((i) => i.id === v.relatedDocId)?.invoiceNumber || v.voucherNumber : origin === "purchase" ? purchases.find((p) => p.id === v.relatedDocId)?.invoiceNumber || v.voucherNumber : v.voucherNumber;
      if (seenTxKeys.has(`${vTreasuryCode}_${docNum}`) || seenTxKeys.has(vTreasuryCode + "_" + v.id)) return;
      const tObj = treasuries.find((t) => t.accountCode === vTreasuryCode);
      const cleanDate = getCleanDate(v.date);
      const curr2 = v.currency || "ILS";
      const rate = Number(v.exchangeRate) || 1;
      const actualAmt = Number(v.amount) || 0;
      const baseAmt = Number(v.baseAmount) || actualAmt * rate;
      const isReceipt = v.type === "receipt";
      rows.push({
        date: cleanDate,
        treasuryName: tObj?.name || "\u0627\u0644\u062E\u0632\u064A\u0646\u0629",
        type: v.expensePaymentOrigin === "initial" ? "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0635\u0631\u0648\u0641" : origin === "sale" ? "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A" : origin === "purchase" ? "\u062F\u0641\u0639\u0629 \u0636\u0645\u0646 \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : isReceipt ? "\u0633\u0646\u062F \u0642\u0628\u0636" : "\u0633\u0646\u062F \u0635\u0631\u0641",
        docNumber: docNum,
        partyName: v.partyName || "-",
        actualCurrency: curr2,
        actualAmount: actualAmt,
        exchangeRate: rate,
        inflow: isReceipt ? baseAmt : 0,
        outflow: !isReceipt ? baseAmt : 0,
        notes: v.description || "-",
        timestamp: new Date(v.date).getTime() || 0
      });
    });
    const filtered = rows.filter((r) => {
      if (fromDate && r.date < fromDate) return false;
      if (toDate && r.date > toDate) return false;
      return true;
    }).sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return (b.timestamp || 0) - (a.timestamp || 0);
    });
    const totalInflow = filtered.reduce((s, r) => s + r.inflow, 0);
    const totalOutflow = filtered.reduce((s, r) => s + r.outflow, 0);
    const targetHoldings = {};
    targetTreasuries.forEach((t) => {
      if (t.currencyBalances && Object.keys(t.currencyBalances).length > 0) {
        Object.entries(t.currencyBalances).forEach(([c, amt]) => {
          targetHoldings[c] = (targetHoldings[c] || 0) + (Number(amt) || 0);
        });
      } else {
        targetHoldings["ILS"] = (targetHoldings["ILS"] || 0) + (t.balance || 0);
      }
    });
    const currencyMovements = {};
    filtered.forEach((r) => {
      if (!currencyMovements[r.actualCurrency]) {
        currencyMovements[r.actualCurrency] = { in: 0, out: 0 };
      }
      if (r.inflow > 0) {
        currencyMovements[r.actualCurrency].in += r.actualAmount;
      }
      if (r.outflow > 0) {
        currencyMovements[r.actualCurrency].out += r.actualAmount;
      }
    });
    return {
      targetTreasuries,
      rows: filtered,
      totalInflow,
      totalOutflow,
      netMovement: totalInflow - totalOutflow,
      targetHoldings,
      currencyMovements
    };
  }, [treasuries, selectedTreasuryCode, vouchers, rawVouchers, expenses, payrollSheets, invoices, purchases, fromDate, toDate]);
  const financialTotals = financialStatementTotals(accounts);
  const { grossProfit, netProfit, totalAssets, totalLiabilities, totalEquity } = financialTotals;
  const totalRevenues = financialTotals.salesRevenue;
  const totalCogs = financialTotals.cogsTotal;
  const totalExpenses = financialTotals.operatingTotal;
  const fxGains = financialTotals.fxGainTotal, fxLosses = financialTotals.fxLossTotal;
  const totalCurrentAssets = financialTotals.currentAssets, totalFixedAssets = financialTotals.fixedAssets;
  const renderFinancialRows = (rows) => rows.map((a) => /* @__PURE__ */ jsxs13("div", { className: "flex justify-between gap-2", children: [
    /* @__PURE__ */ jsxs13("span", { children: [
      a.name,
      " (",
      a.code,
      ")"
    ] }),
    /* @__PURE__ */ jsx16("span", { className: "font-mono font-semibold", children: a.balance.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })
  ] }, a.code));
  const confirmedSalesForTax = invoices.filter(isConfirmedSalesInvoice);
  const totalSalesTaxable = confirmedSalesForTax.reduce((acc, inv) => acc + (inv.subtotal - inv.discountTotal), 0);
  const totalOutputVat = confirmedSalesForTax.reduce((acc, inv) => acc + inv.taxAmount, 0);
  const totalPurchasesTaxable = purchases.reduce((acc, p) => acc + p.subtotal, 0);
  const totalInputVat = purchases.reduce((acc, p) => acc + p.taxAmount, 0);
  const netVatPayable = totalOutputVat - totalInputVat;
  const reportsCategories = [
    { group: "\u0627\u0644\u0643\u0634\u0648\u0641\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644\u064A\u0629 \u0627\u0644\u0645\u0634\u062A\u0631\u0643\u0629 \u0645\u0639 \u062A\u0644\u062C\u0631\u0627\u0645", items: [
      { id: "purchases_report", name: "\u0643\u0634\u0641 \u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A", icon: Truck2 },
      { id: "inventory_report", name: "\u0643\u0634\u0641 \u0646\u0648\u0627\u0642\u0635 \u0627\u0644\u0645\u062E\u0632\u0648\u0646", icon: Boxes },
      { id: "expenses_report", name: "\u0643\u0634\u0641 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A", icon: Wallet }
    ] },
    {
      group: "\u062A\u0642\u0627\u0631\u064A\u0631 \u0627\u0644\u0639\u0645\u0644\u0627\u0621 \u0648\u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A",
      items: [
        { id: "customer_statement", name: "1. \u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u062A\u0641\u0635\u064A\u0644\u064A \u0639\u0645\u064A\u0644", icon: Users },
        { id: "customer_items", name: "2. \u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0644\u0644\u0639\u0645\u064A\u0644", icon: Boxes }
      ]
    },
    {
      group: "\u062A\u0642\u0627\u0631\u064A\u0631 \u0627\u0644\u0645\u0648\u0631\u062F\u064A\u0646 \u0648\u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A",
      items: [
        { id: "supplier_statement", name: "3. \u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u062A\u0641\u0635\u064A\u0644\u064A \u0645\u0648\u0631\u062F", icon: Truck2 },
        { id: "supplier_items", name: "4. \u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0644\u0644\u0645\u0648\u0631\u062F", icon: Boxes }
      ]
    },
    {
      group: "\u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0642\u0628\u0636 \u0648\u0627\u0644\u0635\u0631\u0641",
      items: [
        { id: "receipt_vouchers", name: "5. \u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0642\u0628\u0636", icon: Receipt },
        { id: "payment_vouchers", name: "6. \u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0635\u0631\u0641", icon: Wallet }
      ]
    },
    {
      group: "\u0627\u0644\u0645\u0648\u0638\u0641\u0648\u0646 \u0648\u0627\u0644\u062E\u0632\u0627\u0626\u0646",
      items: [
        { id: "employee_statement", name: "7. \u0643\u0634\u0641 \u062D\u0633\u0627\u0628 \u062A\u0641\u0635\u064A\u0644\u064A \u0645\u0648\u0638\u0641", icon: UserCheck2 },
        { id: "payroll_sheets", name: "8. \u0643\u0634\u0641 \u0631\u0648\u0627\u062A\u0628 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646", icon: FileSpreadsheet },
        { id: "treasuries_movement", name: "9. \u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0644\u0635\u0646\u0627\u062F\u064A\u0642", icon: Landmark }
      ]
    },
    {
      group: "\u0627\u0644\u0642\u0648\u0627\u0626\u0645 \u0627\u0644\u062E\u062A\u0627\u0645\u064A\u0629 \u0648\u0627\u0644\u0636\u0631\u064A\u0628\u064A\u0629",
      items: [
        { id: "income", name: "\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062F\u062E\u0644 \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D", icon: TrendingUp },
        { id: "balance_sheet", name: "\u0627\u0644\u0645\u064A\u0632\u0627\u0646\u064A\u0629 \u0627\u0644\u0639\u0645\u0648\u0645\u064A\u0629", icon: BarChart3 },
        { id: "vat", name: "\u0627\u0644\u0625\u0642\u0631\u0627\u0631 \u0627\u0644\u0636\u0631\u064A\u0628\u064A \u0627\u0644\u0645\u0639\u062A\u0645\u062F", icon: Percent }
      ]
    }
  ];
  const useHtmlPagePreview = fallbackPdfPreviewKey !== reportPreviewKey;
  const PreviewRenderer = useHtmlPagePreview ? ReportsPreviewFirstStatement : ReportsExactPdfPreview;
  return /* @__PURE__ */ jsxs13("div", { ref: reportsConsoleRef, className: "reports-dashboard flex flex-col gap-0 min-h-0 print:block", dir: "rtl", children: [
    /* @__PURE__ */ jsxs13("div", { className: "reports-dashboard-grid grid grid-cols-1 lg:grid-cols-[minmax(390px,32%)_minmax(0,1fr)] gap-3 items-stretch flex-1 min-h-0 print:block print:space-y-0", children: [
      /* @__PURE__ */ jsxs13("aside", { ref: sidebarRef, className: "reports-sidebar self-start print:hidden bg-white rounded-xl border border-slate-200 shadow-xs p-2.5 flex flex-col gap-2 min-h-0 overflow-visible", "aria-label": "\u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u0648\u0625\u0639\u062F\u0627\u062F\u0627\u062A\u0647", children: [
        /* @__PURE__ */ jsxs13("header", { className: "reports-dashboard-header flex items-center justify-start gap-1.5 px-1 py-1 border-b border-slate-100 min-w-0 print:hidden", children: [
          /* @__PURE__ */ jsxs13("div", { className: "reports-header-title flex items-center gap-1 min-w-0", title: "\u0645\u0631\u0643\u0632 \u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629 \u0648\u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A\u0629", children: [
            /* @__PURE__ */ jsx16("div", { className: "w-5 h-5 rounded bg-blue-50 text-blue-600 flex items-center justify-center shrink-0", children: /* @__PURE__ */ jsx16(BarChart3, { className: "w-3.5 h-3.5" }) }),
            /* @__PURE__ */ jsx16("h1", { className: "font-bold text-slate-900 text-xs truncate whitespace-nowrap", children: "\u0645\u0631\u0643\u0632 \u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629 \u0648\u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A\u0629" })
          ] }),
          /* @__PURE__ */ jsx16("div", { id: "reports-pager-toolbar", className: "reports-pager-toolbar min-w-0 print:hidden", "aria-label": "\u0627\u0644\u062A\u062D\u0643\u0645 \u0628\u0635\u0641\u062D\u0627\u062A \u0627\u0644\u062A\u0642\u0631\u064A\u0631" })
        ] }),
        /* @__PURE__ */ jsxs13("div", { ref: sidebarContentRef, className: "reports-sidebar-content", children: [
          /* @__PURE__ */ jsxs13("div", { className: "reports-action-row grid grid-cols-2 gap-2", children: [
            /* @__PURE__ */ jsxs13(
              "button",
              {
                type: "button",
                onClick: () => {
                  void handleDownloadDetailedStatementPdf();
                },
                disabled: serverPdfDownloading || !exactPdfReady,
                className: "w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-wait text-white text-xs font-bold px-3.5 py-2.5 rounded-lg shadow-xs transition-colors cursor-pointer",
                title: "\u062D\u0641\u0638 PDF \u0628\u0646\u0641\u0633 \u062A\u0646\u0633\u064A\u0642 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0648\u0627\u0644\u0635\u0648\u0631 \u0648\u0627\u0644\u062A\u0641\u0627\u0635\u064A\u0644",
                children: [
                  /* @__PURE__ */ jsx16(Download, { className: "w-4 h-4" }),
                  /* @__PURE__ */ jsx16("span", { children: serverPdfDownloading ? "\u062C\u0627\u0631\u064A \u0625\u0646\u0634\u0627\u0621 PDF..." : "\u062D\u0641\u0638 PDF \u0645\u0628\u0627\u0634\u0631" })
                ]
              }
            ),
            /* @__PURE__ */ jsxs13(
              "button",
              {
                onClick: handlePrint,
                disabled: !exactPdfReady || serverPdfDownloading,
                title: "\u0641\u062A\u062D \u0645\u0644\u0641 PDF \u0627\u0644\u0645\u0637\u0627\u0628\u0642 \u0644\u0644\u0645\u0639\u0627\u064A\u0646\u0629 \u0644\u0644\u0637\u0628\u0627\u0639\u0629",
                className: "w-full flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3.5 py-2.5 rounded-lg shadow-xs transition-colors cursor-pointer",
                children: [
                  /* @__PURE__ */ jsx16(Printer, { className: "w-4 h-4" }),
                  /* @__PURE__ */ jsx16("span", { children: "\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u062A\u0642\u0631\u064A\u0631" })
                ]
              }
            )
          ] }),
          fallbackPdfPreviewKey === reportPreviewKey && /* @__PURE__ */ jsx16("p", { role: "status", className: "text-[10px] text-amber-800 bg-amber-50 px-2 py-1 rounded", children: "\u064A\u062D\u062A\u0648\u064A \u0627\u0644\u0645\u0633\u062A\u0646\u062F \u0639\u0644\u0649 \u0643\u062A\u0644\u0629 \u0644\u0627 \u064A\u0645\u0643\u0646 \u062A\u0642\u0633\u064A\u0645\u0647\u0627 \u0639\u0644\u0649 A4\u061B \u0627\u0633\u062A\u064F\u062E\u062F\u0645\u062A \u0627\u0644\u0645\u0639\u0627\u064A\u0646\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629 \u062D\u062A\u0649 \u0644\u0627 \u064A\u064F\u0642\u0635 \u0627\u0644\u0645\u062D\u062A\u0648\u0649 \u0639\u0646\u062F \u0627\u0644\u0637\u0628\u0627\u0639\u0629." }),
          /* @__PURE__ */ jsx16("section", { className: "reports-selector border-t border-slate-200 pt-2 space-y-1", "aria-label": "\u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u062A\u0642\u0631\u064A\u0631", children: /* @__PURE__ */ jsx16("div", { className: "reports-report-selector-list flex flex-col gap-2", "aria-label": "\u0645\u062C\u0645\u0648\u0639\u0627\u062A \u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631", children: [...reportsCategories.slice(1, 5), reportsCategories[0], ...reportsCategories.slice(5)].map((category) => /* @__PURE__ */ jsxs13(
            "section",
            {
              className: "reports-report-group rounded-lg border border-slate-200 bg-slate-50/60 p-1.5",
              "aria-label": category.group,
              children: [
                /* @__PURE__ */ jsx16("h2", { className: "px-2 py-1 text-[11px] font-black text-slate-700", children: category.group }),
                /* @__PURE__ */ jsx16("div", { className: "flex flex-col gap-0.5", children: category.items.map((item) => {
                  const Icon = item.icon;
                  const isSelected = activeReport === item.id;
                  return /* @__PURE__ */ jsxs13(
                    "button",
                    {
                      type: "button",
                      onClick: () => setActiveReport(item.id),
                      "aria-pressed": isSelected,
                      className: [
                        "w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-right font-semibold transition-all cursor-pointer",
                        isSelected ? "bg-blue-600 text-white shadow-xs font-bold" : "bg-white hover:bg-slate-100 text-slate-700 border border-slate-200"
                      ].join(" "),
                      children: [
                        /* @__PURE__ */ jsx16(Icon, { className: "w-4 h-4 shrink-0" }),
                        /* @__PURE__ */ jsx16("span", { className: "min-w-0", children: item.name })
                      ]
                    },
                    item.id
                  );
                }) })
              ]
            },
            category.group
          )) }) }),
          /* @__PURE__ */ jsxs13("section", { className: "reports-filters border-t border-slate-200 pt-2 space-y-1 text-xs", children: [
            /* @__PURE__ */ jsxs13("div", { className: "reports-filter-fields flex flex-col items-stretch gap-1.5 w-full min-w-0", children: [
              (activeReport === "customer_statement" || activeReport === "customer_items") && /* @__PURE__ */ jsxs13("div", { className: "reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs", children: [
                  /* @__PURE__ */ jsx16("div", { className: "p-1 rounded bg-blue-100 text-blue-700", children: /* @__PURE__ */ jsx16(Users, { className: "w-3.5 h-3.5" }) }),
                  /* @__PURE__ */ jsx16("span", { children: "\u0627\u0644\u0632\u0628\u0648\u0646 / \u0627\u0644\u0639\u0645\u064A\u0644:" })
                ] }),
                /* @__PURE__ */ jsx16("div", { className: "w-full min-w-0", children: /* @__PURE__ */ jsx16(
                  AutocompleteCombobox,
                  {
                    items: customerComboboxOptions,
                    selectedId: selectedSubCustomerId !== "all" ? selectedSubCustomerId : selectedCustomerId,
                    value: parties.find((p) => p.id === (selectedSubCustomerId !== "all" ? selectedSubCustomerId : selectedCustomerId))?.name || "",
                    onSelect: (opt) => {
                      if (opt.raw) {
                        if (opt.raw.parentPartyId) {
                          setSelectedCustomerId(opt.raw.parentPartyId);
                          setSelectedSubCustomerId(opt.raw.id);
                        } else {
                          setSelectedCustomerId(opt.raw.id);
                          setSelectedSubCustomerId("all");
                        }
                      }
                    },
                    entityType: "customer",
                    placeholder: "\u0627\u0628\u062D\u062B \u0648\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0632\u0628\u0648\u0646 \u0644\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
                    className: "w-full text-xs",
                    inputClassName: "py-1 px-2.5 text-xs font-bold bg-slate-50 border-slate-200"
                  }
                ) }),
                subCustomersForSelected.length > 0 && /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-1.5", children: [
                  /* @__PURE__ */ jsx16("span", { className: "font-bold text-slate-500", children: "\u0627\u0644\u0632\u0628\u0648\u0646 \u0627\u0644\u0641\u0631\u0639\u064A:" }),
                  /* @__PURE__ */ jsxs13(
                    "select",
                    {
                      value: selectedSubCustomerId,
                      onChange: (e) => setSelectedSubCustomerId(e.target.value),
                      className: "w-full bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-2 text-xs text-blue-900 font-semibold",
                      children: [
                        /* @__PURE__ */ jsx16("option", { value: "all", children: "\u0643\u0644 \u0627\u0644\u0632\u0628\u0627\u0626\u0646 \u0627\u0644\u0641\u0631\u0639\u064A\u064A\u0646 \u0648\u0627\u0644\u062A\u0627\u0628\u0639\u0650\u064A\u0646" }),
                        subCustomersForSelected.map((sub) => /* @__PURE__ */ jsx16("option", { value: sub.id, children: sub.name }, sub.id))
                      ]
                    }
                  )
                ] })
              ] }),
              (activeReport === "supplier_statement" || activeReport === "supplier_items") && /* @__PURE__ */ jsxs13("div", { className: "reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs", children: [
                  /* @__PURE__ */ jsx16("div", { className: "p-1 rounded bg-amber-100 text-amber-700", children: /* @__PURE__ */ jsx16(Truck2, { className: "w-3.5 h-3.5" }) }),
                  /* @__PURE__ */ jsx16("span", { children: "\u0627\u0644\u0645\u0648\u0631\u062F:" })
                ] }),
                /* @__PURE__ */ jsx16("div", { className: "w-full min-w-0", children: /* @__PURE__ */ jsx16(
                  AutocompleteCombobox,
                  {
                    items: supplierComboboxOptions,
                    selectedId: selectedSubSupplierId !== "all" ? selectedSubSupplierId : selectedSupplierId,
                    value: parties.find((p) => p.id === (selectedSubSupplierId !== "all" ? selectedSubSupplierId : selectedSupplierId))?.name || "",
                    onSelect: (opt) => {
                      if (opt.raw) {
                        if (opt.raw.parentPartyId) {
                          setSelectedSupplierId(opt.raw.parentPartyId);
                          setSelectedSubSupplierId(opt.raw.id);
                        } else {
                          setSelectedSupplierId(opt.raw.id);
                          setSelectedSubSupplierId("all");
                        }
                      }
                    },
                    entityType: "supplier",
                    placeholder: "\u0627\u0628\u062D\u062B \u0648\u0627\u0643\u062A\u0628 \u0627\u0633\u0645 \u0627\u0644\u0645\u0648\u0631\u062F \u0644\u0644\u0645\u0637\u0627\u0628\u0642\u0629...",
                    className: "w-full text-xs",
                    inputClassName: "py-1 px-2.5 text-xs font-bold bg-slate-50 border-slate-200"
                  }
                ) }),
                subSuppliersForSelected.length > 0 && /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-1.5", children: [
                  /* @__PURE__ */ jsx16("span", { className: "font-bold text-slate-500", children: "\u0627\u0644\u0641\u0631\u0639\u064A:" }),
                  /* @__PURE__ */ jsxs13(
                    "select",
                    {
                      value: selectedSubSupplierId,
                      onChange: (e) => setSelectedSubSupplierId(e.target.value),
                      className: "w-full bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-xs text-amber-900 font-semibold",
                      children: [
                        /* @__PURE__ */ jsx16("option", { value: "all", children: "\u0643\u0644 \u0627\u0644\u0641\u0631\u0648\u0639 \u0627\u0644\u062A\u0627\u0628\u0639\u0629" }),
                        subSuppliersForSelected.map((sub) => /* @__PURE__ */ jsx16("option", { value: sub.id, children: sub.name }, sub.id))
                      ]
                    }
                  )
                ] })
              ] }),
              activeReport === "employee_statement" && /* @__PURE__ */ jsxs13("div", { className: "reports-entity-picker flex flex-col items-stretch gap-1 min-w-0 w-full", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-1.5 font-bold text-slate-700 whitespace-nowrap text-xs", children: [
                  /* @__PURE__ */ jsx16(UserCheck2, { className: "w-4 h-4 text-purple-600" }),
                  /* @__PURE__ */ jsx16("span", { children: "\u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0645\u0648\u0638\u0641:" })
                ] }),
                /* @__PURE__ */ jsx16("div", { className: "w-full min-w-0", children: /* @__PURE__ */ jsx16(
                  AutocompleteCombobox,
                  {
                    items: employeeComboboxOptions,
                    selectedId: selectedEmpId,
                    value: employees.find((employee) => employee.id === selectedEmpId)?.name || "",
                    onSelect: (employee) => setSelectedEmpId(employee.id),
                    entityType: "employee",
                    placeholder: "\u0627\u0628\u062D\u062B \u0628\u0627\u0644\u0627\u0633\u0645 \u0623\u0648 \u0631\u0642\u0645 \u0627\u0644\u0645\u0648\u0638\u0641..."
                  }
                ) })
              ] }),
              (activeReport === "treasuries_movement" || activeReport === "receipt_vouchers" || activeReport === "payment_vouchers") && /* @__PURE__ */ jsxs13("div", { className: "reports-treasury-picker flex flex-col items-stretch gap-1 w-full", children: [
                /* @__PURE__ */ jsx16("span", { className: "font-bold text-slate-700", children: "\u0627\u0644\u062E\u0632\u064A\u0646\u0629 / \u0627\u0644\u062D\u0633\u0627\u0628:" }),
                /* @__PURE__ */ jsxs13(
                  "select",
                  {
                    value: activeReport === "treasuries_movement" ? selectedTreasuryCode : activeReport === "receipt_vouchers" ? receiptTreasuryFilter : paymentTreasuryFilter,
                    onChange: (e) => {
                      const val = e.target.value;
                      if (activeReport === "treasuries_movement") setSelectedTreasuryCode(val);
                      else if (activeReport === "receipt_vouchers") setReceiptTreasuryFilter(val);
                      else setPaymentTreasuryFilter(val);
                    },
                    className: "w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs text-slate-800",
                    children: [
                      /* @__PURE__ */ jsx16("option", { value: "all", children: "\u0643\u0644 \u0627\u0644\u062E\u0632\u0627\u0626\u0646 \u0648\u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0628\u0646\u0643\u064A\u0629" }),
                      treasuries.map((t) => /* @__PURE__ */ jsx16("option", { value: t.accountCode, children: t.name }, t.id))
                    ]
                  }
                )
              ] })
            ] }),
            activeReport === "expenses_report" && /* @__PURE__ */ jsxs13("div", { className: "flex flex-col gap-1 text-xs", children: [
              /* @__PURE__ */ jsxs13("label", { children: [
                "\u0646\u0648\u0639 \u0627\u0644\u0645\u0635\u0631\u0648\u0641",
                /* @__PURE__ */ jsxs13("select", { className: "block w-full border rounded px-2 py-1", value: expenseCategory, onChange: (e) => setExpenseCategory(e.target.value), children: [
                  /* @__PURE__ */ jsx16("option", { value: "all", children: "\u0643\u0644 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A" }),
                  Object.entries(expenseCategories).map(([k, v]) => /* @__PURE__ */ jsx16("option", { value: k, children: v.label }, k))
                ] })
              ] }),
              /* @__PURE__ */ jsx16("input", { className: "border rounded px-2 py-1", value: expenseQuery, onChange: (e) => setExpenseQuery(e.target.value), placeholder: "\u0628\u062D\u062B \u0628\u0627\u0644\u0631\u0642\u0645 \u0623\u0648 \u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F \u0623\u0648 \u0627\u0644\u0628\u0646\u062F" }),
              /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                /* @__PURE__ */ jsxs13("span", { children: [
                  "\u0639\u062F\u062F \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A: ",
                  filteredExpenseRows.length
                ] }),
                /* @__PURE__ */ jsx16("button", { type: "button", onClick: () => {
                  setExpenseCategory("all");
                  setExpenseQuery("");
                  setFromDate("");
                  setToDate("");
                }, children: "\u0625\u0644\u063A\u0627\u0621 \u0627\u0644\u062A\u0635\u0641\u064A\u0629" })
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "reports-date-range grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 border-t border-slate-200 pt-2 text-slate-600", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-xs font-bold text-slate-600", children: "\u0645\u0646 \u062A\u0627\u0631\u064A\u062E:" }),
              /* @__PURE__ */ jsx16(
                DateInput,
                {
                  value: fromDate,
                  onChange: (e) => setFromDate(e.target.value),
                  className: "w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
                }
              ),
              /* @__PURE__ */ jsx16("span", { className: "text-xs font-bold text-slate-600", children: "\u0625\u0644\u0649 \u062A\u0627\u0631\u064A\u062E:" }),
              /* @__PURE__ */ jsx16(
                DateInput,
                {
                  value: toDate,
                  onChange: (e) => setToDate(e.target.value),
                  className: "w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
                }
              )
            ] }),
            (activeReport === "customer_statement" || activeReport === "supplier_statement" || activeReport === "employee_statement" || fromDate || toDate) && /* @__PURE__ */ jsxs13("div", { className: "reports-movement-toolbar flex items-center justify-between gap-2", children: [
              (activeReport === "customer_statement" || activeReport === "supplier_statement" || activeReport === "employee_statement") && /* @__PURE__ */ jsxs13("span", { className: "reports-movement-count bg-slate-100 border border-slate-200 rounded-md px-2 py-1 font-bold text-slate-700", children: [
                "\u0639\u062F\u062F \u0627\u0644\u062D\u0631\u0643\u0627\u062A: ",
                /* @__PURE__ */ jsx16("strong", { className: "font-mono text-slate-900", children: activeReport === "customer_statement" ? customerStatementData?.rows?.length || 0 : activeReport === "supplier_statement" ? supplierStatementData?.rows?.length || 0 : employeeStatementData?.rows?.length || 0 })
              ] }),
              (fromDate || toDate) && /* @__PURE__ */ jsx16("button", { type: "button", onClick: () => {
                setFromDate("");
                setToDate("");
              }, className: "reports-clear-date bg-rose-50 text-rose-700 border border-rose-200 rounded-md px-3 py-1 font-bold hover:bg-rose-100 cursor-pointer", children: "\u0625\u0644\u063A\u0627\u0621" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "reports-summary-options", children: [
              activeReport === "customer_statement" && /* @__PURE__ */ jsxs13("div", { className: "reports-statement-options grid grid-cols-2 gap-1 w-full", children: [
                /* @__PURE__ */ jsx16("div", { className: "h-6 w-px bg-slate-200 self-center hidden sm:block mx-0.5" }),
                /* @__PURE__ */ jsx16(
                  "button",
                  {
                    type: "button",
                    onClick: () => setShowStatementItemDetails((prev) => !prev),
                    className: `px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-colors flex items-center gap-1.5 border select-none ${showStatementItemDetails ? "bg-blue-600 text-white border-blue-700 shadow-xs" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"}`,
                    children: /* @__PURE__ */ jsx16("span", { children: showStatementItemDetails ? "\u0625\u062E\u0641\u0627\u0621 \u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631" : "\u0625\u0638\u0647\u0627\u0631 \u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0648\u0627\u0644\u0645\u0642\u0627\u0633\u0627\u062A" })
                  }
                ),
                /* @__PURE__ */ jsxs13(
                  "button",
                  {
                    type: "button",
                    "aria-pressed": showStatementImageThumbnails,
                    onClick: () => setShowStatementImageThumbnails((prev) => !prev),
                    className: `px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-all flex items-center gap-1 border select-none ${showStatementImageThumbnails ? "bg-purple-600 text-white border-purple-700 shadow-2xs hover:bg-purple-700" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"}`,
                    title: showStatementImageThumbnails ? "\u0625\u062E\u0641\u0627\u0621 \u0645\u0635\u063A\u0631\u0627\u062A \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0645\u0646 \u0627\u0644\u0643\u0634\u0641" : "\u0625\u0638\u0647\u0627\u0631 \u0645\u0635\u063A\u0631\u0627\u062A \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u062A\u062D\u062A \u062C\u062F\u0648\u0644 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629",
                    children: [
                      /* @__PURE__ */ jsx16(ImageIcon, { className: `w-3 h-3 ${showStatementImageThumbnails ? "text-amber-300" : "text-purple-600"}` }),
                      /* @__PURE__ */ jsx16("span", { children: showStatementImageThumbnails ? "\u0625\u062E\u0641\u0627\u0621 \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641" : "\u0625\u0638\u0647\u0627\u0631 \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641" })
                    ]
                  }
                )
              ] }),
              activeReport === "supplier_statement" && /* @__PURE__ */ jsxs13("div", { className: "reports-statement-options grid grid-cols-2 gap-1 w-full", children: [
                /* @__PURE__ */ jsx16("div", { className: "h-6 w-px bg-slate-200 self-center hidden sm:block mx-0.5" }),
                /* @__PURE__ */ jsx16(
                  "button",
                  {
                    type: "button",
                    onClick: () => setShowStatementItemDetails((prev) => !prev),
                    className: `px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-colors flex items-center gap-1.5 border select-none ${showStatementItemDetails ? "bg-amber-700 text-white border-amber-800 shadow-xs" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"}`,
                    children: /* @__PURE__ */ jsx16("span", { children: showStatementItemDetails ? "\u0625\u062E\u0641\u0627\u0621 \u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631" : "\u0625\u0638\u0647\u0627\u0631 \u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0648\u0627\u0644\u0645\u0642\u0627\u0633\u0627\u062A" })
                  }
                ),
                /* @__PURE__ */ jsxs13(
                  "button",
                  {
                    type: "button",
                    "aria-pressed": showStatementImageThumbnails,
                    onClick: () => setShowStatementImageThumbnails((prev) => !prev),
                    className: `px-2 py-1 rounded-lg font-bold text-[10.5px] cursor-pointer transition-all flex items-center gap-1 border select-none ${showStatementImageThumbnails ? "bg-purple-600 text-white border-purple-700 shadow-2xs hover:bg-purple-700" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"}`,
                    title: showStatementImageThumbnails ? "\u0625\u062E\u0641\u0627\u0621 \u0645\u0635\u063A\u0631\u0627\u062A \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0645\u0646 \u0627\u0644\u0643\u0634\u0641" : "\u0625\u0638\u0647\u0627\u0631 \u0645\u0635\u063A\u0631\u0627\u062A \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u062A\u062D\u062A \u062C\u062F\u0648\u0644 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629",
                    children: [
                      /* @__PURE__ */ jsx16(ImageIcon, { className: `w-3 h-3 ${showStatementImageThumbnails ? "text-amber-300" : "text-purple-600"}` }),
                      /* @__PURE__ */ jsx16("span", { children: showStatementImageThumbnails ? "\u0625\u062E\u0641\u0627\u0621 \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641" : "\u0625\u0638\u0647\u0627\u0631 \u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0646\u0627\u0641" })
                    ]
                  }
                )
              ] })
            ] })
          ] })
        ] })
      ] }),
      /* @__PURE__ */ jsx16("div", { className: "reports-preview-area min-w-0 h-full min-h-0 overflow-hidden print:block", children: /* @__PURE__ */ jsxs13(PreviewRenderer, { reportKey: reportPreviewKey, onReady: onExactPdfReady, onFailure: onExactPdfFailure, children: [
        activeReport === "customer_statement" && /* @__PURE__ */ jsx16("div", { className: "bg-white rounded-xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-3 print:p-0 print:border-0 print:shadow-none report-a4-container", children: customerStatementData.statement ? /* @__PURE__ */ jsx16(
          UnifiedPartyStatementDocument,
          {
            partyStatement: customerStatementData.statement,
            isCustomer: true,
            settings,
            clientDisplayName: selectedSubCustObj ? `${customerStatementData.party?.name || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F"} / ${selectedSubCustObj.name}` : customerStatementData.party?.name || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F",
            fromDate,
            toDate,
            showItemDetails: showStatementItemDetails,
            showImageThumbnailsInStatement: showStatementImageThumbnails,
            setPreviewModalImage
          }
        ) : /* @__PURE__ */ jsx16("div", { className: "text-center text-slate-500 p-8", children: "\u0627\u062E\u062A\u0631 \u0639\u0645\u064A\u0644\u0627\u064B \u0644\u0639\u0631\u0636 \u0643\u0634\u0641 \u062D\u0633\u0627\u0628\u0647" }) }),
        activeReport === "customer_items" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0643\u0634\u0641 \u0645\u0628\u064A\u0639\u0627\u062A \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0627\u0644\u062A\u0631\u0627\u0643\u0645\u064A \u0644\u0644\u0639\u0645\u064A\u0644",
              subtitle: customerItemsData.party ? `\u0627\u0644\u0639\u0645\u064A\u0644: ${customerItemsData.party.name}` : void 0,
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex items-center justify-between border-b pb-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-indigo-600 font-bold bg-indigo-50 px-2 py-0.5 rounded", children: "\u062A\u0642\u0631\u064A\u0631 \u0645\u0628\u064A\u0639\u0627\u062A \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0627\u0644\u062A\u0631\u0627\u0643\u0645\u064A" }),
              /* @__PURE__ */ jsxs13("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: [
                "\u0643\u0634\u0641 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0627\u0644\u0645\u0633\u062D\u0648\u0628\u0629 \u0644\u0644\u0639\u0645\u064A\u0644: ",
                customerItemsData.party?.name
              ] }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u062A\u062C\u0645\u064A\u0639 \u0643\u0645\u064A\u0627\u062A \u0648\u0642\u064A\u0645 \u0627\u0644\u0623\u0635\u0646\u0627\u0641 \u0648\u0645\u0648\u0627\u062F \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0645\u0633\u062D\u0648\u0628\u0629 \u0645\u0646 \u0642\u0628\u0644 \u0627\u0644\u0639\u0645\u064A\u0644 \u0644\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062D\u062F\u062F\u0629" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-left", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[11px] text-slate-400 block", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("strong", { className: "text-lg font-mono font-bold text-indigo-600", children: [
                customerItemsData.totalAmount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsxs13("span", { className: "text-[10px] text-slate-400 block font-mono", children: [
                "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0648\u062D\u062F\u0627\u062A: ",
                customerItemsData.totalQuantity.toLocaleString("ar-SA")
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { className: "text-center w-10 min-w-10", children: "\u0645" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0633\u0645 \u0627\u0644\u0635\u0646\u0641 / \u0627\u0644\u0645\u0637\u0628\u0648\u0639" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u062A\u0635\u0646\u064A\u0641" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0648\u062D\u062F\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-14 min-w-14", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0643\u0645\u064A\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-20 min-w-20", children: "\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0633\u0639\u0631" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-24 min-w-24", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0642\u064A\u0645\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-20 min-w-20", children: "\u0622\u062E\u0631 \u0633\u062D\u0628" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-16 min-w-16", children: "\u0639\u062F\u062F \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: customerItemsData.items.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 9, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0645\u0633\u062D\u0648\u0628\u0627\u062A \u0623\u0635\u0646\u0627\u0641 \u0644\u0647\u0630\u0627 \u0627\u0644\u0639\u0645\u064A\u0644 \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629" }) }) : customerItemsData.items.map((item, itemIdx) => {
              const avgPrice = item.totalQuantity > 0 ? item.totalAmount / item.totalQuantity : 0;
              return /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-slate-600 text-center", children: itemIdx + 1 }),
                /* @__PURE__ */ jsx16("td", { className: "font-bold text-slate-900", children: item.itemName }),
                /* @__PURE__ */ jsx16("td", { className: "text-slate-600", children: item.category }),
                /* @__PURE__ */ jsx16("td", { className: "text-slate-500", children: item.unit }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-indigo-700 text-center", children: item.totalQuantity.toLocaleString("ar-SA") }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono text-slate-700 text-left", children: [
                  avgPrice.toLocaleString("ar-SA", { maximumFractionDigits: 2 }),
                  " ",
                  settings.currency
                ] }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-slate-900 text-left", children: [
                  item.totalAmount.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-500 text-center", children: item.lastDate }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-blue-600 font-semibold text-center", children: item.invoiceCount })
              ] }, `cust-item-${item.itemId || itemIdx}-${itemIdx}`);
            }) }),
            /* @__PURE__ */ jsx16("tfoot", { className: "bg-slate-100 font-bold border-t border-slate-300", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("td", { colSpan: 4, className: "text-slate-800", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0639\u0627\u0645:" }),
              /* @__PURE__ */ jsx16("td", { className: "font-mono text-indigo-700 font-black text-center", children: customerItemsData.totalQuantity.toLocaleString("ar-SA") }),
              /* @__PURE__ */ jsx16("td", {}),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono text-slate-900 font-black text-left", children: [
                customerItemsData.totalAmount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsx16("td", { colSpan: 2 })
            ] }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0627\u0644\u062A\u0642\u0631\u064A\u0631", centerLabel: "\u062A\u0648\u0642\u064A\u0639 \u0648\u062E\u062A\u0645 \u0627\u0644\u0639\u0645\u064A\u0644 \u0628\u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u0627\u0644\u064A \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "supplier_statement" && /* @__PURE__ */ jsx16("div", { className: "bg-white rounded-xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-3 print:p-0 print:border-0 print:shadow-none report-a4-container", children: supplierStatementData.statement ? /* @__PURE__ */ jsx16(
          UnifiedPartyStatementDocument,
          {
            partyStatement: supplierStatementData.statement,
            isCustomer: false,
            settings,
            clientDisplayName: selectedSubSuppObj ? `${supplierStatementData.party?.name || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F"} / ${selectedSubSuppObj.name}` : supplierStatementData.party?.name || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F",
            fromDate,
            toDate,
            showItemDetails: showStatementItemDetails,
            showImageThumbnailsInStatement: showStatementImageThumbnails,
            setPreviewModalImage
          }
        ) : /* @__PURE__ */ jsx16("div", { className: "text-center text-slate-500 p-8", children: "\u0627\u062E\u062A\u0631 \u0645\u0648\u0631\u062F\u0627\u064B \u0644\u0639\u0631\u0636 \u0643\u0634\u0641 \u062D\u0633\u0627\u0628\u0647" }) }),
        activeReport === "supplier_items" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0643\u0634\u0641 \u0627\u0644\u062E\u0627\u0645\u0627\u062A \u0648\u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0627\u0644\u062A\u0631\u0627\u0643\u0645\u064A \u0644\u0644\u0645\u0648\u0631\u062F",
              subtitle: supplierItemsData.party ? `\u0627\u0644\u0645\u0648\u0631\u062F: ${supplierItemsData.party.name}` : void 0,
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex items-center justify-between border-b pb-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded", children: "\u062A\u0642\u0631\u064A\u0631 \u062E\u0627\u0645\u0627\u062A \u0648\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0627\u0644\u0645\u0648\u0631\u062F \u0627\u0644\u062A\u0631\u0627\u0643\u0645\u064A" }),
              /* @__PURE__ */ jsxs13("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: [
                "\u0643\u0634\u0641 \u0627\u0644\u062E\u0627\u0645\u0627\u062A \u0627\u0644\u0645\u0648\u0631\u062F\u0629 \u0645\u0646: ",
                supplierItemsData.party?.name
              ] }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u062A\u062C\u0645\u064A\u0639 \u0627\u0644\u062E\u0627\u0645\u0627\u062A \u0648\u0645\u0633\u062A\u0644\u0632\u0645\u0627\u062A \u0627\u0644\u0625\u0646\u062A\u0627\u062C \u0648\u0623\u0644\u0648\u0627\u062D \u0627\u0644\u0648\u0631\u0642 \u0627\u0644\u0645\u0648\u0631\u062F\u0629 \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u0645\u0648\u0631\u062F \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u062D\u062F\u062F\u0629" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-left", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[11px] text-slate-400 block", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0642\u064A\u0645\u0629 \u0627\u0644\u062A\u0648\u0631\u064A\u062F\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("strong", { className: "text-lg font-mono font-bold text-amber-700", children: [
                supplierItemsData.totalAmount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsxs13("span", { className: "text-[10px] text-slate-400 block font-mono", children: [
                "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0643\u0645\u064A\u0627\u062A: ",
                supplierItemsData.totalQuantity.toLocaleString("ar-SA")
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0633\u0645 \u0627\u0644\u062E\u0627\u0645\u0629 / \u0627\u0644\u0635\u0646\u0641" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-16 min-w-16", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0643\u0645\u064A\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-24 min-w-24", children: "\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u062A\u0643\u0644\u0641\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-24 min-w-24", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0642\u064A\u0645\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-20 min-w-20", children: "\u0622\u062E\u0631 \u062A\u0648\u0631\u064A\u062F" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-16 min-w-16", children: "\u0639\u062F\u062F \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: supplierItemsData.items.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 6, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0648\u0631\u064A\u062F\u0627\u062A \u0623\u0635\u0646\u0627\u0641 \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u0645\u0648\u0631\u062F \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629" }) }) : supplierItemsData.items.map((item, itemIdx) => {
              const avgCost = item.totalQuantity > 0 ? item.totalAmount / item.totalQuantity : 0;
              return /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
                /* @__PURE__ */ jsx16("td", { className: "font-bold text-slate-900", children: item.itemName }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-amber-700 text-center", children: item.totalQuantity.toLocaleString("ar-SA") }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono text-slate-700 text-left", children: [
                  avgCost.toLocaleString("ar-SA", { maximumFractionDigits: 2 }),
                  " ",
                  settings.currency
                ] }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-slate-900 text-left", children: [
                  item.totalAmount.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-500 text-center", children: item.lastDate }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-amber-600 font-semibold text-center", children: item.invoiceCount })
              ] }, `supp-item-${item.itemId || itemIdx}-${itemIdx}`);
            }) }),
            /* @__PURE__ */ jsx16("tfoot", { className: "bg-slate-100 font-bold border-t border-slate-300", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("td", { className: "text-slate-800", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0639\u0627\u0645:" }),
              /* @__PURE__ */ jsx16("td", { className: "font-mono text-amber-700 font-black text-center", children: supplierItemsData.totalQuantity.toLocaleString("ar-SA") }),
              /* @__PURE__ */ jsx16("td", {}),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono text-slate-900 font-black text-left", children: [
                supplierItemsData.totalAmount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsx16("td", { colSpan: 2 })
            ] }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0627\u0644\u062A\u0642\u0631\u064A\u0631", centerLabel: "\u0645\u0635\u0627\u062F\u0642\u0629 \u0648\u062E\u062A\u0645 \u0627\u0644\u0645\u0648\u0631\u062F", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u0627\u0644\u064A \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "receipt_vouchers" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u062A\u0642\u0631\u064A\u0631 \u0648\u0643\u0634\u0641 \u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0642\u0628\u0636",
              subtitle: "\u0633\u062C\u0644 \u0627\u0644\u0645\u0628\u0627\u0644\u063A \u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0629 \u0648\u0627\u0644\u062A\u062D\u0635\u064A\u0644\u0627\u062A \u0627\u0644\u0645\u0627\u0644\u064A\u0629",
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex items-center justify-between border-b pb-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded", children: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u062A\u062D\u0635\u064A\u0644\u0627\u062A \u0648\u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0627\u062A" }),
              /* @__PURE__ */ jsx16("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0642\u0628\u0636" }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u0633\u062C\u0644 \u0643\u0627\u0641\u0629 \u0627\u0644\u0645\u0628\u0627\u0644\u063A \u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0629 \u0645\u0646 \u0627\u0644\u0639\u0645\u0644\u0627\u0621 \u0648\u062C\u0647\u0627\u062A \u0627\u0644\u062A\u062D\u0635\u064A\u0644 \u0627\u0644\u0645\u062E\u062A\u0644\u0641\u0629" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-left", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[11px] text-slate-400 block", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("strong", { className: "text-lg font-mono font-bold text-emerald-600", children: [
                receiptVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsxs13("span", { className: "text-[10px] text-slate-400 block", children: [
                "\u0639\u062F\u062F \u0627\u0644\u0633\u0646\u062F\u0627\u062A: ",
                receiptVouchersData.length
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0631\u0642\u0645 \u0627\u0644\u0633\u0646\u062F" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644 / \u0627\u0644\u0645\u0633\u062A\u0644\u0645 \u0645\u0646\u0647" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0634\u0631\u062D" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0642\u0628\u0636" }),
              /* @__PURE__ */ jsx16("th", { className: "w-24 min-w-24", children: "\u0627\u0644\u062E\u0632\u064A\u0646\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "w-24 min-w-24 text-left", children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u0642\u0628\u0648\u0636" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: receiptVouchersData.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 7, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0633\u0646\u062F\u0627\u062A \u0642\u0628\u0636 \u0645\u0637\u0627\u0628\u0642\u0629" }) }) : receiptVouchersData.map((v, idx) => /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
              /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-emerald-700 text-center", children: displayVoucherNumber(v, rawVouchers) }),
              /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-600 text-center", children: v.date }),
              /* @__PURE__ */ jsx16("td", { className: "font-semibold text-slate-900", children: v.partyName }),
              /* @__PURE__ */ jsx16("td", { className: "text-slate-600 max-w-[200px] truncate", children: v.description }),
              /* @__PURE__ */ jsx16("td", { className: "text-center", children: /* @__PURE__ */ jsx16("span", { className: "bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded text-[10.5px] font-medium", children: v.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : v.paymentMethod === "bank_transfer" ? "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A" : "\u0634\u064A\u0643" }) }),
              /* @__PURE__ */ jsx16("td", { className: "text-slate-600 font-medium", children: treasuries.find((t) => t.accountCode === v.accountCode || t.accountCode === v.treasuryAccountCode)?.name || "\u0627\u0644\u062E\u0632\u064A\u0646\u0629" }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-emerald-700 text-left", children: [
                v.amount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] }, `${v.id || "rec-v"}-${idx}`)) }),
            /* @__PURE__ */ jsx16("tfoot", { className: "bg-slate-100 font-bold border-t border-slate-300", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("td", { colSpan: 6, className: "text-slate-800", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono font-black text-emerald-700 text-left", children: [
                receiptVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0623\u0645\u064A\u0646 \u0627\u0644\u0635\u0646\u062F\u0648\u0642 / \u0627\u0644\u0645\u062D\u0635\u0644", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639 \u0648\u0627\u0644\u0645\u062D\u0627\u0633\u0628", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u0627\u0644\u064A \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "payment_vouchers" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u062A\u0642\u0631\u064A\u0631 \u0648\u0643\u0634\u0641 \u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0635\u0631\u0641",
              subtitle: "\u0633\u062C\u0644 \u0627\u0644\u0645\u062F\u0641\u0648\u0639\u0627\u062A \u0648\u0627\u0644\u0645\u0646\u0635\u0631\u0641\u0627\u062A \u0648\u0627\u0644\u0645\u0633\u062F\u062F\u0627\u062A",
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex items-center justify-between border-b pb-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-rose-700 font-bold bg-rose-50 px-2 py-0.5 rounded", children: "\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0645\u062F\u0641\u0648\u0639\u0627\u062A \u0648\u0627\u0644\u0645\u0646\u0635\u0631\u0641\u0627\u062A" }),
              /* @__PURE__ */ jsx16("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0633\u0646\u062F\u0627\u062A \u0627\u0644\u0635\u0631\u0641" }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u0633\u062C\u0644 \u0627\u0644\u0645\u0628\u0627\u0644\u063A \u0627\u0644\u0645\u0633\u062F\u062F\u0629 \u0644\u0644\u0645\u0648\u0631\u062F\u064A\u0646 \u0648\u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0648\u0627\u0644\u0639\u0647\u062F \u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0648\u0627\u0644\u0628\u0646\u0643\u064A\u0629" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-left", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[11px] text-slate-400 block", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0646\u0635\u0631\u0641\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("strong", { className: "text-lg font-mono font-bold text-rose-600", children: [
                paymentVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] }),
              /* @__PURE__ */ jsxs13("span", { className: "text-[10px] text-slate-400 block", children: [
                "\u0639\u062F\u062F \u0627\u0644\u0633\u0646\u062F\u0627\u062A: ",
                paymentVouchersData.length
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0631\u0642\u0645 \u0627\u0644\u0633\u0646\u062F" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F / \u0627\u0644\u0645\u0648\u0631\u062F" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0634\u0631\u062D" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0635\u0631\u0641" }),
              /* @__PURE__ */ jsx16("th", { className: "w-24 min-w-24", children: "\u0627\u0644\u062E\u0632\u064A\u0646\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "w-24 min-w-24 text-left", children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u0635\u0631\u0648\u0641" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: paymentVouchersData.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 7, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0633\u0646\u062F\u0627\u062A \u0635\u0631\u0641 \u0645\u0637\u0627\u0628\u0642\u0629" }) }) : paymentVouchersData.map((v, idx) => /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
              /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-rose-700 text-center", children: displayVoucherNumber(v, rawVouchers) }),
              /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-600 text-center", children: v.date }),
              /* @__PURE__ */ jsx16("td", { className: "font-semibold text-slate-900", children: v.partyName }),
              /* @__PURE__ */ jsx16("td", { className: "text-slate-600 max-w-[200px] truncate", children: v.description }),
              /* @__PURE__ */ jsx16("td", { className: "text-center", children: /* @__PURE__ */ jsx16("span", { className: "bg-rose-50 text-rose-800 px-1.5 py-0.5 rounded text-[10.5px] font-medium", children: v.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : v.paymentMethod === "bank_transfer" ? "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A" : "\u0634\u064A\u0643" }) }),
              /* @__PURE__ */ jsx16("td", { className: "text-slate-600 font-medium", children: treasuries.find((t) => t.accountCode === v.accountCode || t.accountCode === v.treasuryAccountCode)?.name || "\u0627\u0644\u062E\u0632\u064A\u0646\u0629" }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-rose-700 text-left", children: [
                v.amount.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] }, `${v.id || "pay-v"}-${idx}`)) }),
            /* @__PURE__ */ jsx16("tfoot", { className: "bg-slate-100 font-bold border-t border-slate-300", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("td", { colSpan: 6, className: "text-slate-800", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0646\u0635\u0631\u0641\u0627\u062A:" }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono font-black text-rose-700 text-left", children: [
                paymentVouchersData.reduce((s, v) => s + v.amount, 0).toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0623\u0645\u064A\u0646 \u0627\u0644\u0635\u0646\u062F\u0648\u0642 / \u0627\u0644\u0635\u0627\u0631\u0641", centerLabel: "\u0627\u0644\u0645\u0633\u062A\u0644\u0645 / \u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u0627\u0644\u064A \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "employee_statement" && /* @__PURE__ */ jsx16("div", { className: "report-a4-container bg-white p-4 sm:p-6 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: employeeStatementData.statement ? /* @__PURE__ */ jsx16(
          UnifiedEmployeeStatementDocument,
          {
            statement: employeeStatementData.statement,
            settings,
            fromDate,
            toDate,
            showItemDetails: showStatementItemDetails
          }
        ) : /* @__PURE__ */ jsx16("div", { className: "text-center text-slate-500 p-8", children: "\u0627\u062E\u062A\u0631 \u0645\u0648\u0638\u0641\u064B\u0627 \u0644\u0639\u0631\u0636 \u0643\u0634\u0641 \u062D\u0633\u0627\u0628\u0647 \u0627\u0644\u062A\u0641\u0635\u064A\u0644\u064A." }) }),
        activeReport === "payroll_sheets" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0643\u0634\u0641 \u0645\u0633\u064A\u0631\u0627\u062A \u0627\u0644\u0631\u0648\u0627\u062A\u0628 \u0627\u0644\u0634\u0647\u0631\u064A\u0629",
              subtitle: "\u0645\u0644\u062E\u0635 \u0627\u0644\u0631\u0648\u0627\u062A\u0628 \u0648\u0627\u0644\u0628\u062F\u0644\u0627\u062A \u0648\u0627\u0644\u0627\u0633\u062A\u0642\u0637\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629",
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex items-center justify-between border-b pb-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded", children: "\u0634\u0624\u0648\u0646 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646 \u0648\u0627\u0644\u0631\u0648\u0627\u062A\u0628" }),
              /* @__PURE__ */ jsx16("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: "\u0643\u0634\u0641 \u0645\u0633\u064A\u0631\u0627\u062A \u0627\u0644\u0631\u0648\u0627\u062A\u0628 \u0627\u0644\u0634\u0647\u0631\u064A\u0629" }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u0645\u0644\u062E\u0635 \u0627\u0644\u0645\u0633\u064A\u0631\u0627\u062A \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629 \u0648\u0627\u0644\u0645\u0633\u0648\u062F\u0627\u062A \u0648\u0645\u0628\u0627\u0644\u063A \u0627\u0644\u0631\u0648\u0627\u062A\u0628 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A\u0629 \u0648\u0627\u0644\u0635\u0627\u0641\u064A\u0629" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-left", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[11px] text-slate-400 block", children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0631\u0648\u0627\u062A\u0628 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0629:" }),
              /* @__PURE__ */ jsxs13("strong", { className: "text-lg font-mono font-bold text-blue-700", children: [
                payrollSheetsData.filter((s) => s.status === "approved").reduce((s, p) => s + p.totalNet, 0).toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { className: "text-center w-16 min-w-16", children: "\u0631\u0642\u0645 \u0627\u0644\u0645\u0633\u064A\u0631" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0634\u0647\u0631 \u0627\u0644\u0627\u0633\u062A\u062D\u0642\u0627\u0642" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-24 min-w-24", children: "\u0627\u0644\u062D\u0627\u0644\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-20 min-w-20", children: "\u0639\u062F\u062F \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-20 min-w-20", children: "\u0627\u0644\u0623\u0633\u0627\u0633\u064A" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-20 min-w-20", children: "\u0627\u0644\u0628\u062F\u0644\u0627\u062A" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-20 min-w-20", children: "\u0627\u0644\u0627\u0633\u062A\u0642\u0637\u0627\u0639\u0627\u062A" }),
              /* @__PURE__ */ jsx16("th", { className: "text-left w-24 min-w-24", children: "\u0635\u0627\u0641\u064A \u0627\u0644\u0631\u0648\u0627\u062A\u0628" }),
              /* @__PURE__ */ jsx16("th", { className: "text-center w-20 min-w-20", children: "\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: payrollSheetsData.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 9, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0645\u0633\u064A\u0631\u0627\u062A \u0631\u0648\u0627\u062A\u0628 \u0645\u0633\u062C\u0644\u0629" }) }) : payrollSheetsData.map((sheet) => {
              const sheetItems = sheet.items || sheet.lines || [];
              const employeesCount = sheetItems.length || sheet.employeesCount || 0;
              return /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-blue-600 text-center", children: sheet.sheetNumber }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-slate-900", children: sheet.period || sheet.periodMonth || sheet.title }),
                /* @__PURE__ */ jsx16("td", { className: "text-center", children: /* @__PURE__ */ jsx16("span", { className: `px-1.5 py-0.5 rounded text-[10px] font-bold ${sheet.status === "approved" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-amber-50 text-amber-700 border border-amber-200"}`, children: sheet.status === "approved" ? "\u0645\u0639\u062A\u0645\u062F \u0648\u0645\u0635\u0631\u0648\u0641" : "\u0645\u0633\u0648\u062F\u0629 \u0642\u064A\u062F \u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0629" }) }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono text-center", children: [
                  employeesCount,
                  " \u0645\u0648\u0638\u0641"
                ] }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-700 text-left", children: sheet.totalBasic.toLocaleString("ar-SA") }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono text-emerald-700 text-left", children: [
                  "+",
                  sheet.totalAllowances.toLocaleString("ar-SA")
                ] }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono text-rose-700 text-left", children: [
                  "-",
                  sheet.totalDeductions.toLocaleString("ar-SA")
                ] }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-slate-900 text-left", children: [
                  sheet.totalNet.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-500 text-center", children: sheet.disbursedAt || sheet.approvedAt || sheet.createdAt || "-" })
              ] }, sheet.id);
            }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0634\u0624\u0648\u0646 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0645\u0627\u0644\u064A\u0629", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0639\u0627\u0645 \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "treasuries_movement" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0643\u0634\u0641 \u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0635\u0646\u0627\u062F\u064A\u0642 \u0648\u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0628\u0646\u0643\u064A\u0629",
              subtitle: "\u0633\u062C\u0644 \u0627\u0644\u062A\u062F\u0641\u0642\u0627\u062A \u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0648\u0627\u0644\u0645\u0642\u0628\u0648\u0636\u0627\u062A \u0648\u0627\u0644\u0645\u0646\u0635\u0631\u0641\u0627\u062A",
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "flex flex-col md:flex-row md:items-center justify-between border-b pb-2 gap-2", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-teal-700 font-bold bg-teal-50 px-2 py-0.5 rounded", children: "\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0633\u064A\u0648\u0644\u0629 \u0648\u0627\u0644\u062E\u0632\u0627\u0626\u0646" }),
              /* @__PURE__ */ jsx16("h2", { className: "text-sm font-bold text-slate-900 mt-1", children: "\u0643\u0634\u0641 \u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0635\u0646\u0627\u062F\u064A\u0642 \u0648\u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0628\u0646\u0643\u064A\u0629" }),
              /* @__PURE__ */ jsx16("p", { className: "text-[10px] text-slate-400 font-light mt-0.5", children: "\u062A\u0641\u0627\u0635\u064A\u0644 \u0627\u0644\u062A\u062F\u0641\u0642\u0627\u062A \u0627\u0644\u0646\u0642\u062F\u064A\u0629 \u0627\u0644\u062F\u0627\u062E\u0644\u0629 \u0648\u0627\u0644\u062E\u0627\u0631\u062C\u0629 \u0648\u062D\u0631\u0643\u0627\u062A \u0627\u0644\u0639\u0645\u0644\u0627\u062A \u0627\u0644\u0641\u0639\u0644\u064A\u0629 \u0648\u0623\u0633\u0639\u0627\u0631 \u0627\u0644\u0635\u0631\u0641" })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "text-right sm:text-left space-y-1", children: [
              /* @__PURE__ */ jsx16("span", { className: "text-[10px] text-slate-400 font-light block font-semibold", children: "\u0627\u0644\u0645\u0648\u062C\u0648\u062F\u0627\u062A \u0627\u0644\u0641\u0639\u0644\u064A\u0629 \u0641\u064A \u0627\u0644\u0635\u0646\u0627\u062F\u064A\u0642 \u0627\u0644\u0645\u062E\u062A\u0627\u0631\u0629:" }),
              /* @__PURE__ */ jsx16("div", { className: "flex flex-wrap items-center gap-1.5 justify-end", children: Object.entries(treasuriesMovementData.targetHoldings).map(([currCode, amt]) => {
                const currObj = currencies.find((c) => c.code === currCode);
                const sym = currCode === "ILS" ? "\u20AA" : currObj?.symbol || currCode;
                const name = currObj?.name || currCode;
                const num = Number(amt) || 0;
                return /* @__PURE__ */ jsxs13("div", { className: "bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-xs flex items-center gap-1", children: [
                  /* @__PURE__ */ jsxs13("span", { className: "text-slate-500 font-sans", children: [
                    name,
                    ":"
                  ] }),
                  /* @__PURE__ */ jsxs13("strong", { className: "font-mono text-slate-900", children: [
                    num.toLocaleString("ar-SA"),
                    " ",
                    sym
                  ] })
                ] }, currCode);
              }) }),
              /* @__PURE__ */ jsxs13("div", { className: "text-[10px] text-slate-400", children: [
                "\u0627\u0644\u0645\u0639\u0627\u062F\u0644 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A: ",
                /* @__PURE__ */ jsxs13("strong", { className: "font-mono text-teal-700 font-bold", children: [
                  treasuriesMovementData.targetTreasuries.reduce((s, t) => s + t.balance, 0).toLocaleString("ar-SA"),
                  " \u20AA"
                ] })
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16("div", { className: "overflow-x-auto", children: /* @__PURE__ */ jsxs13("table", { className: "w-full text-right report-table border-collapse", children: [
            /* @__PURE__ */ jsx16("thead", { className: "bg-slate-800 text-white font-semibold border-b", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0627\u0644\u062A\u0627\u0631\u064A\u062E" }),
              /* @__PURE__ */ jsx16("th", { className: "w-24 min-w-24", children: "\u0627\u0644\u0635\u0646\u062F\u0648\u0642" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-center", children: "\u0627\u0644\u0639\u0645\u0644\u064A\u0629" }),
              /* @__PURE__ */ jsx16("th", { className: "w-16 min-w-16 text-center", children: "\u0627\u0644\u0645\u0633\u062A\u0646\u062F" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0637\u0631\u0641 / \u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-left", children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0641\u0639\u0644\u064A" }),
              /* @__PURE__ */ jsx16("th", { className: "w-16 min-w-16 text-center", children: "\u0627\u0644\u0635\u0631\u0641" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-left", children: "\u0648\u0627\u0631\u062F (\u20AA)" }),
              /* @__PURE__ */ jsx16("th", { className: "w-20 min-w-20 text-left", children: "\u0645\u0646\u0635\u0631\u0641 (\u20AA)" }),
              /* @__PURE__ */ jsx16("th", { children: "\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0634\u0631\u062D" })
            ] }) }),
            /* @__PURE__ */ jsx16("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: treasuriesMovementData.rows.length === 0 ? /* @__PURE__ */ jsx16("tr", { children: /* @__PURE__ */ jsx16("td", { colSpan: 10, className: "py-6 text-center text-slate-400", children: "\u0644\u0627 \u062A\u0648\u062C\u062F \u062D\u0631\u0643\u0627\u062A \u0645\u0633\u062C\u0644\u0629 \u0644\u0644\u0635\u0646\u0627\u062F\u064A\u0642 \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629" }) }) : treasuriesMovementData.rows.map((row, idx) => {
              const currObj = currencies.find((c) => c.code === row.actualCurrency);
              const sym = row.actualCurrency === "ILS" ? "\u20AA" : currObj?.symbol || row.actualCurrency;
              return /* @__PURE__ */ jsxs13("tr", { className: "hover:bg-slate-50", children: [
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-slate-600 text-center whitespace-nowrap", children: row.date }),
                /* @__PURE__ */ jsx16("td", { className: "font-semibold text-slate-900", children: row.treasuryName }),
                /* @__PURE__ */ jsx16("td", { className: "text-center font-medium whitespace-nowrap", children: row.type }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-blue-600 font-bold text-center whitespace-nowrap", children: row.docNumber }),
                /* @__PURE__ */ jsx16("td", { className: "text-slate-700", children: row.partyName }),
                /* @__PURE__ */ jsxs13("td", { className: "font-mono font-bold text-slate-900 text-left whitespace-nowrap", children: [
                  row.actualAmount.toLocaleString("ar-SA"),
                  " ",
                  sym
                ] }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono text-center text-slate-500 whitespace-nowrap", children: row.exchangeRate.toFixed(4) }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-emerald-700 text-left whitespace-nowrap", children: row.inflow > 0 ? row.inflow.toLocaleString("ar-SA") : "-" }),
                /* @__PURE__ */ jsx16("td", { className: "font-mono font-bold text-rose-700 text-left whitespace-nowrap", children: row.outflow > 0 ? row.outflow.toLocaleString("ar-SA") : "-" }),
                /* @__PURE__ */ jsx16("td", { className: "text-slate-500 max-w-[150px] truncate", children: row.notes })
              ] }, idx);
            }) }),
            /* @__PURE__ */ jsx16("tfoot", { className: "bg-slate-100 font-bold border-t border-slate-300", children: /* @__PURE__ */ jsxs13("tr", { children: [
              /* @__PURE__ */ jsx16("td", { colSpan: 7, className: "text-slate-800", children: /* @__PURE__ */ jsxs13("div", { className: "space-y-1", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u062A\u062F\u0641\u0642\u0627\u062A \u0627\u0644\u0645\u0643\u0627\u0641\u0626\u0629 (\u0634\u064A\u0643\u0644):" }),
                /* @__PURE__ */ jsxs13("div", { className: "flex flex-wrap gap-2 text-[10.5px] font-normal text-slate-600", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0635\u0627\u0641\u064A \u062D\u0631\u0643\u0629 \u0627\u0644\u0639\u0645\u0644\u0627\u062A:" }),
                  Object.entries(treasuriesMovementData.currencyMovements).map(([currCode, mov]) => {
                    const m = mov;
                    const net = m.in - m.out;
                    const currObj = currencies.find((c) => c.code === currCode);
                    const sym = currCode === "ILS" ? "\u20AA" : currObj?.symbol || currCode;
                    return /* @__PURE__ */ jsxs13("span", { className: `font-mono font-bold px-1.5 py-0.5 rounded ${net >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`, children: [
                      currCode,
                      ": ",
                      net >= 0 ? "+" : "",
                      net.toLocaleString("ar-SA"),
                      " ",
                      sym
                    ] }, currCode);
                  })
                ] })
              ] }) }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono text-emerald-700 font-black text-left whitespace-nowrap", children: [
                "+",
                treasuriesMovementData.totalInflow.toLocaleString("ar-SA"),
                " \u20AA"
              ] }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono text-rose-700 font-black text-left whitespace-nowrap", children: [
                "-",
                treasuriesMovementData.totalOutflow.toLocaleString("ar-SA"),
                " \u20AA"
              ] }),
              /* @__PURE__ */ jsxs13("td", { className: "font-mono text-teal-700 font-black text-left whitespace-nowrap", children: [
                "\u0635\u0627\u0641\u064A: ",
                treasuriesMovementData.netMovement.toLocaleString("ar-SA"),
                " \u20AA"
              ] })
            ] }) })
          ] }) }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0645\u0633\u0624\u0648\u0644 \u0627\u0644\u0635\u0646\u062F\u0648\u0642", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639 \u0627\u0644\u062F\u0627\u062E\u0644\u064A", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u0627\u0644\u064A \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        ["purchases_report", "inventory_report", "expenses_report"].includes(activeReport) && /* @__PURE__ */ jsx16(
          OperationalReportDocument,
          {
            kind: activeReport,
            fromDate,
            toDate,
            filteredExpenseRows: activeReport === "expenses_report" ? filteredExpenseRows : void 0,
            filterLabel: activeReport === "expenses_report" ? [expenseCategory === "all" ? "\u0643\u0644 \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A" : expenseCategories[expenseCategory]?.label, expenseQuery ? "\u0628\u062D\u062B: " + expenseQuery : ""].filter(Boolean).join(" | ") : void 0
          }
        ),
        activeReport === "income" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u062F\u062E\u0644 \u0648\u0627\u0644\u0623\u0631\u0628\u0627\u062D \u0648\u0627\u0644\u062E\u0633\u0627\u0626\u0631",
              subtitle: `\u0644\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0645\u0646\u062A\u0647\u064A\u0629 \u0641\u064A ${(/* @__PURE__ */ new Date()).toLocaleDateString("ar-SA")}`,
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "space-y-3 text-xs", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsxs13("div", { className: "font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u0623\u0648\u0644\u0627\u064B: \u0627\u0644\u0625\u064A\u0631\u0627\u062F\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644\u064A\u0629 (Revenues)" }),
                /* @__PURE__ */ jsxs13("span", { className: "font-mono text-blue-700 font-black", children: [
                  totalRevenues.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] })
              ] }),
              /* @__PURE__ */ jsx16("div", { className: "space-y-1 px-2 text-xs", children: renderFinancialRows(financialTotals.sales) })
            ] }),
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsxs13("div", { className: "font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u062B\u0627\u0646\u064A\u0627\u064B: \u062A\u0643\u0644\u0641\u0629 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A \u0648\u0627\u0644\u062E\u0627\u0645\u0627\u062A (Cost of Goods Sold)" }),
                /* @__PURE__ */ jsxs13("span", { className: "font-mono text-rose-600 font-black", children: [
                  "(",
                  totalCogs.toLocaleString("ar-SA"),
                  ") ",
                  settings.currency
                ] })
              ] }),
              /* @__PURE__ */ jsx16("div", { className: "space-y-1 px-2 text-xs", children: renderFinancialRows(financialTotals.cogs) })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "bg-emerald-50 border border-emerald-300 p-2 rounded flex justify-between text-xs font-bold text-emerald-900", children: [
              /* @__PURE__ */ jsx16("span", { children: "\u0645\u062C\u0645\u0644 \u0627\u0644\u0631\u0628\u062D (Gross Profit):" }),
              /* @__PURE__ */ jsxs13("span", { className: "font-mono font-black", children: [
                grossProfit.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsxs13("div", { className: "font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u062B\u0627\u0644\u062B\u0627\u064B: \u0627\u0644\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644\u064A\u0629 \u0648\u0627\u0644\u0639\u0645\u0648\u0645\u064A\u0629 (Operating Expenses)" }),
                /* @__PURE__ */ jsxs13("span", { className: "font-mono text-rose-600 font-black", children: [
                  "(",
                  totalExpenses.toLocaleString("ar-SA"),
                  ") ",
                  settings.currency
                ] })
              ] }),
              /* @__PURE__ */ jsx16("div", { className: "space-y-1 px-2 text-xs", children: renderFinancialRows(financialTotals.operating) })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "space-y-1 px-2 text-xs", children: [
              /* @__PURE__ */ jsx16("div", { className: "font-bold border-b py-1", children: "\u0627\u0644\u0625\u064A\u0631\u0627\u062F\u0627\u062A \u0627\u0644\u0623\u062E\u0631\u0649 \u0648\u062E\u0635\u0648\u0645\u0627\u062A \u0627\u0644\u062A\u0633\u0648\u064A\u0629 \u0648\u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0627\u062A" }),
              renderFinancialRows(financialTotals.otherRevenue),
              renderFinancialRows(financialTotals.settlementDiscounts),
              /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u0623\u0631\u0628\u0627\u062D \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629" }),
                /* @__PURE__ */ jsx16("span", { children: fxGains.toFixed(2) })
              ] }),
              /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                /* @__PURE__ */ jsx16("span", { children: "\u062E\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629" }),
                /* @__PURE__ */ jsx16("span", { children: fxLosses.toFixed(2) })
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "bg-slate-900 text-white p-2.5 rounded flex justify-between text-xs font-bold", children: [
              /* @__PURE__ */ jsx16("span", { children: "\u0635\u0627\u0641\u064A \u0627\u0644\u0631\u0628\u062D \u0644\u0644\u0641\u062A\u0631\u0629 (Net Profit):" }),
              /* @__PURE__ */ jsxs13("span", { className: "font-mono font-black text-emerald-400", children: [
                netProfit.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628 \u0627\u0644\u0642\u0627\u0646\u0648\u0646\u064A", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639 \u0627\u0644\u0645\u0627\u0644\u064A", leftLabel: "\u0627\u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0639\u0627\u0645 \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "balance_sheet" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          roles.find((r) => r.id === currentUser.roleId)?.code === "SYS_ADMIN" && /* @__PURE__ */ jsx16("div", { className: "print:hidden", children: /* @__PURE__ */ jsx16("button", { type: "button", className: "border rounded p-2 text-xs font-bold text-blue-700", onClick: () => void reconcilePartyOpenings().catch((e) => alert(String(e.message || e))), children: "\u0645\u0637\u0627\u0628\u0642\u0629 \u0648\u062A\u0631\u062D\u064A\u0644 \u0627\u0644\u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629 \u0644\u0644\u0630\u0645\u0645" }) }),
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0627\u0644\u0645\u064A\u0632\u0627\u0646\u064A\u0629 \u0627\u0644\u0639\u0645\u0648\u0645\u064A\u0629 \u0648\u0627\u0644\u0645\u0631\u0643\u0632 \u0627\u0644\u0645\u0627\u0644\u064A",
              subtitle: `\u0643\u0645\u0627 \u0641\u064A \u062A\u0627\u0631\u064A\u062E ${(/* @__PURE__ */ new Date()).toLocaleDateString("ar-SA")}`,
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "grid grid-cols-1 md:grid-cols-2 gap-3 text-xs", children: [
            /* @__PURE__ */ jsxs13("div", { className: "space-y-2", children: [
              /* @__PURE__ */ jsx16("h4", { className: "text-xs font-bold text-slate-900 bg-slate-100 p-1.5 rounded border border-slate-300", children: "\u0627\u0644\u062C\u0627\u0646\u0628 \u0627\u0644\u0623\u064A\u0645\u0646: \u0627\u0644\u0623\u0635\u0648\u0644 (Assets)" }),
              /* @__PURE__ */ jsxs13("div", { className: "space-y-1 text-xs", children: [
                renderFinancialRows(financialTotals.assetCurrent),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between border-t font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0623\u0635\u0648\u0644 \u0627\u0644\u0645\u062A\u062F\u0627\u0648\u0644\u0629" }),
                  /* @__PURE__ */ jsx16("span", { children: totalCurrentAssets.toFixed(2) })
                ] }),
                renderFinancialRows(financialTotals.assetFixed),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between border-t font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0623\u0635\u0648\u0644 \u0627\u0644\u062B\u0627\u0628\u062A\u0629" }),
                  /* @__PURE__ */ jsx16("span", { children: totalFixedAssets.toFixed(2) })
                ] }),
                financialTotals.otherAssets.length > 0 && /* @__PURE__ */ jsxs13(Fragment4, { children: [
                  /* @__PURE__ */ jsx16("div", { className: "font-bold border-t", children: "\u0623\u0635\u0648\u0644 \u0623\u062E\u0631\u0649" }),
                  renderFinancialRows(financialTotals.otherAssets)
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between bg-blue-50 border p-2 rounded font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0623\u0635\u0648\u0644" }),
                  /* @__PURE__ */ jsxs13("span", { children: [
                    totalAssets.toFixed(2),
                    " ",
                    settings.currency
                  ] })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "space-y-2", children: [
              /* @__PURE__ */ jsx16("h4", { className: "text-xs font-bold text-slate-900 bg-slate-100 p-1.5 rounded border border-slate-300", children: "\u0627\u0644\u062C\u0627\u0646\u0628 \u0627\u0644\u0623\u064A\u0633\u0631: \u0627\u0644\u062E\u0635\u0648\u0645 \u0648\u062D\u0642\u0648\u0642 \u0627\u0644\u0645\u0644\u0643\u064A\u0629" }),
              /* @__PURE__ */ jsxs13("div", { className: "space-y-1 text-xs", children: [
                renderFinancialRows(financialTotals.liabilities),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between border-t font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0627\u0644\u062A\u0632\u0627\u0645\u0627\u062A" }),
                  /* @__PURE__ */ jsx16("span", { children: totalLiabilities.toFixed(2) })
                ] }),
                renderFinancialRows(financialTotals.equity),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0635\u0627\u0641\u064A \u0627\u0644\u0631\u0628\u062D \u0623\u0648 \u0627\u0644\u062E\u0633\u0627\u0631\u0629" }),
                  /* @__PURE__ */ jsx16("span", { children: netProfit.toFixed(2) })
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between border-t font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u062D\u0642\u0648\u0642 \u0627\u0644\u0645\u0644\u0643\u064A\u0629" }),
                  /* @__PURE__ */ jsx16("span", { children: totalEquity.toFixed(2) })
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between bg-blue-50 border p-2 rounded font-bold", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u062E\u0635\u0648\u0645 \u0648\u062D\u0642\u0648\u0642 \u0627\u0644\u0645\u0644\u0643\u064A\u0629" }),
                  /* @__PURE__ */ jsxs13("span", { children: [
                    (totalLiabilities + totalEquity).toFixed(2),
                    " ",
                    settings.currency
                  ] })
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between font-bold " + (Math.abs(financialTotals.balanceDifference) > 5e-3 ? "text-rose-700" : "text-emerald-700"), children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0641\u0631\u0642 \u0627\u0644\u0645\u064A\u0632\u0627\u0646\u064A\u0629" }),
                  /* @__PURE__ */ jsx16("span", { children: financialTotals.balanceDifference.toFixed(2) })
                ] })
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628 \u0627\u0644\u0642\u0627\u0646\u0648\u0646\u064A", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639 \u0627\u0644\u0645\u0627\u0644\u064A", leftLabel: "\u0645\u062C\u0644\u0633 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] }),
        activeReport === "vat" && /* @__PURE__ */ jsxs13("div", { className: "report-a4-container bg-white p-3 sm:p-5 mx-auto print:p-0 print:border-0 print:shadow-none space-y-3", children: [
          /* @__PURE__ */ jsx16(
            PrintHeader,
            {
              title: "\u0625\u0642\u0631\u0627\u0631 \u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0636\u0627\u0641\u0629 \u0627\u0644\u0645\u0639\u062A\u0645\u062F",
              subtitle: `\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0636\u0631\u064A\u0628\u064A: ${settings.taxNumber || "-"}`,
              docDate: (/* @__PURE__ */ new Date()).toISOString().split("T")[0]
            }
          ),
          /* @__PURE__ */ jsxs13("div", { className: "space-y-3 text-xs", children: [
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsxs13("div", { className: "font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300", children: [
                /* @__PURE__ */ jsx16("span", { children: "1. \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A \u0648\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0645\u062E\u0631\u062C\u0627\u062A:" }),
                /* @__PURE__ */ jsxs13("span", { className: "font-mono text-blue-700 font-black", children: [
                  totalOutputVat.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] })
              ] }),
              /* @__PURE__ */ jsxs13("div", { className: "space-y-1 px-2 text-xs", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                  /* @__PURE__ */ jsxs13("span", { children: [
                    "\u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A \u0627\u0644\u062E\u0627\u0636\u0639\u0629 \u0644\u0644\u0646\u0633\u0628\u0629 \u0627\u0644\u0623\u0633\u0627\u0633\u064A\u0629 (",
                    settings.vatRate || 0,
                    "%):"
                  ] }),
                  /* @__PURE__ */ jsxs13("span", { className: "font-mono font-semibold", children: [
                    totalSalesTaxable.toLocaleString("ar-SA"),
                    " ",
                    settings.currency
                  ] })
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0645\u062E\u0631\u062C\u0627\u062A \u0627\u0644\u0645\u0633\u062A\u062D\u0642\u0629:" }),
                  /* @__PURE__ */ jsxs13("span", { className: "font-mono font-semibold text-blue-600", children: [
                    totalOutputVat.toLocaleString("ar-SA"),
                    " ",
                    settings.currency
                  ] })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { children: [
              /* @__PURE__ */ jsxs13("div", { className: "font-bold text-xs text-slate-900 bg-slate-100 p-2 rounded mb-1 flex justify-between border border-slate-300", children: [
                /* @__PURE__ */ jsx16("span", { children: "2. \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0648\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0645\u062F\u062E\u0644\u0627\u062A:" }),
                /* @__PURE__ */ jsxs13("span", { className: "font-mono text-emerald-700 font-black", children: [
                  totalInputVat.toLocaleString("ar-SA"),
                  " ",
                  settings.currency
                ] })
              ] }),
              /* @__PURE__ */ jsxs13("div", { className: "space-y-1 px-2 text-xs", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0627\u0644\u062E\u0627\u0636\u0639\u0629 \u0644\u0644\u0646\u0633\u0628\u0629 \u0627\u0644\u0623\u0633\u0627\u0633\u064A\u0629:" }),
                  /* @__PURE__ */ jsxs13("span", { className: "font-mono font-semibold", children: [
                    totalPurchasesTaxable.toLocaleString("ar-SA"),
                    " ",
                    settings.currency
                  ] })
                ] }),
                /* @__PURE__ */ jsxs13("div", { className: "flex justify-between", children: [
                  /* @__PURE__ */ jsx16("span", { children: "\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0645\u062F\u062E\u0644\u0627\u062A \u0627\u0644\u0642\u0627\u0628\u0644\u0629 \u0644\u0644\u062E\u0635\u0645:" }),
                  /* @__PURE__ */ jsxs13("span", { className: "font-mono font-semibold text-emerald-600", children: [
                    totalInputVat.toLocaleString("ar-SA"),
                    " ",
                    settings.currency
                  ] })
                ] })
              ] })
            ] }),
            /* @__PURE__ */ jsxs13("div", { className: "bg-slate-900 text-white p-2.5 rounded flex justify-between text-xs font-bold", children: [
              /* @__PURE__ */ jsx16("span", { children: "\u0635\u0627\u0641\u064A \u0627\u0644\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0645\u0633\u062A\u062D\u0642\u0629 \u0644\u0644\u0633\u062F\u0627\u062F:" }),
              /* @__PURE__ */ jsxs13("span", { className: "font-mono font-black text-amber-400", children: [
                netVatPayable.toLocaleString("ar-SA"),
                " ",
                settings.currency
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsx16(ReportSignatures, { rightLabel: "\u0625\u0639\u062F\u0627\u062F \u0645\u0633\u0624\u0648\u0644 \u0627\u0644\u0636\u0631\u0627\u0626\u0628", centerLabel: "\u0627\u0644\u0645\u0631\u0627\u062C\u0639 \u0627\u0644\u0642\u0627\u0646\u0648\u0646\u064A", leftLabel: "\u0627\u0644\u0645\u0641\u0648\u0636 \u0628\u0627\u0644\u062A\u0648\u0642\u064A\u0639 \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F" })
        ] })
      ] }) })
    ] }),
    previewModalImage && /* @__PURE__ */ jsx16(
      "div",
      {
        className: "fixed inset-0 z-[150] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150 print:hidden",
        onClick: () => setPreviewModalImage(null),
        children: /* @__PURE__ */ jsxs13(
          "div",
          {
            className: "bg-white rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden border border-slate-300 animate-in zoom-in-95 duration-150",
            onClick: (e) => e.stopPropagation(),
            children: [
              /* @__PURE__ */ jsxs13("div", { className: "p-3.5 bg-slate-900 text-white flex items-center justify-between", children: [
                /* @__PURE__ */ jsxs13("div", { className: "flex items-center gap-2", children: [
                  /* @__PURE__ */ jsx16(ImageIcon, { className: "w-4 h-4 text-purple-400" }),
                  /* @__PURE__ */ jsx16("span", { className: "font-bold text-sm truncate", children: previewModalImage.name })
                ] }),
                /* @__PURE__ */ jsx16(
                  "button",
                  {
                    type: "button",
                    onClick: () => setPreviewModalImage(null),
                    className: "p-1 rounded-lg hover:bg-white/20 text-slate-300 hover:text-white cursor-pointer",
                    children: /* @__PURE__ */ jsx16(X2, { className: "w-5 h-5" })
                  }
                )
              ] }),
              /* @__PURE__ */ jsx16("div", { className: "p-4 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-hidden", children: /* @__PURE__ */ jsx16(
                "img",
                {
                  src: previewModalImage.url,
                  alt: previewModalImage.name,
                  className: "max-h-[70vh] max-w-full object-contain rounded-lg shadow-lg"
                }
              ) }),
              /* @__PURE__ */ jsxs13("div", { className: "p-3 bg-slate-100 border-t border-slate-200 flex items-center justify-between text-xs", children: [
                /* @__PURE__ */ jsx16("span", { className: "text-slate-600 font-medium", children: "\u0635\u0648\u0631\u0629 \u0645\u0635\u063A\u0631\u0629 \u0644\u0628\u0646\u062F \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0641\u064A \u0643\u0634\u0641 \u0627\u0644\u062D\u0633\u0627\u0628" }),
                /* @__PURE__ */ jsx16(
                  "button",
                  {
                    type: "button",
                    onClick: () => setPreviewModalImage(null),
                    className: "px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg cursor-pointer transition-colors",
                    children: "\u0625\u063A\u0644\u0627\u0642"
                  }
                )
              ] })
            ]
          }
        )
      }
    )
  ] });
};

// src/components/common/ReportPdfButton.tsx
init_reportPdfEngine();
import { useRef as useRef8, useState as useState6 } from "react";
import { FileDown } from "lucide-react";
import { jsx as jsx17, jsxs as jsxs14 } from "react/jsx-runtime";
function ReportPdfButton({ filename, selector, scope, paper = "a4", compact, numberPages, includeFormValues, className }) {
  const [busy, setBusy] = useState6(false);
  const running = useRef8(false);
  const button = useRef8(null);
  const save = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const parent = scope ? button.current?.closest(scope) : document;
      if (!parent) throw Error("\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u0645\u0633\u062A\u0646\u062F.");
      const root = parent instanceof HTMLElement && parent.matches(selector) ? parent : requirePdfRoot(selector, parent);
      const ready = await waitForStatementPrintPhotos();
      if (!ready && !window.confirm("\u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0628\u0639\u0636 \u0627\u0644\u0635\u0648\u0631 \u0627\u0644\u0623\u0635\u0644\u064A\u0629. \u0647\u0644 \u062A\u0631\u064A\u062F \u0627\u0644\u062D\u0641\u0638 \u0628\u0627\u0644\u0635\u0648\u0631 \u0627\u0644\u0645\u062A\u0627\u062D\u0629\u061F")) return;
      await saveReportPdf(root, { filename, paper, compact, numberPages, includeFormValues });
    } catch (error) {
      console.error("Local document PDF export failed", error);
      alert("\u062A\u0639\u0630\u0651\u0631 \u062D\u0641\u0638 PDF. \u0644\u0645 \u062A\u062A\u063A\u064A\u0631 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A\u0629. " + (error instanceof Error ? error.message : ""));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return /* @__PURE__ */ jsxs14(
    "button",
    {
      ref: button,
      type: "button",
      disabled: busy,
      onClick: () => void save(),
      title: "\u062D\u0641\u0638 PDF \u0645\u0637\u0627\u0628\u0642 \u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u062D\u0627\u0644\u064A\u0629",
      className: className || "print:hidden inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg disabled:opacity-50",
      children: [
        /* @__PURE__ */ jsx17(FileDown, { className: "w-4 h-4" }),
        busy ? "\u062C\u0627\u0631\u064D \u0625\u0646\u0634\u0627\u0621 PDF\u2026" : "\u062D\u0641\u0638 PDF"
      ]
    }
  );
}

// src/components/PurchasePrintModal.tsx
import { Printer as Printer2, X as X3, Truck as Truck3, RotateCcw } from "lucide-react";
import { Fragment as Fragment5, jsx as jsx18, jsxs as jsxs15 } from "react/jsx-runtime";
var PurchasePrintModal = () => {
  const {
    selectedPurchaseForPrint,
    setSelectedPurchaseForPrint,
    selectedReturnForPrint,
    setSelectedReturnForPrint,
    settings,
    purchases,
    purchaseReturns
  } = useAccounting();
  if (!selectedPurchaseForPrint && !selectedReturnForPrint) return null;
  const isReturn = !!selectedReturnForPrint;
  const data = selectedReturnForPrint && purchaseReturns.find((p) => p.id === selectedReturnForPrint.id) || selectedReturnForPrint || purchases.find((p) => p.id === selectedPurchaseForPrint?.id) || selectedPurchaseForPrint;
  const pendingPurchase = ("returnNumber" in data ? data.returnNumber : data.invoiceNumber).startsWith("TEMP-");
  const handlePrint = () => {
    if (pendingPurchase) return;
    window.print();
  };
  const handleClose = () => {
    if (isReturn) {
      setSelectedReturnForPrint(null);
    } else {
      setSelectedPurchaseForPrint(null);
    }
  };
  const currencySymbol = data.currencySymbol || settings.currency || "\u20AA";
  const totalInWords = tafqeet(data.totalAmount, "\u0634\u064A\u0643\u0644", "\u0623\u063A\u0648\u0631\u0629");
  return /* @__PURE__ */ jsx18("div", { "data-pdf-document": true, className: "fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto print:p-0 print:m-0 print:bg-white print:static print:overflow-visible print-modal-container", children: /* @__PURE__ */ jsxs15("div", { className: "bg-white rounded-xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden my-auto print:shadow-none print:border-none print:max-w-none print:w-full print:rounded-none print:overflow-visible", children: [
    /* @__PURE__ */ jsxs15("div", { className: "bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between print:hidden", children: [
      /* @__PURE__ */ jsxs15("div", { className: "flex items-center gap-2", children: [
        isReturn ? /* @__PURE__ */ jsx18(RotateCcw, { className: "w-5 h-5 text-amber-400" }) : /* @__PURE__ */ jsx18(Truck3, { className: "w-5 h-5 text-blue-400" }),
        /* @__PURE__ */ jsx18("h2", { className: "font-bold text-sm", children: isReturn ? `\u0637\u0628\u0627\u0639\u0629 \u0625\u0634\u0639\u0627\u0631 \u0645\u062F\u064A\u0646 / \u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A - ${data.returnNumber}` : `\u0637\u0628\u0627\u0639\u0629 \u0641\u0627\u062A\u0648\u0631\u0629 \u062A\u0648\u0631\u064A\u062F \u0645\u0634\u062A\u0631\u064A\u0627\u062A - ${data.invoiceNumber}` })
      ] }),
      /* @__PURE__ */ jsxs15("div", { className: "flex items-center gap-2", children: [
        !pendingPurchase && /* @__PURE__ */ jsx18(ReportPdfButton, { filename: documentPdfFilename(isReturn ? "\u0645\u0631\u062A\u062C\u0639 \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A", data.returnNumber || data.invoiceNumber, data.supplierName, data.date), selector: "[data-pdf-document]", scope: "[data-pdf-document]" }),
        /* @__PURE__ */ jsxs15(
          "button",
          {
            disabled: pendingPurchase,
            onClick: handlePrint,
            className: "px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs",
            children: [
              /* @__PURE__ */ jsx18(Printer2, { className: "w-4 h-4" }),
              /* @__PURE__ */ jsx18("span", { children: "\u0637\u0628\u0627\u0639\u0629 (A4)" })
            ]
          }
        ),
        /* @__PURE__ */ jsx18(
          "button",
          {
            onClick: handleClose,
            className: "p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer",
            title: "\u0625\u063A\u0644\u0627\u0642",
            children: /* @__PURE__ */ jsx18(X3, { className: "w-5 h-5" })
          }
        )
      ] })
    ] }),
    pendingPurchase && /* @__PURE__ */ jsx18("div", { role: "status", className: "p-3 font-bold bg-amber-50 text-amber-800 print:hidden", children: "\u0645\u062D\u0641\u0648\u0638\u0629 \u0645\u062D\u0644\u064A\u064B\u0627\u061B \u064A\u0646\u062A\u0638\u0631 \u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0631\u0633\u0645\u064A \u0642\u0628\u0644 \u0627\u0644\u0637\u0628\u0627\u0639\u0629." }),
    /* @__PURE__ */ jsxs15("div", { className: "purchase-invoice-paper p-6 sm:p-8 space-y-5 text-slate-800 text-xs print:p-4 print:space-y-4 font-sans", dir: "rtl", children: [
      /* @__PURE__ */ jsx18(
        PrintHeader,
        {
          title: isReturn ? "\u0625\u0634\u0639\u0627\u0631 \u0645\u062F\u064A\u0646 / \u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u062A\u0648\u0631\u064A\u062F \u0645\u0648\u0627\u062F \u062E\u0627\u0645 \u0648\u0645\u0633\u062A\u0644\u0632\u0645\u0627\u062A",
          subtitle: isReturn ? "Debit Note / Purchase Return" : "Purchase Invoice / Raw Materials",
          docNumber: data.returnNumber || data.invoiceNumber,
          docDate: data.date,
          badge: isReturn ? "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A",
          extraMeta: /* @__PURE__ */ jsxs15("div", { children: [
            /* @__PURE__ */ jsx18("span", { className: "text-slate-400", children: "\u0627\u0644\u0639\u0645\u0644\u0629: " }),
            /* @__PURE__ */ jsxs15("span", { children: [
              data.currency || "ILS",
              " (",
              currencySymbol,
              ")"
            ] }),
            data.exchangeRate && data.exchangeRate !== 1 && /* @__PURE__ */ jsxs15("div", { children: [
              "\u0633\u0639\u0631 \u0627\u0644\u0635\u0631\u0641: ",
              data.exchangeRate
            ] })
          ] })
        }
      ),
      data.warehouseName && /* @__PURE__ */ jsxs15("div", { className: "border border-slate-200 rounded px-3 py-2", children: [
        "\u0627\u0644\u0641\u0631\u0639: ",
        data.branchName,
        " \u2014 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639: ",
        data.warehouseName
      ] }),
      /* @__PURE__ */ jsxs15("div", { className: "bg-slate-50 p-3 rounded-lg border border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-3", children: [
        /* @__PURE__ */ jsxs15("div", { children: [
          /* @__PURE__ */ jsxs15("span", { className: "text-[9px] text-slate-400 font-light font-semibold block", children: [
            data.counterpartyType === "employee" ? "\u0627\u0644\u0645\u0648\u0638\u0641" : data.counterpartyType === "customer" ? "\u0627\u0644\u0639\u0645\u064A\u0644" : "\u0627\u0644\u0645\u0648\u0631\u062F / \u0627\u0644\u062C\u0647\u0629 \u0627\u0644\u0645\u0648\u0631\u062F\u0629",
            ":"
          ] }),
          /* @__PURE__ */ jsx18("span", { className: "font-bold text-slate-900 text-xs", children: data.supplierName })
        ] }),
        isReturn ? /* @__PURE__ */ jsxs15(Fragment5, { children: [
          /* @__PURE__ */ jsxs15("div", { children: [
            /* @__PURE__ */ jsx18("span", { className: "text-[9px] text-slate-400 font-light font-semibold block", children: "\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u0627\u0644\u0645\u0631\u062C\u0639\u064A\u0629:" }),
            /* @__PURE__ */ jsx18("span", { className: "font-mono text-slate-800", children: data.purchaseInvoiceNumber || "\u0634\u0631\u0627\u0621 \u0645\u0628\u0627\u0634\u0631" })
          ] }),
          /* @__PURE__ */ jsxs15("div", { children: [
            /* @__PURE__ */ jsx18("span", { className: "text-[9px] text-slate-400 font-light font-semibold block", children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u062A\u0633\u0648\u064A\u0629:" }),
            /* @__PURE__ */ jsx18("span", { className: "font-semibold text-slate-800", children: ["cash_refund", "bank_refund"].includes(data.settlementType) ? "\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0646\u0642\u062F\u064A / \u0628\u0646\u0643\u064A" : "\u062A\u0633\u0648\u064A\u0629 \u0639\u0644\u0649 \u062D\u0633\u0627\u0628 \u0627\u0644\u0637\u0631\u0641" })
          ] })
        ] }) : /* @__PURE__ */ jsxs15(Fragment5, { children: [
          /* @__PURE__ */ jsxs15("div", { children: [
            /* @__PURE__ */ jsx18("span", { className: "text-[9px] text-slate-400 font-light font-semibold block", children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0633\u062F\u0627\u062F \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629:" }),
            /* @__PURE__ */ jsx18("span", { className: "font-semibold text-slate-800", children: data.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B \u0645\u0646 \u0627\u0644\u0635\u0646\u062F\u0648\u0642" : data.paymentMethod === "bank_transfer" ? "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A" : "\u0622\u062C\u0644 \u0639\u0644\u0649 \u0627\u0644\u062D\u0633\u0627\u0628" })
          ] }),
          /* @__PURE__ */ jsxs15("div", { children: [
            /* @__PURE__ */ jsx18("span", { className: "text-[9px] text-slate-400 font-light font-semibold block", children: "\u062D\u0627\u0644\u0629 \u0627\u0644\u062F\u0641\u0639:" }),
            /* @__PURE__ */ jsx18("span", { className: "font-semibold text-slate-800", children: data.paidAmount >= data.totalAmount ? "\u0645\u0633\u062F\u062F\u0629 \u0628\u0627\u0644\u0643\u0627\u0645\u0644" : data.paidAmount > 0 ? `\u0645\u062F\u0641\u0648\u0639 \u062C\u0632\u0626\u064A (${data.paidAmount} ${currencySymbol})` : "\u0622\u062C\u0644\u0629" })
          ] })
        ] })
      ] }),
      /* @__PURE__ */ jsx18("div", { className: "border border-slate-200 rounded-lg overflow-hidden", children: /* @__PURE__ */ jsxs15("table", { className: "w-full text-right border-collapse text-xs", children: [
        /* @__PURE__ */ jsx18("thead", { children: /* @__PURE__ */ jsxs15("tr", { className: "bg-slate-100 text-slate-800 font-bold border-b border-slate-200", children: [
          /* @__PURE__ */ jsx18("th", { className: "py-2 px-3 w-10 text-center", children: "\u0645" }),
          /* @__PURE__ */ jsx18("th", { className: "py-2 px-3", children: "\u0628\u064A\u0627\u0646 \u0627\u0644\u0635\u0646\u0641 \u0648\u0627\u0644\u0645\u0648\u0627\u0635\u0641\u0627\u062A" }),
          /* @__PURE__ */ jsx18("th", { className: "py-2 px-3 w-24 text-center font-mono", children: "\u0627\u0644\u0643\u0645\u064A\u0629" }),
          /* @__PURE__ */ jsxs15("th", { className: "py-2 px-3 w-28 text-left font-mono", children: [
            "\u0633\u0639\u0631 \u0627\u0644\u0648\u062D\u062F\u0629 (",
            currencySymbol,
            ")"
          ] }),
          /* @__PURE__ */ jsxs15("th", { className: "py-2 px-3 w-28 text-left font-mono", children: [
            "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A (",
            currencySymbol,
            ")"
          ] })
        ] }) }),
        /* @__PURE__ */ jsx18("tbody", { className: "divide-y divide-slate-200 text-slate-700", children: data.items.map((it, idx) => /* @__PURE__ */ jsxs15("tr", { className: "hover:bg-slate-50", children: [
          /* @__PURE__ */ jsx18("td", { className: "py-2 px-3 text-center font-mono text-[11px] text-slate-400", children: idx + 1 }),
          /* @__PURE__ */ jsx18("td", { className: "py-2 px-3 font-semibold text-slate-900", children: it.itemName }),
          /* @__PURE__ */ jsx18("td", { className: "py-2 px-3 text-center font-mono font-bold text-slate-800", children: it.quantity }),
          /* @__PURE__ */ jsx18("td", { className: "py-2 px-3 text-left font-mono", children: it.unitPrice.toFixed(2) }),
          /* @__PURE__ */ jsx18("td", { className: "py-2 px-3 text-left font-mono font-bold text-slate-900", children: it.total.toFixed(2) })
        ] }, idx)) })
      ] }) }),
      /* @__PURE__ */ jsxs15("div", { className: "flex flex-col sm:flex-row justify-between items-start gap-4", children: [
        /* @__PURE__ */ jsxs15("div", { className: "flex-1 space-y-1 bg-slate-50 p-3 rounded-lg border border-slate-200 w-full sm:w-auto", children: [
          /* @__PURE__ */ jsx18("span", { className: "font-bold text-slate-700 text-xs block", children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0643\u062A\u0627\u0628\u0629\u064B:" }),
          /* @__PURE__ */ jsx18("p", { className: "font-medium text-slate-800 bg-white p-2 rounded border border-slate-200 text-xs", children: totalInWords }),
          data.notes && /* @__PURE__ */ jsxs15("p", { className: "text-[10px] text-slate-400 font-light pt-1", children: [
            /* @__PURE__ */ jsx18("strong", { children: "\u0645\u0644\u0627\u062D\u0638\u0627\u062A:" }),
            " ",
            data.notes
          ] })
        ] }),
        /* @__PURE__ */ jsxs15("div", { className: "w-full sm:w-64 space-y-1.5 bg-slate-50 p-3 rounded-lg border border-slate-200 font-mono text-xs", children: [
          /* @__PURE__ */ jsxs15("div", { className: "flex justify-between text-slate-600", children: [
            /* @__PURE__ */ jsx18("span", { children: "\u0627\u0644\u0645\u062C\u0645\u0648\u0639 \u0627\u0644\u0641\u0631\u0639\u064A:" }),
            /* @__PURE__ */ jsxs15("span", { className: "font-bold", children: [
              data.subtotal.toFixed(2),
              " ",
              currencySymbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs15("div", { className: "flex justify-between text-slate-600", children: [
            /* @__PURE__ */ jsxs15("span", { children: [
              "\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0636\u0627\u0641\u0629 (",
              data.taxRate || settings.vatRate,
              "%):"
            ] }),
            /* @__PURE__ */ jsxs15("span", { className: "font-bold", children: [
              data.taxAmount.toFixed(2),
              " ",
              currencySymbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs15("div", { className: "flex justify-between text-slate-900 font-black pt-1.5 border-t border-slate-300 text-sm", children: [
            /* @__PURE__ */ jsx18("span", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0646\u0647\u0627\u0626\u064A:" }),
            /* @__PURE__ */ jsxs15("span", { className: "text-blue-700", children: [
              data.totalAmount.toFixed(2),
              " ",
              currencySymbol
            ] })
          ] }),
          !isReturn && data.paidAmount !== void 0 && /* @__PURE__ */ jsxs15(Fragment5, { children: [
            /* @__PURE__ */ jsxs15("div", { className: "flex justify-between text-emerald-700 pt-1 border-t border-slate-200 text-xs", children: [
              /* @__PURE__ */ jsx18("span", { children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u0633\u062F\u062F:" }),
              /* @__PURE__ */ jsxs15("span", { children: [
                data.paidAmount.toFixed(2),
                " ",
                currencySymbol
              ] })
            ] }),
            /* @__PURE__ */ jsxs15("div", { className: "flex justify-between text-amber-800 font-bold text-xs", children: [
              /* @__PURE__ */ jsx18("span", { children: "\u0627\u0644\u0645\u062A\u0628\u0642\u064A \u0644\u0644\u0637\u0631\u0641:" }),
              /* @__PURE__ */ jsxs15("span", { children: [
                (data.totalAmount - data.paidAmount).toFixed(2),
                " ",
                currencySymbol
              ] })
            ] })
          ] })
        ] })
      ] }),
      /* @__PURE__ */ jsxs15("div", { "data-invoice-footer": true, className: "purchase-invoice-signatures mt-8 pt-6 border-t border-slate-300 grid grid-cols-4 gap-4 text-center text-xs", children: [
        /* @__PURE__ */ jsxs15("div", { className: "space-y-2", children: [
          /* @__PURE__ */ jsx18("span", { className: "font-bold text-slate-700 block", children: "\u0623\u0645\u064A\u0646 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639" }),
          /* @__PURE__ */ jsx18("div", { className: "h-16 flex items-end justify-center", children: /* @__PURE__ */ jsx18("div", { className: "border-b border-dashed border-slate-400 w-24 mx-auto" }) })
        ] }),
        /* @__PURE__ */ jsxs15("div", { className: "report-stamp-column space-y-2", children: [
          /* @__PURE__ */ jsx18("span", { className: "report-stamp-label font-bold text-slate-700 block", children: "\u0627\u0644\u062E\u062A\u0645 \u0627\u0644\u0631\u0633\u0645\u064A" }),
          settings.stampUrl ? /* @__PURE__ */ jsx18("div", { className: "report-stamp-art min-h-[4.2cm] flex items-center justify-center", children: /* @__PURE__ */ jsx18(OfficialStamp, {}) }) : /* @__PURE__ */ jsx18("div", { className: "h-16 flex items-end justify-center", children: /* @__PURE__ */ jsx18("div", { className: "border-b border-dashed border-slate-400 w-24 mx-auto" }) })
        ] }),
        /* @__PURE__ */ jsxs15("div", { className: "space-y-2", children: [
          /* @__PURE__ */ jsx18("span", { className: "font-bold text-slate-700 block", children: "\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 / \u0627\u0644\u0645\u062D\u0627\u0633\u0628" }),
          settings.signatureUrl ? /* @__PURE__ */ jsx18("div", { className: "h-16 flex items-end justify-center", children: /* @__PURE__ */ jsx18("img", { src: settings.signatureUrl, alt: "Signature", className: "max-h-full object-contain mix-blend-multiply opacity-80" }) }) : /* @__PURE__ */ jsx18("div", { className: "h-16 flex items-end justify-center", children: /* @__PURE__ */ jsx18("div", { className: "border-b border-dashed border-slate-400 w-24 mx-auto" }) })
        ] }),
        /* @__PURE__ */ jsxs15("div", { className: "space-y-2", children: [
          /* @__PURE__ */ jsx18("span", { className: "font-bold text-slate-700 block", children: "\u0627\u0644\u0637\u0631\u0641 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A" }),
          /* @__PURE__ */ jsx18("div", { className: "h-16 flex items-end justify-center", children: /* @__PURE__ */ jsx18("div", { className: "border-b border-dashed border-slate-400 w-24 mx-auto" }) })
        ] })
      ] })
    ] })
  ] }) });
};

// src/components/common/EntitySelect.tsx
import React11, { useMemo as useMemo3 } from "react";
import { jsx as jsx19 } from "react/jsx-runtime";

// src/components/SalesReturnsView.tsx
import React12, { useState as useState7, useMemo as useMemo4 } from "react";
import {
  RotateCcw as RotateCcw2,
  Plus as Plus2,
  Search as Search3,
  Printer as Printer3,
  Trash2,
  CheckCircle2,
  X as X4,
  Package as Package2,
  Filter as Filter2
} from "lucide-react";
import { jsx as jsx20, jsxs as jsxs16 } from "react/jsx-runtime";
var SalesReturnPrintModal = () => {
  const { selectedSalesReturnForPrint: selection, setSelectedSalesReturnForPrint, salesReturns, settings, currentUser } = useAccounting();
  const selectedSalesReturnForPrint = salesReturns.find((r) => r.id === selection?.id) || selection;
  if (!selectedSalesReturnForPrint) return null;
  const pending2 = selectedSalesReturnForPrint.returnNumber.startsWith("TEMP-");
  return /* @__PURE__ */ jsx20("div", { "data-pdf-document": true, className: "fixed inset-0 z-[100] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto print:p-0 print:bg-white print:static print:h-auto", children: /* @__PURE__ */ jsxs16("div", { className: "bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh] print:max-h-none print:shadow-none print:border-none print:w-full", children: [
    /* @__PURE__ */ jsxs16("div", { className: "bg-slate-900 text-white px-5 py-3 flex items-center justify-between print:hidden", children: [
      /* @__PURE__ */ jsxs16("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ jsx20(RotateCcw2, { className: "w-5 h-5 text-rose-400" }),
        /* @__PURE__ */ jsx20("h3", { className: "font-bold text-sm", children: "\u0645\u0639\u0627\u064A\u0646\u0629 \u0648\u0637\u0628\u0627\u0639\u0629 \u0625\u0634\u0639\u0627\u0631 \u062F\u0627\u0626\u0646 \u0636\u0631\u064A\u0628\u064A (\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A)" }),
        /* @__PURE__ */ jsx20("span", { className: "font-mono text-xs bg-slate-800 text-slate-200 px-2 py-0.5 rounded border border-slate-700", children: selectedSalesReturnForPrint.returnNumber })
      ] }),
      /* @__PURE__ */ jsxs16("div", { className: "flex items-center gap-2", children: [
        !pending2 && /* @__PURE__ */ jsx20(ReportPdfButton, { filename: documentPdfFilename("\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A", selectedSalesReturnForPrint.returnNumber, selectedSalesReturnForPrint.customerName, selectedSalesReturnForPrint.date), selector: "[data-pdf-document]", scope: "[data-pdf-document]" }),
        /* @__PURE__ */ jsxs16(
          "button",
          {
            disabled: pending2,
            onClick: () => {
              if (!pending2) window.print();
            },
            className: "bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer",
            children: [
              /* @__PURE__ */ jsx20(Printer3, { className: "w-4 h-4" }),
              /* @__PURE__ */ jsx20("span", { children: "\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0625\u0634\u0639\u0627\u0631" })
            ]
          }
        ),
        /* @__PURE__ */ jsx20(
          "button",
          {
            onClick: () => setSelectedSalesReturnForPrint(null),
            className: "text-slate-400 hover:text-white p-1",
            children: /* @__PURE__ */ jsx20(X4, { className: "w-5 h-5" })
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ jsxs16("div", { className: "sales-return-print-paper p-8 space-y-6 text-slate-800 print:p-6 overflow-y-auto font-sans", dir: "rtl", children: [
      /* @__PURE__ */ jsx20(
        PrintHeader,
        {
          title: "\u0625\u0634\u0639\u0627\u0631 \u062F\u0627\u0626\u0646 \u0636\u0631\u064A\u0628\u064A / \u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0628\u064A\u0639\u0627\u062A",
          subtitle: "Tax Credit Note - Sales Return",
          docNumber: selectedSalesReturnForPrint.returnNumber,
          docDate: selectedSalesReturnForPrint.date,
          badge: pending2 ? "\u0628\u0627\u0646\u062A\u0638\u0627\u0631 \u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0631\u0633\u0645\u064A" : "\u0625\u0634\u0639\u0627\u0631 \u062F\u0627\u0626\u0646 \u0636\u0631\u064A\u0628\u064A \u0645\u0639\u062A\u0645\u062F"
        }
      ),
      /* @__PURE__ */ jsxs16("div", { className: "grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-lg border border-slate-200 text-xs", children: [
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "text-slate-400 block text-[10px]", children: "\u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F / \u0627\u0644\u0639\u0645\u064A\u0644:" }),
          /* @__PURE__ */ jsx20("strong", { className: "text-slate-900 text-sm", children: selectedSalesReturnForPrint.customerName })
        ] }),
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "text-slate-400 block text-[10px]", children: "\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0645\u0631\u062C\u0639\u064A\u0629:" }),
          /* @__PURE__ */ jsx20("strong", { className: "text-slate-900 font-mono", children: selectedSalesReturnForPrint.invoiceNumber ? `#${selectedSalesReturnForPrint.invoiceNumber}` : "\u0645\u0631\u062A\u062C\u0639 \u0628\u0636\u0627\u0639\u0629 \u0645\u0628\u0627\u0634\u0631" })
        ] }),
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "text-slate-400 block text-[10px]", children: "\u0646\u0648\u0639 \u062A\u0633\u0648\u064A\u0629 \u0627\u0644\u0625\u0631\u062C\u0627\u0639:" }),
          /* @__PURE__ */ jsx20("span", { className: "font-medium text-slate-800", children: selectedSalesReturnForPrint.settlementType === "credit_balance" ? "\u0642\u064A\u062F \u0643\u0631\u0635\u064A\u062F \u062F\u0627\u0626\u0646 \u0641\u064A \u062D\u0633\u0627\u0628 \u0627\u0644\u0639\u0645\u064A\u0644" : selectedSalesReturnForPrint.settlementType === "cash_refund" ? "\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0646\u0642\u062F\u064A \u0641\u0648\u0631\u064A" : "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A \u0645\u0633\u062A\u0631\u062F" })
        ] }),
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "text-slate-400 block text-[10px]", children: "\u0627\u0644\u0641\u0631\u0639 \u0648\u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645:" }),
          /* @__PURE__ */ jsx20("span", { className: "text-slate-700", children: currentUser?.fullName || "\u0627\u0644\u0643\u0627\u0634\u064A\u0631" })
        ] })
      ] }),
      /* @__PURE__ */ jsx20("div", { className: "border border-slate-200 rounded-lg overflow-hidden", children: /* @__PURE__ */ jsxs16("table", { className: "w-full text-right text-xs", children: [
        /* @__PURE__ */ jsx20("thead", { className: "bg-slate-100 text-slate-700 font-bold border-b border-slate-200", children: /* @__PURE__ */ jsxs16("tr", { children: [
          /* @__PURE__ */ jsx20("th", { className: "p-2.5", children: "\u0645" }),
          /* @__PURE__ */ jsx20("th", { className: "p-2.5", children: "\u0627\u0644\u0635\u0646\u0641 / \u0627\u0644\u0628\u064A\u0627\u0646 \u0627\u0644\u0645\u0631\u062A\u062C\u0639" }),
          /* @__PURE__ */ jsx20("th", { className: "p-2.5 text-center", children: "\u0627\u0644\u0643\u0645\u064A\u0629" }),
          /* @__PURE__ */ jsx20("th", { className: "p-2.5 text-left", children: "\u0633\u0639\u0631 \u0627\u0644\u0648\u062D\u062F\u0629" }),
          /* @__PURE__ */ jsx20("th", { className: "p-2.5 text-left", children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0635\u0627\u0641\u064A" }),
          /* @__PURE__ */ jsx20("th", { className: "p-2.5", children: "\u0633\u0628\u0628 \u0627\u0644\u0625\u0631\u062C\u0627\u0639" })
        ] }) }),
        /* @__PURE__ */ jsx20("tbody", { className: "divide-y divide-slate-100", children: selectedSalesReturnForPrint.items?.map((it, idx) => /* @__PURE__ */ jsxs16("tr", { children: [
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 text-slate-500 font-mono", children: idx + 1 }),
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 font-semibold text-slate-800", children: it.itemName }),
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 text-center font-mono font-bold", children: it.quantity }),
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 text-left font-mono", children: it.unitPrice.toFixed(2) }),
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 text-left font-mono font-bold", children: it.total.toFixed(2) }),
          /* @__PURE__ */ jsx20("td", { className: "p-2.5 text-slate-500 text-[11px]", children: it.reason || "-" })
        ] }, idx)) })
      ] }) }),
      /* @__PURE__ */ jsx20("div", { className: "flex justify-end", children: /* @__PURE__ */ jsxs16("div", { className: "w-72 bg-slate-50 p-4 rounded-lg border border-slate-200 space-y-2 text-xs", children: [
        /* @__PURE__ */ jsxs16("div", { className: "flex justify-between text-slate-600", children: [
          /* @__PURE__ */ jsx20("span", { children: "\u0627\u0644\u0645\u062C\u0645\u0648\u0639 \u0627\u0644\u0635\u0627\u0641\u064A:" }),
          /* @__PURE__ */ jsxs16("span", { className: "font-mono font-bold", children: [
            selectedSalesReturnForPrint.subtotal.toFixed(2),
            " ",
            settings.currency
          ] })
        ] }),
        /* @__PURE__ */ jsxs16("div", { className: "flex justify-between text-slate-600", children: [
          /* @__PURE__ */ jsxs16("span", { children: [
            "\u0636\u0631\u064A\u0628\u0629 \u0627\u0644\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0636\u0627\u0641\u0629 (",
            selectedSalesReturnForPrint.taxRate,
            "%):"
          ] }),
          /* @__PURE__ */ jsxs16("span", { className: "font-mono font-bold", children: [
            selectedSalesReturnForPrint.taxAmount.toFixed(2),
            " ",
            settings.currency
          ] })
        ] }),
        /* @__PURE__ */ jsxs16("div", { className: "border-t border-slate-300 pt-2 flex justify-between font-bold text-sm text-slate-900", children: [
          /* @__PURE__ */ jsx20("span", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0645\u0633\u062A\u062D\u0642 \u0644\u0644\u062F\u0627\u0626\u0646:" }),
          /* @__PURE__ */ jsxs16("span", { className: "font-mono text-rose-700", children: [
            selectedSalesReturnForPrint.totalAmount.toFixed(2),
            " ",
            settings.currency
          ] })
        ] })
      ] }) }),
      /* @__PURE__ */ jsxs16("div", { className: "bg-slate-50 p-2.5 rounded border border-slate-200 text-xs", children: [
        /* @__PURE__ */ jsx20("span", { className: "text-slate-500", children: "\u0627\u0644\u0645\u0628\u0644\u063A \u0643\u062A\u0627\u0628\u0629\u064B: " }),
        /* @__PURE__ */ jsx20("strong", { className: "text-slate-800", children: tafqeet(selectedSalesReturnForPrint.totalAmount, settings.currency || "\u0631\u064A\u0627\u0644 \u0633\u0639\u0648\u062F\u064A", "\u0647\u0644\u0644\u0629") })
      ] }),
      selectedSalesReturnForPrint.notes && /* @__PURE__ */ jsxs16("div", { className: "text-xs text-slate-600", children: [
        /* @__PURE__ */ jsx20("span", { className: "font-semibold", children: "\u0645\u0644\u0627\u062D\u0638\u0627\u062A: " }),
        /* @__PURE__ */ jsx20("span", { children: selectedSalesReturnForPrint.notes })
      ] }),
      /* @__PURE__ */ jsxs16("div", { className: "grid grid-cols-3 gap-8 pt-8 text-center text-xs text-slate-600 border-t border-slate-200", children: [
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "block font-semibold mb-8", children: "\u0627\u0644\u0645\u062D\u0627\u0633\u0628 / \u0627\u0644\u0643\u0627\u0634\u064A\u0631" }),
          /* @__PURE__ */ jsx20("span", { className: "border-t border-slate-400 block pt-1", children: "\u0627\u0644\u062A\u0648\u0642\u064A\u0639: ....................." })
        ] }),
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "block font-semibold mb-8", children: "\u0623\u0645\u064A\u0646 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639" }),
          /* @__PURE__ */ jsx20("span", { className: "border-t border-slate-400 block pt-1", children: "\u0627\u0633\u062A\u0644\u0627\u0645 \u0627\u0644\u0628\u0636\u0627\u0639\u0629: ....................." })
        ] }),
        /* @__PURE__ */ jsxs16("div", { children: [
          /* @__PURE__ */ jsx20("span", { className: "block font-semibold mb-8", children: "\u0627\u0644\u0639\u0645\u064A\u0644 / \u0627\u0644\u0645\u0633\u062A\u0644\u0645" }),
          /* @__PURE__ */ jsx20("span", { className: "border-t border-slate-400 block pt-1", children: "\u0627\u0644\u062A\u0648\u0642\u064A\u0639: ....................." })
        ] })
      ] })
    ] })
  ] }) });
};

// src/components/VoucherPrintModal.tsx
init_reportPdfEngine();

// src/utils/voucherOutputAfterSave.ts
var pending = null;
function consumePostedVoucherOutput(id) {
  if (!pending || pending.id !== id) return null;
  const value = pending;
  pending = null;
  return Date.now() - value.createdAt <= 12e4 ? value.action : null;
}

// src/components/VoucherPrintModal.tsx
import { useEffect as useEffect7, useState as useState8 } from "react";
import { Printer as Printer4, X as X5, Receipt as Receipt2 } from "lucide-react";
import { jsx as jsx21, jsxs as jsxs17 } from "react/jsx-runtime";
var VoucherPrintModal = () => {
  const { selectedVoucherForPrint, setSelectedVoucherForPrint, settings, treasuries, parties, vouchers } = useAccounting();
  const [outputError, setOutputError] = useState8("");
  const voucherId = selectedVoucherForPrint?.id;
  useEffect7(() => {
    setOutputError("");
    if (!voucherId) return;
    const action = consumePostedVoucherOutput(voucherId);
    if (!action || action === "preview") return;
    let cancelled = false;
    const renderOutput = async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      if (cancelled) return;
      const root = requirePdfRoot(".voucher-print-sheets", document);
      if (action === "print") {
        await printReportSurface(root);
        return;
      }
      const confirmed = selectedVoucherForPrint;
      if (!confirmed || confirmed.id !== voucherId) throw Error("PRINT_VOUCHER_CHANGED");
      if (!await waitForStatementPrintPhotos())
        throw Error("\u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0635\u0648\u0631 \u0627\u0644\u0645\u0633\u062A\u0646\u062F. \u064A\u0645\u0643\u0646\u0643 \u062D\u0641\u0638 PDF \u0645\u0646 \u0632\u0631 \u0627\u0644\u0645\u0639\u0627\u064A\u0646\u0629.");
      await saveReportPdf(root, {
        filename: documentPdfFilename(
          confirmed.type === "payment" ? "\u0633\u0646\u062F \u0635\u0631\u0641" : "\u0633\u0646\u062F \u0642\u0628\u0636",
          displayVoucherNumber(confirmed, vouchers),
          void 0,
          confirmed.date
        ),
        paper: "a4"
      });
    };
    void renderOutput().catch((error) => {
      if (cancelled) return;
      console.error("Voucher already posted; output failed", error);
      setOutputError("\u062A\u0645 \u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0633\u0646\u062F \u0645\u062D\u0627\u0633\u0628\u064A\u064B\u0627\u060C \u0644\u0643\u0646 \u0625\u062E\u0631\u0627\u062C " + (action === "pdf" ? "PDF" : "\u0627\u0644\u0637\u0628\u0627\u0639\u0629") + " \u0644\u0645 \u064A\u0643\u062A\u0645\u0644. \u0627\u0633\u062A\u062E\u062F\u0645 \u0632\u0631 \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0623\u0648 \u062D\u0641\u0638 PDF \u0647\u0646\u0627 \u062F\u0648\u0646 \u0625\u0639\u0627\u062F\u0629 \u062D\u0641\u0638 \u0627\u0644\u0639\u0645\u0644\u064A\u0629.");
    });
    return () => {
      cancelled = true;
    };
  }, [voucherId]);
  if (!selectedVoucherForPrint) return null;
  const voucher = selectedVoucherForPrint;
  const isPayment = voucher.type === "payment";
  const party = parties.find((p) => p.id === voucher.partyId);
  const treasury = treasuries.find((t) => t.accountCode === voucher.accountCode || t.accountCode === voucher.treasuryAccountCode);
  const treasuryName2 = treasury?.name || (voucher.paymentMethod === "cash" ? "\u0627\u0644\u0635\u0646\u062F\u0648\u0642 \u0627\u0644\u0631\u0626\u064A\u0633\u064A" : "\u0627\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0628\u0646\u0643\u064A");
  const voucherNote = voucher.description?.trim() || "";
  const receiptNote = (voucher.paymentNotes || voucher.transferReference || "").trim();
  const paymentDetailNote = isPayment ? String(voucher.paymentNotes || "").trim() : receiptNote;
  const receiptPaymentLabel = voucher.paymentMethod === "cash" ? "\u0646\u0642\u062F\u0627\u064B" : voucher.paymentMethod === "cheque" ? `\u0634\u064A\u0643 \u0639\u0644\u0649 (${treasuryName2})` : `\u062D\u0648\u0627\u0644\u0629 \u0639\u0644\u0649 (${treasuryName2})`;
  const getCurrencyNames = (currCode) => {
    switch (currCode) {
      case "USD":
        return { name: "\u062F\u0648\u0644\u0627\u0631 \u0623\u0645\u0631\u064A\u0643\u064A", frac: "\u0633\u0646\u062A" };
      case "JOD":
        return { name: "\u062F\u064A\u0646\u0627\u0631 \u0623\u0631\u062F\u0646\u064A", frac: "\u0641\u0644\u0633" };
      case "EUR":
        return { name: "\u064A\u0648\u0631\u0648", frac: "\u0633\u0646\u062A" };
      case "SAR":
        return { name: "\u0631\u064A\u0627\u0644 \u0633\u0639\u0648\u062F\u064A", frac: "\u0647\u0644\u0644\u0629" };
      case "EGP":
        return { name: "\u062C\u0646\u064A\u0647 \u0645\u0635\u0631\u064A", frac: "\u0642\u0631\u0634" };
      case "ILS":
      default:
        return { name: "\u0634\u064A\u0643\u0644", frac: "\u0623\u063A\u0648\u0631\u0629" };
    }
  };
  const { name: currName, frac: fracName } = getCurrencyNames(voucher.currency || settings.baseCurrencyCode);
  const amountWords = tafqeet(voucher.amount, currName, fracName);
  const handlePrint = () => {
    void (async () => {
      await printReportSurface(requirePdfRoot(".voucher-print-sheets", document));
    })().catch((error) => alert("\u062A\u0639\u0630\u0651\u0631\u062A \u0627\u0644\u0637\u0628\u0627\u0639\u0629: " + (error instanceof Error ? error.message : String(error))));
  };
  const getPaymentMethodLabel = (method) => {
    switch (method) {
      case "cash":
        return "\u0646\u0642\u062F\u0627\u064B";
      case "bank_transfer":
        return "\u062A\u062D\u0648\u064A\u0644 \u0628\u0646\u0643\u064A / \u0625\u064A\u062F\u0627\u0639";
      case "cheque":
        return "\u0634\u064A\u0643 \u0645\u0635\u0631\u0641\u064A";
      default:
        return method;
    }
  };
  const formattedDate = (() => {
    if (!voucher.date) return (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
    const parts = voucher.date.split("-");
    if (parts.length === 3) {
      return `${parts[0]} / ${parts[1]} / ${parts[2]}`;
    }
    return voucher.date;
  })();
  const receiptHeaderDate = /^\d{4}-\d{2}-\d{2}$/.test(voucher.date || "") ? `${voucher.date.slice(8, 10)}/${voucher.date.slice(5, 7)}/${voucher.date.slice(0, 4)}` : formattedDate;
  const partyDisplayName = (() => {
    let name = voucher.partyName || (party ? party.name : isPayment ? "\u0627\u0644\u0645\u0633\u062A\u0641\u064A\u062F \u063A\u064A\u0631 \u0645\u062D\u062F\u062F" : "\u0639\u0645\u064A\u0644 \u0639\u0627\u0645");
    if (voucher.subCustomerName) {
      name += ` - ${voucher.subCustomerName}`;
    }
    return name;
  })();
  const currencySymbol = voucher.currencySymbol || (voucher.currency === "USD" ? "$" : voucher.currency === "JOD" ? "\u062F.\u0623" : voucher.currency === "SAR" ? "\u0631.\u0633" : settings.currency || "\u20AA");
  return /* @__PURE__ */ jsx21("div", { className: "fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto print:p-0 print:m-0 print:bg-white print:static print:h-auto print:overflow-visible print-modal-container", dir: "rtl", children: /* @__PURE__ */ jsxs17("div", { className: "bg-white rounded-2xl shadow-2xl border border-slate-300 w-full max-w-3xl overflow-hidden flex flex-col max-h-[95vh] print:max-h-none print:shadow-none print:border-none print:w-full print:rounded-none print:overflow-visible", children: [
    /* @__PURE__ */ jsxs17("div", { className: "bg-slate-900 text-white px-5 py-3 flex items-center justify-between print:hidden border-b border-slate-800", children: [
      /* @__PURE__ */ jsxs17("div", { className: "flex items-center gap-2.5", children: [
        /* @__PURE__ */ jsx21("div", { className: "p-1.5 bg-blue-600 text-white rounded-lg", children: /* @__PURE__ */ jsx21(Receipt2, { className: "w-4 h-4" }) }),
        /* @__PURE__ */ jsxs17("div", { children: [
          /* @__PURE__ */ jsx21("h3", { className: "font-bold text-sm", children: isPayment ? "\u0645\u0639\u0627\u064A\u0646\u0629 \u0633\u0646\u062F \u0627\u0644\u0635\u0631\u0641" : "\u0645\u0639\u0627\u064A\u0646\u0629 \u0633\u0646\u062F \u0627\u0644\u0642\u0628\u0636" }),
          /* @__PURE__ */ jsx21("span", { className: "font-mono text-xs text-blue-300", children: displayVoucherNumber(voucher, vouchers) })
        ] })
      ] }),
      /* @__PURE__ */ jsxs17("div", { className: "flex items-center gap-2", children: [
        /* @__PURE__ */ jsx21(ReportPdfButton, { filename: documentPdfFilename(isPayment ? "\u0633\u0646\u062F \u0635\u0631\u0641" : "\u0633\u0646\u062F \u0642\u0628\u0636", displayVoucherNumber(voucher, vouchers), void 0, voucher.date), selector: ".voucher-print-sheets", scope: ".print-modal-container", compact: true }),
        /* @__PURE__ */ jsxs17(
          "button",
          {
            onClick: handlePrint,
            className: "bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer",
            children: [
              /* @__PURE__ */ jsx21(Printer4, { className: "w-4 h-4" }),
              /* @__PURE__ */ jsx21("span", { children: "\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0633\u0646\u062F" })
            ]
          }
        ),
        /* @__PURE__ */ jsx21(
          "button",
          {
            onClick: () => setSelectedVoucherForPrint(null),
            className: "text-slate-400 hover:text-white p-2 rounded-xl hover:bg-slate-800 transition-colors cursor-pointer",
            children: /* @__PURE__ */ jsx21(X5, { className: "w-5 h-5" })
          }
        )
      ] })
    ] }),
    outputError && /* @__PURE__ */ jsx21("div", { role: "alert", className: "print:hidden border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-800", children: outputError }),
    /* @__PURE__ */ jsx21("div", { className: "voucher-print-sheets receipt-a5-sheet", children: [0, 1].map((copyIndex) => /* @__PURE__ */ jsxs17(
      "div",
      {
        "data-receipt-print-copy": copyIndex,
        className: "p-6 sm:p-10 flex-1 overflow-y-auto print:p-0 print:m-0 print:overflow-visible text-slate-950 font-sans bg-white select-none printable-paper print-document receipt-a5-copy",
        children: [
          /* @__PURE__ */ jsx21("div", { className: "mb-4 receipt-a5-letterhead", children: /* @__PURE__ */ jsx21(PrintHeader, { showBorder: false }) }),
          /* @__PURE__ */ jsxs17("div", { className: "receipt-a5-title grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 my-3 sm:my-4", dir: "rtl", children: [
            /* @__PURE__ */ jsx21("span", { dir: "ltr", className: "justify-self-stretch text-right font-mono font-extrabold text-xs sm:text-sm text-slate-950 whitespace-nowrap", children: displayVoucherNumber(voucher, vouchers) }),
            /* @__PURE__ */ jsx21("span", { className: "justify-self-center bg-black text-white px-6 sm:px-8 py-1.5 sm:py-2 rounded-lg font-black text-base sm:text-xl tracking-wide shadow-xs whitespace-nowrap", children: isPayment ? "\u0633\u0646\u062F \u0635\u0631\u0641" : "\u0633\u0646\u062F \u0642\u0628\u0636" }),
            /* @__PURE__ */ jsxs17("span", { className: "justify-self-stretch text-left font-bold text-xs sm:text-sm text-slate-950 whitespace-nowrap", children: [
              "\u0627\u0644\u062A\u0627\u0631\u064A\u062E: ",
              /* @__PURE__ */ jsx21("bdi", { dir: "ltr", className: "font-mono", children: receiptHeaderDate })
            ] })
          ] }),
          /* @__PURE__ */ jsx21("div", { className: "receipt-a5-amount-row flex items-end gap-4 mt-4 mb-6 pb-3 border-b border-slate-200 justify-start", children: /* @__PURE__ */ jsxs17("div", { className: "flex flex-row items-center gap-2 text-right", children: [
            /* @__PURE__ */ jsx21("span", { className: "receipt-a5-currency text-xs font-bold text-slate-700 whitespace-nowrap", children: currName }),
            /* @__PURE__ */ jsx21("div", { className: "border-2 border-black rounded-full px-6 py-1.5 min-w-[150px] sm:min-w-[170px] text-center bg-white shadow-2xs", children: /* @__PURE__ */ jsxs17("span", { className: "font-mono font-black text-lg sm:text-xl text-black", children: [
              voucher.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
              " ",
              currencySymbol
            ] }) })
          ] }) }),
          Number(voucher.discountAmount || 0) > 0 && /* @__PURE__ */ jsxs17("div", { className: "flex flex-wrap justify-between gap-2 px-3 py-2 mb-3 border border-slate-300 rounded-md text-sm font-bold", children: [
            /* @__PURE__ */ jsxs17("span", { children: [
              isPayment ? "\u062E\u0635\u0645 \u062A\u0633\u0648\u064A\u0629 \u0627\u0644\u0645\u0648\u0631\u062F:" : "\u062E\u0635\u0645 \u062A\u0633\u0648\u064A\u0629 \u0627\u0644\u0639\u0645\u064A\u0644:",
              " ",
              /* @__PURE__ */ jsxs17("bdi", { dir: "ltr", children: [
                Number(voucher.discountAmount).toFixed(2),
                " ",
                currencySymbol
              ] })
            ] }),
            /* @__PURE__ */ jsxs17("span", { children: [
              "\u0625\u062C\u0645\u0627\u0644\u064A \u062A\u062E\u0641\u064A\u0636 \u0627\u0644\u0630\u0645\u0629: ",
              /* @__PURE__ */ jsxs17("bdi", { dir: "ltr", children: [
                (Number(voucher.amount) + Number(voucher.discountAmount)).toFixed(2),
                " ",
                currencySymbol
              ] })
            ] })
          ] }),
          /* @__PURE__ */ jsxs17("div", { className: "receipt-a5-fields space-y-4 my-6 text-sm sm:text-[15px]", children: [
            /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: isPayment ? "\u0635\u0631\u0641\u062A \u0625\u0644\u0649 /" : "\u0625\u0633\u062A\u0644\u0645\u062A \u0645\u0646 /" }),
              /* @__PURE__ */ jsx21("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right text-base sm:text-lg", children: partyDisplayName })
            ] }),
            /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: "\u0645\u0628\u0644\u063A \u0648\u0642\u062F\u0631\u0647 /" }),
              /* @__PURE__ */ jsx21("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right", children: amountWords })
            ] }),
            /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: isPayment ? "\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0635\u0631\u0641 /" : "\u0645\u0644\u0627\u062D\u0638\u0627\u062A /" }),
              /* @__PURE__ */ jsx21("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed", children: voucherNote || "\u2014" })
            ] }),
            /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: isPayment ? "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u0635\u0631\u0641 /" : "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u062F\u0641\u0639 /" }),
              /* @__PURE__ */ jsxs17("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed", children: [
                receiptPaymentLabel,
                paymentDetailNote && /* @__PURE__ */ jsxs17("span", { children: [
                  " / ",
                  paymentDetailNote
                ] })
              ] })
            ] }),
            voucher.paymentMethod === "cheque" && /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0634\u064A\u0643 /" }),
              /* @__PURE__ */ jsxs17("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed", children: [
                voucher.chequeNumber || "\u2014",
                " \xB7 ",
                voucher.chequeBank || "\u2014",
                " \xB7 \u0627\u0633\u062A\u062D\u0642\u0627\u0642: ",
                voucher.chequeDueDate || "\u2014"
              ] })
            ] }),
            isPayment && (voucher.receiptNumber || voucher.transferReference) && /* @__PURE__ */ jsxs17("div", { className: "flex items-baseline gap-2 py-1", children: [
              /* @__PURE__ */ jsx21("span", { className: "font-black text-black whitespace-nowrap text-base min-w-[100px]", children: "\u0631\u0642\u0645 \u0627\u0644\u0625\u064A\u0635\u0627\u0644 /" }),
              /* @__PURE__ */ jsx21("span", { className: "font-bold text-slate-900 flex-1 px-1 text-right leading-relaxed", children: voucher.receiptNumber || voucher.transferReference })
            ] })
          ] }),
          /* @__PURE__ */ jsx21("div", { className: "receipt-a5-signatures", children: /* @__PURE__ */ jsxs17("div", { className: "receipt-a5-signature-grid", dir: "rtl", children: [
            /* @__PURE__ */ jsx21("div", { className: "receipt-a5-signature-label", children: isPayment ? "\u062A\u0648\u0642\u064A\u0639 \u0645\u0633\u062A\u0644\u0645 \u0627\u0644\u0645\u0628\u0644\u063A" : "\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0645\u062D\u0627\u0633\u0628 / \u0627\u0644\u0645\u0633\u062A\u0644\u0645" }),
            /* @__PURE__ */ jsxs17("div", { className: "receipt-a5-hand-stamp", children: [
              /* @__PURE__ */ jsx21("span", { className: "receipt-a5-hand-stamp-label", children: "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639" }),
              settings.stampUrl && /* @__PURE__ */ jsx21("div", { className: "receipt-a5-stamp-ink", children: /* @__PURE__ */ jsx21(OfficialStamp, { size: "4cm" }) }),
              settings.signatureUrl && /* @__PURE__ */ jsx21("img", { src: settings.signatureUrl, alt: "\u0627\u0644\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0645\u0639\u062A\u0645\u062F", className: "receipt-a5-stamp-signature" })
            ] })
          ] }) })
        ]
      },
      copyIndex
    )) })
  ] }) });
};

// src/utils/invoicePrintParts.ts
function printedInvoicePartNumber(base2, pageIndex, pageCount) {
  return pageCount > 1 ? `${base2}-${String(pageIndex + 1).padStart(2, "0")}` : base2;
}
function printedInvoicePageLabel(pageIndex, pageCount) {
  return `${pageIndex + 1} \u0645\u0646 ${pageCount}`;
}

// src/components/SalesInvoicePrintPage.tsx
import { Fragment as Fragment6, jsx as jsx22, jsxs as jsxs18 } from "react/jsx-runtime";
var amount = (value) => (Number(value) || 0).toFixed(2);
var SalesInvoicePrintPage = ({
  invoice,
  items,
  pageIndex,
  pageCount,
  currency,
  treasuries,
  isDraft,
  compact,
  startIndex = pageIndex * 15,
  qrParts = [],
  customerDisplayName,
  pageAmounts
}) => {
  const symbol = invoice.currencySymbol || currency;
  const customerName = customerDisplayName || (invoice.subCustomerName || invoice.customerName || "").trim();
  const total = Number(invoice.totalAmount) || 0;
  const paid = Number(invoice.paidAmount) || 0;
  const remaining = Number.isFinite(Number(invoice.remainingAmount)) ? Number(invoice.remainingAmount) : Math.max(0, total - paid);
  const tenderSymbol = (code) => code === "ILS" ? "\u20AA" : code === "USD" ? "$" : code === "EUR" ? "\u20AC" : code === "JOD" ? "\u062F.\u0623" : code || symbol;
  const cashPaid = Number(invoice.cashPaidAmount) || 0;
  const bankPaid = Number(invoice.bankPaidAmount) || 0;
  const treasuryCode = invoice.bankTreasuryCode || invoice.treasuryAccountCode;
  const treasuryName2 = treasuries.find((t) => t.accountCode === treasuryCode)?.name || treasuryCode || "";
  const paymentChannels = [];
  if (cashPaid > 0) paymentChannels.push(`\u0646\u0642\u062F\u0627\u064B (${amount(cashPaid)} ${tenderSymbol(invoice.cashCurrency)})`);
  if (bankPaid > 0) paymentChannels.push(
    `\u062D\u0648\u0627\u0644\u0629 \u0639\u0644\u0649 (${treasuryName2 || "\u0627\u0644\u0635\u0646\u062F\u0648\u0642 \u0627\u0644\u0645\u062D\u062F\u062F"}) (${amount(bankPaid)} ${tenderSymbol(invoice.bankCurrency)})`
  );
  if (paymentChannels.length === 0) {
    if (invoice.paymentMethod === "cash") paymentChannels.push("\u0646\u0642\u062F\u0627\u064B");
    else if (["bank_transfer", "e_wallet", "electronic", "card", "pos", "cheque"].includes(invoice.paymentMethod)) {
      paymentChannels.push(`${invoice.paymentMethod === "cheque" ? "\u0634\u064A\u0643" : "\u062D\u0648\u0627\u0644\u0629 \u0639\u0644\u0649"} (${treasuryName2 || "\u0627\u0644\u0635\u0646\u062F\u0648\u0642 \u0627\u0644\u0645\u062D\u062F\u062F"})`);
    } else paymentChannels.push("\u0639\u0644\u0649 \u0627\u0644\u062D\u0633\u0627\u0628");
  }
  const isLastPage = pageIndex === pageCount - 1;
  return /* @__PURE__ */ jsxs18("div", { className: `sales-invoice-page ${compact ? "sales-invoice-compact" : ""}`, dir: "rtl", "data-sales-page": pageIndex + 1, children: [
    /* @__PURE__ */ jsx22(PrintHeader, { showBorder: false }),
    /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-title", children: [
      /* @__PURE__ */ jsx22("span", { className: "sales-invoice-number", dir: "ltr", children: printedInvoicePartNumber(invoice.invoiceNumber, pageIndex, pageCount) }),
      /* @__PURE__ */ jsx22("span", { className: "sales-invoice-title-text", children: getInvoicePrintTitle(invoice.workflowStatus, isDraft) }),
      /* @__PURE__ */ jsx22("span", { className: "sales-invoice-date", dir: "ltr", children: formatDateDisplay(invoice.date) })
    ] }),
    /* @__PURE__ */ jsxs18("section", { className: "sales-invoice-meta", children: [
      /* @__PURE__ */ jsxs18("div", { children: [
        /* @__PURE__ */ jsx22("strong", { children: "\u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644:" }),
        " ",
        /* @__PURE__ */ jsx22("span", { children: customerName })
      ] }),
      /* @__PURE__ */ jsxs18("div", { children: [
        /* @__PURE__ */ jsx22("strong", { children: "\u0645\u0644\u0627\u062D\u0638\u0627\u062A:" }),
        " ",
        /* @__PURE__ */ jsx22("span", { className: "sales-invoice-note", children: invoice.notes || "" })
      ] })
    ] }),
    /* @__PURE__ */ jsxs18("table", { className: "sales-invoice-items", children: [
      /* @__PURE__ */ jsxs18("colgroup", { children: [
        /* @__PURE__ */ jsx22("col", { style: { width: "4%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "54%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "6%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "6%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "6%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "7%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "7%" } }),
        /* @__PURE__ */ jsx22("col", { style: { width: "10%" } })
      ] }),
      /* @__PURE__ */ jsx22("thead", { children: /* @__PURE__ */ jsxs18("tr", { children: [
        /* @__PURE__ */ jsx22("th", { children: "\u0645" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0635\u0646\u0641 / \u0627\u0644\u0628\u064A\u0627\u0646" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0637\u0648\u0644" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0639\u0631\u0636" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0639\u062F\u062F" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0643\u0645\u064A\u0629" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0633\u0639\u0631" }),
        /* @__PURE__ */ jsx22("th", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A" })
      ] }) }),
      /* @__PURE__ */ jsx22("tbody", { children: items.map((it, i) => {
        const showDimensions = hasVisibleInvoiceDimensions(it);
        return /* @__PURE__ */ jsxs18("tr", { children: [
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-center", children: startIndex + i + 1 }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-item-name", children: /* @__PURE__ */ jsx22(ItemNameWithNote, { name: it.itemName, notes: it.notes, description: it.description, boldName: true }) }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-center", children: displayDimension(it.length, showDimensions) }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-center", children: displayDimension(it.width, showDimensions) }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-center", children: displayDimension(it.count, showDimensions) }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-center sales-invoice-quantity", children: it.quantity }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-number", children: amount(it.unitPrice) }),
          /* @__PURE__ */ jsx22("td", { className: "sales-invoice-cell-number sales-invoice-total", children: amount(it.total) })
        ] }, `${startIndex + i}-${it.itemId}`);
      }) })
    ] }),
    /* @__PURE__ */ jsxs18(Fragment6, { children: [
      /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-payment-area", children: [
        /* @__PURE__ */ jsx22("section", { className: "sales-invoice-payment-info", children: /* @__PURE__ */ jsxs18("div", { className: "invoice-payment-text", children: [
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0637\u0631\u064A\u0642\u0629 \u0627\u0644\u062F\u0641\u0639:" }),
            " ",
            /* @__PURE__ */ jsx22("span", { children: paymentChannels.join(" / ") })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u062F\u0641\u0639 \u0648\u0627\u0644\u0625\u064A\u0635\u0627\u0644:" }),
            " ",
            /* @__PURE__ */ jsx22("span", { children: invoice.paymentNotes || "" })
          ] })
        ] }) }),
        /* @__PURE__ */ jsx22("section", { className: "sales-invoice-totals", children: pageCount > 1 ? /* @__PURE__ */ jsxs18(Fragment6, { children: [
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0628\u0646\u0648\u062F" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(pageAmounts?.subtotal),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0627\u0644\u062E\u0635\u0645" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(pageAmounts?.discount),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0627\u0644\u0636\u0631\u064A\u0628\u0629" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(pageAmounts?.tax),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-part-total", children: [
            /* @__PURE__ */ jsxs18("strong", { children: [
              "\u0625\u062C\u0645\u0627\u0644\u064A \u0641\u0627\u062A\u0648\u0631\u0629 ",
              printedInvoicePartNumber(invoice.invoiceNumber, pageIndex, pageCount)
            ] }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(pageAmounts?.total),
              " ",
              symbol
            ] })
          ] }),
          isLastPage && /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-whole-total", children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0643\u0644\u064A" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(invoice.totalAmount),
              " ",
              symbol
            ] })
          ] })
        ] }) : /* @__PURE__ */ jsxs18(Fragment6, { children: [
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(invoice.subtotal),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u062E\u0635\u0645" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(invoice.discountTotal),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0645\u062F\u0641\u0648\u0639" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(paid),
              " ",
              symbol
            ] })
          ] }),
          /* @__PURE__ */ jsxs18("div", { children: [
            /* @__PURE__ */ jsx22("strong", { children: "\u0645\u062A\u0628\u0642\u064A" }),
            /* @__PURE__ */ jsxs18("bdi", { dir: "ltr", children: [
              amount(remaining),
              " ",
              symbol
            ] })
          ] })
        ] }) })
      ] }),
      /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-signature sales-signatures-with-center", children: [
        /* @__PURE__ */ jsx22("div", { className: "sales-invoice-signature-receiver", children: "\u062A\u0648\u0642\u064A\u0639 \u0648\u062E\u062A\u0645 \u0627\u0644\u0645\u0633\u062A\u0644\u0645" }),
        /* @__PURE__ */ jsx22("div", { className: "sales-signature-center", children: /* @__PURE__ */ jsx22(InvoiceQrPaperCenter, { parts: qrParts }) }),
        /* @__PURE__ */ jsxs18("div", { className: "sales-invoice-stamp", children: [
          /* @__PURE__ */ jsx22("span", { children: "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639" }),
          /* @__PURE__ */ jsx22("div", { className: "sales-invoice-stamp-image", children: /* @__PURE__ */ jsx22(OfficialStamp, { size: "4cm" }) })
        ] })
      ] })
    ] }),
    pageCount > 1 && /* @__PURE__ */ jsx22("div", { className: "sales-invoice-page-number", children: printedInvoicePageLabel(pageIndex, pageCount) })
  ] });
};

// src/utils/clearingPrintDocument.ts
var CLEARING_PRINT_CSS = ".clearing-paper{box-sizing:border-box;background:#fff;color:#24334a;width:100%;max-width:190mm;margin:0 auto;padding:4mm;font-size:12px;line-height:1.65;font-family:'Helvetica Neue LT Arabic App','Helvetica Neue LT Arabic','IBM Plex Sans Arabic',Tahoma,Arial,sans-serif}.clearing-paper *{box-sizing:border-box}.clr-title{display:grid;grid-template-columns:1fr 2fr 1fr;align-items:center;border-bottom:2px solid #284778;padding:10px 0;margin-bottom:12px;font-weight:700}.clr-title b{justify-self:center;background:#203e76;color:white;border-radius:4px;padding:4px 13px;font-size:16px;white-space:nowrap}.clr-title span:last-child{text-align:left}.clr-meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px 10px;background:#f5f7fa;border:1px solid #c3cfe0;border-radius:4px}.clr-parties{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}.clr-party{border:1px solid #c3cfe0;border-radius:4px;padding:10px;background:#fafbfd}.clr-party h3{margin:0 0 5px;color:#203e76;font-size:13px}.clr-party strong{font-size:14px}.clr-section{font-weight:700;color:#203e76;margin:12px 0 5px}.clearing-paper table{width:100%;border-collapse:collapse;table-layout:fixed}.clearing-paper th,.clearing-paper td{border:1px solid #b9c6d8;padding:6px 8px;text-align:right;overflow-wrap:anywhere}.clearing-paper th{background:#e5edf5;font-weight:700}.clr-num{direction:ltr;text-align:center!important;white-space:nowrap}.clr-total{display:flex;justify-content:space-between;align-items:center;background:#f2f6fb;border:1px solid #c3cfe0;padding:9px 12px;margin:12px 0;border-radius:4px}.clr-total strong{color:#203e76;font-size:18px}.clr-notes{padding:9px 10px;border:1px solid #c3cfe0;border-radius:4px;white-space:pre-wrap;overflow-wrap:anywhere}.clr-sign{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;text-align:center;margin-top:14px;min-height:48mm}.clr-sign>div{position:relative;min-width:0}.clr-sign .clr-line{display:block;border-bottom:1px solid #8693a4;margin:19mm 12px 0}.clr-sign .clr-stamp{position:absolute;top:4mm;left:50%;transform:translateX(-50%);width:4cm;height:4cm}.clr-foot{border-top:1px solid #d4dce6;padding-top:5px;font-size:10px;color:#65748a}.clr-sample{font-size:11px;font-weight:700;color:#8b3f20;text-align:center;margin:6px 0}@media print{@page{size:A4 portrait;margin:10mm}.clearing-print-modal{position:static!important;display:block!important;background:white!important;padding:0!important;overflow:visible!important;max-height:none!important}.clearing-paper{width:100%;max-width:none;padding:0;box-shadow:none!important;print-color-adjust:exact;-webkit-print-color-adjust:exact}.clearing-paper table,.clr-party,.clr-sign{break-inside:avoid}.clearing-print-toolbar{display:none!important}}";
function renderClearingBody(r, currency, status = "\u0645\u0639\u062A\u0645\u062F") {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const type = (t) => t === "expense" ? "\u0645\u0635\u0631\u0648\u0641" : t === "employee" ? "\u0645\u0648\u0638\u0641" : t === "supplier" ? "\u0645\u0648\u0631\u062F" : "\u0639\u0645\u064A\u0644";
  const cur = r.currency || currency;
  const money5 = (n) => Number.isFinite(Number(n)) && n != null ? Number(n).toFixed(2) : "\u2014";
  const bal = (n, sub) => sub ? "\u0631\u0627\u062C\u0639 \u0643\u0634\u0641 \u0627\u0644\u0641\u0631\u0639\u064A" : n == null ? "\u0631\u0627\u062C\u0639 \u0643\u0634\u0641 \u0627\u0644\u062D\u0633\u0627\u0628" : money5(Math.abs(n)) + " " + esc(cur) + (n > 0 ? " \u0645\u062F\u064A\u0646" : n < 0 ? " \u062F\u0627\u0626\u0646" : "");
  const party = (title, name2, t, sub) => `<section class="clr-party"><h3>${title} \u2014 ${type(t)}</h3><strong>${esc(name2)}</strong>${sub ? `<div>\u0627\u0644\u0641\u0631\u0639\u064A: ${esc(sub)}</div>` : ""}</section>`;
  const ct = r.creditPartyType || "customer", dt = r.debitPartyType || "supplier";
  const name = (n, s) => esc(n) + (s ? " / " + esc(s) : "");
  const code = (t) => t === "expense" ? "2190" : t === "employee" ? "1104" : t === "supplier" ? "2101" : "1201";
  const isDebit = r.balanceSide !== "credit";
  return `<div dir="rtl"><div class="clr-title"><span dir="ltr">${esc(r.clearingNumber)}</span><b>\u0633\u0646\u062F \u0645\u0642\u0627\u0635\u0629 \u0648\u062A\u062D\u0648\u064A\u0644 \u062D\u0633\u0627\u0628\u0627\u062A</b><span dir="ltr">${esc(r.date.split("-").reverse().join("/"))}</span></div><div class="clr-meta"><div><strong>\u0627\u0644\u062D\u0627\u0644\u0629:</strong> ${esc(status)}</div><div><strong>\u0627\u0644\u0642\u064A\u062F:</strong> <bdi>${esc(r.journalEntryNumber || "JV-" + r.clearingNumber)}</bdi></div><div><strong>\u0646\u0648\u0639 \u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0645\u0646\u0642\u0648\u0644:</strong> ${isDebit ? "\u0645\u062F\u064A\u0646" : "\u062F\u0627\u0626\u0646"}</div><div><strong>\u0627\u0644\u0645\u0646\u0641\u0630:</strong> ${esc(r.createdBy)}</div></div><div class="clr-parties">${isDebit ? party("\u0645\u0646 \u062D\u0633\u0627\u0628", r.customerName, ct, r.creditSubCustomerName) + party("\u0625\u0644\u0649 \u062D\u0633\u0627\u0628", r.supplierName, dt, r.debitSubCustomerName) : party("\u0645\u0646 \u062D\u0633\u0627\u0628", r.supplierName, dt, r.debitSubCustomerName) + party("\u0625\u0644\u0649 \u062D\u0633\u0627\u0628", r.customerName, ct, r.creditSubCustomerName)}</div><div class="clr-total"><b>\u0645\u0628\u0644\u063A \u0627\u0644\u0645\u0642\u0627\u0635\u0629</b><strong dir="ltr">${money5(r.amount)} ${esc(cur)}</strong>${r.expenseCurrency && r.expenseNativeAmount !== void 0 ? `<span dir="ltr">${money5(r.expenseNativeAmount)} ${esc(r.expenseCurrency)} (\u0639\u0645\u0644\u0629 \u0627\u0644\u0645\u0635\u0631\u0648\u0641)</span>` : ""}</div><div class="clr-section">\u0627\u0644\u0623\u0631\u0635\u062F\u0629 \u0642\u0628\u0644 \u0648\u0628\u0639\u062F \u0627\u0644\u0639\u0645\u0644\u064A\u0629</div><table><colgroup><col style="width:44%"><col style="width:28%"><col style="width:28%"></colgroup><thead><tr><th>\u0627\u0644\u062D\u0633\u0627\u0628</th><th>\u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0633\u0627\u0628\u0642</th><th>\u0627\u0644\u0631\u0635\u064A\u062F \u0628\u0639\u062F \u0627\u0644\u0639\u0645\u0644\u064A\u0629</th></tr></thead><tbody><tr><td>${name(r.customerName, r.creditSubCustomerName)}</td><td>${bal(r.customerOldBalance, r.creditSubCustomerId)}</td><td>${bal(r.customerNewBalance, r.creditSubCustomerId)}</td></tr><tr><td>${name(r.supplierName, r.debitSubCustomerName)}</td><td>${bal(r.supplierOldBalance, r.debitSubCustomerId)}</td><td>${bal(r.supplierNewBalance, r.debitSubCustomerId)}</td></tr></tbody></table><div class="clr-section">\u0627\u0644\u0642\u064A\u062F \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A</div><table><colgroup><col style="width:13%"><col style="width:51%"><col style="width:18%"><col style="width:18%"></colgroup><thead><tr><th>\u0627\u0644\u0643\u0648\u062F</th><th>\u0627\u0644\u062D\u0633\u0627\u0628 / \u0627\u0644\u0637\u0631\u0641</th><th class="clr-num">\u0645\u062F\u064A\u0646</th><th class="clr-num">\u062F\u0627\u0626\u0646</th></tr></thead><tbody><tr><td class="clr-num">${code(dt)}</td><td>${name(r.supplierName, r.debitSubCustomerName)} \u2014 ${type(dt)}</td><td class="clr-num">${money5(r.amount)}</td><td class="clr-num">\u2014</td></tr><tr><td class="clr-num">${code(ct)}</td><td>${name(r.customerName, r.creditSubCustomerName)} \u2014 ${type(ct)}</td><td class="clr-num">\u2014</td><td class="clr-num">${money5(r.amount)}</td></tr><tr><th colspan="2">\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</th><th class="clr-num">${money5(r.amount)}</th><th class="clr-num">${money5(r.amount)}</th></tr></tbody></table><div class="clr-section">\u0627\u0644\u0628\u064A\u0627\u0646 \u0648\u0627\u0644\u0645\u0644\u0627\u062D\u0638\u0627\u062A</div><div class="clr-notes"><strong>\u0627\u0644\u0628\u064A\u0627\u0646:</strong> ${esc(r.reason)}<br><strong>\u0645\u0644\u0627\u062D\u0638\u0627\u062A:</strong> ${esc(r.notes) || "\u2014"}</div></div>`;
}

// src/utils/clearingActions.ts
var label = (t) => t === "employee" ? "\u0645\u0648\u0638\u0641" : t === "supplier" ? "\u0645\u0648\u0631\u062F" : "\u0639\u0645\u064A\u0644";
var clean3 = (v) => String(v ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " - ").replace(/\s+/g, " ").trim().replace(/[ .]+$/g, "");
function clearingPdfFilename(r) {
  const debit = r.balanceSide !== "credit";
  const fromType = r.sourceType || (debit ? r.creditPartyType || "customer" : r.debitPartyType || "supplier");
  const toType = r.targetType || (debit ? r.debitPartyType || "supplier" : r.creditPartyType || "customer");
  const from = r.sourceName || (debit ? r.customerName : r.supplierName);
  const to = r.targetName || (debit ? r.supplierName : r.customerName);
  const fromSub = r.sourceSubCustomerName || (debit ? r.creditSubCustomerName : r.debitSubCustomerName);
  const toSub = r.targetSubCustomerName || (debit ? r.debitSubCustomerName : r.creditSubCustomerName);
  const party = (name, sub) => clean3(name + (sub ? " - " + sub : "")).slice(0, 72).trim();
  const date = clean3(/^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date.split("-").reverse().join("-") : r.date);
  return "\u0645\u0642\u0627\u0635\u0629 " + label(fromType) + " " + party(from, fromSub) + " \u0625\u0644\u0649 " + label(toType) + " " + party(to, toSub) + " - " + date + " - " + clean3(r.clearingNumber) + ".pdf";
}

// src/utils/paginateSalesInvoice.ts
function paginateSalesInvoice(rowHeights, bodyCapacity, lastCapacity) {
  if (!rowHeights.length) return [0];
  const rows = rowHeights.map((h) => Number.isFinite(h) && h > 0 ? h : 1);
  const capacity = Math.max(1, bodyCapacity);
  const finalCapacity = Math.max(0, Math.min(capacity, lastCapacity));
  const counts = [];
  const suffix = new Array(rows.length + 1).fill(0);
  for (let i = rows.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + rows[i];
  let start = 0;
  while (start < rows.length) {
    if (suffix[start] <= finalCapacity) {
      counts.push(rows.length - start);
      return counts;
    }
    let end = start, height = 0;
    while (end < rows.length && height + rows[end] <= capacity) {
      height += rows[end++];
    }
    if (end === start) end++;
    if (end === rows.length && end - start > 1 && rows[end - 1] <= finalCapacity) end--;
    counts.push(end - start);
    start = end;
  }
  counts.push(0);
  return counts;
}

// src/utils/openReportPrintWindow.ts
init_reportPdfEngine();

// src/utils/reportTypography.ts
var REPORT_TYPOGRAPHY_CSS = [
  "@font-face{font-family:'Helvetica Neue LT Arabic App';src:local('HelveticaNeueLTArabic-Roman'),local('Helvetica Neue LT Arabic 55 Roman'),local('HelveticaNeueLT Arabic 55 Roman');font-weight:400;font-style:normal;font-display:swap}",
  "@font-face{font-family:'Helvetica Neue LT Arabic App';src:local('HelveticaNeueLTArabic-Bold'),local('Helvetica Neue LT Arabic 75 Bold'),local('IBMPlexSansArabic-Bold'),local('IBM Plex Sans Arabic Bold');font-weight:700;font-style:normal;font-display:swap}",
  "body,body *,button,input,select,textarea{font-family:'Helvetica Neue LT Arabic App','Helvetica Neue LT Arabic','IBM Plex Sans Arabic',Tahoma,Arial,sans-serif!important}",
  "h1,h2,h3,h4,h5,h6,th,button,b,strong{font-weight:700!important}"
].join("");

// src/utils/reportBusinessHeader.ts
var escapeAttr = (value) => String(value ?? "").replace(
  /[&<>"']/g,
  (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] || ch
);
var safeImage = (value) => {
  const url = String(value || "").trim();
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(url) || /^https?:\/\//i.test(url) || /^blob:/i.test(url) ? url : "";
};
var clean4 = (value) => String(value || "").trim();
var listOf = (values, fallback) => (Array.isArray(values) && values.some((value) => clean4(value)) ? values : [fallback || ""]).map(clean4).filter(Boolean);
function renderBusinessReportHeader(settings) {
  const business = clean4(settings.businessName) || clean4(settings.name) || "\u0627\u0644\u0645\u0646\u0634\u0623\u0629";
  const officialLetterhead = safeImage(settings.headerImageUrl || settings.letterheadUrl);
  if (officialLetterhead) {
    return '<div class="business-letterhead"><img src="' + escapeAttr(officialLetterhead) + '" alt="\u062A\u0631\u0648\u064A\u0633\u0629 ' + escapeAttr(business) + '"></div>';
  }
  const logo = safeImage(settings.logoUrl);
  const addresses = listOf(settings.addresses, settings.address);
  const phones = listOf(settings.phones, settings.phone);
  const contact = [
    ...phones.map((phone) => '<span dir="ltr">' + escapeAttr(phone) + "</span>"),
    ...addresses.map((address) => "<span>" + escapeAttr(address) + "</span>"),
    ...clean4(settings.email) ? ["<span>" + escapeAttr(settings.email) + "</span>"] : []
  ].join("");
  const legal = [
    settings.taxNumber && settings.showTaxNumberInPrints !== false ? "<span>\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u0636\u0631\u064A\u0628\u064A: " + escapeAttr(settings.taxNumber) + "</span>" : "",
    settings.crNumber && settings.showCrNumberInPrints !== false ? "<span>\u0627\u0644\u0633\u062C\u0644 \u0627\u0644\u062A\u062C\u0627\u0631\u064A: " + escapeAttr(settings.crNumber) + "</span>" : ""
  ].filter(Boolean).join("");
  return '<div class="business-standard">' + (logo ? '<img class="business-logo" src="' + escapeAttr(logo) + '" alt="\u0634\u0639\u0627\u0631 ' + escapeAttr(business) + '">' : "") + '<div class="business-identity"><strong>' + escapeAttr(business) + "</strong>" + (clean4(settings.businessNameEn) ? '<small dir="ltr">' + escapeAttr(settings.businessNameEn) + "</small>" : "") + (clean4(settings.activityType) ? "<small>" + escapeAttr(settings.activityType) + "</small>" : "") + '</div><div class="business-contact">' + contact + legal + "</div></div>";
}

// src/utils/printDetailedSalesInvoiceRegister.ts
var escapeHtml = (value) => String(value ?? "").replace(
  /[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c
);
var number = (value) => {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
};
var money4 = (value) => number(value).toLocaleString("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
var quantity2 = (value) => number(value).toLocaleString("en-US", {
  maximumFractionDigits: 4
});
var currencyFor = (invoice) => {
  const code = String(invoice.currency || "ILS");
  const symbol = String(invoice.currencySymbol || (code === "ILS" ? "\u20AA" : code));
  return { code, symbol: symbol === "?" && code === "ILS" ? "\u20AA" : symbol };
};
var joinPieces = (...items) => items.filter(Boolean).map((x) => "<span>" + escapeHtml(x) + "</span>").join('<span class="separator">|</span>');
var treasuryName = (code, treasuries) => {
  if (!code) return "";
  const found = treasuries.find((t) => t.accountCode === code || t.id === code);
  return found?.name || code;
};
function invoicePaymentRows(invoice, treasuries) {
  const paid = number(invoice.paidAmount);
  const unpaid = number(invoice.remainingAmount ?? number(invoice.totalAmount) - paid);
  let cash = number(invoice.cashPaidAmount);
  let bank = number(invoice.bankPaidAmount);
  const method = invoice.paymentMethod;
  if (cash === 0 && bank === 0 && paid > 0) {
    if (method === "card" || method === "bank_transfer") bank = paid;
    else if (method === "cash") cash = paid;
  }
  const rows = [];
  const symbol = currencyFor(invoice).symbol;
  const commonNote = String(invoice.paymentNotes || "").trim();
  if (cash > 5e-3) rows.push({
    kind: "cash",
    account: treasuryName(invoice.cashTreasuryCode || invoice.treasuryAccountCode, treasuries),
    note: bank > 5e-3 ? "" : commonNote,
    amount: cash,
    currency: symbol
  });
  if (bank > 5e-3) rows.push({
    kind: "bank",
    account: treasuryName(invoice.bankTreasuryCode || invoice.treasuryAccountCode, treasuries),
    note: commonNote,
    amount: bank,
    currency: symbol
  });
  const difference = paid - cash - bank;
  if (difference > 0.015) rows.push({
    kind: "other",
    account: "\u062F\u0641\u0639\u0629 \u0645\u0633\u062C\u0644\u0629",
    note: rows.length ? "" : commonNote,
    amount: difference,
    currency: symbol
  });
  if (unpaid > 5e-3) rows.push({
    kind: "credit",
    account: "\u0622\u062C\u0644",
    note: rows.length ? "" : commonNote,
    amount: unpaid,
    currency: symbol
  });
  if (rows.length === 0 && commonNote) rows.push({
    kind: "other",
    account: "\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0633\u062F\u0627\u062F",
    note: commonNote,
    amount: 0,
    currency: symbol
  });
  return rows;
}
var paymentRowHtml = (row) => {
  const first = row.kind === "cash" ? ["\u0646\u0642\u062F\u064A", row.account] : row.kind === "bank" ? [row.account] : row.kind === "credit" ? ["\u0622\u062C\u0644"] : [row.account];
  const pieces = [...first, row.note, money4(row.amount) + " " + row.currency].filter(Boolean);
  return '<span class="payment-entry' + (row.kind === "bank" ? " bank-entry" : "") + '">' + joinPieces(...pieces) + "</span>";
};
var invoiceKind = (invoice) => invoice.type === "pos" ? "\u0646\u0642\u0637\u0629 \u0628\u064A\u0639" : invoice.type === "print_order" ? "\u0623\u0645\u0631 \u0637\u0628\u0627\u0639\u0629" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u0628\u064A\u0639";
var noteFor = (item) => {
  const notes = [item.description, item.notes, item.dimensions ? "\u0627\u0644\u0623\u0628\u0639\u0627\u062F: " + item.dimensions : ""].map((s) => String(s || "").trim()).filter(Boolean);
  return [...new Set(notes)].join(" | ");
};
var cols = [
  "3%",
  "10%",
  "41%",
  "3.5%",
  "3.5%",
  "3.5%",
  "5%",
  "7%",
  "5%",
  "5%",
  "13.5%"
];
var linesTableHeader = "<colgroup>" + cols.map((width) => '<col style="width:' + width + '">').join("") + "</colgroup><thead><tr><th>#</th><th>\u0643\u0648\u062F \u0627\u0644\u0635\u0646\u0641</th><th>\u0627\u0644\u0635\u0646\u0641 / \u0627\u0644\u0645\u0644\u0627\u062D\u0638\u0627\u062A</th><th>\u0627\u0644\u0637\u0648\u0644</th><th>\u0627\u0644\u0639\u0631\u0636</th><th>\u0627\u0644\u0639\u062F\u062F</th><th>\u0627\u0644\u0643\u0645\u064A\u0629</th><th>\u0633\u0639\u0631 \u0627\u0644\u0648\u062D\u062F\u0629</th><th>\u0627\u0644\u062E\u0635\u0645</th><th>\u0627\u0644\u0636\u0631\u064A\u0628\u0629</th><th>\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</th></tr></thead>";
function invoiceMarkup(invoice, index, options) {
  const symbol = currencyFor(invoice).symbol;
  const rows = (invoice.items || []).length ? (invoice.items || []).map((item, i) => {
    const note2 = noteFor(item);
    const showDimensions = hasVisibleInvoiceDimensions(item);
    return "<tr><td>" + escapeHtml(i + 1) + '</td><td class="sku">' + escapeHtml(item.itemCode || item.itemId || "\u2014") + '</td><td class="item-cell"><span dir="rtl" style="unicode-bidi:isolate"><b><bdi dir="auto">' + escapeHtml(item.itemName || "\u2014") + "</bdi></b>" + (note2 ? '<span dir="rtl" style="unicode-bidi:isolate" class="item-note"> \u2014 <bdi dir="auto">' + escapeHtml(note2) + "</bdi></span>" : "") + '</span></td><td class="num">' + escapeHtml(displayDimension(item.length, showDimensions)) + '</td><td class="num">' + escapeHtml(displayDimension(item.width, showDimensions)) + '</td><td class="num">' + escapeHtml(displayDimension(item.count, showDimensions)) + '</td><td class="num">' + quantity2(item.quantity) + '</td><td class="num">' + money4(item.unitPrice) + '</td><td class="num">' + money4(item.discount) + '</td><td class="num">' + money4(item.tax) + '</td><td class="num strong">' + money4(item.total) + "</td></tr>";
  }).join("") : '<tr><td colspan="11">\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u0646\u0648\u062F \u0645\u062D\u0641\u0648\u0638\u0629</td></tr>';
  const totals = [
    ["\u0642\u0628\u0644 \u0627\u0644\u062E\u0635\u0645", invoice.subtotal],
    ["\u0627\u0644\u062E\u0635\u0645", invoice.discountTotal],
    ["\u0627\u0644\u0636\u0631\u064A\u0628\u0629", invoice.taxAmount],
    ...number(invoice.additionalCharges) !== 0 ? [["\u0625\u0636\u0627\u0641\u0627\u062A", invoice.additionalCharges]] : [],
    ["\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A", invoice.totalAmount],
    ...options.quotationRegister ? [] : [["\u0627\u0644\u0645\u062F\u0641\u0648\u0639", invoice.paidAmount], ["\u0627\u0644\u0645\u062A\u0628\u0642\u064A", invoice.remainingAmount ?? number(invoice.totalAmount) - number(invoice.paidAmount)]]
  ].map(([label2, value]) => "<span>" + escapeHtml(label2) + ': <b dir="ltr">' + money4(value) + " " + escapeHtml(symbol) + "</b></span>").join("");
  const otherMeta = joinPieces(
    "\u0627\u0644\u0646\u0648\u0639: " + invoiceKind(invoice),
    invoice.warehouse ? "\u0627\u0644\u0645\u062E\u0632\u0646: " + invoice.warehouse : null,
    options.categoryName?.(invoice) ? "\u0627\u0644\u062A\u0635\u0646\u064A\u0641: " + options.categoryName(invoice) : null
  );
  const payment = options.quotationRegister ? [] : invoicePaymentRows(invoice, options.treasuries);
  const split = payment.length > 1;
  const note = String(invoice.notes || "").trim();
  return [
    '<article class="invoice">',
    '<div class="invoice-heading"><strong>' + (options.quotationRegister ? "\u0639\u0631\u0636 \u0633\u0639\u0631 " : "\u0641\u0627\u062A\u0648\u0631\u0629 ") + escapeHtml(index + 1) + " / <bdi>" + escapeHtml(invoice.invoiceNumber) + "</bdi></strong>",
    "<span>\u0627\u0644\u062A\u0627\u0631\u064A\u062E: " + escapeHtml(formatDateDisplay(invoice.date)) + "</span>",
    '<span class="customer">\u0627\u0644\u0639\u0645\u064A\u0644: ' + escapeHtml(options.customerName(invoice)) + "</span></div>",
    '<table class="lines">' + linesTableHeader + "<tbody>" + rows + "</tbody></table>",
    '<div class="invoice-tail">',
    '<div class="invoice-totals">' + totals + "</div>",
    note ? '<div class="document-note">' + (options.quotationRegister ? "\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0639\u0631\u0636: " : "\u0645\u0644\u0627\u062D\u0638\u0629 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629: ") + escapeHtml(note) + "</div>" : "",
    '<div class="invoice-meta">' + otherMeta + (!split && payment.length ? '<span class="separator">|</span>' + paymentRowHtml(payment[0]) : "") + "</div>",
    split ? '<div class="payment-splits">' + payment.map((row) => '<div class="split-row">' + paymentRowHtml(row) + "</div>").join("") + "</div>" : "",
    "</div></article>"
  ].join("");
}
var pagerJs = [
  "(function(){",
  "  'use strict';",
  "  const pages=document.getElementById('pages');",
  "  const invoiceTemplate=document.getElementById('invoice-sources');",
  "  const intro=document.getElementById('report-intro');",
  "  let body=null;",
  "  const fits=()=>body.scrollHeight<=body.clientHeight+1;",
  "  function newPage(){",
  "    const sheet=document.createElement('div');sheet.className='sheet';",
  "    body=document.createElement('div');body.className='page-body';",
  "    const foot=document.createElement('div');foot.className='page-footer';",
  "    sheet.appendChild(body);sheet.appendChild(foot);pages.appendChild(sheet);",
  "    if(pages.children.length>1){",
  "      const compact=document.createElement('div');compact.className='continuation-head';",
  "      compact.textContent='\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A \u2014 \u0645\u062A\u0627\u0628\u0639\u0629';",
  "      body.appendChild(compact);",
  "    }",
  "    return body;",
  "  }",
  "  function startPart(original,continued){",
  "    const part=document.createElement('article');part.className='invoice invoice-fragment';",
  "    const heading=original.querySelector('.invoice-heading').cloneNode(true);",
  "    if(continued){",
  "      const badge=document.createElement('span');badge.className='continued';badge.textContent='(\u0645\u062A\u0627\u0628\u0639\u0629)';",
  "      heading.appendChild(badge);",
  "    }",
  "    part.appendChild(heading);",
  "    const table=original.querySelector('.lines').cloneNode(false);",
  "    table.appendChild(original.querySelector('colgroup').cloneNode(true));",
  "    table.appendChild(original.querySelector('thead').cloneNode(true));",
  "    const tbody=document.createElement('tbody');table.appendChild(tbody);part.appendChild(table);",
  "    body.appendChild(part);return {part,tbody};",
  "  }",
  "  function appendInvoice(original){",
  "    const full=original.cloneNode(true);body.appendChild(full);",
  "    if(fits())return;",
  "    full.remove();",
  "    const allRows=Array.from(original.querySelectorAll('.lines tbody tr'));",
  "    let current=startPart(original,false);",
  "    let written=0;",
  "    for(const row of allRows){",
  "      current.tbody.appendChild(row.cloneNode(true));",
  "      if(!fits()){",
  "        current.tbody.lastElementChild.remove();",
  "        if(current.tbody.children.length===0){current.part.remove();}",
  "        newPage();current=startPart(original,written>0);",
  "        current.tbody.appendChild(row.cloneNode(true));",
  "      }",
  "      written++;",
  "    }",
  "    const tail=original.querySelector('.invoice-tail').cloneNode(true);",
  "    current.part.appendChild(tail);",
  "    if(!fits()){",
  "      tail.remove();",
  "      const last=current.tbody.lastElementChild;",
  "      if(last){",
  "        const row=last.cloneNode(true);last.remove();",
  "        if(current.tbody.children.length===0)current.part.remove();",
  "        newPage();current=startPart(original,written>1);",
  "        current.tbody.appendChild(row);current.part.appendChild(tail);",
  "        if(!fits()){",
  "          tail.remove();",
  "          newPage();current=startPart(original,true);current.part.appendChild(tail);",
  "        }",
  "      }else{",
  "        current.part.remove();newPage();current=startPart(original,written>0);current.part.appendChild(tail);",
  "      }",
  "    }",
  "  }",
  "  function paginate(){",
  "    pages.innerHTML='';newPage();",
  "    body.appendChild(intro.content.firstElementChild.cloneNode(true));",
  "    const originals=Array.from(invoiceTemplate.content.querySelectorAll('.invoice'));",
  "    for(const item of originals)appendInvoice(item);",
  "    const total=pages.children.length;",
  "    Array.from(pages.children).forEach((sheet,i)=>{",
  "      sheet.querySelector('.page-footer').textContent='\u0635\u0641\u062D\u0629 '+(i+1)+' \u0645\u0646 '+total;",
  "    });",
  "    const count=document.getElementById('pages-count');",
  "    if(count)count.textContent=total+' \u0635\u0641\u062D\u0629 A4';",
  "  }",
  "  function waitForImages(){",
  "    const images=Array.from(pages.querySelectorAll('img'));",
  "    return Promise.all(images.map(img=>img.complete?Promise.resolve():new Promise(resolve=>{",
  "      const timeout=setTimeout(resolve,5000);",
  "      const done=()=>{clearTimeout(timeout);resolve();};",
  "      img.addEventListener('load',done,{once:true});",
  "      img.addEventListener('error',done,{once:true});",
  "    })));",
  "  }",
  "  window.addEventListener('load',()=>{",
  "    Promise.resolve(document.fonts?document.fonts.ready:undefined).then(()=>{",
  "      paginate();",
  "      return waitForImages();",
  "    }).then(()=>setTimeout(()=>window.print(),180));",
  "  });",
  "})();"
].join("\n");
var css = [
  "@page {size: A4 portrait; margin: 0;}",
  "*{box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}",
  "html{background:#e9eef5;} body{margin:0;color:#142947;font:9pt/1.27 Tahoma,Arial,sans-serif;}",
  ".print-controls{position:sticky;top:0;z-index:10;display:flex;gap:12px;align-items:center;justify-content:center;padding:8px;background:#e5ecf5;}",
  ".print-controls button{background:#134777;color:white;border:0;border-radius:5px;padding:8px 15px;font-weight:bold;cursor:pointer;}",
  "#pages{padding:6px 0 18px;}",
  ".sheet{width:210mm;height:297mm;max-height:297mm;margin:8px auto;padding:7.5mm 8mm;background:#fff;box-shadow:0 4px 20px #aab8c9;overflow:hidden;}",
  ".page-body{height:276mm;min-height:276mm;max-height:276mm;display:flow-root;}",
  ".page-footer{height:6mm;line-height:6mm;border-top:1px solid #225781;color:#1c4771;text-align:center;font-size:8pt;font-weight:700;}",
  ".business-letterhead{margin-bottom:2mm;width:100%;}",
  ".business-letterhead img{display:block;width:100%;height:25mm;object-fit:contain;object-position:center;}",
  ".business-standard{display:flex;direction:rtl;align-items:center;gap:3mm;min-height:23mm;margin-bottom:2mm;border-bottom:1px solid #2b608d;padding-bottom:1mm;}",
  ".business-logo{height:20mm;width:20mm;object-fit:contain;}",
  ".business-identity{display:flex;flex-direction:column;min-width:0;flex:1;}",
  ".business-identity strong{font-size:13.5pt;color:#103e6b;}",
  ".business-identity small{font-size:7.5pt;color:#435a72;}",
  ".business-contact{display:flex;flex-direction:column;gap:1mm;max-width:42%;font-size:7pt;color:#253d5a;}",
  "h1{margin:1mm 0 2mm;color:#123e67;text-align:center;font-size:15pt;}",
  "h2{margin:2mm 0 1mm;font-size:9pt;color:#123d65;}",
  ".criteria{display:flex;flex-wrap:wrap;align-items:center;gap:1mm 3mm;font-size:8pt;padding:0 0 2mm;border-bottom:1px solid #1b5284;}",
  ".summary,.lines{border-collapse:collapse;direction:rtl;width:100%;table-layout:fixed;}",
  ".summary th,.summary td{padding:1.2mm 1mm;text-align:center;border:1px solid #adbed1;font-size:8pt;}",
  ".summary th{color:#173c66;background:#dce8f2;font-weight:700;}",
  ".summary td{font-weight:600;}",
  ".report-intro{margin-bottom:1.8mm;}",
  ".report-subtitle{margin-bottom:1mm;}",
  ".invoice{border:1px solid #315d8a;border-radius:2px;margin:0;padding:0;break-inside:auto;page-break-inside:auto;}",
  ".invoice+.invoice{border-top:0;}",
  ".invoice-heading{display:flex;align-items:center;gap:1.5mm 5mm;flex-wrap:wrap;background:#c1d1e3!important;color:#172b45;padding:1.8mm 2.4mm;min-height:7mm;break-after:avoid;page-break-after:avoid;}",
  ".invoice-heading strong{font-size:9pt;white-space:nowrap;}",
  ".invoice-heading span{font-size:8pt;}.invoice-heading .customer{flex:1;min-width:30mm;}",
  ".invoice-heading .continued{margin-right:auto;opacity:.8;}",
  ".lines th,.lines td{border:1px solid #a9bdcf;padding:.75mm .55mm;text-align:center;vertical-align:middle;font-size:7.15pt;line-height:1.18;background:white!important;}",
  ".lines th{font-weight:700;color:#16436c;font-size:7pt;overflow-wrap:normal;}",
  ".lines td{overflow-wrap:anywhere;}",
  ".lines tr{break-inside:avoid;page-break-inside:avoid;}",
  ".lines .sku{direction:ltr;font-size:6.9pt;white-space:nowrap;}",
  ".lines .item-cell{text-align:right;font-size:7.5pt;line-height:1.2;}",
  ".item-note{font-size:7.1pt;font-weight:normal;color:#374b65;}",
  ".lines .num{direction:ltr;font-size:7pt;white-space:nowrap;font-variant-numeric:tabular-nums;}",
  ".strong{font-weight:700;color:#133d66;}",
  ".invoice-tail{padding:1mm 2mm;background:white!important;break-inside:avoid;page-break-inside:avoid;}",
  ".invoice-totals{display:flex;flex-wrap:wrap;gap:1mm 2.5mm;align-items:center;justify-content:space-between;padding:1mm 0;border-top:2px solid #475569;border-bottom:2px solid #475569;font-size:7.2pt;}",
  ".invoice-totals span{white-space:nowrap;}.invoice-totals b{font-variant-numeric:tabular-nums;}",
  ".invoice-meta{display:flex;align-items:center;flex-wrap:wrap;gap:1mm 1.5mm;min-height:5mm;padding:.9mm 0;font-size:7.25pt;}",
  ".invoice-meta>span{white-space:nowrap;}",
  ".separator{margin:0 1mm;color:#6685a5;}",
  ".payment-entry{display:inline-flex;flex-wrap:wrap;gap:.2mm;align-items:center;}",
  ".payment-entry>span{white-space:nowrap;}",
  ".payment-splits{border-top:1px solid #dbe4ee;padding-top:.6mm;}",
  ".split-row{display:flex;justify-content:flex-start;padding:.6mm 0;font-size:7.2pt;}",
  ".split-row+.split-row{border-top:1px dotted #d6e1ee;}",
  ".document-note{font-size:7pt;border-top:1px solid #d4deea;padding:.7mm 0;white-space:pre-wrap;}",
  ".continuation-head{font-size:8pt;font-weight:700;color:#2b5279;border-bottom:1px solid #aac0d5;padding-bottom:1mm;margin-bottom:1mm;}",
  "@media print{html,body{background:#fff!important;}#pages{padding:0}.sheet{border:0;box-shadow:none;margin:0;break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}.print-controls{display:none!important;}}"
].join("\n");
function buildDetailedSalesReportHtml(invoices, options) {
  const grouped = /* @__PURE__ */ new Map();
  for (const invoice of invoices) {
    const { code, symbol } = currencyFor(invoice);
    const row = grouped.get(code) || { code, symbol, count: 0, total: 0, paid: 0, balance: 0, discount: 0, tax: 0 };
    row.count++;
    row.total += number(invoice.totalAmount);
    row.paid += number(invoice.paidAmount);
    row.balance += number(invoice.remainingAmount ?? number(invoice.totalAmount) - number(invoice.paidAmount));
    row.discount += number(invoice.discountTotal);
    row.tax += number(invoice.taxAmount);
    grouped.set(code, row);
  }
  const summaryRows = [...grouped.values()].map(
    (row) => "<tr><td>" + escapeHtml(row.code) + "</td><td>" + row.count + "</td><td>" + money4(row.total) + " " + escapeHtml(row.symbol) + "</td><td>" + (options.quotationRegister ? "" : money4(row.paid) + " " + escapeHtml(row.symbol) + "</td><td>" + money4(row.balance) + " " + escapeHtml(row.symbol) + "</td><td>") + money4(row.discount) + " " + escapeHtml(row.symbol) + "</td><td>" + money4(row.tax) + " " + escapeHtml(row.symbol) + "</td></tr>"
  ).join("");
  const intro = [
    '<div class="report-intro">',
    renderBusinessReportHeader(options.settings),
    "<h1>" + (options.quotationRegister ? "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0639\u0631\u0648\u0636 \u0627\u0644\u0623\u0633\u0639\u0627\u0631 \u2014 \u063A\u064A\u0631 \u0645\u062D\u0627\u0633\u0628\u064A" : "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A") + "</h1>",
    '<div class="criteria">',
    "<span><b>\u0627\u0644\u0641\u062A\u0631\u0629:</b> " + escapeHtml(options.periodLabel) + "</span>",
    "<span><b>\u0646\u0648\u0639 \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631:</b> " + escapeHtml(options.invoiceTypeLabel) + "</span>",
    options.searchLabel ? "<span><b>\u0627\u0644\u0628\u062D\u062B:</b> " + escapeHtml(options.searchLabel) + "</span>" : "",
    "<span><b>\u0627\u0644\u0639\u062F\u062F:</b> " + invoices.length + "</span>",
    "<span><b>\u062A\u0627\u0631\u064A\u062E \u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0643\u0634\u0641:</b> " + escapeHtml((/* @__PURE__ */ new Date()).toLocaleString("ar-EG")) + "</span>",
    "</div><h2>\u0625\u062C\u0645\u0627\u0644\u064A\u0627\u062A \u062D\u0633\u0628 \u0627\u0644\u0639\u0645\u0644\u0629</h2>",
    '<table class="summary"><thead><tr><th>\u0627\u0644\u0639\u0645\u0644\u0629</th><th>' + (options.quotationRegister ? "\u0639\u062F\u062F \u0627\u0644\u0639\u0631\u0648\u0636" : "\u0639\u062F\u062F \u0627\u0644\u0641\u0648\u0627\u062A\u064A\u0631") + "</th>",
    "<th>\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</th>" + (options.quotationRegister ? "" : "<th>\u0627\u0644\u0645\u062F\u0641\u0648\u0639</th><th>\u0627\u0644\u0645\u062A\u0628\u0642\u064A</th>") + "<th>\u0627\u0644\u062E\u0635\u0648\u0645\u0627\u062A</th><th>\u0627\u0644\u0636\u0631\u0627\u0626\u0628</th></tr></thead>",
    "<tbody>" + summaryRows + "</tbody></table>",
    "</div>"
  ].join("");
  const reports = invoices.map((invoice, i) => invoiceMarkup(invoice, i, options)).join("");
  return [
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>" + (options.quotationRegister ? "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0639\u0631\u0648\u0636 \u0627\u0644\u0623\u0633\u0639\u0627\u0631" : "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A") + "</title>",
    "<style>",
    REPORT_TYPOGRAPHY_CSS,
    css,
    "</style></head><body>",
    '<div class="print-controls"><button type="button" onclick="window.print()">\u0637\u0628\u0627\u0639\u0629 \u0627\u0644\u0643\u0634\u0641 / \u062D\u0641\u0638 PDF</button>',
    '<span>\u0645\u0639\u0627\u064A\u0646\u0629 A4 \u0639\u0645\u0648\u062F\u064A \u2014 <b id="pages-count">\u062C\u0627\u0631\u064D \u062A\u062C\u0647\u064A\u0632 \u0627\u0644\u0635\u0641\u062D\u0627\u062A</b></span></div>',
    '<main id="pages"></main>',
    '<template id="report-intro">',
    intro,
    "</template>",
    '<template id="invoice-sources">',
    reports,
    "</template>",
    "<script>",
    options.autoPrint === false ? (options.quotationRegister ? pagerJs.replace("\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A", "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0639\u0631\u0648\u0636 \u0627\u0644\u0623\u0633\u0639\u0627\u0631") : pagerJs).replace(
      "}).then(()=>setTimeout(()=>window.print(),180));",
      '}).then(()=>{document.documentElement.dataset.printReady="true";});'
    ) : options.quotationRegister ? pagerJs.replace("\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A", "\u0643\u0634\u0641 \u062A\u0641\u0635\u064A\u0644\u064A \u0644\u0639\u0631\u0648\u0636 \u0627\u0644\u0623\u0633\u0639\u0627\u0631") : pagerJs,
    "</script>",
    "</body></html>"
  ].join("");
}

// local-server/report-ssr-entry.tsx
init_paginatePartyStatementPrint();
import { jsx as jsx23, jsxs as jsxs19 } from "react/jsx-runtime";
function renderSalesReport(snapshot, { fromDate = "", toDate = "", periodLabel = "\u0643\u0627\u0645\u0644 \u0627\u0644\u0641\u062A\u0631\u0629" } = {}) {
  const invoices = (snapshot.invoices || []).filter((inv) => isConfirmedSalesInvoice(inv) && (!fromDate || inv.date >= fromDate) && (!toDate || inv.date <= toDate));
  return buildDetailedSalesReportHtml(invoices, {
    companyName: snapshot.settings?.businessName || "",
    settings: snapshot.settings || {},
    periodLabel,
    invoiceTypeLabel: "\u0641\u0648\u0627\u062A\u064A\u0631 \u0627\u0644\u0645\u0628\u064A\u0639\u0627\u062A",
    searchLabel: "",
    customerName: (inv) => formatInvoiceCustomerDisplay(inv, snapshot.parties || []),
    treasuries: snapshot.treasuries || [],
    autoPrint: false
  });
}
function renderReport(snapshot, options = {}) {
  globalThis.__reportSnapshot = snapshot;
  try {
    const html = renderToStaticMarkup(React14.createElement(ReportsView, {
      initialReport: options.type || "customer_statement",
      exportSelection: {
        partyId: options.partyId,
        subPartyId: options.subPartyId,
        employeeId: options.employeeId,
        fromDate: options.fromDate,
        toDate: options.toDate,
        showItemDetails: options.showItemDetails,
        showImages: options.showImages
      }
    }));
    const start = html.indexOf('class="');
    return {
      html,
      hasReport: html.includes("report-a4-container"),
      type: options.type || "customer_statement",
      length: html.length
    };
  } finally {
    globalThis.__reportSnapshot = null;
  }
}
function renderDocument(snapshot, kind, record) {
  globalThis.__reportSnapshot = { ...snapshot, selectedVoucherForPrint: kind === "voucher" ? record : null, selectedPurchaseForPrint: kind === "purchase" ? record : null, selectedReturnForPrint: kind === "purchaseReturn" ? record : null, selectedSalesReturnForPrint: kind === "saleReturn" ? record : null };
  try {
    if (kind === "voucher") return { html: renderToStaticMarkup(React14.createElement(VoucherPrintModal)), filename: documentPdfFilename(record.type === "payment" ? "\u0633\u0646\u062F \u0635\u0631\u0641" : "\u0633\u0646\u062F \u0642\u0628\u0636", record.voucherNumber, void 0, record.date), script: "document.documentElement.dataset.printReady='true';", css: "" };
    if (kind === "clearing") {
      const reversed = snapshot.debtClearings.some((r) => r.reversesId === record.id);
      const status = record.reversesId ? "\u0642\u064A\u062F \u0639\u0643\u0633\u064A" : reversed ? snapshot.debtClearings.some((r) => r.replacesId === record.id) ? "\u0645\u0639\u062F\u0651\u0644" : "\u0645\u0644\u063A\u0649" : "\u0645\u0639\u062A\u0645\u062F";
      const html2 = renderToStaticMarkup(/* @__PURE__ */ jsxs19("div", { id: "clearing-print-document", className: "clearing-paper", children: [
        /* @__PURE__ */ jsx23(PrintHeader, { showBorder: false }),
        /* @__PURE__ */ jsx23("div", { dangerouslySetInnerHTML: { __html: renderClearingBody(record, snapshot.settings.currency, status) } }),
        /* @__PURE__ */ jsxs19("div", { className: "clr-sign", children: [
          /* @__PURE__ */ jsxs19("div", { children: [
            "\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0637\u0631\u0641 \u0627\u0644\u0623\u0648\u0644",
            /* @__PURE__ */ jsx23("span", { className: "clr-line" })
          ] }),
          /* @__PURE__ */ jsxs19("div", { children: [
            "\u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0637\u0631\u0641 \u0627\u0644\u062B\u0627\u0646\u064A",
            /* @__PURE__ */ jsx23("span", { className: "clr-line" })
          ] }),
          /* @__PURE__ */ jsxs19("div", { children: [
            "\u0627\u0644\u062E\u062A\u0645 \u0648\u0627\u0644\u062A\u0648\u0642\u064A\u0639",
            /* @__PURE__ */ jsx23("span", { className: "clr-line" }),
            /* @__PURE__ */ jsx23("div", { className: "clr-stamp", children: /* @__PURE__ */ jsx23(OfficialStamp, { size: "4cm" }) })
          ] })
        ] }),
        /* @__PURE__ */ jsx23("div", { className: "clr-foot", children: "\u062A\u0633\u0648\u064A\u0629 \u0645\u062D\u0627\u0633\u0628\u064A\u0629 \u062F\u0648\u0646 \u062D\u0631\u0643\u0629 \u0646\u0642\u062F\u064A\u0629 \u0623\u0648 \u0628\u0646\u0643\u064A\u0629." })
      ] }));
      return { html: html2, filename: clearingPdfFilename(record), script: "document.documentElement.dataset.printReady='true';", css: CLEARING_PRINT_CSS };
    }
    if (["purchase", "purchaseReturn", "saleReturn"].includes(kind)) return { html: renderToStaticMarkup(React14.createElement(kind === "saleReturn" ? SalesReturnPrintModal : PurchasePrintModal)), filename: documentPdfFilename(kind === "saleReturn" ? "\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A" : kind === "purchaseReturn" ? "\u0645\u0631\u062A\u062C\u0639 \u0645\u0634\u062A\u0631\u064A\u0627\u062A" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A", record.returnNumber || record.invoiceNumber, record.customerName || record.supplierName, record.date), script: "document.documentElement.dataset.printReady='true';", css: "" };
    if (kind !== "invoice") throw Error("OFFICIAL_DOCUMENT_KIND_INVALID");
    const qrParts = buildInvoiceQrParts(record, snapshot.settings, formatInvoiceCustomerDisplay(record, snapshot.parties || []), false, snapshot.treasuries || []);
    const html = renderToStaticMarkup(/* @__PURE__ */ jsxs19("div", { className: "sales-invoice-print-root sales-invoice-portrait", dir: "rtl", children: [
      /* @__PURE__ */ jsx23("div", { className: "sales-invoice-print-wrap", children: /* @__PURE__ */ jsx23(SalesInvoicePrintPage, { invoice: record, items: record.items || [], startIndex: 0, pageIndex: 0, pageCount: 1, currency: record.currencySymbol || snapshot.settings.currency, treasuries: snapshot.treasuries, compact: false, isDraft: false, qrParts, customerDisplayName: formatInvoiceCustomerDisplay(record, snapshot.parties || []) }) }),
      /* @__PURE__ */ jsx23(InvoiceQrAppendix, { parts: qrParts, number: record.invoiceNumber })
    ] }));
    const script = "const paginate=" + paginateSalesInvoice.toString() + ";" + String.raw`
  (async()=>{
   await document.fonts.ready;
   const root=document.querySelector('.sales-invoice-print-root'),wrap=root.firstElementChild,page=wrap.firstElementChild;
   await Promise.all([...page.images||page.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})));
   const table=page.querySelector('table'),body=table.tBodies[0],rows=[...body.rows],rect=page.getBoundingClientRect();
   const payment=page.querySelector('.sales-invoice-payment-area'),signature=page.querySelector('.sales-invoice-signature');
   const paddingBottom=parseFloat(getComputedStyle(page).paddingBottom);
   const footerHeight=payment?Math.max(0,payment.getBoundingClientRect().bottom-table.getBoundingClientRect().bottom):0;
   const cap=rect.width*297/210-paddingBottom-(body.getBoundingClientRect().top-rect.top)-28;
   const counts=paginate(rows.map(r=>r.getBoundingClientRect().height),cap,cap-footerHeight);
   if(counts.length>1){
    let start=0;const number=page.querySelector('.sales-invoice-number').textContent;
    const fragments=counts.map((count,i)=>{
     const clone=wrap.cloneNode(true),p=clone.firstElementChild;
     const b=p.querySelector('table').tBodies[0];b.replaceChildren(...rows.slice(start,start+count).map(row=>row.cloneNode(true)));start+=count;
     if(i!==counts.length-1){p.querySelector('.sales-invoice-payment-area')?.remove();p.querySelector('.sales-invoice-signature')?.remove();}
     p.dataset.salesPage=String(i+1);p.querySelector('.sales-invoice-number').textContent=number+'-'+(i+1);
     const n=document.createElement('div');n.className='sales-invoice-page-number';n.textContent='صفحة '+(i+1)+' من '+counts.length;p.append(n);return clone;
    });
    if(start!==rows.length)throw Error('INVOICE_PAGINATION_LOST_ROW');const appendix=root.querySelector('[data-invoice-qr-appendix]');root.replaceChildren(...fragments,...(appendix?[appendix]:[]));
   }
   document.documentElement.dataset.printReady='true';
  })();
`;
    return { html, filename: documentPdfFilename(record.workflowStatus === "quotation" ? "\u0639\u0631\u0636 \u0633\u0639\u0631" : "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0628\u064A\u0639\u0627\u062A", record.invoiceNumber, formatInvoiceCustomerDisplay(record, snapshot.parties || []), record.date), script, css: "" };
  } finally {
    globalThis.__reportSnapshot = null;
  }
}
export {
  paginatePartyStatementPrint,
  renderDocument,
  renderReport,
  renderSalesReport
};
