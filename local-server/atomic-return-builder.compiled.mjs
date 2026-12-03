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

// src/sync-next/productionStandardCost.ts
var fail = (code) => {
  throw new Error(code);
};
var finite = (n) => typeof n === "number" && Number.isFinite(n);
var dateValue = (value) => {
  const n = Date.parse(value);
  if (!finite(n) || new Date(n).toISOString() !== value) fail("PRODUCTION_COST_INVALID_DATE");
  return n;
};
var rounded = (n, digits) => {
  const factor = 10 ** digits, scaled2 = Math.round(n * factor);
  if (!finite(n) || !Number.isSafeInteger(scaled2)) fail("PRODUCTION_COST_PRECISION");
  return scaled2 / factor;
};
function validateProductionVersion(v) {
  if (!v.itemId || !v.versionId || !Array.isArray(v.components) || v.components.length === 0)
    fail("PRODUCTION_COST_INVALID_VERSION");
  dateValue(v.effectiveAt);
  const seen = /* @__PURE__ */ new Set();
  for (const c of v.components) {
    if (!c.itemId || c.itemId === v.itemId || seen.has(c.itemId))
      fail("PRODUCTION_COST_INVALID_COMPONENT");
    if (!finite(c.inputQuantity) || c.inputQuantity <= 0 || !finite(c.outputQuantity) || c.outputQuantity <= 0 || !finite(c.standardUnitCost) || c.standardUnitCost < 0 || c.estimatedCostPerOutput !== void 0 && (!finite(c.estimatedCostPerOutput) || c.estimatedCostPerOutput < 0))
      fail("PRODUCTION_COST_INVALID_COMPONENT_VALUE");
    seen.add(c.itemId);
  }
}
function calculateProductionConsumption(snapshot, quantity) {
  if (snapshot.kind !== "production-standard-v1") fail("PRODUCTION_COST_SNAPSHOT_REQUIRED");
  validateProductionVersion(snapshot);
  if (!finite(quantity) || quantity < 0) fail("PRODUCTION_COST_INVALID_QUANTITY");
  const components = snapshot.components.map((c) => {
    const raw = quantity * c.inputQuantity / c.outputQuantity;
    const stockQuantity = rounded(raw, 6);
    if (raw > 0 && stockQuantity === 0) fail("PRODUCTION_COST_BELOW_STOCK_PRECISION");
    return {
      itemId: c.itemId,
      quantity: stockQuantity,
      standardUnitCost: c.standardUnitCost,
      totalCost: rounded(c.estimatedCostPerOutput === void 0 ? stockQuantity * c.standardUnitCost : quantity * c.estimatedCostPerOutput, 2)
    };
  });
  return { components, totalCost: rounded(components.reduce((n, c) => n + c.totalCost, 0), 2) };
}

// src/sync-next/productionInvoicePosting.ts
var fail2 = (s) => {
  throw Error(s);
};
var scaled = (n, d) => {
  const x = Math.round(n * d);
  if (!Number.isFinite(n) || !Number.isSafeInteger(x)) fail2("PRODUCTION_POSTING_PRECISION");
  return x;
};
function projectProductionMaterials(lines, basis) {
  const sold = /* @__PURE__ */ new Map();
  for (const l of lines) {
    if (!l.itemId || !Number.isFinite(l.quantity) || l.quantity <= 0 || !Object.prototype.hasOwnProperty.call(basis, l.itemId)) fail2("PRODUCTION_POSTING_SNAPSHOT_REQUIRED");
    const q = scaled(l.quantity, 1e6);
    if (q <= 0) fail2("PRODUCTION_POSTING_QUANTITY_INVALID");
    sold.set(l.itemId, scaled((sold.get(l.itemId) || 0) / 1e6 + q / 1e6, 1e6));
  }
  const materials = /* @__PURE__ */ new Map();
  const add = (id, quantity, cost) => {
    const p = materials.get(id) || { quantityMinor: 0, costMinor: 0 };
    const q = p.quantityMinor + scaled(quantity, 1e6), c = p.costMinor + scaled(cost, 100);
    if (!Number.isSafeInteger(q) || !Number.isSafeInteger(c) || q <= 0 || c < 0) fail2("PRODUCTION_POSTING_TOTAL_INVALID");
    materials.set(id, { quantityMinor: q, costMinor: c });
  };
  for (const [id, q] of sold) {
    const s = basis[id], quantity = q / 1e6;
    if (s.kind === "service") continue;
    if (s.kind === "direct") {
      if (!Number.isFinite(s.unitCost) || s.unitCost < 0) fail2("PRODUCTION_POSTING_DIRECT_COST_INVALID");
      add(id, quantity, scaled(quantity * s.unitCost, 100) / 100);
      continue;
    }
    if (s.itemId !== id) fail2("PRODUCTION_POSTING_WRONG_RECIPE_OWNER");
    for (const c of calculateProductionConsumption(s, quantity).components) add(c.itemId, c.quantity, c.totalCost);
  }
  const rows = [...materials].sort(([a], [b]) => a.localeCompare(b)).map(([itemId, m]) => ({ itemId, quantity: m.quantityMinor / 1e6, totalCost: m.costMinor / 100, unitPrice: m.costMinor / 100 / (m.quantityMinor / 1e6) }));
  return { rows, totalCost: scaled(rows.reduce((n, r) => n + r.totalCost, 0), 100) / 100 };
}

// src/sync-next/linkedSalesReturnQuote.ts
var money = (n) => {
  if (!Number.isFinite(n)) throw Error("SALE_RETURN_VALUE_INVALID");
  return Math.round((n + Number.EPSILON) * 100) / 100;
};
var qty = (n) => Math.round(n * 1e6) / 1e6;
var valid = (n) => Number.isFinite(n) && n >= 0;
function originalSaleStockMovements(original, movements) {
  const owned = movements.filter((m) => m.sourceInvoiceId === original.id && m.type === "out_sale" && m.referenceType === "pos_invoice");
  if (original.costPostingEvidence?.source !== "verified_legacy_stock_movements") return owned;
  const temp = movements.filter((m) => m.referenceNumber === "TEMP-" + original.id && m.type === "out_sale" && !m.sourceInvoiceId && !m.referenceId && m.referenceType === "pos_invoice" && m.date === original.date);
  if (owned.length && temp.length) throw Error("SALE_RETURN_AMBIGUOUS_LEGACY_STOCK");
  return owned.length ? owned : temp;
}
function quoteLinkedSalesReturn(original, previous, movements, requested) {
  if (original.isAccountingPosted !== true || original.workflowStatus === "quotation" || original.deletedAt || original.invoiceNumber.startsWith("TEMP-")) throw Error("SALE_RETURN_SOURCE_NOT_POSTED");
  if (Number(original.additionalCharges || 0) !== 0) throw Error("SALE_RETURN_ADDITIONAL_CHARGES_REVIEW");
  const rows = /* @__PURE__ */ new Map();
  let gross = 0;
  for (const line of original.items) {
    const q = line.quantity, p = line.unitPrice, d = line.discount;
    if (!line.itemId || !valid(q) || q === 0 || !valid(p) || !valid(d) || d > money(q * p)) throw Error("SALE_RETURN_SOURCE_LINE_INVALID");
    const amount = money(q * p);
    gross = money(gross + amount);
    const row = rows.get(line.itemId) || { itemId: line.itemId, itemName: line.itemName, quantity: 0, net: 0, tax: 0, cost: 0 };
    row.quantity = qty(row.quantity + q);
    row.net = money(row.net + amount - d);
    rows.set(line.itemId, row);
  }
  const groups = [...rows.values()], net = money(original.subtotal - original.discountTotal), tax = money(original.taxAmount);
  const lineNet = money(groups.reduce((sum, r) => sum + r.net, 0));
  if (!groups.length || !valid(net) || !valid(tax) || money(original.subtotal) !== gross || net > lineNet || money(net + tax) !== money(original.totalAmount)) throw Error("SALE_RETURN_SOURCE_TOTAL_INVALID");
  const evidence = original.costPostingEvidence;
  if (!evidence || evidence.version !== 1 || !["atomic_pos_stock_movements", "verified_legacy_stock_movements"].includes(evidence.source)) throw Error("SALE_RETURN_COST_EVIDENCE_REQUIRED");
  const stock = originalSaleStockMovements(original, movements);
  if (evidence.source === "verified_legacy_stock_movements") {
    const proof = evidence.recovery;
    if (!proof || !proof.costJournalId || !/^[a-f0-9]{64}$/.test(proof.proofHash) || !Array.isArray(proof.movementIds) || proof.movementIds.length !== stock.length || new Set(proof.movementIds).size !== stock.length || stock.some((m) => !proof.movementIds.includes(m.id))) throw Error("SALE_RETURN_LEGACY_PROOF_INVALID");
  }
  const costByItem = /* @__PURE__ */ new Map();
  const production = original.productionCostBasis;
  if (production) {
    const expected = projectProductionMaterials(original.items, production);
    const actual = /* @__PURE__ */ new Map();
    for (const m of movements.filter((m2) => m2.sourceInvoiceId === original.id)) {
      const v = m;
      const initial = m.type === "out_sale" && m.referenceType === "pos_invoice";
      const correction = String(m.referenceType) === "invoice_correction" && v.approvedRevision && v.internalCorrection && v.correctionGroupId && ["in_adjustment", "out_adjustment"].includes(m.type);
      if (!initial && !correction || !valid(m.quantity) || m.quantity === 0 || m.totalValue === void 0 || !valid(m.totalValue)) throw Error("SALE_RETURN_PRODUCTION_EVIDENCE_INVALID");
      const sign = m.type === "in_adjustment" ? -1 : 1, prior2 = actual.get(m.itemId) || { quantity: 0, cost: 0 };
      actual.set(m.itemId, { quantity: qty(prior2.quantity + sign * m.quantity), cost: money(prior2.cost + sign * m.totalValue) });
    }
    for (const r of expected.rows) {
      const a = actual.get(r.itemId);
      if (!a || a.quantity !== r.quantity || a.cost !== r.totalCost) throw Error("SALE_RETURN_PRODUCTION_EVIDENCE_MISMATCH");
      actual.delete(r.itemId);
    }
    if ([...actual.values()].some((a) => a.quantity !== 0 || a.cost !== 0)) throw Error("SALE_RETURN_PRODUCTION_EXTRA_MOVEMENT");
    for (const row of groups) {
      const b = production[row.itemId];
      if (!b) throw Error("SALE_RETURN_PRODUCTION_SNAPSHOT_MISSING");
      if (b.kind === "direct") costByItem.set(row.itemId, { quantity: row.quantity, cost: money(row.quantity * b.unitCost) });
      else {
        row.stockDisposition = b.kind === "service" ? "service" : "consumed_production";
        row.consumedCost = b.kind === "service" ? 0 : projectProductionMaterials([{ itemId: row.itemId, quantity: row.quantity }], production).totalCost;
        costByItem.set(row.itemId, { quantity: row.quantity, cost: 0 });
      }
    }
  } else for (const move of stock) {
    if (!rows.has(move.itemId) || !valid(move.quantity) || move.quantity === 0 || move.totalValue === void 0 || !valid(move.totalValue)) throw Error("SALE_RETURN_STOCK_EVIDENCE_INVALID");
    const old = costByItem.get(move.itemId) || { quantity: 0, cost: 0 };
    old.quantity = qty(old.quantity + move.quantity);
    old.cost = money(old.cost + move.totalValue);
    costByItem.set(move.itemId, old);
  }
  if (!production && (costByItem.size !== evidence.physicalItemCount || money([...costByItem.values()].reduce((s, r) => s + r.cost, 0)) !== money(evidence.totalCost))) throw Error("SALE_RETURN_COST_EVIDENCE_MISMATCH");
  if (costByItem.size !== groups.length) throw Error("SALE_RETURN_SERVICE_REVIEW");
  let allocatedNet = 0, allocatedTax = 0;
  for (const [i, row] of groups.entries()) {
    const cost = costByItem.get(row.itemId);
    if (!cost || qty(cost.quantity) !== row.quantity) throw Error("SALE_RETURN_STOCK_QUANTITY_MISMATCH");
    row.cost = cost.cost;
    const weight = lineNet > 0 ? row.net / lineNet : 0;
    row.net = i === groups.length - 1 ? money(net - allocatedNet) : money(net * weight);
    row.tax = i === groups.length - 1 ? money(tax - allocatedTax) : money(tax * (net > 0 ? row.net / net : 0));
    if (row.net < 0 || row.tax < 0) throw Error("SALE_RETURN_ALLOCATION_INVALID");
    allocatedNet = money(allocatedNet + row.net);
    allocatedTax = money(allocatedTax + row.tax);
  }
  const linked = previous.filter((r) => r.invoiceId === original.id);
  const prior = /* @__PURE__ */ new Map();
  for (const r of linked) {
    for (const line of r.items) {
      if (!rows.has(line.itemId) || !valid(line.quantity) || line.quantity === 0) throw Error("SALE_RETURN_HISTORY_INVALID");
      prior.set(line.itemId, qty((prior.get(line.itemId) || 0) + line.quantity));
    }
  }
  const part = (value, q, max) => money(value * q / max);
  const available = groups.map((row) => {
    const before = prior.get(row.itemId) || 0;
    if (before > row.quantity) throw Error("SALE_RETURN_QUANTITY_EXCEEDED");
    return { ...row, remaining: qty(row.quantity - before), unitPrice: row.net / row.quantity };
  });
  const priorNet = money(groups.reduce((s, r) => s + part(r.net, prior.get(r.itemId) || 0, r.quantity), 0));
  const priorTax = money(groups.reduce((s, r) => s + part(r.tax, prior.get(r.itemId) || 0, r.quantity), 0));
  if (priorNet !== money(linked.reduce((s, r) => s + r.subtotal, 0)) || priorTax !== money(linked.reduce((s, r) => s + r.taxAmount, 0))) throw Error("SALE_RETURN_HISTORY_VALUE_MISMATCH");
  const selected = /* @__PURE__ */ new Map();
  for (const r of requested) {
    if (!rows.has(r.itemId) || !valid(r.quantity) || r.quantity === 0 || qty(r.quantity) !== r.quantity) throw Error("SALE_RETURN_REQUEST_INVALID");
    selected.set(r.itemId, qty((selected.get(r.itemId) || 0) + r.quantity));
  }
  const items = [...selected].map(([id, q]) => {
    const row = rows.get(id), before = prior.get(id) || 0, after = qty(before + q);
    if (after > row.quantity) throw Error("SALE_RETURN_QUANTITY_EXCEEDED");
    const delta = (v) => money(part(v, after, row.quantity) - part(v, before, row.quantity));
    const total = delta(row.net);
    return { itemId: id, itemName: row.itemName, quantity: q, unitPrice: total / q, total, tax: delta(row.tax), originalCost: delta(row.cost), ...row.stockDisposition ? { stockDisposition: row.stockDisposition, consumedProductionCost: delta(row.consumedCost || 0) } : {} };
  });
  const subtotal = money(items.reduce((s, r) => s + r.total, 0)), taxAmount = money(items.reduce((s, r) => s + r.tax, 0)), totalAmount = money(subtotal + taxAmount), originalCost = money(items.reduce((s, r) => s + r.originalCost, 0));
  const fx = original.exchangeRate ?? 1;
  if (!Number.isFinite(fx) || fx <= 0) throw Error("SALE_RETURN_EXCHANGE_RATE_INVALID");
  return { available, items, subtotal, taxAmount, totalAmount, originalCost, baseTotalAmount: money(money((priorNet + priorTax + totalAmount) * fx) - money((priorNet + priorTax) * fx)) };
}

// src/sync-next/purchaseWarehouseReceipt.ts
var qty2 = (n) => {
  if (!Number.isFinite(n)) throw Error("INVALID_WAREHOUSE_QUANTITY");
  return Number(n.toFixed(6));
};
var same = (a, b) => Math.abs(a - b) < 1e-6;
function purchaseWarehouseReceipt(item, warehouseId, quantity, warehouses, allowWithdrawal = false) {
  const warehouse = warehouses.find((w) => w.id === warehouseId && w.status === "active");
  if (!warehouse || !Number.isFinite(quantity) || quantity === 0 || !allowWithdrawal && quantity < 0) throw Error("INVALID_PURCHASE_WAREHOUSE");
  const oldTotal = qty2(Number(item.stockQuantity));
  const registered = new Map(warehouses.map((w) => [w.id, w]));
  const stock = { ...item.warehouseStock || {} };
  const legacy = { ...item.warehouseStocks || {} };
  const keys = Object.keys(stock);
  if (keys.some((id) => !registered.has(id))) throw Error("\u0631\u0627\u062C\u0639 \u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A \u0627\u0644\u0642\u062F\u064A\u0645\u0629 \u0642\u0628\u0644 \u0627\u0644\u062A\u0648\u0631\u064A\u062F \u0644\u0647\u0630\u0627 \u0627\u0644\u0635\u0646\u0641.");
  const sum = Object.values(stock).reduce((a, b) => a + qty2(Number(b)), 0);
  if (!keys.length) {
    if (warehouses.length === 1) stock[warehouseId] = oldTotal;
    else if (!same(oldTotal, 0)) {
      throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u0648\u0632\u0639 \u0639\u0644\u0649 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A. \u0627\u0639\u062A\u0645\u062F \u062A\u0648\u0632\u064A\u0639 \u0627\u0644\u0631\u0635\u064A\u062F \u0627\u0644\u0633\u0627\u0628\u0642 \u0623\u0648\u0644\u064B\u0627.");
    }
  } else if (!same(sum, oldTotal)) {
    if (warehouses.length === 1 && keys[0] === warehouseId) stock[warehouseId] = oldTotal;
    else throw Error("\u0631\u0635\u064A\u062F \u0627\u0644\u0635\u0646\u0641 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A \u0644\u0627 \u064A\u0637\u0627\u0628\u0642 \u0645\u062C\u0645\u0648\u0639 \u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A.");
  }
  const before = qty2(Number(stock[warehouseId] ?? 0));
  const after = qty2(before + quantity);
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
      if (warehouses.length > 1 && legacyKeys.some((k) => !same(qty2(Number(legacy[k])), k === warehouse.name ? before : qty2(Number(stock[names.get(k)] ?? 0)))))
        throw Error("\u062A\u0648\u0632\u064A\u0639 \u0627\u0644\u0645\u062E\u0632\u0648\u0646 \u0627\u0644\u0642\u062F\u064A\u0645 \u063A\u064A\u0631 \u0645\u062A\u0637\u0627\u0628\u0642 \u0645\u0639 \u0633\u062C\u0644 \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639\u0627\u062A.");
      patch.warehouseStocks = { ...legacy, [warehouse.name]: after };
    }
  }
  return { before, after, patch };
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

// src/sync-next/atomicLinkedSalesReturn.ts
var money2 = (n) => {
  if (!Number.isFinite(n)) throw Error("SALE_RETURN_AMOUNT_INVALID");
  return Number(n.toFixed(2));
};
var qty3 = (n) => Number(n.toFixed(6));
function buildAtomicLinkedSalesReturn(input) {
  const { original, previous, movements, inventory, warehouses, accounts, accountIds, parties, treasuries, currencies, id, date, now } = input;
  if (!/^srn-[a-zA-Z0-9-]+$/.test(id) || id.length > 85) throw Error("SALE_RETURN_ID_INVALID");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < original.date) throw Error("SALE_RETURN_DATE_INVALID");
  if (original.counterpartyType && original.counterpartyType !== "customer") throw Error("SALE_RETURN_COUNTERPARTY_REVIEW");
  const customerId = original.counterpartyId || original.customerId;
  const party = parties.find((p) => p.id === customerId && (p.type === "customer" || p.type === "both"));
  if (!party) throw Error("SALE_RETURN_CUSTOMER_NOT_FOUND");
  const calc = quoteLinkedSalesReturn(original, previous, movements, input.items);
  if (!calc.items.length || calc.totalAmount <= 0 || calc.baseTotalAmount <= 0) throw Error("SALE_RETURN_EMPTY");
  if (!["credit_balance", "cash_refund", "bank_refund"].includes(input.settlementType)) throw Error("SALE_RETURN_SETTLEMENT_INVALID");
  if (input.settlementType === "credit_balance" && (party.code === "CUST-0001" || original.subCustomerId)) throw Error("SALE_RETURN_CASH_OR_SUBCUSTOMER_REVIEW");
  const branchId = original.branchId;
  if (!branchId || !input.allowedBranchIds.includes(branchId)) throw Error("SALE_RETURN_BRANCH_NOT_ALLOWED");
  const sourceMovements = originalSaleStockMovements(original, movements);
  const sourceWarehouses = new Set(sourceMovements.map((m) => m.warehouseId).filter(Boolean));
  if (sourceWarehouses.size > 1 || sourceWarehouses.size === 1 && sourceMovements.some((m) => !m.warehouseId)) throw Error("SALE_RETURN_WAREHOUSE_REVIEW");
  const warehouse = sourceWarehouses.size === 1 ? warehouses.find((w) => w.id === [...sourceWarehouses][0]) : warehouses.length === 1 ? warehouses[0] : void 0;
  if (!warehouse || warehouse.status !== "active" || warehouse.branchId !== branchId || sourceMovements.some((m) => m.branchId && m.branchId !== branchId)) throw Error("SALE_RETURN_WAREHOUSE_NOT_VERIFIED");
  const currency = original.currency || "ILS", rate = original.exchangeRate ?? 1;
  if (currency === "ILS" && rate !== 1) throw Error("SALE_RETURN_RATE_INVALID");
  const prior = previous.filter((r2) => r2.invoiceId === original.id);
  const priorNet = money2(prior.reduce((s, r2) => s + r2.subtotal, 0));
  const baseSubtotal = money2(money2((priorNet + calc.subtotal) * rate) - money2(priorNet * rate));
  const baseTax = money2(calc.baseTotalAmount - baseSubtotal);
  if (baseTax < 0) throw Error("SALE_RETURN_TAX_INVALID");
  const returnNumber = "TEMP-SRN-" + id;
  const r = { id, returnNumber, date, createdAt: now, invoiceId: original.id, invoiceNumber: original.invoiceNumber, customerId: party.id, customerName: original.customerName || party.name, items: calc.items, subtotal: calc.subtotal, taxRate: original.taxRate, taxAmount: calc.taxAmount, totalAmount: calc.totalAmount, settlementType: input.settlementType, treasuryAccountCode: input.settlementType === "credit_balance" ? void 0 : input.treasuryAccountCode, notes: input.notes, currency, currencySymbol: original.currencySymbol || currency, exchangeRate: rate, branchId };
  const changes = [];
  const add = (entity, id2, value) => changes.push({ entity, id: id2, value: JSON.parse(JSON.stringify(value)) });
  const lines = [];
  const post = (code, debit, credit) => {
    if (!debit && !credit) return;
    const account = accounts.find((a) => a.code === code);
    if (!account) throw Error("SALE_RETURN_ACCOUNT_MISSING " + code);
    lines.push({ accountCode: code, accountName: account.name, debit, credit, description: "\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A " + returnNumber });
  };
  const document = { ...r, postingVersion: 2, warehouseId: warehouse.id, baseTotalAmount: calc.baseTotalAmount, originalCost: calc.originalCost, ...original.productionCostBasis ? { consumedProductionCost: money2(calc.items.reduce((s, i) => s + (i.consumedProductionCost || 0), 0)) } : {} };
  add("salesReturns", id, document);
  for (const line of calc.items) {
    if (line.stockDisposition) continue;
    const item = inventory.find((i) => i.id === line.itemId);
    if (!item) throw Error("SALE_RETURN_ITEM_MISSING");
    const movement = purchaseWarehouseReceipt(item, warehouse.id, line.quantity, warehouses);
    const after = qty3(item.stockQuantity + line.quantity);
    add("inventory", item.id, { ...item, ...movement.patch, stockQuantity: after, lastMovementDate: date });
    const movementId = "sm-" + id + "-" + item.id;
    add("stockMovements", movementId, { id: movementId, itemId: item.id, itemCode: item.code, itemName: item.name, category: item.category, date, time: now.slice(11, 19), type: "in_return", quantity: line.quantity, balanceBefore: item.stockQuantity, balanceAfter: after, unitPrice: line.originalCost / line.quantity, totalValue: line.originalCost, referenceType: "return", referenceId: id, referenceNumber: returnNumber, branchId, warehouseId: warehouse.id, warehouseName: warehouse.name, warehouseBalanceBefore: movement.before, warehouseBalanceAfter: movement.after });
  }
  post("4101", baseSubtotal, 0);
  post("2103", baseTax, 0);
  post("1301", calc.originalCost, 0);
  post("5101", 0, calc.originalCost);
  if (r.settlementType === "credit_balance") {
    post("1201", 0, calc.baseTotalAmount);
    add("parties", party.id, { ...party, balance: money2(Number(party.balance || 0) - calc.baseTotalAmount) });
  } else {
    const kind = r.settlementType === "cash_refund" ? "cash" : "noncash";
    const treasury = requiredTreasury(treasuries, kind, input.treasuryAccountCode);
    if (treasury.accountCode !== input.treasuryAccountCode) throw Error("SALE_RETURN_TREASURY_EXPLICIT_REQUIRED");
    const balances = nativeBalances(treasury);
    if (!Number.isFinite(Number(balances[currency] ?? 0)) || Number(balances[currency] ?? 0) < calc.totalAmount) throw Error("SALE_RETURN_INSUFFICIENT_TREASURY");
    balances[currency] = money2(Number(balances[currency] || 0) - calc.totalAmount);
    const balance = money2(Number(treasury.balance) - calc.baseTotalAmount);
    const tx = { id: "tx-" + id, treasuryId: treasury.id, treasuryName: treasury.name, date, type: "withdrawal", amount: calc.totalAmount, currency, currencySymbol: r.currencySymbol || currency, exchangeRate: rate, baseCurrency: "ILS", baseAmount: -calc.baseTotalAmount, balanceAfter: balance, balanceAfterCurrency: balances[currency], partyName: r.customerName, description: "\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0645\u0631\u062A\u062C\u0639 " + returnNumber, referenceType: "sales_return", referenceId: id, voucherNumber: returnNumber };
    add("treasuries", treasury.id, { ...treasury, balance, currencyBalances: balances, transactions: [tx, ...treasury.transactions || []] });
    post(ledgerAccountForTreasury(kind), 0, calc.baseTotalAmount);
  }
  if (money2(lines.reduce((sum, line) => sum + line.debit - line.credit, 0)) !== 0) throw Error("SALE_RETURN_JOURNAL_UNBALANCED");
  const journalId = "je-" + id;
  add("journalEntries", journalId, { id: journalId, entryNumber: "JE-" + returnNumber, date, createdAt: now, description: "\u0645\u0631\u062A\u062C\u0639 \u0645\u0628\u064A\u0639\u0627\u062A " + returnNumber, referenceType: "sales_return", referenceId: id, branchId, lines });
  const updated = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const account = updated.get(line.accountCode) || accounts.find((a) => a.code === line.accountCode);
    updated.set(account.code, { ...account, balance: money2(Number(account.balance || 0) + (["asset", "expense"].includes(account.type) ? line.debit - line.credit : line.credit - line.debit)) });
  }
  for (const [code, account] of updated) add("accounts", accountIds.get(code) || code, account);
  validateChanges(changes);
  return { document, changes };
}

// src/utils/inventoryLedger.ts
var INVENTORY_LEDGER = "1301";
var LEGACY_PURCHASE_LEDGER = "1302";
function purchaseReturnInventoryLedger(original) {
  const code = original.inventoryLedgerAccountCode ?? LEGACY_PURCHASE_LEDGER;
  if (code !== INVENTORY_LEDGER && code !== LEGACY_PURCHASE_LEDGER) throw Error("PURCHASE_INVENTORY_LEDGER_UNKNOWN");
  return code;
}

// src/sync-next/linkedPurchaseReturn.ts
var money3 = (n) => {
  if (!Number.isFinite(n)) throw Error("\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629.");
  return Number(n.toFixed(2));
};
var qty4 = (n) => Number(n.toFixed(6));
function calculateLinkedPurchaseReturn(original, previous, requested) {
  const groups = /* @__PURE__ */ new Map();
  for (const i of original.items) {
    const q = Number(i.quantity), net = Number(i.total), tax = Number(i.tax ?? 0);
    if (!i.itemId || !Number.isFinite(q) || q <= 0 || !Number.isFinite(net) || net < 0 || !Number.isFinite(tax) || tax < 0) throw Error("\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629.");
    const row = groups.get(i.itemId) || { itemId: i.itemId, itemName: i.itemName, quantity: 0, net: 0, tax: 0 };
    row.quantity = qty4(row.quantity + q);
    row.net = money3(row.net + net);
    row.tax = money3(row.tax + tax);
    groups.set(i.itemId, row);
  }
  const rows = [...groups.values()], netSum = rows.reduce((s, r) => s + r.net, 0), totalQty = rows.reduce((s, r) => s + r.quantity, 0);
  const originalNet = money3(Number(original.subtotal)), originalTax = money3(Number(original.taxAmount || 0));
  if (!rows.length || originalNet < 0 || originalTax < 0 || Math.abs(originalNet + originalTax - Number(original.totalAmount)) > 0.011 || netSum > originalNet + 0.011) throw Error("\u0642\u064A\u0645 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646\u0629.");
  let allocatedNet = 0, allocatedTax = 0;
  const taxSum = rows.reduce((s, r) => s + r.tax, 0);
  rows.forEach((r, i) => {
    const weight = netSum > 0 ? r.net / netSum : r.quantity / totalQty;
    const net = i === rows.length - 1 ? money3(originalNet - allocatedNet) : money3(r.net + (originalNet - netSum) * weight);
    const tax = i === rows.length - 1 ? money3(originalTax - allocatedTax) : money3(originalTax * (taxSum > 0 ? r.tax / taxSum : weight));
    r.net = net;
    r.tax = tax;
    allocatedNet = money3(allocatedNet + net);
    allocatedTax = money3(allocatedTax + tax);
  });
  const linked = previous.filter((r) => r.purchaseInvoiceId === original.id);
  const priorQty = /* @__PURE__ */ new Map();
  for (const r of linked) for (const i of r.items) {
    if (!groups.has(i.itemId) || !Number.isFinite(i.quantity) || i.quantity <= 0) throw Error("\u062A\u0648\u062C\u062F \u0645\u0631\u062A\u062C\u0639\u0627\u062A \u0642\u062F\u064A\u0645\u0629 \u063A\u064A\u0631 \u0642\u0627\u0628\u0644\u0629 \u0644\u0644\u062A\u0633\u0648\u064A\u0629 \u0627\u0644\u0622\u0644\u064A\u0629.");
    priorQty.set(i.itemId, qty4((priorQty.get(i.itemId) || 0) + i.quantity));
  }
  const selected = /* @__PURE__ */ new Map();
  for (const i of requested) {
    if (!groups.has(i.itemId) || !Number.isFinite(i.quantity) || i.quantity <= 0) throw Error("\u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u064A\u062C\u0628 \u0623\u0646 \u064A\u062D\u062A\u0648\u064A \u0623\u0635\u0646\u0627\u0641\u064B\u0627 \u0648\u0643\u0645\u064A\u0627\u062A \u0645\u0646 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629.");
    selected.set(i.itemId, qty4((selected.get(i.itemId) || 0) + i.quantity));
  }
  const available = rows.map((r) => {
    const before = priorQty.get(r.itemId) || 0;
    if (before > r.quantity + 1e-6) throw Error("\u0645\u0631\u062A\u062C\u0639\u0627\u062A \u0633\u0627\u0628\u0642\u0629 \u062A\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629.");
    return { ...r, remaining: qty4(r.quantity - before), unitPrice: r.net / r.quantity };
  });
  const cumulative = (tax) => money3(rows.reduce((sum, r) => sum + money3((tax ? r.tax : r.net) * (priorQty.get(r.itemId) || 0) / r.quantity), 0));
  const priorNet = money3(linked.reduce((s, r) => s + r.subtotal, 0)), priorTax = money3(linked.reduce((s, r) => s + r.taxAmount, 0));
  if (Math.abs(priorNet - cumulative(false)) > 0.011 || Math.abs(priorTax - cumulative(true)) > 0.011) throw Error("\u0631\u0627\u062C\u0639 \u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0631\u062A\u062C\u0639\u0627\u062A \u0627\u0644\u0633\u0627\u0628\u0642\u0629 \u0642\u0628\u0644 \u0627\u0633\u062A\u0643\u0645\u0627\u0644 \u0627\u0644\u0645\u0631\u062A\u062C\u0639.");
  let subtotal = 0, taxAmount = 0;
  const items = [...selected].map(([id, q]) => {
    const row = groups.get(id), before = priorQty.get(id) || 0;
    if (qty4(before + q) > row.quantity) throw Error("\u0627\u0644\u0643\u0645\u064A\u0629 \u062A\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u0645\u062A\u0628\u0642\u064A \u0627\u0644\u0642\u0627\u0628\u0644 \u0644\u0644\u0625\u0631\u062C\u0627\u0639.");
    const net = money3(money3(row.net * (before + q) / row.quantity) - money3(row.net * before / row.quantity));
    const tax = money3(money3(row.tax * (before + q) / row.quantity) - money3(row.tax * before / row.quantity));
    subtotal = money3(subtotal + net);
    taxAmount = money3(taxAmount + tax);
    return { itemId: id, itemName: row.itemName, quantity: q, unitPrice: net / q, total: net };
  });
  const totalAmount = money3(subtotal + taxAmount);
  const rate = Number(original.exchangeRate || 1);
  if (!Number.isFinite(rate) || rate <= 0) throw Error("\u0633\u0639\u0631 \u0635\u0631\u0641 \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D.");
  const baseSubtotal = money3(money3((priorNet + subtotal) * rate) - money3(priorNet * rate));
  const baseTotalAmount = money3(money3((priorNet + priorTax + totalAmount) * rate) - money3((priorNet + priorTax) * rate));
  const baseTaxAmount = money3(baseTotalAmount - baseSubtotal);
  if (items.length && (totalAmount <= 0 || baseTotalAmount <= 0 || baseTaxAmount < 0)) throw Error("\u0642\u064A\u0645\u0629 \u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u0628\u0639\u062F \u0627\u0644\u062A\u0642\u0631\u064A\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629.");
  return { items, available, subtotal, taxAmount, totalAmount, baseSubtotal, baseTotalAmount, baseTaxAmount };
}
function buildLinkedPurchaseReturn(input) {
  const { original, newReturn: r, previous, inventory, warehouses, accounts, accountIds, parties, treasury, currencies, now } = input;
  if (Number(original.paymentVoucherTotalBase || 0) > 0) throw Error("PURCHASE_RETURN_LINKED_FX_SETTLEMENT_REVIEW_REQUIRED");
  const calc = calculateLinkedPurchaseReturn(original, previous, r.items);
  const { baseTotalAmount, baseSubtotal, baseTaxAmount } = calc;
  if (!r.warehouseId || !r.branchId || !calc.items.length) throw Error("\u064A\u0644\u0632\u0645 \u062A\u062D\u062F\u064A\u062F \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u0648\u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639 \u0627\u0644\u0623\u0635\u0644\u064A.");
  const type = r.counterpartyType || "supplier", partyId = r.counterpartyId || r.supplierId;
  const ledger = type === "customer" ? "1201" : type === "employee" ? "1104" : "2101";
  const changes = [];
  const add = (entity, id, value) => changes.push({ entity, id, value: JSON.parse(JSON.stringify(value)) });
  add("purchaseReturns", r.id, { ...r, ...{ items: calc.items, subtotal: calc.subtotal, taxAmount: calc.taxAmount, totalAmount: calc.totalAmount, baseTotalAmount } });
  let allocated = 0;
  for (const [index, line] of calc.items.entries()) {
    const item = inventory.find((i) => i.id === line.itemId);
    if (!item) throw Error("\u0627\u0644\u0635\u0646\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0641\u064A \u0627\u0644\u0645\u062E\u0632\u0648\u0646.");
    const movement = purchaseWarehouseReceipt(item, r.warehouseId, -line.quantity, warehouses, true);
    const after = qty4(item.stockQuantity - line.quantity);
    if (after < 0 || movement.after < 0) throw Error("\u0627\u0644\u0643\u0645\u064A\u0629 \u063A\u064A\u0631 \u0645\u062A\u0648\u0641\u0631\u0629 \u0641\u064A \u0627\u0644\u0645\u0633\u062A\u0648\u062F\u0639 \u0627\u0644\u0623\u0635\u0644\u064A.");
    const value = index === calc.items.length - 1 ? money3(baseSubtotal - allocated) : money3(line.total * Number(r.exchangeRate || 1));
    allocated = money3(allocated + value);
    add("inventory", item.id, { ...item, ...movement.patch, stockQuantity: after, lastMovementDate: r.date });
    add("stockMovements", "sm-" + r.id + "-" + item.id, { id: "sm-" + r.id + "-" + item.id, itemId: item.id, itemCode: item.code, itemName: item.name, category: item.category, date: r.date, time: now.slice(11, 16), type: "out_return", quantity: line.quantity, balanceBefore: item.stockQuantity, balanceAfter: after, unitPrice: value / line.quantity, totalValue: value, referenceType: "return", referenceNumber: r.returnNumber, reason: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + r.returnNumber, performedBy: "\u0642\u0633\u0645 \u0627\u0644\u0645\u0634\u062A\u0631\u064A\u0627\u062A", branchId: r.branchId, warehouseId: r.warehouseId, warehouseName: r.warehouseName, warehouseBalanceBefore: movement.before, warehouseBalanceAfter: movement.after });
  }
  const lines = [];
  const post = (code, debit, credit) => {
    if (!debit && !credit) return;
    const account = accounts.find((a) => a.code === code);
    if (!account) throw Error("\u0627\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u062D\u0627\u0633\u0628\u064A \u063A\u064A\u0631 \u0645\u0639\u0631\u0641: " + code);
    lines.push({ accountCode: code, accountName: account.name, debit, credit, description: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + r.returnNumber });
  };
  if (r.settlementType === "credit_balance") {
    post(ledger, baseTotalAmount, 0);
    if (type !== "employee") {
      const party = parties.find((p) => p.id === partyId);
      if (!party) throw Error("\u0627\u0644\u0637\u0631\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F.");
      add("parties", party.id, { ...party, balance: money3(Number(party.balance || 0) + baseTotalAmount) });
    }
  } else {
    if (!treasury || treasury.status !== "active") throw Error("\u062D\u062F\u062F \u062E\u0632\u064A\u0646\u0629 \u0627\u0644\u0627\u0633\u062A\u0631\u062F\u0627\u062F.");
    const currency = r.currency || "ILS", rate = Number(r.exchangeRate || 1);
    const balances = nativeBalances(treasury);
    balances[currency] = money3(Number(balances[currency] || 0) + calc.totalAmount);
    const balance = money3(Number(treasury.balance) + baseTotalAmount);
    const tx = { id: "tx-" + r.id, treasuryId: treasury.id, treasuryName: treasury.name, date: r.date, type: "deposit", amount: calc.totalAmount, currency, currencySymbol: r.currencySymbol || currency, exchangeRate: rate, baseCurrency: "ILS", baseAmount: baseTotalAmount, balanceAfter: balance, balanceAfterCurrency: balances[currency], partyName: r.supplierName, description: "\u0627\u0633\u062A\u0631\u062F\u0627\u062F \u0645\u0631\u062A\u062C\u0639 " + r.returnNumber, referenceType: "purchase_return", referenceId: r.id, voucherNumber: r.returnNumber };
    add("treasuries", treasury.id, { ...treasury, balance, currencyBalances: balances, transactions: [tx, ...treasury.transactions || []] });
    post(ledgerAccountForTreasury(treasury.type === "cash_box" ? "cash" : "noncash"), baseTotalAmount, 0);
  }
  post(purchaseReturnInventoryLedger(original), 0, baseSubtotal);
  post("2103", 0, baseTaxAmount);
  if (money3(lines.reduce((n, l) => n + l.debit - l.credit, 0)) !== 0) throw Error("\u0642\u064A\u062F \u0627\u0644\u0645\u0631\u062A\u062C\u0639 \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u0632\u0646.");
  const journalId = "je-" + r.id;
  add("journalEntries", journalId, { id: journalId, entryNumber: "JE-" + r.returnNumber, date: r.date, createdAt: now, description: "\u0645\u0631\u062F\u0648\u062F\u0627\u062A \u0645\u0634\u062A\u0631\u064A\u0627\u062A " + r.returnNumber, referenceType: "purchase_return", referenceId: r.id, branchId: r.branchId, lines });
  const accountUpdates = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const a = accountUpdates.get(line.accountCode) || accounts.find((a2) => a2.code === line.accountCode);
    accountUpdates.set(a.code, { ...a, balance: money3(Number(a.balance || 0) + (["asset", "expense"].includes(a.type) ? line.debit - line.credit : line.credit - line.debit)) });
  }
  for (const [code, a] of accountUpdates) add("accounts", accountIds.get(code) || code, a);
  validateChanges(changes);
  return changes;
}
export {
  buildAtomicLinkedSalesReturn,
  buildLinkedPurchaseReturn,
  calculateLinkedPurchaseReturn,
  quoteLinkedSalesReturn
};
