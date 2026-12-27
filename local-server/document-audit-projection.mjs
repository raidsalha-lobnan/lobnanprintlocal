// Shared deterministic, read-only projection. Never generates accounting entries.
export const AUDIT_ENTITIES=Object.freeze(['invoices','purchases','salesReturns','purchaseReturns','vouchers','debtClearings','journalEntries','expenses','taxInvoices']);
export const AUDIT_LIMIT=25;
export const AUDIT_SEARCH_FIELDS=Object.freeze(['id','invoiceNumber','tempInvoiceNumber','supplierInvoiceNumber','voucherNumber','receiptNumber','clearingNumber','journalEntryNumber','entryNumber','returnNumber','tempReturnNumber','purchaseInvoiceNumber','expenseNumber','taxInvoiceNumber','referenceId','invoiceId','purchaseInvoiceId','journalEntryId','referenceInvoiceId','relatedDocId','customerName','supplierName','partyName','counterpartyName','sourceName','targetName','description','notes','reason','beneficiary','transferReference','date','serial']);
const privateField=/^(?:password|passwordHash|password_hash|passphrase|token|accessToken|refreshToken|idToken|bearerToken|apiToken|authToken|deviceToken|privateKey|clientSecret|serviceAccount|service_account|apiKey|api_key|googleDriveTokens|firebaseCredentials)$/i;
export const auditKey=(entity,id)=>entity+'\u001f'+id;
export function auditCanonical(value){
 if(value===null||typeof value!=='object')return JSON.stringify(value)??'null';
 if(Array.isArray(value))return '['+value.map(auditCanonical).join(',')+']';
 return '{'+Object.keys(value).filter(k=>!privateField.test(k)&&value[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+auditCanonical(value[k])).join(',')+'}';
}
const txt=v=>typeof v==='string'?v.slice(0,300):typeof v==='number'?String(v):'';
const amount=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
export function taxAuditValue(record){
 // The tax archive is print-only. Compare committed input, stamp and metadata,
 // not the old rendered raster (which may deliberately not be cached locally).
 return {id:record.id,serial:record.serial,customerName:record.data?.customer,date:record.data?.date,currency:record.data?.currency,
  totalAmount:Number.isSafeInteger(record.totalCents)?record.totalCents/100:null,
  createdAt:record.createdAt,updatedAt:record.updatedAt,data:record.data,stampData:record.stampData};
}
export function auditMatches(entity,id,value,query){
 const q=query.trim().toLowerCase();
 return !!q&&(id.toLowerCase().includes(q)||AUDIT_SEARCH_FIELDS.some(k=>(typeof value?.[k]==='string'?value[k]:txt(value?.[k])).toLowerCase().includes(q)));
}
export function auditSummary(entity,id,value){
 const v=value||{};
 const number=txt(v.returnNumber||v.tempReturnNumber||v.voucherNumber||v.clearingNumber||v.entryNumber||v.expenseNumber||v.invoiceNumber||v.serial||v.tempInvoiceNumber||v.taxInvoiceNumber)||id;
 const party=[v.customerName||v.partyName||v.counterpartyName||v.sourceName||v.beneficiary,v.supplierName||v.targetName].filter(Boolean).map(txt).join(' ← ').slice(0,400);
 const journal=entity==='journalEntries'&&Array.isArray(v.lines)&&v.lines.length>0&&v.lines.every(l=>amount(l?.debit)!==null&&amount(l?.credit)!==null);
 const debit=journal?v.lines.reduce((sum,l)=>sum+l.debit,0):null;
 const credit=journal?v.lines.reduce((sum,l)=>sum+l.credit,0):null;
 return {number,party,date:txt(v.date),currency:txt(v.currency||v.currencyCode),amount:amount(v.totalAmount??v.amount??v.total),
   debit,credit,status:txt(v.status||v.type),tempNumber:txt(v.tempInvoiceNumber),reference:txt(v.referenceId||v.referenceInvoiceId||v.relatedDocId||v.invoiceId||v.purchaseInvoiceId||v.journalEntryId),description:txt(v.description||v.reason||v.notes)};
}
