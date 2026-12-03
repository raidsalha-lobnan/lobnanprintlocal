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
  if (cents(ar.value.balance) !== net("1201") || cents(ap.value.balance) !== -net("2101")) fail("PARTY_OPENING_LEDGER_BASELINE_REVIEW");
  const equityRows = ac.filter((x) => x.value.code === OPENING_EQUITY_CODE);
  if (equityRows.length > 1 || equityRows.some((x) => x.value.type !== "equity" || x.value.name !== OPENING_EQUITY_NAME || cents(x.value.balance) !== -net(OPENING_EQUITY_CODE))) fail("PARTY_OPENING_EQUITY_CONFLICT");
  if (!equityRows.length && ((rows.accounts || []).some((x) => x.id === "account-opening-equity-3190") || net(OPENING_EQUITY_CODE) !== 0)) fail("PARTY_OPENING_EQUITY_CONFLICT");
  const equity = equityRows[0] || { id: "account-opening-equity-3190", value: { code: OPENING_EQUITY_CODE, name: OPENING_EQUITY_NAME, type: "equity", balance: 0, isSystem: true } };
  const jid = "je-party-opening-" + r.id;
  if ((rows.journalEntries || []).some((x) => x.id === jid)) fail("PARTY_OPENING_ALREADY_POSTED");
  const previouslyPosted = /* @__PURE__ */ new Map();
  for (const j of journals) {
    if (j.referenceType !== "party_opening") continue;
    if (j.partyOpeningVersion !== 1 || !Array.isArray(j.openingSources) || !j.openingSources.length) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
    for (const s of j.openingSources) {
      const expectedCode = s.type === "customer" ? "1201" : s.type === "supplier" ? "2101" : "";
      if (!expectedCode || !ps.some((x) => x.id === s.partyId) || previouslyPosted.has(s.partyId) || !Number.isSafeInteger(s.signedMinor) || s.signedMinor === 0 || j.lines.filter((l) => l.accountCode === expectedCode && l.counterpartyId === s.partyId).reduce((n, l) => n + cents(l.debit ?? 0) - cents(l.credit ?? 0), 0) !== s.signedMinor) fail("PARTY_OPENING_LEGACY_EVIDENCE_REVIEW");
      previouslyPosted.set(s.partyId, s.signedMinor);
    }
  }
  const sources = [];
  let arDelta = 0, apDelta = 0;
  if (r.kind === "new") {
    if (!newParty || typeof newParty.name !== "string" || !newParty.name.trim() || newParty.id !== r.partyId || ps.some((x) => x.id === r.partyId) || (rows.parties || []).some((x) => x.id === r.partyId)) fail("PARTY_OPENING_NEW_ID_INVALID");
    const amount = signedPartyOpening(newParty);
    if (!amount || cents(newParty.balance) !== amount || newParty.openingBalanceDate > r.date || newParty._deleted) fail("PARTY_OPENING_NEW_BALANCE_INVALID");
    sources.push({ partyId: newParty.id, type: newParty.type, sourceDate: newParty.openingBalanceDate, signedMinor: amount, name: newParty.name });
  } else if (r.kind === "reconcile") {
    if (r.partyId !== void 0) fail("PARTY_OPENING_REQUEST_INVALID");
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
  if (arDelta) add("accounts", ar.id, { ...ar.value, balance: money(cents(ar.value.balance) + arDelta) });
  if (apDelta) add("accounts", ap.id, { ...ap.value, balance: money(cents(ap.value.balance) - apDelta) });
  if (delta) add("accounts", equity.id, { ...equity.value, balance: money(cents(equity.value.balance) + delta) });
  add("journalEntries", jid, { id: jid, entryNumber: "OPEN-" + r.id, date: r.date, createdAt: r.now, referenceType: "party_opening", referenceId: r.partyId || r.id, description: OPENING_EQUITY_NAME, partyOpeningVersion: 1, partyOpeningRequest: r, openingSources: sources, lines });
  validateChanges(changes);
  return { changes, sources, arDelta: money(arDelta), apDelta: money(-apDelta), equityDelta: money(delta) };
}
export {
  OPENING_EQUITY_CODE,
  OPENING_EQUITY_NAME,
  buildPartyOpeningPosting,
  partyOpeningCommandId,
  signedPartyOpening
};
