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
var MAIN_CASH_TREASURY_CODE = "CASH-1101";
var TREASURY_CODE_PATTERN = /^CASH-\d{4,}$/;
function canonicalTreasuryCode(value) {
  const code = String(value ?? "").trim();
  if (TREASURY_CODE_PATTERN.test(code)) return code;
  if (/^\d{4,}$/.test(code)) return "CASH-" + code;
  return "";
}
function requiredTreasury(list, kind, selectedCode) {
  const code = kind === "cash" ? MAIN_CASH_TREASURY_CODE : canonicalTreasuryCode(selectedCode);
  if (!code) throw new Error("\u064A\u062C\u0628 \u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0635\u0646\u062F\u0648\u0642 \u0627\u0644\u0628\u0646\u0643\u064A \u0623\u0648 \u0627\u0644\u0645\u062D\u0641\u0638\u0629 \u0642\u0628\u0644 \u0627\u0644\u062D\u0641\u0638.");
  const matching = list.filter((t) => t.accountCode === code && t.status !== "inactive");
  if (matching.length !== 1) throw new Error("\u0631\u0645\u0632 \u0627\u0644\u0635\u0646\u062F\u0648\u0642 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0623\u0648 \u0645\u0643\u0631\u0631\u060C \u064A\u0631\u062C\u0649 \u0645\u0631\u0627\u062C\u0639\u0629 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0635\u0646\u0627\u062F\u064A\u0642.");
  const treasury = matching[0];
  const allowed = kind === "cash" ? treasury.type === "cash_box" && treasury.accountCode === MAIN_CASH_TREASURY_CODE : treasury.type !== "cash_box" && treasury.accountCode !== MAIN_CASH_TREASURY_CODE;
  if (!allowed) throw new Error("\u0644\u0627 \u064A\u0645\u0643\u0646 \u062A\u0648\u062C\u064A\u0647 \u0627\u0644\u0645\u0628\u0644\u063A \u0625\u0644\u0649 \u0635\u0646\u062F\u0648\u0642 \u0645\u0646 \u0646\u0648\u0639 \u0645\u062E\u062A\u0644\u0641.");
  return treasury;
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

// src/sync-next/expensePosting.ts
var EXPENSE_PAYABLE_CODE = "2190";
var EXPENSE_PAYABLE_NAME = "\u0645\u0635\u0631\u0648\u0641\u0627\u062A \u0645\u0633\u062A\u062D\u0642\u0629";
var fail = (s) => {
  throw Error(s);
};
var cents = (n) => {
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-5) fail("EXPENSE_INVALID_AMOUNT");
  return Math.round(Number(n) * 100);
};
var m = (n) => {
  if (!Number.isSafeInteger(n)) fail("EXPENSE_OVERFLOW");
  return n / 100;
};
var pos = (n) => {
  const c = cents(n);
  if (c <= 0) fail("EXPENSE_POSITIVE_AMOUNT_REQUIRED");
  return c;
};
var validId = (x) => typeof x === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(x);
var dateValid = (x, now) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x) || !Number.isFinite(Date.parse(x)) || new Date(x).toISOString().slice(0, 10) !== x || x > now.slice(0, 10)) fail("EXPENSE_DATE_INVALID");
  return x;
};
var expenseCommandId = (op) => "expense-posting-" + op.kind + "-" + (op.kind === "create" ? op.id : op.requestId);
function buildExpensePosting(rows, op, now) {
  if (!validId(op.id) || !Number.isFinite(Date.parse(now)) || op.kind !== "create" && !validId(op.requestId)) fail("EXPENSE_REQUEST_INVALID");
  const changes = /* @__PURE__ */ new Map();
  const get = (e, id) => changes.get(e + "|" + id)?.value ?? rows[e]?.find((x) => x.id === id)?.value;
  const put = (entity, id, value) => changes.set(entity + "|" + id, { entity, id, value: JSON.parse(JSON.stringify(value)) });
  const fresh = (e, id) => {
    if (get(e, id)) fail("EXPENSE_DUPLICATE_OPERATION");
  };
  const accounts = (rows.accounts || []).filter((x) => !x.value?._deleted);
  const ledger = (code, type) => {
    const found = accounts.filter((x) => x.value.code === code);
    if (code === EXPENSE_PAYABLE_CODE && found.length === 0) {
      const id = "account-accrued-expenses-2190", value = get("accounts", id);
      if (value && value.code !== code) fail("EXPENSE_PAYABLE_ID_CONFLICT");
      if (!value) put("accounts", id, { code, name: EXPENSE_PAYABLE_NAME, type: "liability", balance: 0, isSystem: true });
      return { id, value: get("accounts", id) };
    }
    if (found.length !== 1 || found[0].value.type !== type || code === EXPENSE_PAYABLE_CODE && found[0].value.name !== EXPENSE_PAYABLE_NAME) fail("EXPENSE_LEDGER_ACCOUNT_INVALID_" + code);
    return { id: found[0].id, value: get("accounts", found[0].id) };
  };
  const journal = (id, ref, kind, date, desc, entries) => {
    fresh("journalEntries", id);
    const lines = entries.filter((l) => l.dr || l.cr).map((l) => {
      if (l.dr < 0 || l.cr < 0 || l.dr && l.cr) fail("EXPENSE_JOURNAL_INVALID");
      const a = ledger(l.code, l.type);
      const delta = ["asset", "expense"].includes(a.value.type) ? l.dr - l.cr : l.cr - l.dr;
      put("accounts", a.id, { ...a.value, balance: m(cents(a.value.balance) + delta) });
      return { accountCode: l.code, accountName: a.value.name, debit: m(l.dr), credit: m(l.cr), description: desc };
    });
    if (lines.length < 2 || entries.reduce((s, l) => s + l.dr - l.cr, 0) !== 0) fail("EXPENSE_JOURNAL_UNBALANCED");
    put("journalEntries", id, { id, entryNumber: "JE-" + id, date, createdAt: now, referenceType: kind, referenceId: ref, description: desc, expensePostingVersion: 1, expenseId: op.id, lines });
  };
  const payable = (dr, cr) => ({ code: EXPENSE_PAYABLE_CODE, type: "liability", dr, cr });
  const cost = (code, dr, cr) => ({ code, type: "expense", dr, cr });
  const marker = { expensePostingVersion: 1, expenseOperation: op, expenseOperationAt: now };
  const settlement = (e, p, date, id, base, refund = false) => {
    if (!["cash", "bank_transfer"].includes(p.method) || !p.treasuryCode) fail("EXPENSE_TREASURY_REQUIRED");
    const t0 = requiredTreasury((rows.treasuries || []).map((r) => get("treasuries", r.id)), p.method === "cash" ? "cash" : "noncash", p.treasuryCode);
    if (t0.accountCode !== p.treasuryCode || t0.status !== "active" || t0.currency && t0.currency !== e.currency) fail("EXPENSE_TREASURY_INVALID");
    const tr = (rows.treasuries || []).find((r) => r.value.accountCode === t0.accountCode);
    const n = pos(p.amount), curr = e.currency || "ILS", rate = e.exchangeRate || 1;
    const sign = refund ? 1 : -1;
    const balances = nativeBalances(t0);
    if (!refund && curr !== "ILS" && cents(balances[curr] ?? 0) < n) fail("FX_INSUFFICIENT_NATIVE_BALANCE");
    const after = cents(balances[curr] ?? 0) + sign * n, book = cents(t0.balance) + sign * base;
    const vId = (refund ? "refund-" : "pay-") + id;
    fresh("vouchers", vId);
    const voucherNumber = (refund ? "RC-EXP-" : "PV-EXP-") + id;
    const isCorrection = refund && op.kind === "reverse" && op.reversalKind === "entry_error";
    const description = (isCorrection ? "\u0639\u0643\u0633 \u0642\u064A\u062F " : refund ? "\u0627\u0633\u062A\u0631\u062F\u0627\u062F " : "\u0633\u062F\u0627\u062F ") + e.expenseAccountName + " - " + e.beneficiary;
    const gl = ledgerAccountForTreasury(p.method === "cash" ? "cash" : "noncash");
    put("vouchers", vId, { id: vId, voucherNumber, type: refund ? "receipt" : "payment", partyId: "", partyName: e.beneficiary, date, amount: m(n), baseAmount: m(base), currency: curr, currencySymbol: e.currencySymbol || curr, exchangeRate: rate, paymentMethod: p.method, treasuryAccountCode: t0.accountCode, accountCode: EXPENSE_PAYABLE_CODE, description, relatedDocId: e.id, relatedDocType: isCorrection ? "expense_error_reversal" : refund ? "expense_refund" : "expense_settlement", expensePostingVersion: 1 });
    put("treasuries", tr.id, { ...t0, balance: m(book), currencyBalances: { ...balances, [curr]: m(after) }, transactions: [{ id: "tx-" + vId, treasuryId: t0.id, treasuryName: t0.name, date, type: refund ? "deposit" : "withdrawal", amount: m(n), currency: curr, currencySymbol: e.currencySymbol || curr, exchangeRate: rate, baseCurrency: "ILS", baseAmount: sign * m(base), balanceAfter: m(book), balanceAfterCurrency: m(after), referenceType: refund ? "receipt" : "payment", referenceId: vId, voucherNumber, partyName: e.beneficiary, description }, ...t0.transactions || []] });
    journal("je-" + vId, vId, refund ? "receipt" : "payment", date, description, [payable(refund ? 0 : base, refund ? base : 0), { code: gl, type: "asset", dr: refund ? base : 0, cr: refund ? 0 : base }]);
    return { id: vId, date, amount: m(n), baseAmount: m(base), treasuryAccountCode: t0.accountCode, treasuryName: t0.name, paymentMethod: p.method, voucherNumber };
  };
  const applyPayment = (e, p, date, id) => {
    const n = pos(p.amount), due = cents(e.remainingAmount), baseDue = cents(e.baseRemainingAmount);
    if (op.kind === "settle" && e.currency !== "ILS" && p.actualRate !== e.exchangeRate) fail("EXPENSE_FX_SETTLEMENT_REQUIRES_RATE_REVIEW");
    if (n > due) fail("EXPENSE_PAYMENT_EXCEEDS_DUE");
    const base = n === due ? baseDue : Math.round(n * (e.exchangeRate || 1));
    if (base <= 0 || base > baseDue) fail("EXPENSE_PAYMENT_BASE_INVALID");
    const st = settlement(e, p, date, id, base);
    const remaining = due - n;
    return { ...e, settlements: [...e.settlements || [], st], paidAmount: m(cents(e.paidAmount) + n), basePaidAmount: m(cents(e.basePaidAmount) + base), remainingAmount: m(remaining), baseRemainingAmount: m(baseDue - base), status: remaining ? "partial" : "paid", paymentMethod: p.method, treasuryAccountCode: st.treasuryAccountCode, treasuryName: st.treasuryName, voucherNumber: st.voucherNumber };
  };
  if (op.kind === "create") {
    fresh("expenses", op.id);
    const d = op.data, n = pos(d.amount), date = dateValid(d.date, now), curr = d.currency || "ILS", rate = d.exchangeRate ?? 1;
    if (!/^[A-Z]{3}$/.test(curr) || !Number.isFinite(rate) || rate <= 0 || curr === "ILS" && rate !== 1 || !String(d.beneficiary || "").trim() || !["maintenance", "rent", "utilities", "marketing", "hospitality", "supplies", "other"].includes(d.category)) fail("EXPENSE_FIELDS_INVALID");
    const a = ledger(d.expenseAccountCode, "expense");
    if (!a.value.code.startsWith("52") || ["5201", "5299"].includes(a.value.code)) fail("EXPENSE_OPERATING_ACCOUNT_REQUIRED");
    const base = Math.round(n * rate);
    if (base <= 0) fail("EXPENSE_ZERO_BASE");
    const e = { id: op.id, date, expenseAccountCode: a.value.code, expenseAccountName: a.value.name, category: d.category, categoryName: d.categoryName, beneficiary: d.beneficiary, notes: d.notes || "", taxInvoiceNumber: d.taxInvoiceNumber, amount: m(n), totalAmount: m(n), paidAmount: 0, remainingAmount: m(n), baseAmount: m(base), basePaidAmount: 0, baseRemainingAmount: m(base), currency: curr, currencySymbol: d.currencySymbol || curr, exchangeRate: rate, paymentMethod: "credit", treasuryAccountCode: "", treasuryName: "", createdAt: now, journalEntryId: "je-" + op.id, expensePostingVersion: 1, settlements: [], status: "unpaid" };
    journal(e.journalEntryId, e.id, "expense", date, e.expenseAccountName + " - " + e.beneficiary, [cost(e.expenseAccountCode, base, 0), payable(0, base)]);
    put("expenses", e.id, { ...op.payment ? applyPayment(e, op.payment, date, e.id) : e, ...marker });
  } else {
    const e = get("expenses", op.id);
    if (!e || e.expensePostingVersion !== 1 || e.status === "reversed" || !Array.isArray(e.settlements)) fail("EXPENSE_LEGACY_OR_REVERSED_REVIEW");
    const date = dateValid(op.date, now);
    if (date < e.date || e.settlements.some((s) => s.date > date)) fail("EXPENSE_DATE_BEFORE_EXISTING_EVENT");
    if (op.kind === "settle") put("expenses", e.id, { ...applyPayment(e, op.payment, date, op.requestId), ...marker });
    else if (op.kind === "reclassify") {
      const a = ledger(op.expenseAccountCode, "expense");
      if (a.value.code === e.expenseAccountCode || !a.value.code.startsWith("52") || ["5201", "5299"].includes(a.value.code) || !op.reason.trim()) fail("EXPENSE_RECLASSIFICATION_INVALID");
      const base = pos(e.baseAmount);
      journal("je-" + op.requestId, e.id, "expense", date, op.reason, [cost(a.value.code, base, 0), cost(e.expenseAccountCode, 0, base)]);
      put("expenses", e.id, { ...e, ...marker, expenseAccountCode: a.value.code, expenseAccountName: a.value.name });
    } else if (op.kind === "reverse") {
      if (op.confirmed !== true || !op.reason.trim() || !["refund", "entry_error"].includes(op.reversalKind)) fail("EXPENSE_REVERSAL_CONFIRMATION_REQUIRED");
      for (const s of e.settlements) {
        settlement(e, { amount: s.amount, treasuryCode: s.treasuryAccountCode, method: s.paymentMethod }, date, op.requestId + "-" + s.id, cents(s.baseAmount), true);
      }
      const base = pos(e.baseAmount);
      journal("je-" + op.requestId, e.id, "expense", date, op.reason, [payable(base, 0), cost(e.expenseAccountCode, 0, base)]);
      put("expenses", e.id, { ...e, ...marker, status: "reversed", reversedAt: date, reversalReason: op.reason, reversalKind: op.reversalKind, remainingAmount: 0, baseRemainingAmount: 0 });
    }
  }
  const result = [...changes.values()];
  validateChanges(result);
  return result;
}
export {
  EXPENSE_PAYABLE_CODE,
  EXPENSE_PAYABLE_NAME,
  buildExpensePosting,
  expenseCommandId
};
