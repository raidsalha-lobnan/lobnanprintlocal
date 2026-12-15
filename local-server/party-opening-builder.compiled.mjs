// src/utils/cashSupplier.ts
var CASH_SUPPLIER_ID = "pt-cash-supplier";
function isCashSupplier(p) {
  return p?.id === CASH_SUPPLIER_ID;
}

// src/utils/partyUtils.ts
var isCashCustomerParty = (partyOrIdOrName, code, name) => {
  if (!partyOrIdOrName && !code && !name) return true;
  let pId = "";
  let pCode = (code || "").trim().toLowerCase();
  let pName = (name || "").trim().toLowerCase();
  if (typeof partyOrIdOrName === "string") {
    const trimmed = partyOrIdOrName.trim();
    pId = trimmed.toLowerCase();
    if (!name) {
      pName = trimmed.toLowerCase();
    }
  } else if (partyOrIdOrName && typeof partyOrIdOrName === "object") {
    pId = (partyOrIdOrName.id || "").trim().toLowerCase();
    if (partyOrIdOrName.code) pCode = partyOrIdOrName.code.trim().toLowerCase();
    if (partyOrIdOrName.name) pName = partyOrIdOrName.name.trim().toLowerCase();
  }
  if (pId === "pt-cust-1" || pId === "1" || pId === "cust-0001" || pId === "c-0001") return true;
  if (pCode === "1" || pCode === "cust-0001" || pCode === "c-0001" || pCode === "pt-cust-1") return true;
  const cashNames = [
    "\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A",
    "\u0639\u0645\u064A\u0644 \u0646\u0642\u062F\u064A",
    "\u0639\u0645\u064A\u0644 \u0643\u0627\u0634\u064A\u0631 \u0646\u0642\u062F\u064A",
    "\u0632\u0628\u0648\u0646 \u0643\u0627\u0634\u064A\u0631",
    "\u0632\u0628\u0648\u0646 \u0639\u0627\u0645",
    "\u0639\u0645\u064A\u0644 \u0639\u0627\u0645",
    "\u0639\u0645\u064A\u0644 \u0646\u0642\u062F\u064A \u0639\u0627\u0645",
    "\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A / \u0639\u0627\u0645",
    "\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A \u0639\u0627\u0645",
    "\u0646\u0642\u062F\u064A",
    "\u0643\u0627\u0634"
  ];
  if (cashNames.includes(pName)) return true;
  if (pName.startsWith("\u0632\u0628\u0648\u0646 \u0646\u0642\u062F\u064A") || pName.startsWith("\u0639\u0645\u064A\u0644 \u0646\u0642\u062F\u064A")) return true;
  return false;
};

// src/utils/customerItemPricing.ts
var normalized = (value) => value?.trim().toLowerCase() || "";
var valid = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
function profileSpecialPrice(item, party) {
  const prices = party?.specialPrices;
  if (!prices) return void 0;
  const keys = [item.id, item.code, item.barcode, item.name].filter(Boolean);
  for (const key of keys) {
    if (valid(prices[key])) return prices[key];
  }
  for (const key of keys) {
    const match = Object.keys(prices).find((k) => normalized(k) === normalized(key));
    if (match !== void 0 && valid(prices[match])) return prices[match];
  }
  return void 0;
}
function itemSpecialPrice(item, party, identifier) {
  const id = party?.id || identifier, code = normalized(party?.code), name = normalized(party?.name || identifier);
  const rows = (item.customerSpecialPrices || []).filter((row) => !isCashCustomerParty(row.customerId, row.customerCode, row.customerName) && valid(row.price));
  return rows.find((row) => row.customerId === id || row.customerId === identifier) || rows.find((row) => code && normalized(row.customerCode) === code) || rows.find((row) => name && (normalized(row.customerName) === name || normalized(row.customerId) === name)) || rows.find((row) => party?.phone && row.customerName?.trim() === party.phone.trim());
}
var matchesParty = (row, party) => row.customerId === party.id || (!row.customerId || row.customerId === party.code || normalized(row.customerId) === normalized(party.name)) && (!!party.code && normalized(row.customerCode) === normalized(party.code) || normalized(row.customerName) === normalized(party.name)) || !!party.code && normalized(row.customerCode) === normalized(party.code) && !row.customerId;
function mirrorPartyPrices(party, inventory, now) {
  if (isCashCustomerParty(party)) return [];
  const changed = [];
  for (const item of inventory) {
    const rows = item.customerSpecialPrices || [];
    const matches = rows.filter((row) => matchesParty(row, party) || !!itemSpecialPrice({ ...item, customerSpecialPrices: [row] }, party, party.id));
    const price = profileSpecialPrice(item, party);
    if (price === void 0 && !matches.length) continue;
    if (price !== void 0 && matches.length === 1 && matches[0].price === price && matches[0].customerId === party.id && matches[0].customerCode === party.code && matches[0].customerName === party.name) continue;
    const next = rows.filter((row) => !matches.includes(row));
    if (price !== void 0) next.push({ ...matches[0], customerId: party.id, customerCode: party.code, customerName: party.name, price, updatedAt: now });
    changed.push({ ...item, customerSpecialPrices: next });
  }
  return changed;
}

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

// src/sync-next/partyOpeningPosting.ts
var fail = (m) => {
  throw Error(m);
};
var cents = (v) => {
  if (typeof v !== "number" || !Number.isFinite(v) || !Number.isSafeInteger(Math.round(v * 100)) || Math.abs(v * 100 - Math.round(v * 100)) > 1e-5) fail("PARTY_OPENING_AMOUNT_INVALID");
  return Math.round(v * 100);
};
var money = (n) => {
  if (!Number.isSafeInteger(n)) fail("PARTY_OPENING_AMOUNT_INVALID");
  return n / 100;
};
var OPENING_EQUITY_CODE = "3190";
var OPENING_EQUITY_NAME = "\u062D\u0633\u0627\u0628 \u0645\u0648\u0627\u0632\u0646\u0629 \u0627\u0644\u0623\u0631\u0635\u062F\u0629 \u0627\u0644\u0627\u0641\u062A\u062A\u0627\u062D\u064A\u0629";
var validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
function signedPartyOpening(p) {
  const v = p.openingBalance ?? Math.abs(p.initialBalance ?? 0), n = cents(v);
  if (n < 0 || p.openingBalanceType !== void 0 && !["debit", "credit"].includes(p.openingBalanceType)) fail("PARTY_OPENING_AMOUNT_INVALID");
  if (!n) return 0;
  if (!["customer", "supplier"].includes(p.type) || !validDate(p.openingBalanceDate)) fail("PARTY_OPENING_CLASSIFICATION_REQUIRED");
  return p.openingBalanceType === "credit" || !p.openingBalanceType && p.type === "supplier" ? -n : n;
}
var profileStrings = ["name", "phone", "email", "taxNumber", "commercialRegister", "contactPerson", "city", "address", "notes"];
function applyPartyProfile(p, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) fail("PARTY_PROFILE_INVALID");
  for (const [k, v] of Object.entries(patch)) {
    if (profileStrings.includes(k)) {
      if (typeof v !== "string" || v.length > 1e4 || k === "name" && !v.trim()) fail("PARTY_PROFILE_INVALID");
    } else if (k === "creditLimit") {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) fail("PARTY_PROFILE_INVALID");
    } else if (k === "specialPrices") {
      if (!v || typeof v !== "object" || Array.isArray(v) || Object.entries(v).some(([key, price]) => !key || ["__proto__", "constructor", "prototype"].includes(key) || typeof price !== "number" || !Number.isFinite(price) || price < 0)) fail("PARTY_PROFILE_INVALID");
    } else fail("PARTY_PROFILE_FIELD_NOT_ALLOWED");
  }
  return { ...p, ...patch };
}
function partyProfileChanges(p, patch, inventory, now) {
  const merged = applyPartyProfile(p, patch);
  const items = Object.prototype.hasOwnProperty.call(patch, "specialPrices") ? mirrorPartyPrices(merged, inventory, now) : [];
  return [{ entity: "parties", id: p.id, value: JSON.parse(JSON.stringify(merged)) }, ...items.map((value) => ({ entity: "inventory", id: value.id, value: JSON.parse(JSON.stringify(value)) }))];
}
var partyOpeningCommandId = (r) => "party-opening-" + r.id;
function buildPartyOpeningPosting(rows, r, newParty) {
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(r.id) || !validDate(r.date) || !Number.isFinite(Date.parse(r.now)) || r.date !== r.now.slice(0, 10)) fail("PARTY_OPENING_REQUEST_INVALID");
  const live = (e) => (rows[e] || []).filter((x) => x.value && !x.value._deleted);
  const ps = live("parties"), ac = live("accounts"), js = live("journalEntries");
  const journals = js.map((x) => x.value);
  const net = (code) => journals.flatMap((j) => j.lines || []).filter((l) => l.accountCode === code).reduce((n, l) => n + cents(l.debit ?? 0) - cents(l.credit ?? 0), 0);
  const account = (code, type) => {
    const a = ac.filter((x) => x.value.code === code);
    if (a.length !== 1 || a[0].value.type !== type) fail("PARTY_OPENING_LEDGER_MISSING:" + code);
    return a[0];
  };
  const ar = account("1201", "asset"), ap = account("2101", "liability");
  const priorLedgerMismatch = cents(ar.value.balance) !== net("1201") || cents(ap.value.balance) !== -net("2101");
  const equityRows = ac.filter((x) => x.value.code === OPENING_EQUITY_CODE);
  if (equityRows.length > 1 || equityRows.some((x) => x.value.type !== "equity" || x.value.name !== OPENING_EQUITY_NAME || cents(x.value.balance) !== -net(OPENING_EQUITY_CODE))) fail("PARTY_OPENING_EQUITY_CONFLICT");
  if (!equityRows.length && ((rows.accounts || []).some((x) => x.id === "account-opening-equity-3190") || net(OPENING_EQUITY_CODE) !== 0)) fail("PARTY_OPENING_EQUITY_CONFLICT");
  const equity = equityRows[0] || { id: "account-opening-equity-3190", value: { code: OPENING_EQUITY_CODE, name: OPENING_EQUITY_NAME, type: "equity", balance: 0, isSystem: true } };
  const jid = "je-party-opening-" + r.id;
  if ((rows.journalEntries || []).some((x) => x.id === jid)) fail("PARTY_OPENING_ALREADY_POSTED");
  const previouslyPosted = /* @__PURE__ */ new Map(), initialPosted = /* @__PURE__ */ new Set();
  for (const j of journals) {
    if (j.referenceType !== "party_opening") continue;
    if (![1, 2].includes(j.partyOpeningVersion) || !Array.isArray(j.openingSources) || !j.openingSources.length) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
    const seen = /* @__PURE__ */ new Set();
    for (const s of j.openingSources) {
      const expectedCode = s.type === "customer" ? "1201" : s.type === "supplier" ? "2101" : "";
      if (!expectedCode || !ps.some((x) => x.id === s.partyId && x.value.type === s.type) || seen.has(s.partyId) || !Number.isSafeInteger(s.signedMinor) || s.signedMinor === 0 || j.lines.filter((l) => l.accountCode === expectedCode && l.counterpartyId === s.partyId).reduce((n, l) => n + cents(l.debit ?? 0) - cents(l.credit ?? 0), 0) !== s.signedMinor) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
      seen.add(s.partyId);
      if (j.partyOpeningVersion === 1) {
        if (initialPosted.has(s.partyId)) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
        initialPosted.add(s.partyId);
      } else if (j.partyOpeningRequest?.kind !== "correct" || j.partyOpeningRequest.partyId !== s.partyId || !Number.isSafeInteger(s.beforeMinor) || !Number.isSafeInteger(s.afterMinor) || s.afterMinor - s.beforeMinor !== s.signedMinor || typeof j.partyOpeningRequest.correction?.reason !== "string" || j.partyOpeningRequest.correction.reason.trim().length < 3) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
      const cumulative = (previouslyPosted.get(s.partyId) || 0) + s.signedMinor;
      if (!Number.isSafeInteger(cumulative)) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
      previouslyPosted.set(s.partyId, cumulative);
    }
  }
  const candidate = r.kind === "correct" ? ps.find((x) => x.id === r.partyId) : void 0;
  const candidateCorrection = r.kind === "correct" ? r.correction : void 0;
  const firstManualCustomerOpening = Boolean(
    candidate?.value.type === "customer" && candidateCorrection?.side === "debit" &&
    typeof candidateCorrection.amount === "number" && cents(candidateCorrection.amount) > 0 &&
    signedPartyOpening(candidate.value) === 0 &&
    cents(candidate.value.initialBalance ?? 0) === 0 &&
    (previouslyPosted.get(candidate.id) || 0) === 0 &&
    !journals.some((j) => j.referenceType !== "party_opening" &&
      /open|initial|migration/i.test(j.referenceType || "") &&
      (j.referenceId === candidate.id || j.lines?.some((l) =>
        l.counterpartyId === candidate.id || l.partyId === candidate.id)))
  );
  if (priorLedgerMismatch && !firstManualCustomerOpening) fail("PARTY_OPENING_LEDGER_BASELINE_REVIEW");
  const sources = [];
  let correctedParty;
  let profileChanges = [];
  let arDelta = 0, apDelta = 0;
  if (r.kind === "new") {
    if (r.correction !== void 0 || !newParty || typeof newParty.name !== "string" || !newParty.name.trim() || newParty.id !== r.partyId || ps.some((x) => x.id === r.partyId) || (rows.parties || []).some((x) => x.id === r.partyId)) fail("PARTY_OPENING_NEW_ID_INVALID");
    const amount = signedPartyOpening(newParty);
    if (isCashSupplier(newParty) || isCashCustomerParty(newParty) || !amount || cents(newParty.balance) !== amount || newParty.openingBalanceDate > r.date || newParty._deleted) fail("PARTY_OPENING_NEW_BALANCE_INVALID");
    sources.push({ partyId: newParty.id, type: newParty.type, sourceDate: newParty.openingBalanceDate, signedMinor: amount, name: newParty.name });
  } else if (r.kind === "reconcile") {
    if (r.partyId !== void 0 || r.correction !== void 0) fail("PARTY_OPENING_REQUEST_INVALID");
    for (const p of ps) {
      const v = p.value, amount = signedPartyOpening(v);
      if (v.type === "both" && cents(v.balance) !== 0) fail("PARTY_OPENING_CLASSIFICATION_REQUIRED");
      if (previouslyPosted.has(p.id)) {
        if (previouslyPosted.get(p.id) !== amount) fail("PARTY_OPENING_POSTED_AMOUNT_CHANGED");
        continue;
      }
      if (!amount) continue;
      if (v.openingBalanceDate > r.date) fail("PARTY_OPENING_REQUEST_INVALID");
      if (journals.some((j) => j.referenceType !== "party_opening" && /open|initial|migration/i.test(j.referenceType || "") && (j.referenceId === p.id || j.lines?.some((l) => l.counterpartyId === p.id || l.partyId === p.id)))) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
      sources.push({ partyId: p.id, type: v.type, sourceDate: v.openingBalanceDate, signedMinor: amount, name: v.name });
    }
    const customerTotal = ps.filter((x) => x.value.type === "customer").reduce((n, x) => n + cents(x.value.balance), 0);
    const supplierTotal = ps.filter((x) => x.value.type === "supplier").reduce((n, x) => n + cents(x.value.balance), 0);
    const customerMissing = sources.filter((s) => s.type === "customer").reduce((n, s) => n + s.signedMinor, 0);
    const supplierMissing = sources.filter((s) => s.type === "supplier").reduce((n, s) => n + s.signedMinor, 0);
    if (customerTotal - cents(ar.value.balance) !== customerMissing || supplierTotal + cents(ap.value.balance) !== supplierMissing) fail("PARTY_OPENING_CONTROL_GAP_NOT_EXACT");
  } else if (r.kind === "correct") {
    const p = ps.find((x) => x.id === r.partyId), c = r.correction;
    if (!p || !c || newParty !== void 0 || typeof c.reason !== "string" || c.reason.trim().length < 3 || c.reason.length > 500 || !["debit", "credit"].includes(c.side) || !validDate(c.sourceDate) || c.sourceDate > r.date || isCashSupplier(p.value) || isCashCustomerParty(p.value) || !["customer", "supplier"].includes(p.value.type)) fail("PARTY_OPENING_CORRECTION_INVALID");
    if (!firstManualCustomerOpening) {
      for (const x of ps) {
        if (x.value.type === "both" && cents(x.value.balance) !== 0) fail("PARTY_OPENING_CLASSIFICATION_REQUIRED");
        if ((previouslyPosted.get(x.id) || 0) !== signedPartyOpening(x.value)) fail("PARTY_OPENING_RECONCILE_FIRST");
      }
      const customerTotal = ps.filter((x) => x.value.type === "customer").reduce((n, x) => n + cents(x.value.balance), 0);
      const supplierTotal = ps.filter((x) => x.value.type === "supplier").reduce((n, x) => n + cents(x.value.balance), 0);
      if (customerTotal !== cents(ar.value.balance) || supplierTotal !== -cents(ap.value.balance)) fail("PARTY_OPENING_CONTROL_GAP_NOT_EXACT");
    }
    const before = signedPartyOpening(p.value), amount = cents(c.amount);
    if (amount < 0 || before !== 0 && c.sourceDate !== p.value.openingBalanceDate) fail("PARTY_OPENING_CORRECTION_DATE_OR_AMOUNT_INVALID");
    const after = c.side === "credit" ? -amount : amount, delta2 = after - before;
    if (!delta2) fail("PARTY_OPENING_NOTHING_TO_POST");
    correctedParty = { ...p.value, openingBalance: money(amount), openingBalanceType: c.side, openingBalanceDate: c.sourceDate, balance: money(cents(p.value.balance) + delta2) };
    if (p.value.initialBalance !== void 0) correctedParty.initialBalance = money(amount);
    if (c.profile !== void 0) {
      profileChanges = partyProfileChanges(correctedParty, c.profile, live("inventory").map((x) => x.value), r.now);
      correctedParty = profileChanges[0].value;
    }
    sources.push({ partyId: p.id, type: p.value.type, sourceDate: c.sourceDate, signedMinor: delta2, name: p.value.name, beforeMinor: before, afterMinor: after });
  } else fail("PARTY_OPENING_REQUEST_INVALID");
  if (!sources.length) fail("PARTY_OPENING_NOTHING_TO_POST");
  sources.sort((a, b) => a.partyId.localeCompare(b.partyId));
  const lines = sources.map((s) => {
    const a = s.type === "customer" ? ar : ap, n = s.signedMinor;
    if (s.type === "customer") arDelta += n;
    else apDelta += n;
    return { accountCode: a.value.code, accountName: a.value.name, debit: money(Math.max(0, n)), credit: money(Math.max(0, -n)), counterpartyId: s.partyId, description: s.name + " " + s.sourceDate };
  });
  const delta = arDelta + apDelta;
  if (delta) lines.push({ accountCode: OPENING_EQUITY_CODE, accountName: OPENING_EQUITY_NAME, debit: money(Math.max(0, -delta)), credit: money(Math.max(0, delta)), counterpartyId: "", description: OPENING_EQUITY_NAME });
  const changes = [];
  const add = (entity, id, value) => changes.push({ entity, id, value: JSON.parse(JSON.stringify(value)) });
  if (r.kind === "new") add("parties", newParty.id, newParty);
  if (r.kind === "correct") {
    add("parties", correctedParty.id, correctedParty);
    for (const change of profileChanges.slice(1)) add(change.entity, change.id, change.value);
  }
  if (arDelta) add("accounts", ar.id, { ...ar.value, balance: money(cents(ar.value.balance) + arDelta) });
  if (apDelta) add("accounts", ap.id, { ...ap.value, balance: money(cents(ap.value.balance) - apDelta) });
  if (delta) add("accounts", equity.id, { ...equity.value, balance: money(cents(equity.value.balance) + delta) });
  add("journalEntries", jid, { id: jid, entryNumber: "OPEN-" + r.id, date: r.date, createdAt: r.now, referenceType: "party_opening", referenceId: r.partyId || r.id, description: r.kind === "correct" ? OPENING_EQUITY_NAME + " - " + r.correction.reason : OPENING_EQUITY_NAME, partyOpeningVersion: r.kind === "correct" ? 2 : 1, partyOpeningRequest: r, openingSources: sources, lines });
  validateChanges(changes);
  return { changes, sources, arDelta: money(arDelta), apDelta: money(-apDelta), equityDelta: money(delta) };
}
export {
  OPENING_EQUITY_CODE,
  OPENING_EQUITY_NAME,
  applyPartyProfile,
  buildPartyOpeningPosting,
  partyOpeningCommandId,
  partyProfileChanges,
  signedPartyOpening
};
