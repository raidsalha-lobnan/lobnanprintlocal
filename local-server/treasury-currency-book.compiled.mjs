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
export {
  FX_GAIN_CODE,
  FX_GAIN_NAME,
  FX_LOSS_CODE,
  FX_LOSS_NAME,
  fxJournalEffect,
  nativeBalances,
  verifiedCurrencyIssueMinor
};
