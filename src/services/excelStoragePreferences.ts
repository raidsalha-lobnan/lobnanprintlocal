/**
 * Spreadsheet source preferences are convenience data, never accounting
 * records. Failure to update LocalStorage must not crash the draft screen or
 * trigger deletion of financial data. Keep a session-only fallback if full.
 */
export function readExcelPreference(key:string,fallback=''):string{
 try{
  const v=sessionStorage.getItem('excel-preference-fallback:'+key);
  if(v!==null)return v;
 }catch{}
 try{return localStorage.getItem(key)??fallback;}catch{return fallback;}
}
export function writeExcelPreference(key:string,value:string):'persistent'|'session'|'memory'{
 try{
  localStorage.setItem(key,value);
  try{sessionStorage.removeItem('excel-preference-fallback:'+key);}catch{}
  return 'persistent';
 }catch{
  try{
   sessionStorage.setItem('excel-preference-fallback:'+key,value);
   return 'session';
  }catch{return 'memory';}
 }
}
export const EXCEL_QUOTA_WARNING=
 'مساحة التخزين المحلي ممتلئة. لم تُحذف أي بيانات؛ ستبقى الإعدادات الحالية لهذه الجلسة فقط. '+
 'تحقق من مساحة التخزين والنسخ الاحتياطية قبل تنظيف أي بيانات.';
