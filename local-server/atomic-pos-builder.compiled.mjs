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
function immutableVersion(v) {
  validateProductionVersion(v);
  return Object.freeze({
    itemId: v.itemId,
    versionId: v.versionId,
    effectiveAt: v.effectiveAt,
    components: Object.freeze(v.components.map((c) => Object.freeze({ ...c })))
  });
}
function appendProductionVersion(history, next) {
  const v = immutableVersion(next);
  validateHistory(history, v.itemId);
  if (history.some((old) => old.versionId === v.versionId || dateValue(old.effectiveAt) >= dateValue(v.effectiveAt)))
    fail("PRODUCTION_COST_VERSION_NOT_FORWARD");
  return Object.freeze([...history.map(immutableVersion), v]);
}
function validateHistory(history, itemId) {
  const ids = /* @__PURE__ */ new Set(), dates = /* @__PURE__ */ new Set();
  for (const v of history) {
    validateProductionVersion(v);
    if (v.itemId !== itemId || ids.has(v.versionId) || dates.has(v.effectiveAt))
      fail("PRODUCTION_COST_INVALID_HISTORY");
    ids.add(v.versionId);
    dates.add(v.effectiveAt);
  }
}
function captureProductionCost(history, itemId, approvedAt) {
  const at = dateValue(approvedAt);
  validateHistory(history, itemId);
  const version = history.filter((v) => dateValue(v.effectiveAt) <= at).sort((a, b) => dateValue(b.effectiveAt) - dateValue(a.effectiveAt))[0];
  if (!version) fail("PRODUCTION_COST_NO_HISTORIC_VERSION");
  return Object.freeze({ ...immutableVersion(version), kind: "production-standard-v1" });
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
var physical = (i) => !["services", "copy_scan"].includes(i.category || "") && !["srv-delivery", "srv-delivery-mobile"].includes(i.itemId || i.id || "") && i.barcode !== "DELIVERY";
var canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== void 0).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canonical(x)])) : v;
var sameProductionEvidence = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function activeProductionVersion(item, at) {
  const history = item.productionCostVersions || [];
  if (!history.length) return void 0;
  const time = Date.parse(at);
  if (!Number.isFinite(time)) fail2("PRODUCTION_POSTING_DATE_INVALID");
  for (const v of history) {
    validateProductionVersion(v);
    if (v.itemId !== item.id) fail2("PRODUCTION_POSTING_WRONG_RECIPE_OWNER");
  }
  if (!history.some((v) => Date.parse(v.effectiveAt) <= time)) return void 0;
  return captureProductionCost(history, item.id, at);
}
function captureProductionSaleBasis(lines, catalog, at) {
  const index = new Map(catalog.map((c) => [c.id, c]));
  const ids = [...new Set(lines.map((l) => l.itemId))];
  if (!ids.some((id) => {
    const item = index.get(id);
    return item && activeProductionVersion(item, at);
  })) return void 0;
  const basis = /* @__PURE__ */ Object.create(null);
  let composite = false;
  for (const id of ids) {
    const item = index.get(id);
    if (!item) {
      if (lines.filter((l) => l.itemId === id).every((l) => !physical(l))) {
        basis[id] = { kind: "service" };
        continue;
      }
      fail2("PRODUCTION_POSTING_ITEM_MISSING");
    }
    const active = activeProductionVersion(item, at);
    if (active) {
      if (active.components.some((c) => {
        const raw = index.get(c.itemId);
        return !raw || !physical(raw) || activeProductionVersion(raw, at) !== void 0;
      }))
        fail2("PRODUCTION_POSTING_RAW_MATERIAL_INVALID");
      basis[id] = active;
      composite = true;
    } else if (physical(item)) {
      const cost = Number(item.purchasePrice ?? 0);
      if (!Number.isFinite(cost) || cost < 0) fail2("PRODUCTION_POSTING_DIRECT_COST_INVALID");
      basis[id] = { kind: "direct", unitCost: cost };
    } else basis[id] = { kind: "service" };
  }
  return composite ? basis : void 0;
}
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
function preserveProductionRevisionBasis(original, proposed, historicAddition) {
  const basis = Object.assign(/* @__PURE__ */ Object.create(null), original);
  for (const line of proposed) {
    if (Object.prototype.hasOwnProperty.call(basis, line.itemId)) continue;
    if (!historicAddition || !Object.prototype.hasOwnProperty.call(historicAddition, line.itemId)) fail2("PRODUCTION_POSTING_HISTORICAL_ADDITION_UNPROVEN");
    basis[line.itemId] = historicAddition[line.itemId];
  }
  return basis;
}
function projectProductionRevision(before, after, basis) {
  const original = projectProductionMaterials(before, basis), next = projectProductionMaterials(after, basis);
  const a = new Map(original.rows.map((r) => [r.itemId, r])), b = new Map(next.rows.map((r) => [r.itemId, r]));
  const rows = [.../* @__PURE__ */ new Set([...a.keys(), ...b.keys()])].sort().map((itemId) => {
    const old = a.get(itemId), current = b.get(itemId);
    return {
      itemId,
      oldQuantity: old?.quantity || 0,
      newQuantity: current?.quantity || 0,
      oldCost: old?.totalCost || 0,
      newCost: current?.totalCost || 0,
      quantityDelta: scaled((current?.quantity || 0) - (old?.quantity || 0), 1e6) / 1e6,
      costDelta: scaled((current?.totalCost || 0) - (old?.totalCost || 0), 100) / 100
    };
  }).filter((r) => r.quantityDelta !== 0 || r.costDelta !== 0);
  return { rows, totalCostDelta: scaled(next.totalCost - original.totalCost, 100) / 100 };
}

// src/utils/subCustomerIdentity.ts
function normalizeSubCustomerName(input) {
  return String(input || "").normalize("NFKC").replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "\u0627").replace(/ى/g, "\u064A").replace(/\s+/g, " ").trim().toLocaleLowerCase("ar");
}
function cleanSubCustomerName(input) {
  return String(input || "").replace(/(?:\+?\d[\d\s-]{7,14}\d)/g, " ").replace(/\s+/g, " ").trim();
}
function subCustomerParentId(party) {
  return party.parentPartyId || party.parentCustomerId || "";
}
function registeredSubCustomer(parties, parentId, name) {
  const normalized = normalizeSubCustomerName(name);
  if (!parentId || !normalized) return void 0;
  return parties.find(
    (p) => p.isSubCustomer === true && subCustomerParentId(p) === parentId && normalizeSubCustomerName(p.name) === normalized
  );
}
function findSubCustomerForSale(parties, parentId, name, selectedId) {
  if (!parentId) return void 0;
  const selected = selectedId ? parties.find((p) => p.id === selectedId && p.isSubCustomer === true && subCustomerParentId(p) === parentId) : void 0;
  return selected || registeredSubCustomer(parties, parentId, name);
}

// src/utils/invoiceStatusUtils.ts
function isInvoiceAccountingEligible(status) {
  if (!status) return true;
  return status === "new" || status === "ready" || status === "delivered";
}
function computeInvoicePaymentStatus(params) {
  const method = params.paymentMethod || "cash";
  const cashPaid = Number(params.cashPaidAmount || 0);
  const bankPaid = Number(params.bankPaidAmount || 0);
  if (params.explicitPaymentStatus) {
    if (params.explicitPaymentStatus === "paid_cash" && (method === "card" || method === "bank_transfer" || bankPaid > 0)) {
      return "paid_bank";
    }
    if (params.explicitPaymentStatus === "paid_bank" && (method === "cash" || cashPaid > 0 && bankPaid <= 0)) {
      return "paid_cash";
    }
    return params.explicitPaymentStatus;
  }
  const total = Number(params.totalAmount || 0);
  const paid = Number(params.paidAmount || 0);
  const remaining = params.remainingAmount !== void 0 ? Number(params.remainingAmount) : Math.max(0, total - paid);
  if (method === "credit" && paid <= 0) {
    return "credit";
  }
  if (paid <= 0) {
    return method === "credit" ? "credit" : "unpaid";
  }
  if (cashPaid > 0 && bankPaid > 0) {
    return "paid_cash_bank";
  }
  if (bankPaid > 0 || cashPaid <= 0 && (method === "card" || method === "bank_transfer")) {
    if (remaining <= 0 || paid >= total) {
      return "paid_bank";
    }
    return "partially_paid_bank";
  }
  if (cashPaid > 0 || method === "cash") {
    if (remaining <= 0 || paid >= total) {
      return "paid_cash";
    }
    return "partially_paid_cash";
  }
  if (remaining <= 0 && total > 0) {
    return "paid_cash";
  }
  return "unpaid";
}

// src/utils/posPostingIdentity.ts
function validPart(value, label) {
  if (typeof value !== "string" || !value.trim() || /[\/\u001f]/.test(value)) {
    throw new Error("INVALID_POS_EFFECT_" + label);
  }
  return value;
}
function checkedId(id) {
  if (id.length > 180) throw new Error("POS_EFFECT_ID_EXCEEDS_SERVER_LIMIT");
  return id;
}
function stablePosJournalId(type, invoiceId) {
  const source = validPart(invoiceId, "INVOICE_ID");
  return checkedId("je-pos-" + type + "-" + source.length + "-" + source);
}
function stablePosStockMovementFromSale(movement) {
  return stablePosStockMovementId(
    movement.sourceInvoiceId || movement.referenceNumber || "",
    movement.itemId
  );
}
function stablePosStockMovementId(immutableInvoiceId, itemId) {
  const reference = validPart(immutableInvoiceId, "INVOICE_ID");
  const item = validPart(itemId, "ITEM_ID");
  return checkedId("sm-pos-" + reference.length + "-" + reference + "-" + item.length + "-" + item);
}

// src/utils/unitsOfMeasure.ts
function isSquareMeterUnit(unit, calculationType) {
  if (calculationType === "area") return true;
  if (!unit) return false;
  const clean = unit.trim().toLowerCase();
  return clean === "\u0645\xB2" || clean === "\u06452" || clean === "\u0645\u062A\u0631 \u0645\u0631\u0628\u0639" || clean === "\u0645\u062A\u0631 \u0645\u0631\u0628\u0639 (\u0645\xB2)" || clean === "\u0645\u062A\u0631\xB2" || clean === "\u0645\u062A\u06312" || clean === "\u0645.\u0645" || clean === "sqm" || clean === "m2" || clean === "square meter" || clean.includes("\u0645\u062A\u0631 \u0645\u0631\u0628\u0639") || clean.includes("\u0645\xB2");
}

// src/utils/posSaleQuantity.ts
function canonicalPosSaleQuantity(line) {
  const quantity = Number(line.quantity);
  const label = String(line.item?.id || "unknown-item");
  if (!Number.isFinite(quantity) || quantity <= 0)
    throw Error("POS_QUANTITY_MUST_BE_POSITIVE:" + label);
  const length = Number(line.length ?? 0);
  const width = Number(line.width ?? 0);
  const count = Number(line.count ?? 1);
  if (![length, width, count].every(Number.isFinite) || count <= 0 || length < 0 || width < 0)
    throw Error("POS_INVALID_DIMENSIONS:" + label);
  const hasDimensions = line.hasDimensions === true || line.hasDimensions !== false && isSquareMeterUnit(line.unit || line.item.unit, line.item.unitCalculationType);
  if (!hasDimensions) {
    return { quantity, hasDimensions: false, length, width, count };
  }
  if (length <= 0 || width <= 0)
    throw Error("POS_DIMENSIONS_REQUIRED_FOR_AREA:" + label);
  const dimensionalQuantity = Number((length * width * count).toFixed(3));
  if (!Number.isFinite(dimensionalQuantity) || dimensionalQuantity <= 0)
    throw Error("POS_AREA_QUANTITY_INVALID:" + label);
  if (Math.abs(dimensionalQuantity - quantity) > 1e-3)
    throw Error("POS_INVOICE_STOCK_QUANTITY_MISMATCH:" + label + ": displayed=" + quantity + "; dimensional=" + dimensionalQuantity + ". \u0631\u0627\u062C\u0639 \u0627\u0644\u0645\u0642\u0627\u0633 \u0648\u0648\u062D\u062F\u062A\u0647 \u0648\u0627\u0644\u0639\u062F\u062F \u0642\u0628\u0644 \u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F\u061B \u0644\u0645 \u062A\u064F\u0646\u0634\u0623 \u0641\u0627\u062A\u0648\u0631\u0629 \u0623\u0648 \u062D\u0631\u0643\u0629 \u0645\u062E\u0632\u0648\u0646.");
  return {
    quantity: dimensionalQuantity,
    hasDimensions: true,
    length,
    width,
    count
  };
}

// src/sync-next/atomicPosSaleBuilder.ts
var round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
var safe = (value, label) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("POS_INVALID_" + label);
  return value;
};
var positive = (value, label) => {
  const n = safe(value, label);
  if (n <= 0) throw new Error("POS_INVALID_" + label);
  return n;
};
var nonnegative = (value, label) => {
  const n = safe(value, label);
  if (n < 0) throw new Error("POS_INVALID_" + label);
  return n;
};
var money = (n, label) => {
  const value = round(n);
  if (!Number.isSafeInteger(Math.round(value * 100)) || value < 0)
    throw new Error("POS_INVALID_MONEY_" + label);
  return value;
};
var change = (entity, id, value) => ({
  entity,
  id,
  value
});
function isService(item) {
  return item.category === "services" || item.category === "copy_scan" || item.id === "srv-delivery" || item.id === "srv-delivery-mobile" || item.barcode === "DELIVERY";
}
function isDelivery(item) {
  return item.id === "srv-delivery" || item.id === "srv-delivery-mobile" || item.barcode === "DELIVERY";
}
function buildNewAtomicPosSale(input) {
  const { invoiceId, commandId, items, notes, options = {} } = input;
  if (!invoiceId.startsWith("inv-pos-") || !commandId || !Array.isArray(items) || !items.length)
    throw new Error("POS_ATOMIC_INVOICE_ID_OR_LINES_REQUIRED");
  const now = input.createdAt || (/* @__PURE__ */ new Date()).toISOString();
  const date = options.date || now.slice(0, 10);
  const partyViews = input.parties.filter((r) => r.value);
  const parties = partyViews.map((r) => r.value);
  const inventoryById = new Map(input.inventory.filter((v) => v.value).map((v) => [v.id, v.value]));
  const type = options.counterpartyType || "customer";
  let customerId = options.counterpartyId || input.customerId;
  if (!customerId && type === "customer")
    customerId = parties.find((p) => p.code === "CUST-0001")?.id;
  if (!customerId) throw new Error("POS_CUSTOMER_ID_REQUIRED");
  if (type === "customer" || type === "supplier") {
    const party = parties.find((p) => p.id === customerId);
    if (!party || ![type, "both"].includes(party.type) || party.isSubCustomer)
      throw new Error("POS_COUNTERPARTY_NOT_IN_LOCAL_SNAPSHOT");
  }
  const fx = positive(Number(options.exchangeRate ?? 1), "EXCHANGE_RATE");
  const vat = nonnegative(Number(options.taxRate ?? input.vatRate ?? 0), "TAX_RATE");
  const extraDiscount = nonnegative(Number(options.overallDiscount ?? 0), "OVERALL_DISCOUNT");
  const charges = nonnegative(Number(options.additionalCharges ?? 0), "ADDITIONAL_CHARGES");
  let subtotal = 0, lineDiscounts = 0, deliveryBase = 0, cogsBase = 0;
  const sold = /* @__PURE__ */ new Map();
  const invoiceItems = [];
  for (const line of items) {
    const item = line?.item;
    if (!item?.id) throw new Error("POS_LINE_HAS_NO_IMMUTABLE_ITEM_ID");
    const { quantity: qty, hasDimensions: dimensional, length, width, count } = canonicalPosSaleQuantity(line);
    const price = nonnegative(Number(line.unitPrice ?? item.sellingPrice ?? 0), "UNIT_PRICE");
    const discount = money(nonnegative(Number(line.discount ?? 0), "LINE_DISCOUNT"), "LINE_DISCOUNT");
    const gross = money(qty * price, "LINE_GROSS");
    if (discount > gross) throw new Error("POS_DISCOUNT_EXCEEDS_LINE");
    subtotal += gross;
    lineDiscounts += discount;
    const net2 = gross - discount;
    const lineTax = money(net2 * vat / 100, "LINE_TAX");
    if (isDelivery(item)) deliveryBase += net2;
    if (!isService(item)) {
      const stock = inventoryById.get(item.id);
      if (!stock) throw new Error("POS_STOCK_ITEM_MISSING_IN_LOCAL_SNAPSHOT");
      const prev = sold.get(item.id);
      sold.set(item.id, { item: stock, qty: (prev?.qty || 0) + qty });
      cogsBase += qty * nonnegative(Number(stock.purchasePrice || 0), "COST");
    }
    invoiceItems.push({
      itemId: item.id,
      itemCode: item.code,
      itemName: line.itemName || item.name,
      category: item.category,
      quantity: qty,
      unitPrice: price,
      discount,
      tax: lineTax,
      taxRate: vat,
      total: money(net2 + lineTax, "LINE_TOTAL"),
      description: line.description || "",
      notes: line.notes || "",
      hasDimensions: dimensional,
      length,
      width,
      count,
      unit: line.unit || item.unit,
      attachments: line.attachments,
      imageThumbnail: line.imageThumbnail,
      barcode: item.barcode
    });
  }
  subtotal = money(subtotal, "SUBTOTAL");
  const discountTotal = money(lineDiscounts + extraDiscount, "TOTAL_DISCOUNT");
  if (discountTotal > subtotal) throw new Error("POS_TOTAL_DISCOUNT_EXCEEDS_SUBTOTAL");
  const net = round(subtotal - discountTotal);
  const tax = money(net * vat / 100, "VAT");
  const total = money(net + tax + charges, "TOTAL");
  const baseTotal = money(total * fx, "BASE_TOTAL");
  const baseTax = money(tax * fx, "BASE_VAT");
  const baseDelivery = money(deliveryBase * fx, "BASE_DELIVERY");
  const baseRevenue = round(baseTotal - baseTax - baseDelivery);
  if (baseRevenue < 0) throw new Error("POS_DELIVERY_OR_TAX_EXCEEDS_TOTAL");
  const wf = options.workflowStatus || "new";
  const posted = isInvoiceAccountingEligible(wf);
  const productionCostBasis = posted ? captureProductionSaleBasis(invoiceItems, [...inventoryById.values()], now) : void 0;
  const productionPlan = productionCostBasis ? projectProductionMaterials(invoiceItems, productionCostBasis) : void 0;
  if (posted && !productionPlan) for (const { item } of sold.values()) {
    if (!Number.isFinite(Number(item.purchasePrice)) || Number(item.purchasePrice) <= 0)
      throw new Error("POS_PURCHASE_COST_REQUIRED: \u064A\u0631\u062C\u0649 \u062A\u062D\u062F\u064A\u062F \u062A\u0643\u0644\u0641\u0629 \u0634\u0631\u0627\u0621 \u0627\u0644\u0635\u0646\u0641 \u0642\u0628\u0644 \u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629: " + item.name);
  }
  const quote = wf === "quotation";
  const cash = money(nonnegative(Number(options.cashPaidAmount ?? 0), "CASH_PAID"), "CASH_PAID");
  const bank = money(nonnegative(Number(options.bankPaidAmount ?? 0), "BANK_PAID"), "BANK_PAID");
  const invoiceCurrency = options.currency || "ILS";
  const cashCurrency = options.cashCurrency || invoiceCurrency;
  const bankCurrency = options.bankCurrency || invoiceCurrency;
  const cashRate = positive(Number(options.cashExchangeRate ?? (cashCurrency === "ILS" ? 1 : fx)), "CASH_RATE");
  const bankRate = positive(Number(options.bankExchangeRate ?? (bankCurrency === "ILS" ? 1 : fx)), "BANK_RATE");
  if (invoiceCurrency === "ILS" && fx !== 1 || cash > 0 && cashCurrency === "ILS" && cashRate !== 1 || bank > 0 && bankCurrency === "ILS" && bankRate !== 1)
    throw new Error("POS_BASE_CURRENCY_RATE_MUST_BE_ONE");
  const cashBase = money(cash * cashRate, "BASE_CASH");
  const bankBase = money(bank * bankRate, "BASE_BANK");
  const explicit = round(cashBase + bankBase);
  if (quote && explicit > 0) throw new Error("POS_QUOTATION_CANNOT_HAVE_PAYMENT");
  const declared = quote ? 0 : money(nonnegative(Number(options.paidAmount ?? (explicit > 0 ? round(explicit / fx) : input.paymentMethod === "credit" ? 0 : total)), "PAID_AMOUNT"), "PAID_AMOUNT");
  const paid = explicit > 0 ? round(explicit / fx) : declared;
  if (explicit > 0 && paid <= 0) throw new Error("POS_TENDER_BELOW_INVOICE_MINOR_UNIT");
  if (explicit > 0 && Math.abs(declared - paid) > 1e-3)
    throw new Error("POS_PAYMENT_SPLIT_DOES_NOT_MATCH_PAID_AMOUNT");
  const paidBase = money(paid * fx, "BASE_PAID");
  const selectedPayment = explicit > 0 ? explicit : paidBase;
  if ((selectedPayment > baseTotal || paid > total) && (type !== "customer" || !explicit || !posted))
    throw new Error("POS_OVERPAYMENT_REQUIRES_CUSTOMER_AND_TENDER");
  const remaining = Math.max(0, round(total - paid));
  const baseOutstanding = round(baseTotal - selectedPayment);
  const requestedSubName = cleanSubCustomerName(options.subCustomerName || options.customCustomerText || "");
  const partyChanges = [];
  let subCustomerId, subCustomerName;
  if (type === "customer" && requestedSubName) {
    const sub = findSubCustomerForSale(parties, customerId, requestedSubName, options.subCustomerId);
    if (!sub && baseOutstanding < 0) throw new Error("POS_OVERPAYMENT_REQUIRES_EXISTING_SUBCUSTOMER");
    subCustomerId = sub?.id || (posted && baseOutstanding > 0 ? "pt-sub-" + invoiceId : void 0);
    subCustomerName = sub?.name || requestedSubName;
    if (!sub && posted && baseOutstanding > 0) {
      partyChanges.push(change("parties", subCustomerId, {
        id: subCustomerId,
        code: "SUB-0001",
        _serverAutoCode: true,
        type: "customer",
        name: requestedSubName,
        phone: options.subCustomerPhone || "",
        parentPartyId: customerId,
        isSubCustomer: true,
        balance: baseOutstanding,
        openingBalance: 0
      }));
    }
  } else if (options.subCustomerId && type === "customer") {
    const selected = parties.find((p) => p.id === options.subCustomerId);
    if (!selected || selected.isSubCustomer !== true || selected.parentPartyId !== customerId)
      throw new Error("POS_SUBCUSTOMER_NOT_OWNED_BY_PARENT");
    subCustomerId = selected.id;
    subCustomerName = selected.name;
  }
  const invoice = {
    id: invoiceId,
    invoiceNumber: "TEMP-" + invoiceId,
    type: "pos",
    date,
    ...productionCostBasis ? { productionCostBasis } : {},
    customerId,
    counterpartyType: type,
    counterpartyId: customerId,
    employeeId: type === "employee" ? customerId : void 0,
    customerName: input.customerName,
    items: invoiceItems,
    subtotal,
    discountTotal,
    taxRate: vat,
    taxAmount: tax,
    totalAmount: total,
    paidAmount: paid,
    remainingAmount: remaining,
    paymentMethod: input.paymentMethod,
    status: baseOutstanding <= 0 ? "paid" : selectedPayment > 0 ? "partial" : "unpaid",
    paymentStatus: computeInvoicePaymentStatus({
      paymentMethod: input.paymentMethod,
      totalAmount: baseTotal,
      paidAmount: selectedPayment,
      remainingAmount: Math.max(0, baseOutstanding),
      cashPaidAmount: cashBase,
      bankPaidAmount: bankBase,
      explicitPaymentStatus: options.paymentStatus
    }),
    workflowStatus: wf,
    notes: notes || "",
    additionalCharges: charges,
    representative: options.representative,
    branch: options.branch,
    branchId: options.branchId,
    warehouse: options.warehouse,
    userId: options.userId,
    userName: options.userName,
    currency: options.currency || "ILS",
    currencySymbol: options.currencySymbol || "\u20AA",
    exchangeRate: fx,
    baseTotalAmount: baseTotal,
    basePaidAmount: selectedPayment,
    cashPaidAmount: cash,
    bankPaidAmount: bank,
    ...explicit > 0 ? { cashCurrency, bankCurrency, cashExchangeRate: cashRate, bankExchangeRate: bankRate, cashBaseAmount: cashBase, bankBaseAmount: bankBase } : {},
    baseRemainingAmount: Math.max(0, baseOutstanding),
    cashTreasuryCode: options.cashTreasuryCode,
    bankTreasuryCode: options.bankTreasuryCode,
    treasuryAccountCode: options.treasuryAccountCode,
    subCustomerId,
    subCustomerName,
    subCustomerPhone: options.subCustomerPhone,
    customCustomerText: options.customCustomerText,
    paymentNotes: options.paymentNotes,
    isAccountingPosted: posted,
    postedAt: posted ? now : void 0,
    createdAt: now,
    updatedAt: now,
    statusHistory: [{
      id: "st-init-" + invoiceId,
      userName: options.userName || "POS",
      userId: options.userId,
      date,
      time: now.slice(11, 19),
      previousStatus: wf,
      newStatus: wf,
      createdAt: now
    }]
  };
  const stockMovements = [];
  const inventoryChanges = [];
  const journals = [];
  if (posted) {
    if (baseTotal <= 0) throw new Error("POS_ZERO_VALUE_POSTING_REQUIRES_MANUAL_REVIEW");
    const time = now.slice(11, 19);
    const stockPlan = productionPlan ? productionPlan.rows.map((row) => {
      const item = inventoryById.get(row.itemId);
      if (!item) throw Error("PRODUCTION_POSTING_RAW_MATERIAL_MISSING");
      return { itemId: row.itemId, item, qty: row.quantity, cost: row.totalCost, price: row.unitPrice };
    }) : [...sold].map(([itemId, { item, qty }]) => ({ itemId, item, qty, cost: money(qty * Number(item.purchasePrice || 0), "LINE_COST"), price: Number(item.purchasePrice || 0) }));
    for (const { itemId, item, qty, cost, price } of stockPlan) {
      const previous = safe(Number(item.stockQuantity ?? 0), "PREVIOUS_STOCK");
      const after = Number((previous - qty).toFixed(6));
      const id = stablePosStockMovementFromSale({ sourceInvoiceId: invoiceId, referenceNumber: invoice.invoiceNumber, itemId });
      const movement = {
        id,
        itemId,
        itemCode: item.code,
        itemName: item.name,
        category: item.category,
        date,
        time,
        type: "out_sale",
        quantity: qty,
        balanceBefore: previous,
        balanceAfter: after,
        unitPrice: price,
        totalValue: cost,
        referenceType: "pos_invoice",
        sourceInvoiceId: invoiceId,
        referenceNumber: invoice.invoiceNumber
      };
      stockMovements.push(change("stockMovements", id, movement));
      inventoryChanges.push(change("inventory", itemId, { ...item, stockQuantity: after, lastMovementDate: date }));
    }
    const debitLines = [];
    if (cashBase) debitLines.push({
      accountCode: "1101",
      accountName: "Cash",
      debit: cashBase,
      credit: 0
    });
    if (bankBase) debitLines.push({
      accountCode: "1102",
      accountName: "Bank",
      debit: bankBase,
      credit: 0
    });
    if (!explicit && paidBase) {
      debitLines.push({
        accountCode: ["card", "bank_transfer"].includes(input.paymentMethod) ? "1102" : "1101",
        accountName: "Payment collected",
        debit: paidBase,
        credit: 0
      });
    }
    const debtorAccount = type === "employee" ? "1104" : type === "supplier" ? "2101" : "1201";
    if (baseOutstanding) debitLines.push({
      accountCode: debtorAccount,
      accountName: type === "employee" ? "Employee receivable" : type === "supplier" ? "Supplier settlement" : "Accounts receivable",
      debit: Math.max(0, baseOutstanding),
      credit: Math.max(0, -baseOutstanding)
    });
    const credits = [];
    if (baseRevenue) credits.push({ accountCode: "4101", accountName: "Sales revenue", debit: 0, credit: baseRevenue });
    if (baseDelivery) credits.push({ accountCode: "2104", accountName: "Courier payable", debit: 0, credit: baseDelivery });
    if (baseTax) credits.push({ accountCode: "2103", accountName: "VAT payable", debit: 0, credit: baseTax });
    const journal = {
      id: stablePosJournalId("pos_invoice", invoiceId),
      entryNumber: "JE-POS-" + invoiceId,
      date,
      createdAt: now,
      referenceType: "pos_invoice",
      referenceId: invoiceId,
      description: "POS sale " + invoice.invoiceNumber + " - " + input.customerName,
      lines: [...debitLines, ...credits]
    };
    journals.push(change("journalEntries", journal.id, journal));
    const cogs = money(stockMovements.reduce((s, m) => s + Number(m.value?.totalValue || 0), 0), "TOTAL_COGS");
    invoice.costPostingEvidence = {
      version: 1,
      kind: cogs > 0 ? "posted_cogs" : stockPlan.length > 0 ? "verified_zero_cost" : "non_stock_service",
      physicalItemCount: stockPlan.length,
      totalCost: cogs,
      source: "atomic_pos_stock_movements"
    };
    if (cogs > 0) {
      const cogsId = stablePosJournalId("cogs", invoiceId);
      const cogsJournal = {
        id: cogsId,
        entryNumber: "JE-COGS-" + invoiceId,
        date,
        createdAt: now,
        referenceType: "cogs",
        referenceId: invoiceId,
        description: "POS cost " + invoice.invoiceNumber,
        lines: [
          { accountCode: "5101", accountName: "Cost of goods sold", debit: cogs, credit: 0 },
          { accountCode: "1301", accountName: "Inventory", debit: 0, credit: cogs }
        ]
      };
      journals.push(change("journalEntries", cogsId, cogsJournal));
    }
    if (baseOutstanding !== 0 && type !== "employee") {
      const debtor = subCustomerId || customerId;
      if (!partyChanges.some((p) => p.id === debtor)) {
        const current = parties.find((p) => p.id === debtor);
        if (!current) throw new Error("POS_DEBTOR_ID_NOT_FOUND");
        if (current.code === "CUST-0001") throw new Error("POS_CASH_CUSTOMER_CREDIT_NEEDS_SUBCUSTOMER");
        partyChanges.push(change("parties", debtor, {
          ...current,
          balance: round(safe(Number(current.balance || 0), "DEBTOR_BALANCE") + baseOutstanding)
        }));
      }
    }
  } else if (paid > 0) {
    throw new Error("POS_UNPOSTED_PAYMENT_REQUIRES_DEPOSIT_WORKFLOW");
  }
  const posting = {
    invoiceId,
    commandId,
    invoice: change("invoices", invoiceId, invoice),
    journals,
    stockMovements,
    partyChanges,
    inventoryChanges
  };
  return { posting, invoice };
}
export {
  activeProductionVersion,
  appendProductionVersion,
  buildNewAtomicPosSale,
  captureProductionSaleBasis,
  preserveProductionRevisionBasis,
  projectProductionMaterials,
  projectProductionRevision,
  sameProductionEvidence
};
