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
function verifiedCurrencyIssueMinor(t, currency, amount) {
  const minor = (n) => {
    if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-5) throw Error("FX_BOOK_BASELINE_REVIEW");
    return Math.round(n * 100);
  };
  const holdings = nativeBalances(t), q = minor(amount), held = minor(holdings[currency] ?? 0);
  if (q <= 0 || held < q) throw Error("FX_INSUFFICIENT_NATIVE_BALANCE");
  if (currency === "ILS") return q;
  let total = minor(holdings.ILS ?? 0), selected = 0;
  for (const [c, qty] of Object.entries(holdings)) {
    if (c === "ILS") continue;
    let units = 0, book = 0;
    const ids = /* @__PURE__ */ new Set();
    for (const x of t.transactions || []) {
      if (x.currency !== c) continue;
      if (ids.has(x.id) || !["deposit", "withdrawal", "transfer_in", "transfer_out"].includes(x.type) || typeof x.baseAmount !== "number") throw Error("FX_BOOK_BASELINE_REVIEW");
      ids.add(x.id);
      const sign = ["deposit", "transfer_in"].includes(x.type) ? 1 : -1, b = minor(x.baseAmount);
      if (sign * b < 0) throw Error("FX_BOOK_BASELINE_REVIEW");
      units += sign * minor(x.amount);
      book += b;
    }
    if (units !== minor(qty) || book < 0 || units < 0 || units === 0 && book !== 0) throw Error("FX_BOOK_BASELINE_REVIEW");
    total += book;
    if (c === currency) selected = book;
  }
  if (total !== minor(t.balance) || selected <= 0) throw Error("FX_BOOK_BASELINE_REVIEW");
  return q === held ? selected : Number((2n * BigInt(q) * BigInt(selected) + BigInt(held)) / (2n * BigInt(held)));
}

// src/utils/treasuryCodes.ts
var MAIN_CASH_TREASURY_CODE = "CASH-1101";
var TREASURY_CODE_PATTERN = /^CASH-\d{4,}$/;
function canonicalTreasuryCode(value) {
  const code = String(value ?? "").trim();
  if (TREASURY_CODE_PATTERN.test(code)) return code;
  if (/^\d{4,}$/.test(code)) return "CASH-" + code;
  return "";
}
var ledgerAccountForTreasury = (kind) => kind === "cash" ? "1101" : "1102";
var supportsTreasuryCurrency = (t, currency) => t.type === "cash_box" && t.accountCode === MAIN_CASH_TREASURY_CODE || !t.currency || t.currency === currency;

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
  if (!/^trf-[a-zA-Z0-9-]{1,80}$/.test(r.id) || !["deposit", "withdrawal", "transfer", "exchange"].includes(r.operationType) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0, 10) !== r.date || !Number.isFinite(Date.parse(r.now)) || r.date > r.now.slice(0, 10)) fail("TREASURY_TRANSFER_INVALID_REQUEST");
  const n = money(r.amount), rate = r.exchangeRate, curr = r.currencyCode;
  if (n <= 0 || !/^[A-Z]{3}$/.test(curr) || !Number.isFinite(rate) || rate <= 0 || curr === "ILS" && r.operationType !== "exchange" && rate !== 1) fail("TREASURY_TRANSFER_INVALID_CURRENCY_OR_RATE");
  const exchange = r.operationType === "exchange";
  const destCurrency = exchange ? r.destinationCurrency : curr, destAmount = exchange ? money(Number(r.destinationAmount)) : n;
  const cross = exchange && curr !== "ILS" && destCurrency !== "ILS";
  if (exchange && (!destCurrency || !/^[A-Z]{3}$/.test(destCurrency) || destCurrency === curr || destAmount <= 0)) fail("FX_EXCHANGE_PAIR_INVALID");
  if (cross) {
    if (!Number.isFinite(r.destinationExchangeRate) || r.destinationExchangeRate <= 0) fail("FX_DESTINATION_RATE_REQUIRED");
    if (Math.abs(n * rate - destAmount * r.destinationExchangeRate) > 0.011) fail("FX_ACTUAL_RATE_MISMATCH");
  } else if (r.destinationExchangeRate !== void 0) fail("FX_UNEXPECTED_DESTINATION_RATE");
  else if (exchange && Math.abs((curr === "ILS" ? destAmount * rate : n * rate) - (curr === "ILS" ? n : destAmount)) > 0.011) fail("FX_ACTUAL_RATE_MISMATCH");
  const tr = rows.treasuries || [], ac = rows.accounts || [];
  const find = (id) => {
    const matches = tr.filter((x) => x.id === id || x.value?.accountCode === id);
    if (matches.length !== 1 || matches[0].value.status !== "active" || matches[0].value._deleted || !canonicalTreasuryCode(matches[0].value.accountCode)) fail("TREASURY_TRANSFER_ACCOUNT_NOT_ACTIVE");
    return matches[0];
  };
  const src = find(r.sourceTreasuryId), dst = find(r.destTreasuryId);
  if (!supportsTreasuryCurrency(src.value, curr) || !supportsTreasuryCurrency(dst.value, destCurrency)) fail("FX_TREASURY_CURRENCY_UNSUPPORTED");
  if (src.id === dst.id && !exchange) fail("TREASURY_TRANSFER_SAME_ACCOUNT");
  const base = verifiedCurrencyIssueMinor(src.value, curr, n) / 100;
  const destinationBase = cross ? round(destAmount * r.destinationExchangeRate) : exchange ? curr === "ILS" ? n : destAmount : base;
  if (base <= 0 || destinationBase <= 0) fail("TREASURY_TRANSFER_ZERO_BASE");
  const variance = money(round(destinationBase - base));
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
  const staged = /* @__PURE__ */ new Map();
  for (const [entry, other, sign] of [[src, dst, -1], [dst, src, 1]]) {
    const t = staged.get(entry.id) || entry.value, balances = nativeBalances(t);
    const c = sign < 0 ? curr : destCurrency, amount = sign < 0 ? n : destAmount, bookLeg = sign < 0 ? base : destinationBase;
    const old = money(Number(balances[c] ?? 0));
    if (sign < 0 && old < amount) fail("TREASURY_TRANSFER_INSUFFICIENT_CURRENCY_BALANCE");
    const after = money(round(old + sign * amount)), book = money(round(money(t.balance) + sign * bookLeg));
    balances[c] = after;
    const tx = { id: "tx-" + r.id + (sign < 0 ? "-out" : "-in"), treasuryId: t.id, treasuryName: t.name, date: r.date, type: sign < 0 ? "transfer_out" : "transfer_in", amount, currency: c, currencySymbol: c === "ILS" ? "\u20AA" : c, exchangeRate: c === "ILS" ? 1 : cross ? sign < 0 ? rate : r.destinationExchangeRate : exchange ? rate : bookLeg / amount, baseCurrency: "ILS", baseAmount: sign * bookLeg, balanceAfter: book, balanceAfterCurrency: after, description, referenceType: "transfer", referenceId: r.id, targetTreasuryId: other.id, targetTreasuryName: other.value.name, contraAccountCode: code(other.value) };
    if ((t.transactions || []).some((x) => x.id === tx.id || !exchange && x.referenceId === r.id)) fail("TREASURY_TRANSFER_DUPLICATE");
    staged.set(entry.id, { ...t, balance: book, currencyBalances: balances, transactions: [tx, ...t.transactions || []] });
  }
  for (const [id, t] of staged) add("treasuries", id, t);
  const lines = [{ accountCode: dest.value.code, accountName: dest.value.name, debit: destinationBase, credit: 0, description: dst.value.name, treasuryId: dst.id, treasuryAccountCode: dst.value.accountCode }, { accountCode: source.value.code, accountName: source.value.name, debit: 0, credit: base, description: src.value.name, treasuryId: src.id, treasuryAccountCode: src.value.accountCode }];
  const deltas = /* @__PURE__ */ new Map();
  for (const [a, d] of [[source, -base], [dest, destinationBase]]) {
    const prior = deltas.get(a.id);
    deltas.set(a.id, { ...a, delta: money(round((prior?.delta || 0) + d)) });
  }
  if (variance) {
    const gain = variance > 0, c = gain ? "4198" : "5298", type = gain ? "revenue" : "expense";
    const name = gain ? "\u0623\u0631\u0628\u0627\u062D \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629" : "\u062E\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629";
    const candidates = ac.filter((x) => x.value.code === c), id = "account-fx-" + c;
    if (candidates.length > 1 || candidates.length === 1 && (candidates[0].value.type !== type || candidates[0].value.name !== name) || !candidates.length && ac.some((x) => x.id === id)) fail("FX_LEDGER_ACCOUNT_CONFLICT");
    const a = candidates[0] || { id, value: { code: c, type, name, balance: 0, isSystem: true } };
    add("accounts", a.id, { ...a.value, balance: money(round(a.value.balance + Math.abs(variance))) });
    lines.push({ accountCode: c, accountName: name, debit: gain ? 0 : -variance, credit: gain ? variance : 0, description, treasuryId: "", treasuryAccountCode: "" });
  }
  for (const { id, value, delta } of deltas.values()) if (delta) add("accounts", id, { ...value, balance: money(round(value.balance + delta)) });
  add("journalEntries", jid, { id: jid, entryNumber: "JV-" + r.id, date: r.date, createdAt: r.now, description, referenceType: "transfer", referenceId: r.id, treasuryTransferVersion: 1, treasuryTransferRequest: r, ...exchange ? { fxRealizedAmount: variance } : {}, lines });
  validateChanges(changes);
  return changes;
}
var STANDALONE_TREASURY_ACCOUNTS = { deposit: ["3101", "3102", "3201", "4201", "4101"], withdrawal: ["3102", "5205", "1104", "5201", "5202", "5203"] };
var standaloneTreasuryCommandId = (r) => "treasury-standalone-" + r.id;
var standaloneTypes = { "3101": "equity", "3102": "equity", "3201": "equity", "4201": "revenue", "4101": "revenue", "5205": "expense", "1104": "asset", "5201": "expense", "5202": "expense", "5203": "expense" };
function standaloneTreasuryContraAllowed(account, operation) {
  const code = account.code;
  if (STANDALONE_TREASURY_ACCOUNTS[operation].includes(code)) return standaloneTypes[code] === account.type;
  return !account.isSystem && !Object.hasOwn(standaloneTypes, code) && !["4198", "5298"].includes(code) && ["equity", "revenue", "expense"].includes(account.type);
}
function buildStandaloneTreasuryPosting(rows, r) {
  if (!/^trf-[0-9a-f-]{36}$/i.test(r.id) || !["deposit", "withdrawal"].includes(r.operationType) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0, 10) !== r.date || !Number.isFinite(Date.parse(r.now)) || r.date > r.now.slice(0, 10)) fail("TREASURY_STANDALONE_REQUEST_INVALID");
  const n = money(r.amount), rate = r.exchangeRate, currency = r.currencyCode, deposit = r.operationType === "deposit";
  if (n <= 0 || n > 1e8 || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(rate) || rate <= 0 || rate > 1e6 || currency === "ILS" && rate !== 1) fail("TREASURY_STANDALONE_AMOUNT_RATE_INVALID");
  const tr = (rows.treasuries || []).filter((x) => x.id === r.treasuryId || x.value?.accountCode === r.treasuryId);
  if (tr.length !== 1 || tr[0].value.status !== "active" || tr[0].value._deleted || !canonicalTreasuryCode(tr[0].value.accountCode)) fail("TREASURY_STANDALONE_TREASURY_INVALID");
  const { id: tid, value: t } = tr[0];
  const cash = t.type === "cash_box";
  if (cash !== (t.accountCode === "CASH-1101") || cash && tid !== "treasury-cash-main" || !supportsTreasuryCurrency(t, currency)) fail("TREASURY_STANDALONE_CURRENCY_OR_TREASURY_INVALID");
  const ac = rows.accounts || [], findAccount = (code, type2) => {
    const found = ac.filter((x) => x.value?.code === code && !x.value?._deleted);
    if (found.length !== 1 || found[0].value.type !== type2) fail("TREASURY_STANDALONE_LEDGER_INVALID_" + code);
    money(found[0].value.balance);
    return found[0];
  };
  const candidate = ac.filter((x) => x.value?.code === r.contraAccountCode && !x.value?._deleted);
  if (candidate.length !== 1 || !standaloneTreasuryContraAllowed(candidate[0].value, r.operationType)) fail("TREASURY_STANDALONE_CONTRA_INVALID");
  const gl = findAccount(ledgerAccountForTreasury(cash ? "cash" : "noncash"), "asset"), contra = findAccount(r.contraAccountCode, candidate[0].value.type);
  const actual = money(round(n * rate));
  if (actual <= 0) fail("TREASURY_STANDALONE_ZERO_BASE");
  const balances = nativeBalances(t), old = money(Number(balances[currency] ?? 0));
  if (!deposit && old < n) fail("TREASURY_STANDALONE_INSUFFICIENT_BALANCE");
  const book = deposit ? actual : verifiedCurrencyIssueMinor(t, currency, n) / 100, sign = deposit ? 1 : -1;
  const after = money(round(old + sign * n)), baseAfter = money(round(t.balance + sign * book));
  balances[currency] = after;
  const vid = "vch-" + r.id, jid = "je-" + r.id, txid = "tx-" + r.id;
  const num = (deposit ? "DEP-" : "WTH-") + r.date.replaceAll("-", "") + "-" + r.id.slice(4).replaceAll("-", "").slice(0, 16).toUpperCase();
  if ((rows.vouchers || []).some((x) => x.id === vid || x.value?.voucherNumber === num) || (rows.journalEntries || []).some((x) => x.id === jid) || (t.transactions || []).some((x) => x.id === txid)) fail("TREASURY_STANDALONE_ALREADY_POSTED");
  const partyName = String(r.partyName || contra.value.name).trim().slice(0, 200) || contra.value.name;
  const description = (deposit ? "\u0625\u064A\u062F\u0627\u0639 \u0641\u064A " : "\u0633\u062D\u0628 \u0645\u0646 ") + t.name + " \u2014 " + partyName + (r.notes ? " \u2014 " + String(r.notes).slice(0, 400) : "");
  const type = deposit ? "receipt" : "payment", currencySymbol = currency === "ILS" ? "\u20AA" : currency;
  const marker = { treasuryStandaloneVersion: 1, treasuryStandaloneRequest: r };
  const lines = [
    { accountCode: gl.value.code, accountName: gl.value.name, debit: deposit ? book : 0, credit: deposit ? 0 : book, description, treasuryId: tid, treasuryAccountCode: t.accountCode },
    { accountCode: contra.value.code, accountName: contra.value.name, debit: deposit ? 0 : actual, credit: deposit ? actual : 0, description, treasuryId: "", treasuryAccountCode: "" }
  ];
  const changes = [];
  const put = (entity, id, value) => changes.push({ entity, id, value: JSON.parse(JSON.stringify(value)) });
  const gain = deposit ? 0 : money(round(actual - book));
  if (gain) {
    const code = gain > 0 ? "4198" : "5298", type2 = gain > 0 ? "revenue" : "expense", name = gain > 0 ? "\u0623\u0631\u0628\u0627\u062D \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629" : "\u062E\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629";
    const found = ac.filter((x) => x.value?.code === code), id = "account-fx-" + code;
    if (found.length > 1 || found.length === 1 && (found[0].value.type !== type2 || found[0].value.name !== name || found[0].value._deleted) || !found.length && ac.some((x) => x.id === id)) fail("FX_LEDGER_ACCOUNT_CONFLICT");
    const a = found[0] || { id, value: { code, name, type: type2, balance: 0, isSystem: true } };
    put("accounts", a.id, { ...a.value, balance: money(round(a.value.balance + Math.abs(gain))) });
    lines.push({ accountCode: code, accountName: name, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0, description, treasuryId: "", treasuryAccountCode: "" });
  }
  const tx = { id: txid, treasuryId: tid, treasuryName: t.name, date: r.date, type: r.operationType, amount: n, currency, currencySymbol, exchangeRate: rate, baseCurrency: "ILS", baseAmount: sign * book, balanceAfter: baseAfter, balanceAfterCurrency: after, voucherNumber: num, partyName, description, referenceType: type, referenceId: vid, contraAccountCode: contra.value.code, contraAccountName: contra.value.name, treasuryStandaloneVersion: 1 };
  put("treasuries", tid, { ...t, balance: baseAfter, currencyBalances: balances, transactions: [tx, ...t.transactions || []] });
  put("accounts", gl.id, { ...gl.value, balance: money(round(gl.value.balance + sign * book)) });
  const contraDelta = (["asset", "expense"].includes(contra.value.type) ? -sign : sign) * actual;
  put("accounts", contra.id, { ...contra.value, balance: money(round(contra.value.balance + contraDelta)) });
  put("vouchers", vid, { id: vid, voucherNumber: num, type, date: r.date, partyId: "treasury-party", partyName, amount: n, currency, currencySymbol, exchangeRate: rate, baseAmount: actual, cashBookAmount: book, fxRealizedAmount: gain, paymentMethod: cash ? "cash" : t.type === "digital_wallet" ? "e_wallet" : "bank_transfer", accountCode: contra.value.code, treasuryAccountCode: t.accountCode, description, relatedDocType: "treasury_standalone", relatedDocId: r.id, treasuryStandaloneVersion: 1 });
  put("journalEntries", jid, { id: jid, entryNumber: "JV-" + num, date: r.date, createdAt: r.now, description, referenceType: type, referenceId: vid, ...marker, lines });
  validateChanges(changes);
  return changes;
}
export {
  STANDALONE_TREASURY_ACCOUNTS,
  buildStandaloneTreasuryPosting,
  buildTreasuryTransferPosting,
  standaloneTreasuryCommandId,
  standaloneTreasuryContraAllowed,
  treasuryTransferCommandId
};
