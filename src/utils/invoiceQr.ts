import QRCode from 'qrcode';
import {receiptPayment} from './thermalReceipt';
import type {Invoice,BusinessSettings} from '../types';
import {displayDimension,hasVisibleInvoiceDimensions} from './invoiceDimensions';
import {displayDocumentNumber} from './documentNumberDisplay';
import {formatDateDisplay} from './dateUtils';
import {getInvoicePrintTitle} from './invoiceStatusUtils';
const clean=(value:unknown)=>String(value??'').replace(/[\r\n\t]+/g,' ').trim();
const money=(value:unknown)=>value!=null&&Number.isFinite(Number(value))?Number(value).toFixed(2):'-';
const isolate=(text:string)=>'\u2066'+text+'\u2069';
const auto=(text:string)=>'\u2068'+text+'\u2069';
const rtlFields=(fields:string[])=>'\u2067'+fields.map(isolate).join(' | ')+'\u2069';
export const INVOICE_QR_MAX_VERSION=23;
const CHUNK_BYTES=500;
const encoder=new TextEncoder();
export const INVOICE_QR_QUIET_ZONE=4;
export type InvoiceQrPart={text:string;path:string;modules:number;index:number;count:number};
export function invoiceQrText(invoice:Invoice,settings:Partial<BusinessSettings>,customerName:string,isDraft=false,treasuries:readonly {accountCode?:string;name?:string}[]=[]):string{
 const inv=invoice;
 const currency=clean(inv.currencySymbol||inv.currency||settings.currency);
 const total=money(inv.totalAmount),subtotal=money(inv.subtotal),discount=money(inv.discountTotal),paid=money(inv.paidAmount),remaining=money(inv.remainingAmount);
 const line=(name:string,value:unknown)=>clean(value)?name+clean(value):'';
 const addresses=(settings.addresses?.length?settings.addresses:[settings.address]).filter(Boolean).map(clean).join(' / ');
 const phones=(settings.phones?.length?settings.phones:[settings.phone]).filter(Boolean).map(clean).join(' / ');
 const payment=receiptPayment(inv,treasuries);
 const title=getInvoicePrintTitle(inv.workflowStatus,isDraft,'فاتورة');
 const items=(inv.items||[]).flatMap((it,i)=>{
  const name=clean(it.itemName),note=clean(it.notes)||clean(it.description);
  const dim=hasVisibleInvoiceDimensions(it);
  return [String(i+1)+'- '+name+' / '+(note&&note!==name?auto(note):'-'),rtlFields([displayDimension(it.length,dim),displayDimension(it.width,dim),displayDimension(it.count,dim),clean(it.quantity),money(it.unitPrice),money(it.total)]),
   ...((Number(it.discount)||Number(it.tax))?['خصم البند: '+money(it.discount)+' | ضريبته: '+money(it.tax)]:[])];
 });
 return [
  clean(settings.businessName||settings.name),clean(settings.businessNameEn),addresses,phones,
  settings.showTaxNumberInPrints&&settings.taxNumber?line('الرقم الضريبي: ',settings.taxNumber):'',
  settings.showCrNumberInPrints&&settings.crNumber?line('السجل: ',settings.crNumber):'',
  title+' '+displayDocumentNumber(inv.invoiceNumber),
  'الاسم / '+clean(customerName)+'    التاريخ: '+formatDateDisplay(inv.date).replace(/\//g,'-'),
  line('ملاحظات: ',inv.notes),
  '----',
  ...items,'----','عدد البنود: '+(inv.items||[]).length,
  'الإجمالي: '+subtotal+' '+currency+' | الخصم: '+discount,
  'المدفوع: '+paid+' | الباقي: '+remaining,
  ...(Number(inv.taxAmount)||total!==subtotal?['الضريبة: '+money(inv.taxAmount)+' | الصافي: '+total+' '+currency]:[]),
  payment?.method?line('الدفع: ',payment.method):'',payment?.bankOnly?line('ملاحظة الإيصال: ',payment.note):'',payment?.bankOnly?line('الصندوق: ',payment.treasury):'',
  ...(inv.currency&&inv.currency!=='ILS'&&inv.baseTotalAmount!=null?['المقابل بالشيكل: '+money(inv.baseTotalAmount)]:[])
 ].filter(Boolean).join('\n');
}
function matrix(text:string){
 return QRCode.create(text,{errorCorrectionLevel:'M',version:undefined});
}
function fits(text:string){
 try{return matrix(text).version<=INVOICE_QR_MAX_VERSION;}catch{return false;}
}
function makePart(text:string,index:number,count:number):InvoiceQrPart{
 const qr=matrix(text),m=qr.modules;
 if(qr.version>INVOICE_QR_MAX_VERSION)throw Error('INVOICE_QR_CAPACITY');
 // Merge horizontal dark runs into a vector path. No gradients, logo overlays,
 // rounded finder patterns, remote assets or rasterization.
 let path='';
 for(let y=0;y<m.size;y++)for(let x=0;x<m.size;){
  if(!m.get(y,x)){x++;continue;}
  const start=x;while(x<m.size&&m.get(y,x))x++;
  const width=x-start;
  path+='M'+(start+INVOICE_QR_QUIET_ZONE)+' '+(y+INVOICE_QR_QUIET_ZONE)+'h'+width+'v1h-'+width+'z';
 }
 return {text,path,modules:m.size,index,count};
}
export function buildInvoiceQrParts(invoice:Invoice,settings:Partial<BusinessSettings>,customerName:string,isDraft=false,treasuries:readonly {accountCode?:string;name?:string}[]=[]):InvoiceQrPart[]{
 const text=invoiceQrText(invoice,settings,customerName,isDraft,treasuries);
 if(fits(text))return [makePart(text,1,1)];
 const prefix=(i:number,n:number)=>'فاتورة '+displayDocumentNumber(invoice.invoiceNumber)+' | '+i+'/'+n+'\n';
 // Split at line boundaries when possible, otherwise at Unicode code points.
 // Reserve generous numbering capacity without dropping any text.
 const header=prefix(999999,999999);
 const units=Array.from(text),chunks:string[]=[];
 const budget=CHUNK_BYTES-encoder.encode(header).length;
 if(budget<40)throw Error('INVOICE_QR_CAPACITY');
 let offset=0;
 while(offset<units.length){
  let end=offset,bytes=0,lastLine=-1;
  while(end<units.length){
   const unit=units[end],n=encoder.encode(unit).length;
   if(bytes+n>budget)break;
   bytes+=n;end++;
   if(unit==='\n'&&bytes>=budget*.55)lastLine=end;
  }
  if(end===offset)throw Error('INVOICE_QR_CAPACITY');
  if(end<units.length&&lastLine>offset)end=lastLine;
  chunks.push(units.slice(offset,end).join(''));offset=end;
 }
 return chunks.map((chunk,i)=>makePart(prefix(i+1,chunks.length)+chunk,i+1,chunks.length));
}

/** Compact one-symbol QR for the exact public PDF on Google Drive.
 * Only a file-scoped Google download URL is accepted; no Drive folder links. */
export function buildInvoiceQrDownloadParts(downloadUrl:string):InvoiceQrPart[]{
 const url=new URL(downloadUrl);
 if(url.protocol!=='https:'||url.hostname!=='drive.google.com'||
    url.pathname!=='/uc'||url.searchParams.get('export')!=='download'||
    !/^[A-Za-z0-9_-]{12,180}$/.test(url.searchParams.get('id')||'')||
    url.username||url.password||url.hash)
   throw Error('INVOICE_QR_DOWNLOAD_LINK_INVALID');
 return [makePart(url.toString(),1,1)];
}
