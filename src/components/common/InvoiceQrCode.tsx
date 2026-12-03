import React from 'react';
import type {InvoiceQrPart} from '../../utils/invoiceQr';
export function InvoiceQrCode({part,size}:{part:InvoiceQrPart;size?:string;key?:number}){
 const n=part.modules+8;
 return <div className="invoice-data-qr" data-invoice-qr-part={part.index} data-invoice-qr-count={part.count} dir="ltr" style={{width:size||Math.max(26,(part.modules+8)*.36)+'mm',flexShrink:0}}>
  <svg role="img" aria-label={'QR '+part.index+'/'+part.count} viewBox={'0 0 '+n+' '+n} width="100%" height="100%" style={{display:'block',aspectRatio:'1 / 1',background:'#ffffff'}} xmlns="http://www.w3.org/2000/svg">
   <rect x="0" y="0" width={n} height={n} fill="#ffffff"/>
   <path d={part.path} fill="#000000"/>
  </svg>
  <div className="invoice-data-qr-caption" dir="rtl">{part.count>1?'الجزء '+part.index+' / '+part.count:'بيانات الفاتورة'}</div>
 </div>;
}
export function InvoiceQrAppendix({parts,number,paper='a4'}:{parts:InvoiceQrPart[];number:string;paper?:'a4'|'a5'|'thermal'}){
 if(parts.length<=1)return null;
 const perPage=paper==='a5'?6:paper==='thermal'?parts.length:12;
 const pages=Array.from({length:Math.ceil(parts.length/perPage)},(_,i)=>parts.slice(i*perPage,(i+1)*perPage));
 return <div className={'invoice-qr-appendix invoice-qr-appendix-'+paper} data-invoice-qr-appendix="true" dir="rtl">
  {pages.map((page,i)=><section key={i} className="invoice-qr-sheet">
   <div className="invoice-qr-sheet-heading"><strong>ملحق بيانات الفاتورة</strong><bdi dir="ltr">{number}</bdi><span>امسح الرموز بالترتيب — {parts.length} جزء</span></div>
   <div className="invoice-qr-sheet-grid">{page.map(part=><InvoiceQrCode key={part.index} part={part} size="38mm"/>)}</div>
  </section>)}
 </div>;
}
export function InvoiceQrReference(){return <span className="invoice-qr-reference">بيانات QR في الملحق المرفق</span>;}

/** Small, centered paper QR; size grows only to preserve a printable module pitch.
 * A5's template is scaled to 70% of its authored dimensions. */
export function InvoiceQrPaperCenter({parts,scale=1}:{parts:InvoiceQrPart[];scale?:number}){
 if(!parts.length)return null;
 const part=parts[0];
 const mm=Math.max(24,(part.modules+8)*.32)/scale;
 return <div className="invoice-paper-qr-center">
  {parts.length===1?<InvoiceQrCode part={part} size={mm.toFixed(2)+'mm'}/>:<InvoiceQrReference/>}
 </div>;
}
