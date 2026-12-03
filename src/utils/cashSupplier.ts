export const CASH_SUPPLIER_ID='pt-cash-supplier';
export const CASH_SUPPLIER_NAME='مورد نقدي';
export function isCashSupplier(p:{id?:string}|null|undefined):boolean{return p?.id===CASH_SUPPLIER_ID;}
export function isSupplier(p:{type?:string}|null|undefined):boolean{return p?.type==='supplier'||p?.type==='both';}
