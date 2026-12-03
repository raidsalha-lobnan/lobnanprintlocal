// src/utils/voucherNumbering.ts
function voucherSequence(number, prefix) {
  const m = /^(RCT|PAY)-(?:\d{4}-)?(\d{1,8})$/.exec(String(number || ""));
  if (!m || prefix && m[1] !== prefix) return null;
  const n = Number(m[2]);
  return n > 0 && n <= 99999999 ? n : null;
}
function formatVoucherSequence(prefix, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 99999999) throw Error("VOUCHER_SERIAL_EXHAUSTED");
  return prefix + "-" + String(n).padStart(8, "0");
}
function nextVoucherNumber(prefix, numbers) {
  return formatVoucherSequence(prefix, Math.max(0, ...numbers.map((n) => voucherSequence(n, prefix) || 0)) + 1);
}
function compareVoucherNumbers(a, b) {
  const x = voucherSequence(a.voucherNumber), y = voucherSequence(b.voucherNumber);
  if (x !== null && y !== null && x !== y) return x - y;
  if (x !== null && y === null) return 1;
  if (x === null && y !== null) return -1;
  return a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber, "en", { numeric: true }) || a.id.localeCompare(b.id);
}
function displayVoucherNumber(v, rows) {
  const match = /^(RCT|PAY)-[0-9]{4}-[0-9]+$/.exec(v.voucherNumber);
  if (!match) return v.voucherNumber;
  const prefix = match[1], seq = voucherSequence(v.voucherNumber, prefix);
  if (seq === null || rows.some((r) => r.id !== v.id && voucherSequence(r.voucherNumber, prefix) === seq)) return v.voucherNumber;
  return formatVoucherSequence(prefix, seq);
}
export {
  compareVoucherNumbers,
  displayVoucherNumber,
  formatVoucherSequence,
  nextVoucherNumber,
  voucherSequence
};
