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
function normalizeExpenseDetails(lines) {
  if (!Array.isArray(lines) || lines.length > 200) throw Error("EXPENSE_DETAILS_INVALID");
  return lines.map((l) => {
    const description = String(l.description || "").trim(), q = l.quantity, p = l.unitPrice;
    if (!description || description.length > 300 || !Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p < 0 || Math.abs(p * 100 - Math.round(p * 100)) > 1e-5 || !Number.isSafeInteger(Math.round(q * p * 100))) throw Error("EXPENSE_DETAIL_INVALID");
    if (l.notes !== void 0 && (typeof l.notes !== "string" || l.notes.length > 2e3)) throw Error("EXPENSE_DETAIL_NOTES_INVALID");
    const notes = l.notes?.trim();
    const gross = Math.round(q * p * 100) / 100, discount = l.discount;
    if (discount !== void 0 && (!Number.isFinite(discount) || discount < 0 || discount > gross || Math.abs(discount * 100 - Math.round(discount * 100)) > 1e-5)) throw Error("EXPENSE_LINE_DISCOUNT_INVALID");
    return { description, quantity: q, unitPrice: p, total: Math.round((gross - (discount || 0)) * 100) / 100, ...discount !== void 0 ? { discount, gross } : {}, ...notes ? { notes } : {} };
  });
}
var expenseDetailsTotal = (lines) => lines.reduce((n, l) => n + Math.round(l.total * 100), 0) / 100;
function expenseInvoiceTotals(lines, discount) {
  const subtotal = lines.reduce((n, l) => n + Math.round((l.gross ?? l.total) * 100), 0) / 100;
  const afterLines = expenseDetailsTotal(lines);
  if (!Number.isFinite(discount) || discount < 0 || discount > afterLines || Math.abs(discount * 100 - Math.round(discount * 100)) > 1e-5) throw Error("EXPENSE_INVOICE_DISCOUNT_INVALID");
  return { subtotal, lineDiscount: Math.round((subtotal - afterLines) * 100) / 100, discount, net: Math.round((afterLines - discount) * 100) / 100 };
}

// src/utils/expenseCategoryRegistry.ts
var isCustomExpenseCategoryId = (id) => typeof id === "string" && /^expense-type-[a-zA-Z0-9-]{1,64}$/.test(id);
var isExpenseCategoryId = (id) => typeof id === "string" && (Object.hasOwn(expenseCategories, id) || isCustomExpenseCategoryId(id));
var isOperatingExpenseCode = (code) => typeof code === "string" && /^52\d{2,8}$/.test(code) && !["5201", "5298", "5299"].includes(code);
var key = (s) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
function validateExpenseCategoryRegistry(value) {
  if (!Array.isArray(value) || value.length > 200) return false;
  const ids = /* @__PURE__ */ new Set(), labels = new Set(Object.values(expenseCategories).map((t) => key(t.label)));
  for (const t of value) {
    if (!t || typeof t !== "object" || Array.isArray(t) || Object.keys(t).sort().join(",") !== "active,code,id,label" || !isCustomExpenseCategoryId(t.id) || ids.has(t.id) || typeof t.label !== "string" || !t.label.trim() || t.label.trim() !== t.label || t.label.length > 100 || labels.has(key(t.label)) || !isOperatingExpenseCode(t.code) || typeof t.active !== "boolean") return false;
    ids.add(t.id);
    labels.add(key(t.label));
  }
  return true;
}
function expenseCategoryRegistry(value) {
  return validateExpenseCategoryRegistry(value) ? value : [];
}
function expenseCategoryOptions(value) {
  return [
    ...Object.entries(expenseCategories).map(([id, c]) => ({ id, ...c, active: true, custom: false })),
    ...expenseCategoryRegistry(value).map((c) => ({ ...c, custom: true }))
  ];
}
function expenseCategoryDefinition(value, id) {
  return expenseCategoryOptions(value).find((c) => c.id === id);
}
function workspaceExpenseRegistry(rows) {
  const active = rows?.find((r) => r.id === "global" && r.value) || rows?.find((r) => r.id === "workspace-settings" && r.value);
  return active?.value?.expenseCategoryRegistry;
}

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
var FX_GAIN_CODE = "4198";
var FX_LOSS_CODE = "5298";
var FX_GAIN_NAME = "\u0623\u0631\u0628\u0627\u062D \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629";
var FX_LOSS_NAME = "\u062E\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629";
function fxJournalEffect(gainMinor) {
  if (!Number.isSafeInteger(gainMinor)) throw Error("FX_VALUE_INVALID");
  return gainMinor > 0 ? { code: FX_GAIN_CODE, name: FX_GAIN_NAME, type: "revenue", dr: 0, cr: gainMinor } : gainMinor < 0 ? { code: FX_LOSS_CODE, name: FX_LOSS_NAME, type: "expense", dr: -gainMinor, cr: 0 } : void 0;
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
    const key2 = recordKey(c.entity, c.id);
    if (seen.has(key2)) throw new Error(`Duplicate change within operation: ${key2}`);
    seen.add(key2);
    if (c.value !== null && (typeof c.value !== "object" || Array.isArray(c.value))) {
      throw new Error("Record must be a plain object or null tombstone");
    }
    if (c.value && c.value.id != null && c.value.id !== c.id) {
      throw new Error(`Record ID mismatch: ${key2}`);
    }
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
  const registry = workspaceExpenseRegistry(rows.settings);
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
    if ([FX_GAIN_CODE, FX_LOSS_CODE].includes(code)) {
      const name = code === FX_GAIN_CODE ? FX_GAIN_NAME : FX_LOSS_NAME, id = "account-fx-" + code;
      if (found.length === 0) {
        const v = get("accounts", id);
        if (v && (v.code !== code || v.type !== type || v.name !== name)) fail("FX_LEDGER_ACCOUNT_CONFLICT");
        if (!v) put("accounts", id, { code, name, type, balance: 0, isSystem: true });
        return { id, value: get("accounts", id) };
      }
      if (found.length !== 1 || found[0].value.type !== type || found[0].value.name !== name) fail("FX_LEDGER_ACCOUNT_CONFLICT");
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
  const settlement = (e, p, date, id, base, refund = false, original) => {
    if (!["cash", "bank_transfer"].includes(p.method) || !p.treasuryCode) fail("EXPENSE_TREASURY_REQUIRED");
    const t0 = requiredTreasury((rows.treasuries || []).map((r) => get("treasuries", r.id)), p.method === "cash" ? "cash" : "noncash", p.treasuryCode);
    if (t0.accountCode !== p.treasuryCode || t0.status !== "active" || !supportsTreasuryCurrency(t0, e.currency || "ILS")) fail("EXPENSE_TREASURY_INVALID");
    const tr = (rows.treasuries || []).find((r) => r.value.accountCode === t0.accountCode);
    const n = pos(p.amount), curr = e.currency || "ILS";
    const isCorrection = refund && op.kind === "reverse" && op.reversalKind === "entry_error";
    const rate = curr === "ILS" ? 1 : p.actualRate ?? (op.kind === "create" ? e.exchangeRate : void 0);
    if (rate === void 0 || !Number.isFinite(rate) || rate <= 0 || curr === "ILS" && p.actualRate !== void 0 && p.actualRate !== 1) fail("EXPENSE_ACTUAL_RATE_REQUIRED");
    const actual = isCorrection ? cents(original?.actualBaseAmount ?? original?.baseAmount) : Math.round(n * rate);
    const cashBook = refund ? isCorrection ? cents(original?.cashBookAmount ?? original?.baseAmount) : actual : verifiedCurrencyIssueMinor(t0, curr, p.amount);
    if (actual <= 0 || cashBook <= 0) fail("EXPENSE_PAYMENT_BASE_INVALID");
    const sign = refund ? 1 : -1;
    const balances = nativeBalances(t0);
    const after = cents(balances[curr] ?? 0) + sign * n, book = cents(t0.balance) + sign * cashBook;
    const vId = (refund ? "refund-" : "pay-") + id;
    fresh("vouchers", vId);
    const voucherNumber = (refund ? "RC-EXP-" : "PV-EXP-") + id;
    if (p.notes !== void 0 && (typeof p.notes !== "string" || p.notes.length > 2e3)) fail("EXPENSE_PAYMENT_NOTES_INVALID");
    const description = (isCorrection ? "\u0639\u0643\u0633 \u0642\u064A\u062F " : refund ? "\u0627\u0633\u062A\u0631\u062F\u0627\u062F " : "\u0633\u062F\u0627\u062F ") + e.expenseAccountName + " - " + e.beneficiary;
    const gl = ledgerAccountForTreasury(p.method === "cash" ? "cash" : "noncash");
    put("vouchers", vId, { id: vId, voucherNumber, type: refund ? "receipt" : "payment", partyId: "", partyName: e.beneficiary, date, amount: m(n), baseAmount: m(actual), ...curr !== "ILS" ? { expenseLiabilityRelief: m(base), cashBookAmount: m(cashBook) } : {}, currency: curr, currencySymbol: e.currencySymbol || curr, exchangeRate: rate, paymentMethod: p.method, treasuryAccountCode: t0.accountCode, accountCode: EXPENSE_PAYABLE_CODE, description, ...(e.expenseFormVersion === 2 || op.kind === "settle" && p.notes !== void 0) && !refund ? { expensePaymentOrigin: op.kind === "create" ? "initial" : "settlement", paymentNotes: p.notes || "" } : {}, relatedDocId: e.id, relatedDocType: isCorrection ? "expense_error_reversal" : refund ? "expense_refund" : "expense_settlement", expensePostingVersion: 1 });
    put("treasuries", tr.id, { ...t0, balance: m(book), currencyBalances: { ...balances, [curr]: m(after) }, transactions: [{ id: "tx-" + vId, treasuryId: t0.id, treasuryName: t0.name, date, type: refund ? "deposit" : "withdrawal", amount: m(n), currency: curr, currencySymbol: e.currencySymbol || curr, exchangeRate: rate, baseCurrency: "ILS", baseAmount: sign * m(cashBook), ...curr !== "ILS" ? { actualBaseAmount: sign * m(actual) } : {}, balanceAfter: m(book), balanceAfterCurrency: m(after), referenceType: refund ? "receipt" : "payment", referenceId: vId, voucherNumber, partyName: e.beneficiary, description }, ...t0.transactions || []] });
    const originalFx = isCorrection ? fxJournalEffect(base - cashBook) : void 0;
    const fx = isCorrection ? originalFx ? { ...originalFx, dr: originalFx.cr, cr: originalFx.dr } : void 0 : fxJournalEffect(refund ? cashBook - base : base - cashBook);
    journal("je-" + vId, vId, refund ? "receipt" : "payment", date, description, [payable(refund ? 0 : base, refund ? base : 0), { code: gl, type: "asset", dr: refund ? cashBook : 0, cr: refund ? 0 : cashBook }, ...fx ? [fx] : []]);
    return { id: vId, date, amount: m(n), baseAmount: m(base), ...curr !== "ILS" ? { actualRate: rate, actualBaseAmount: m(actual), cashBookAmount: m(cashBook) } : {}, treasuryAccountCode: t0.accountCode, treasuryName: t0.name, paymentMethod: p.method, voucherNumber };
  };
  const applyPayment = (e, p, date, id) => {
    const n = pos(p.amount), due = cents(e.remainingAmount), baseDue = cents(e.baseRemainingAmount);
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
    const category = expenseCategoryDefinition(registry, d.category);
    if (!category?.active || category.custom && d.expenseFormVersion !== 2 || !/^[A-Z]{3}$/.test(curr) || !Number.isFinite(rate) || rate <= 0 || curr === "ILS" && rate !== 1 || !String(d.beneficiary || "").trim()) fail("EXPENSE_FIELDS_INVALID");
    const details = d.expenseFormVersion === 1 || d.expenseFormVersion === 2 ? normalizeExpenseDetails(d.expenseDetails || []) : void 0;
    const totals = d.expenseFormVersion === 2 ? expenseInvoiceTotals(details || [], d.overallDiscountAmount ?? 0) : void 0;
    if (totals && (!details?.length || totals.net !== d.amount || totals.subtotal !== d.subtotal)) fail("EXPENSE_INVOICE_TOTAL_MISMATCH");
    if (d.expenseFormVersion === 1 && details?.some((l) => l.discount !== void 0)) fail("EXPENSE_DISCOUNT_REQUIRES_VERSION_2");
    if ((d.expenseFormVersion === 1 || d.expenseFormVersion === 2) && (d.expenseAccountCode !== category.code || d.categoryName !== category.label || d.expenseFormVersion === 1 && details?.length && expenseDetailsTotal(details) !== d.amount)) fail("EXPENSE_CATEGORY_OR_DETAILS_MISMATCH");
    const a = ledger(d.expenseAccountCode, "expense");
    if (!a.value.code.startsWith("52") || ["5201", "5298", "5299"].includes(a.value.code)) fail("EXPENSE_OPERATING_ACCOUNT_REQUIRED");
    const base = Math.round(n * rate);
    if (base <= 0) fail("EXPENSE_ZERO_BASE");
    const e = { id: op.id, date, ...d.expenseFormVersion === 1 || d.expenseFormVersion === 2 ? { expenseFormVersion: d.expenseFormVersion, expenseDetails: details } : {}, ...totals ? { subtotal: totals.subtotal, overallDiscountAmount: totals.discount, paymentReceiptNote: d.paymentReceiptNote || "" } : {}, expenseAccountCode: a.value.code, expenseAccountName: a.value.name, category: d.category, categoryName: d.categoryName, beneficiary: d.beneficiary, notes: d.notes || "", taxInvoiceNumber: d.taxInvoiceNumber, amount: m(n), totalAmount: m(n), paidAmount: 0, remainingAmount: m(n), baseAmount: m(base), basePaidAmount: 0, baseRemainingAmount: m(base), currency: curr, currencySymbol: d.currencySymbol || curr, exchangeRate: rate, paymentMethod: "credit", treasuryAccountCode: "", treasuryName: "", createdAt: now, journalEntryId: "je-" + op.id, expensePostingVersion: 1, settlements: [], status: "unpaid" };
    journal(e.journalEntryId, e.id, "expense", date, e.expenseAccountName + " - " + e.beneficiary, [cost(e.expenseAccountCode, base, 0), payable(0, base)]);
    put("expenses", e.id, { ...op.payment ? applyPayment(e, op.payment, date, e.id) : e, ...marker });
  } else {
    const e = get("expenses", op.id);
    if (!e || e.expensePostingVersion !== 1 || e.status === "reversed" || !Array.isArray(e.settlements)) fail("EXPENSE_LEGACY_OR_REVERSED_REVIEW");
    const date = dateValid(op.date, now);
    if (date < e.date || e.settlements.some((s) => s.date > date)) fail("EXPENSE_DATE_BEFORE_EXISTING_EVENT");
    if (op.kind === "revise") {
      const d = op.data;
      const category = expenseCategoryDefinition(registry, d.category), same = d.category === e.category;
      if (e.documentType === "purchase_invoice" || !same && !category?.active || same && !category && !isCustomExpenseCategoryId(d.category) || !String(d.beneficiary || "").trim()) fail("EXPENSE_REVISION_FIELDS_INVALID");
      const details = normalizeExpenseDetails(d.expenseDetails || []);
      if (!details.length) fail("EXPENSE_DETAILS_REQUIRED");
      const totals = expenseInvoiceTotals(details, d.overallDiscountAmount ?? 0), n = pos(totals.net), paid = cents(e.paidAmount), basePaid = cents(e.basePaidAmount), base = Math.round(n * (e.exchangeRate || 1)), oldBase = pos(e.baseAmount);
      if (n < paid || base < basePaid || n === paid !== (base === basePaid)) fail("EXPENSE_REVISION_BELOW_SETTLED_AMOUNT");
      const a = ledger(same ? e.expenseAccountCode : category.code, "expense");
      const delta = base - oldBase, oldCode = e.expenseAccountCode, newCode = a.value.code;
      const entries = oldCode === newCode ? [cost(newCode, Math.max(delta, 0), Math.max(-delta, 0))] : [cost(oldCode, 0, oldBase), cost(newCode, base, 0)];
      if (delta || oldCode !== newCode) journal("je-" + op.requestId, e.id, "expense", e.date, "\u062A\u0635\u062D\u064A\u062D \u0645\u0635\u0631\u0648\u0641 " + (e.invoiceNumber || e.id), [...entries, payable(Math.max(-delta, 0), Math.max(delta, 0))]);
      put("expenses", e.id, { ...e, ...marker, expenseFormVersion: 2, expenseDetails: details, subtotal: totals.subtotal, overallDiscountAmount: totals.discount, amount: m(n), totalAmount: m(n), baseAmount: m(base), remainingAmount: m(n - paid), baseRemainingAmount: m(base - basePaid), status: n === paid ? "paid" : paid ? "partial" : "unpaid", category: d.category, categoryName: same && isCustomExpenseCategoryId(d.category) ? e.categoryName : category.label, expenseAccountCode: newCode, expenseAccountName: a.value.name, beneficiary: d.beneficiary.trim(), notes: d.notes || "", taxInvoiceNumber: d.taxInvoiceNumber });
    } else if (op.kind === "settle") put("expenses", e.id, { ...applyPayment(e, op.payment, date, op.requestId), ...marker });
    else if (op.kind === "reclassify") {
      const a = ledger(op.expenseAccountCode, "expense");
      if (a.value.code === e.expenseAccountCode || !a.value.code.startsWith("52") || ["5201", "5298", "5299"].includes(a.value.code) || !op.reason.trim()) fail("EXPENSE_RECLASSIFICATION_INVALID");
      const base = pos(e.baseAmount);
      journal("je-" + op.requestId, e.id, "expense", date, op.reason, [cost(a.value.code, base, 0), cost(e.expenseAccountCode, 0, base)]);
      put("expenses", e.id, { ...e, ...marker, expenseAccountCode: a.value.code, expenseAccountName: a.value.name });
    } else if (op.kind === "reverse") {
      if (e.expenseClearings?.some((c) => !c.reversesId && !e.expenseClearings?.some((x) => x.reversesId === c.id))) fail("EXPENSE_REVERSE_LINKED_CLEARING_FIRST");
      if (op.confirmed !== true || !op.reason.trim() || !["refund", "entry_error"].includes(op.reversalKind)) fail("EXPENSE_REVERSAL_CONFIRMATION_REQUIRED");
      for (const s of e.settlements) {
        settlement(e, { amount: s.amount, treasuryCode: s.treasuryAccountCode, method: s.paymentMethod, actualRate: op.reversalKind === "entry_error" ? s.actualRate ?? e.exchangeRate : op.actualRate }, date, op.requestId + "-" + s.id, cents(s.baseAmount), true, s);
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
  expenseCategoryDefinition,
  expenseCategoryOptions,
  expenseCategoryRegistry,
  expenseCommandId,
  isCustomExpenseCategoryId,
  isExpenseCategoryId,
  isOperatingExpenseCode,
  validateExpenseCategoryRegistry
};
