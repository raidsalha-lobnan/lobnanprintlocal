// src/utils/treasuryCurrencyBook.ts
function nativeBalances(t) {
  if (t.currencyBalances && Object.keys(t.currencyBalances).length) {
    for (const [c, n] of Object.entries(t.currencyBalances)) {
      if (!/^[A-Z]{3}$/.test(c) || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-5) throw Error("FX_NATIVE_BALANCE_INVALID");
    }
    return { ...t.currencyBalances };
  }
  if (!Number.isFinite(t.balance)) throw Error("FX_NATIVE_BALANCE_INVALID");
  if (t.currency && t.currency !== "ILS" && t.balance !== 0) throw Error("FX_NATIVE_BASELINE_REVIEW");
  return { [t.currency || "ILS"]: t.balance };
}

// src/utils/treasuryCodes.ts
var TREASURY_CODE_PATTERN = /^CASH-\d{4,}$/;
function canonicalTreasuryCode(value) {
  const code = String(value ?? "").trim();
  if (TREASURY_CODE_PATTERN.test(code)) return code;
  if (/^\d{4,}$/.test(code)) return "CASH-" + code;
  return "";
}
var ledgerAccountForTreasury = (kind) => kind === "cash" ? "1101" : "1102";

// src/sync-next/types.ts
var recordKey = (entity, id) => `${entity}${id}`;
function validateChanges(changes) {
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 80) {
    throw new Error("Operation must contain between 1 and 80 changes");
  }
  const seen = /* @__PURE__ */ new Set();
  for (const c of changes) {
    if (!c || !c.entity || !c.id || /[/\u001f]/.test(c.id)) throw new Error("Invalid entity/id");
    const key = recordKey(c.entity, c.id);
    if (seen.has(key)) throw new Error(`Duplicate change within operation: ${key}`);
    seen.add(key);
    if (c.value !== null && (typeof c.value !== "object" || Array.isArray(c.value))) {
      throw new Error("Record must be a plain object or null tombstone");
    }
    if (c.value && c.value.id != null && c.value.id !== c.id) {
      throw new Error(`Record ID mismatch: ${key}`);
    }
  }
  const raw = JSON.stringify(changes);
  const bytes = raw ? new TextEncoder().encode(raw).length : 0;
  if (!bytes || bytes > 24e5) {
    throw new Error("POSTGRES_SYNC_PAYLOAD_TOO_LARGE: \u062D\u062C\u0645 \u0628\u064A\u0627\u0646\u0627\u062A \u0639\u0645\u0644\u064A\u0629 \u0627\u0644\u062D\u0641\u0638 " + Math.ceil(bytes / 1024) + " \u0643\u064A\u0644\u0648\u0628\u0627\u064A\u062A\u060C \u0648\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 2344 \u0643\u064A\u0644\u0648\u0628\u0627\u064A\u062A. \u062A\u062D\u0642\u0642 \u0645\u0646 \u0639\u062F\u062F \u0627\u0644\u0635\u0648\u0631 \u0627\u0644\u0645\u0635\u063A\u0631\u0629 \u0627\u0644\u0643\u0628\u064A\u0631\u0629 \u062F\u0627\u062E\u0644 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629\u061B \u0644\u0627 \u062A\u0642\u0633\u0651\u0645 \u0627\u0644\u0642\u064A\u0648\u062F \u0627\u0644\u0645\u0627\u0644\u064A\u0629 \u0625\u0644\u0649 \u0639\u0645\u0644\u064A\u0627\u062A \u0645\u0633\u062A\u0642\u0644\u0629.");
  }
  if (/"(?:NaN|Infinity)"/.test(raw)) {
  }
}

// src/sync-next/treasuryTransferPosting.ts
var fail = (message) => {
  throw Error(message);
};
var round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
function money(n) {
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-5) fail("TREASURY_TRANSFER_INVALID_AMOUNT");
  return round(n);
}
var treasuryTransferCommandId = (r) => "treasury-transfer-" + r.id;
function buildTreasuryTransferPosting(rows, r) {
  if (!/^trf-[a-zA-Z0-9-]{1,80}$/.test(r.id) || !["deposit", "withdrawal", "transfer"].includes(r.operationType) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0, 10) !== r.date || !Number.isFinite(Date.parse(r.now)) || r.date > r.now.slice(0, 10)) fail("TREASURY_TRANSFER_INVALID_REQUEST");
  const n = money(r.amount), rate = r.exchangeRate, curr = r.currencyCode;
  if (n <= 0 || !/^[A-Z]{3}$/.test(curr) || !Number.isFinite(rate) || rate <= 0 || curr === "ILS" && rate !== 1) fail("TREASURY_TRANSFER_INVALID_CURRENCY_OR_RATE");
  const base = money(round(n * rate));
  if (base <= 0) fail("TREASURY_TRANSFER_ZERO_BASE");
  const tr = rows.treasuries || [], ac = rows.accounts || [];
  const find = (id) => {
    const matches = tr.filter((x) => x.id === id || x.value?.accountCode === id);
    if (matches.length !== 1 || matches[0].value.status !== "active" || matches[0].value._deleted || !canonicalTreasuryCode(matches[0].value.accountCode)) fail("TREASURY_TRANSFER_ACCOUNT_NOT_ACTIVE");
    return matches[0];
  };
  const src = find(r.sourceTreasuryId), dst = find(r.destTreasuryId);
  if (src.id === dst.id) fail("TREASURY_TRANSFER_SAME_ACCOUNT");
  const code = (t) => ledgerAccountForTreasury(t.type === "cash_box" ? "cash" : "noncash");
  const ledger = (c) => {
    const a = ac.filter((x) => x.value?.code === c && x.value?.type === "asset" && !x.value?._deleted);
    if (a.length !== 1) fail("TREASURY_TRANSFER_LEDGER_MISSING_" + c);
    money(a[0].value.balance);
    return a[0];
  };
  const source = ledger(code(src.value)), dest = ledger(code(dst.value));
  const changes = [];
  const add = (entity, id, value) => changes.push({ entity, id, value: JSON.parse(JSON.stringify(value)) });
  const jid = "je-" + r.id;
  if ((rows.journalEntries || []).some((x) => x.id === jid)) fail("TREASURY_TRANSFER_ALREADY_POSTED");
  const description = "\u062A\u062D\u0648\u064A\u0644 " + src.value.name + " / " + dst.value.name + (r.notes ? " - " + r.notes : "");
  for (const [entry, other, sign] of [[src, dst, -1], [dst, src, 1]]) {
    const t = entry.value, balances = nativeBalances(t);
    const old = money(Number(balances[curr] ?? 0));
    if (sign < 0 && old < n) fail("TREASURY_TRANSFER_INSUFFICIENT_CURRENCY_BALANCE");
    const after = money(round(old + sign * n)), book = money(round(money(t.balance) + sign * base));
    balances[curr] = after;
    const tx = { id: "tx-" + r.id + (sign < 0 ? "-out" : "-in"), treasuryId: t.id, treasuryName: t.name, date: r.date, type: sign < 0 ? "transfer_out" : "transfer_in", amount: n, currency: curr, currencySymbol: curr === "ILS" ? "\u20AA" : curr, exchangeRate: rate, baseCurrency: "ILS", baseAmount: sign * base, balanceAfter: book, balanceAfterCurrency: after, description, referenceType: "transfer", referenceId: r.id, targetTreasuryId: other.id, targetTreasuryName: other.value.name, contraAccountCode: code(other.value) };
    if ((t.transactions || []).some((x) => x.id === tx.id || x.referenceId === r.id)) fail("TREASURY_TRANSFER_DUPLICATE");
    add("treasuries", entry.id, { ...t, balance: book, currencyBalances: balances, transactions: [tx, ...t.transactions || []] });
  }
  add("journalEntries", jid, { id: jid, entryNumber: "JV-" + r.id, date: r.date, createdAt: r.now, description, referenceType: "transfer", referenceId: r.id, treasuryTransferVersion: 1, treasuryTransferRequest: r, lines: [
    { accountCode: dest.value.code, accountName: dest.value.name, debit: base, credit: 0, description: dst.value.name, treasuryId: dst.id, treasuryAccountCode: dst.value.accountCode },
    { accountCode: source.value.code, accountName: source.value.name, debit: 0, credit: base, description: src.value.name, treasuryId: src.id, treasuryAccountCode: src.value.accountCode }
  ] });
  if (source.id !== dest.id) {
    add("accounts", source.id, { ...source.value, balance: money(round(source.value.balance - base)) });
    add("accounts", dest.id, { ...dest.value, balance: money(round(dest.value.balance + base)) });
  }
  validateChanges(changes);
  return changes;
}
export {
  buildTreasuryTransferPosting,
  treasuryTransferCommandId
};
