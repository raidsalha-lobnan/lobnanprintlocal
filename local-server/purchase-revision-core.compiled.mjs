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

// src/utils/inventoryLedger.ts
var INVENTORY_LEDGER = "1301";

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

// src/utils/treasuryCodes.ts
var ledgerAccountForTreasury = (kind) => kind === "cash" ? "1101" : "1102";

// src/sync-next/purchaseWarehouseReceipt.ts
var qty = (n) => {
  if (!Number.isFinite(n)) throw Error("INVALID_WAREHOUSE_QUANTITY");
  return Number(n.toFixed(6));
};
var same = (a, b) => Math.abs(a - b) < 1e-6;
function purchaseWarehouseReceipt(item, warehouseId, quantity, warehouses, allowWithdrawal = false) {
  const warehouse = warehouses.find((w) => w.id === warehouseId && w.status === "active");
  if (!warehouse || !Number.isFinite(quantity) || quantity === 0 || !allowWithdrawal && quantity < 0) throw Error("INVALID_PURCHASE_WAREHOUSE");
  const oldTotal = qty(Number(item.stockQuantity));
  const registered = new Map(warehouses.map((w) => [w.id, w]));
  const stock = { ...item.warehouseStock || {} };
  const legacy = { ...item.warehouseStocks || {} };
  const keys = Object.keys(stock);
  if (keys.some((id) => !registered.has(id))) throw Error("\u0631\u0627\u062C\u0639 \u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A \u0627\u0644\u0642\u062F\u064A\u0645\u0629 \u0642\u0628\u0644 \u0627\u0644\u062A\u0648\u0631\u064A\u062F \u0644\u0647\u0630\u0627 \u0627\u0644\u0635\u0646\u0641.");
  const sum = Object.values(stock).reduce((a, b) => a + qty(Number(b)), 0);
  if (!keys.length) {
    if (warehouses.length === 1) stock[warehouseId] = oldTotal;
    else if (!same(oldTotal, 0)) {
      throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u0648\u0632\u0639 \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A. \u0627\u0639\u062A\u0645\u062F \u062A\u0648\u0632\u064A\u0639 \u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0633\u0627\u0628\u0642 \u0623\u0648\u0644\u064B\u0627.");
    }
  } else if (!same(sum, oldTotal)) {
    if (warehouses.length === 1 && keys[0] === warehouseId) stock[warehouseId] = oldTotal;
    else throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0646\u0641 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0644\u0627 \u064A\u0637\u0627\u0628\u0642 \u0645\u062C\u0645\u0648\u0639 \u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A.");
  }
  const before = qty(Number(stock[warehouseId] ?? 0));
  const after = qty(before + quantity);
  if (allowWithdrawal && after < 0) throw Error("\u0627\u0644\u0643\u0645\u064A\u0629 \u063A\u064A\u0631 \u0645\u062A\u0648\u0641\u0631\u0629 \u0641\u064A \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639 \u0627\u0644\u0623\u0635\u0644\u064A.");
  stock[warehouseId] = after;
  const patch = { warehouseStock: stock };
  const legacyKeys = Object.keys(legacy);
  if (legacyKeys.length) {
    const names = /* @__PURE__ */ new Map();
    for (const w of warehouses) {
      if (names.has(w.name)) throw Error("\u0623\u0633\u0645\u0627\u0621 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A \u0645\u0643\u0631\u0631\u0629\u061B \u0631\u0627\u062C\u0639 \u0627\u0644\u062A\u0648\u0632\u064A\u0639 \u0627\u0644\u0642\u062F\u064A\u0645.");
      names.set(w.name, w.id);
    }
    const aliases = warehouses.length === 1 && ["\u0627\u0644\u0645\u062E\u0632\u0646 \u0627\u0644\u0631\u0626\u064A\u0633\u064A", "\u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A"].includes(warehouse.name) && legacyKeys.every((k) => ["\u0627\u0644\u0645\u062E\u0632\u0646 \u0627\u0644\u0631\u0626\u064A\u0633\u064A", "\u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A"].includes(k));
    if (!aliases && legacyKeys.some((k) => !names.has(k))) throw Error("\u062A\u0648\u062C\u062F \u0623\u0633\u0645\u0627\u0621 \u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A \u0642\u062F\u064A\u0645\u0629 \u063A\u064A\u0631 \u0645\u0639\u0631\u0651\u0641\u0629.");
    if (aliases) {
      patch.warehouseStocks = Object.fromEntries([.../* @__PURE__ */ new Set([...legacyKeys, warehouse.name])].map((k) => [k, after]));
    } else {
      if (warehouses.length > 1 && legacyKeys.some((k) => !same(qty(Number(legacy[k])), k === warehouse.name ? before : qty(Number(stock[names.get(k)] ?? 0)))))
        throw Error("\u062A\u0648\u0632\u064A\u0639 \u0627\u0644\u0645\u062E\u0632\u0648\u0646 \u0627\u0644\u0642\u062F\u064A\u0645 \u063A\u064A\u0631 \u0645\u062A\u0637\u0627\u0628\u0642 \u0645\u0639 \u0633\u062C\u0644 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A.");
      patch.warehouseStocks = { ...legacy, [warehouse.name]: after };
    }
  }
  return { before, after, patch };
}

// src/sync-next/atomicPurchaseBuilder.ts
function buildPurchasePostingChanges(input) {
  const { newPur, groupedItems, stockValuesBase, inventory, parties, accounts, accountIds, currencies, verifiedPayments, baseTotalAmount, baseSubtotal, baseTaxAmount, unpaidBase, now } = input;
  const { id, invoiceNumber } = newPur;
  const counterpartyType = newPur.counterpartyType || "supplier";
  const counterpartyId = newPur.counterpartyId || newPur.supplierId;
  const counterpartyLedger = counterpartyType === "customer" ? "1201" : counterpartyType === "employee" ? "1104" : "2101";
  if (baseTotalAmount <= 0) throw Error("\u0625\u062C\u0645\u0627\u0644\u064A \u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631.");
  const changes = [];
  const add = (entity, id2, value) => {
    changes.push({ entity, id: id2, value: JSON.parse(JSON.stringify(value)) });
  };
  add("purchases", id, { ...newPur, inventoryLedgerAccountCode: INVENTORY_LEDGER });
  const money2 = (n) => {
    if (!Number.isFinite(n)) throw Error("INVALID_PURCHASE_AMOUNT");
    return Number(n.toFixed(2));
  };
  const createdAt = now;
  for (const [itemId, match] of groupedItems) {
    const item = inventory.find((i) => i.id === itemId);
    const oldQty = Number(item.stockQuantity);
    if (!Number.isFinite(oldQty)) throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0646\u0641 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.");
    const totalValue = stockValuesBase.get(itemId) || 0;
    const unitPrice = Number((totalValue / match.quantity).toFixed(6));
    const newQty = Number((oldQty + match.quantity).toFixed(6));
    const warehouseReceipt = newPur.warehouseId ? purchaseWarehouseReceipt(item, newPur.warehouseId, match.quantity, input.warehouses || []) : null;
    add("inventory", itemId, { ...item, ...warehouseReceipt?.patch, stockQuantity: newQty, purchasePrice: unitPrice, lastMovementDate: newPur.date });
    const moveId = "sm-" + id + "-" + itemId;
    add("stockMovements", moveId, {
      id: moveId,
      itemId,
      itemCode: item.code,
      itemName: item.name,
      category: item.category,
      date: newPur.date,
      time: createdAt.slice(11, 16),
      type: "in_purchase",
      quantity: match.quantity,
      balanceBefore: oldQty,
      balanceAfter: newQty,
      unitPrice,
      totalValue,
      branchId: newPur.branchId,
      warehouseId: newPur.warehouseId,
      warehouseName: newPur.warehouseName,
      ...warehouseReceipt ? { warehouseBalanceBefore: warehouseReceipt.before, warehouseBalanceAfter: warehouseReceipt.after } : {},
      referenceType: "purchase",
      referenceNumber: invoiceNumber,
      referenceId: id,
      sourcePurchaseId: id,
      reason: "\u062A\u0648\u0631\u064A\u062F \u0645\u0634\u062A\u0631\u064A\u0627\u062A \u0645\u0646 " + newPur.supplierName,
      performedBy: "\u0642\u0633\u0645 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A"
    });
  }
  const journalLines = [];
  const post = (code, debit2, credit2, description) => {
    if (!debit2 && !credit2) return;
    const account = accounts.find((a) => a.code === code);
    if (!account) throw Error("\u0627\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A \u063A\u064A\u0631 \u0645\u0639\u0631\u0651\u0641: " + code);
    journalLines.push({ accountCode: code, accountName: account.name, debit: debit2, credit: credit2, description });
  };
  post(INVENTORY_LEDGER, baseSubtotal, 0, "\u0634\u0631\u0627\u0621 \u062E\u0627\u0645\u0627\u062A \u0648\u0645\u0633\u062A\u0644\u0632\u0645\u0627\u062A");
  post("2103", baseTaxAmount, 0, "\u0636\u0631\u064A\u0628\u0629 \u0645\u062F\u062E\u0644\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A");
  for (const leg of verifiedPayments) {
    const t = leg.treasury;
    const code = ledgerAccountForTreasury(leg.kind === "cash" ? "cash" : "noncash");
    post(code, 0, leg.base, "\u0633\u062F\u0627\u062F \u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + invoiceNumber);
    const held = nativeBalances(t);
    const oldBalance = Number(held[leg.currency] ?? 0);
    if (!Number.isFinite(oldBalance)) throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u062E\u0632\u064A\u0646\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.");
    if (leg.currency !== "ILS" && oldBalance < leg.amount) throw Error("FX_INSUFFICIENT_NATIVE_BALANCE");
    const newBalance = money2(oldBalance - leg.amount);
    const balances = { ...held, [leg.currency]: newBalance };
    const baseBalance = money2(Number(t.balance) - leg.base);
    const txId = "tx-" + id + "-" + leg.kind;
    const voucherId = "vch-" + id + "-" + leg.kind;
    const voucherNumber = "PAY-" + invoiceNumber + "-" + (leg.kind === "cash" ? "C" : "B");
    const description = "\u0633\u062F\u0627\u062F \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + invoiceNumber + (newPur.paymentReceiptNote ? " \u2014 " + newPur.paymentReceiptNote : "");
    const tx = {
      id: txId,
      treasuryId: t.id,
      treasuryName: t.name,
      date: newPur.date,
      type: "withdrawal",
      amount: leg.amount,
      currency: leg.currency,
      currencySymbol: currencies.find((c) => c.code === leg.currency)?.symbol || leg.currency,
      exchangeRate: leg.rate,
      baseCurrency: "ILS",
      baseAmount: -leg.base,
      balanceAfter: baseBalance,
      balanceAfterCurrency: newBalance,
      partyName: newPur.supplierName,
      voucherNumber,
      description,
      referenceType: "purchase",
      referenceId: id
    };
    add("treasuries", t.id, { ...t, balance: baseBalance, currencyBalances: balances, transactions: [tx, ...t.transactions || []] });
    const voucher = {
      id: voucherId,
      voucherNumber,
      type: "payment",
      date: newPur.date,
      partyId: counterpartyId,
      partyName: newPur.supplierName,
      partyType: counterpartyType,
      employeeId: counterpartyType === "employee" ? counterpartyId : void 0,
      amount: leg.amount,
      paymentMethod: leg.kind === "cash" ? "cash" : "bank_transfer",
      accountCode: counterpartyLedger,
      treasuryAccountCode: leg.treasuryCode,
      currency: leg.currency,
      exchangeRate: leg.rate,
      currencySymbol: currencies.find((c) => c.code === leg.currency)?.symbol || leg.currency,
      baseAmount: leg.base,
      relatedDocType: "purchase",
      relatedDocId: id,
      description
    };
    add("vouchers", voucherId, { ...voucher, branchId: newPur.branchId });
  }
  if (unpaidBase > 0) {
    post(counterpartyLedger, 0, unpaidBase, "\u0645\u0633\u062A\u062D\u0642 \u0644\u0644\u0637\u0631\u0641 " + newPur.supplierName);
    if (counterpartyType !== "employee") {
      const party = parties.find((p) => p.id === counterpartyId);
      if (!party) throw Error("PURCHASE_COUNTERPARTY_NOT_FOUND");
      add("parties", party.id, { ...party, balance: money2(Number(party.balance || 0) - unpaidBase) });
    }
  }
  const debit = money2(journalLines.reduce((n, l) => n + l.debit, 0));
  const credit = money2(journalLines.reduce((n, l) => n + l.credit, 0));
  if (debit <= 0 || debit !== credit || journalLines.length < 2) throw Error("\u0642\u064A\u062F \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646.");
  const journalId = "je-" + id;
  add("journalEntries", journalId, {
    id: journalId,
    entryNumber: "JE-" + invoiceNumber,
    date: newPur.date,
    description: "\u0641\u0627\u062A\u0648\u0631\u0629 \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + invoiceNumber + " \u0645\u0646 " + newPur.supplierName,
    referenceType: "purchase",
    referenceId: id,
    createdAt,
    branchId: newPur.branchId,
    lines: journalLines
  });
  const updatedAccounts = /* @__PURE__ */ new Map();
  for (const line of journalLines) {
    const original = accounts.find((a) => a.code === line.accountCode);
    const current = updatedAccounts.get(original.code) || original;
    const delta = ["asset", "expense"].includes(current.type) ? line.debit - line.credit : line.credit - line.debit;
    updatedAccounts.set(current.code, { ...current, balance: money2(Number(current.balance || 0) + delta) });
  }
  for (const [accountId, account] of updatedAccounts) add("accounts", accountIds.get(accountId) || accountId, account);
  validateChanges(changes);
  return changes;
}

// src/utils/cashierSharedPosting.ts
var money = (n) => Number(n.toFixed(2));
function calculateCashierPurchase(rows, taxRate, overall, discountType, extra) {
  if (![taxRate, overall, extra].every(Number.isFinite) || taxRate < 0 || taxRate > 100 || overall < 0 || extra < 0) throw Error("PURCHASE_TOTAL_INVALID");
  const lines = rows.map((r) => {
    const gross2 = money(r.quantity * r.unitPrice);
    if (!r.itemId || !Number.isFinite(gross2) || r.quantity <= 0 || r.unitPrice < 0 || !Number.isFinite(r.discount) || r.discount < 0 || r.discount > gross2) throw Error("PURCHASE_LINE_INVALID");
    return { ...r, gross: gross2, net: money(gross2 - r.discount) };
  });
  const gross = money(lines.reduce((n, r) => n + r.gross, 0)), net = money(lines.reduce((n, r) => n + r.net, 0)), global = money(discountType === "percent" ? gross * overall / 100 : overall);
  if (global > net) throw Error("PURCHASE_DISCOUNT_EXCEEDS_NET");
  let allocated = 0;
  const items = lines.map((r, i) => {
    const share = i === lines.length - 1 ? money(global - allocated) : net ? money(global * r.net / net) : 0;
    allocated = money(allocated + share);
    const total = money(r.net - share);
    if (total < 0) throw Error("PURCHASE_LINE_NET_NEGATIVE");
    const tax = money(total * taxRate / 100);
    const { gross: gross2, net: unused, ...rest } = r;
    return { ...rest, discount: money(r.discount + share), total, tax, totalAfterTax: money(total + tax) };
  });
  const subtotal = money(items.reduce((n, r) => n + r.total, 0) + extra), taxAmount = money(items.reduce((n, r) => n + r.tax, 0));
  return { items, gross, discountTotal: money(gross + extra - subtotal), overallDiscountAmount: global, subtotal, taxAmount, totalAmount: money(subtotal + taxAmount) };
}
export {
  buildPurchasePostingChanges,
  calculateCashierPurchase
};
