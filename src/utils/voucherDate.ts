/** An accounting date must be an actual Gregorian calendar day, never an
 * inferred "today", an empty input, or a normalized impossible date. */
export function isValidVoucherDate(value:unknown):value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000-'))return false;
  const time=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
export const INVALID_VOUCHER_DATE_MESSAGE='أدخل تاريخًا صحيحًا للسند قبل الحفظ (يوم/شهر/سنة).';
