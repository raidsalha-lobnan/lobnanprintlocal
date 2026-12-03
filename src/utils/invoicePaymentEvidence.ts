/** Invoice-origin payment evidence is not an independently issued voucher.
 * A later settlement may reference an invoice but remains independent.
 * Do not use free-text descriptions or a reference alone as classification.
 */
export function invoiceVoucherOrigin(v: {id?:string;type?:string;voucherNumber?:string;relatedDocType?:string;relatedDocId?:string;referenceInvoiceId?:string}|null|undefined):'sale'|'purchase'|'revision'|undefined {
 if(!v)return undefined;
 const relation=v.relatedDocType||'',id=v.id||'',number=v.voucherNumber||'';
 if(relation==='purchase_settlement'||relation==='invoice_settlement'||relation==='sale_settlement')return undefined;
 if(relation==='invoice_revision'&&v.relatedDocId)return 'revision';
 if(v.type==='receipt'){
  if(v.relatedDocId&&['sale','pos_sale','invoice'].includes(relation))return 'sale';
  if(!relation&&(id.startsWith('vch-inv-')||number.startsWith('RCT-INV-')))return 'sale';
 }
 if(v.type==='payment'){
  if(v.relatedDocId&&relation==='purchase')return 'purchase';
  if(!relation&&id.startsWith('vch-pur-')&&number.startsWith('PAY-PUR-'))return 'purchase';
 }
 return undefined;
}
export const isInvoicePaymentEvidence=(v:Parameters<typeof invoiceVoucherOrigin>[0])=>invoiceVoucherOrigin(v)!==undefined;
