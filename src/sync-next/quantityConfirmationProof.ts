import type {SyncCommand} from './types';

export type QuantityConfirmationLine={
  itemId:string;name:string;before:number;confirmed:number;
  unitPrice:number;confirmedTotal:number;
};
export type QuantityConfirmationPreview={
  invoiceId:string;invoiceNumber:string;expectedVersion:number;
  oldTotal:number;confirmedTotal:number;lines:QuantityConfirmationLine[];
};
export type ConfirmedQuantityServerProof={
  status:'applied'|'already-corrected';
  invoiceId:string;invoiceNumber:string;
  invoiceVersion:number;sourceInvoiceVersion:number;
  confirmedItems:Array<{itemId:string;quantity:number;unitPrice:number;total:number}>;
  totalAmount:number;
  record:{entity:'invoices';id:string;version:number;value:Record<string,any>};
};
const minor=(n:unknown)=>{
  const x=Number(n);
  if(!Number.isFinite(x)||Math.abs(x*100-Math.round(x*100))>0.00001)
    return null;
  return Math.round(x*100);
};
/** Never display an ambiguous proposed edit as a simple quantity correction.
 * It must be precisely one rejected, locally durable posted-invoice revision. */
export function previewConfirmedQuantities(cmd:SyncCommand):QuantityConfirmationPreview|null {
  if(!cmd.invoiceRevision||cmd.status!=='rejected'||
     cmd.changes.length!==1||cmd.changes[0].entity!=='invoices'||
     cmd.changes[0].expectedVersion<1)return null;
  const change=cmd.changes[0],proposed=change.value as any;
  const baseline=cmd.baseRecords?.find(r=>
    r?.entity==='invoices'&&r.id===change.id&&
    r.version===change.expectedVersion)?.value as any;
  if(!baseline||!proposed||!Array.isArray(proposed.items)||
     !Array.isArray(baseline.items)||!proposed.isOfficial||!baseline.isOfficial||
     baseline.id!==proposed.id||baseline.invoiceNumber!==proposed.invoiceNumber||
     baseline.customerId!==proposed.customerId||
     baseline.date!==proposed.date||baseline.warehouse!==proposed.warehouse||
     baseline.paymentMethod!==proposed.paymentMethod ||
     Number(baseline.paidAmount||0)!==0||Number(proposed.paidAmount||0)!==0||
     baseline.items.length!==proposed.items.length)return null;
  if(!['ILS','₪',undefined].includes(proposed.currency)||!['ILS','₪',undefined].includes(baseline.currency))return null;
  if(minor(proposed.discountTotal||0)!==0||minor(proposed.taxAmount||0)!==0||
     minor(proposed.additionalCharges||0)!==0||
     minor(baseline.discountTotal||0)!==0||minor(baseline.taxAmount||0)!==0)return null;
  const originalById=new Map<string,any>();
  for(const line of baseline.items) {
    if(!line.itemId||originalById.has(line.itemId))return null;
    originalById.set(line.itemId,line);
  }
  const seen=new Set<string>();
  const lines:QuantityConfirmationLine[]=[];
  let sum=0,changed=0;
  for(const line of proposed.items) {
    const source=originalById.get(line.itemId);
    const before=Number(source?.quantity),confirmed=Number(line.quantity);
    const unitPrice=minor(source?.unitPrice),proposedPrice=minor(line.unitPrice);
    if(!source||seen.has(line.itemId)||!Number.isSafeInteger(before)||before<1||
       !Number.isSafeInteger(confirmed)||confirmed<1||
       unitPrice===null||unitPrice<0||proposedPrice!==unitPrice||
       minor(line.total)!==unitPrice*confirmed||
       minor(source.total)!==unitPrice*before)return null;
    if((source.itemName||'')!==(line.itemName||'')||
       (source.notes||'')!==(line.notes||'')||
       (source.description||'')!==(line.description||''))return null;
    if(before!==confirmed)changed++;
    sum+=unitPrice*confirmed;
    seen.add(line.itemId);
    lines.push({itemId:line.itemId,name:String(line.itemName||source.itemName||line.itemId),
      before,confirmed,unitPrice:unitPrice/100,confirmedTotal:unitPrice*confirmed/100});
  }
  if(!changed||!Number.isSafeInteger(sum)||
     minor(proposed.totalAmount)!==sum||minor(proposed.remainingAmount)!==sum||
     minor(proposed.subtotal)!==sum)return null;
  return {invoiceId:change.id,invoiceNumber:String(proposed.invoiceNumber),
    expectedVersion:change.expectedVersion,
    oldTotal:Number(baseline.totalAmount),confirmedTotal:sum/100,lines};
}
export function isVerifiedQuantityConfirmationReceipt(
  proof:unknown, preview:QuantityConfirmationPreview
):proof is ConfirmedQuantityServerProof {
  const p=proof as ConfirmedQuantityServerProof|null;
  if(!p||!['applied','already-corrected'].includes(p.status)||
     p.invoiceId!==preview.invoiceId||p.invoiceNumber!==preview.invoiceNumber||
     p.sourceInvoiceVersion!==preview.expectedVersion||
     !Number.isSafeInteger(p.invoiceVersion)||
     p.invoiceVersion<=preview.expectedVersion||
     minor(p.totalAmount)!==minor(preview.confirmedTotal)||
     p.record?.entity!=='invoices'||p.record.id!==preview.invoiceId||
     p.record.version!==p.invoiceVersion||
     p.record.value?.id!==preview.invoiceId||
     p.record.value?.invoiceNumber!==preview.invoiceNumber||
     minor(p.record.value?.totalAmount)!==minor(preview.confirmedTotal)||
     !Array.isArray(p.confirmedItems)||!Array.isArray(p.record.value?.items)||
     p.confirmedItems.length!==preview.lines.length||
     p.record.value.items.length!==preview.lines.length)return false;
  const wanted=new Map(preview.lines.map(l=>[l.itemId,l]));
  const seen=new Set<string>();
  for(const line of p.confirmedItems){
    const target=wanted.get(line.itemId);
    if(!target||seen.has(line.itemId)||Number(line.quantity)!==target.confirmed||
       minor(line.unitPrice)!==minor(target.unitPrice)||
       minor(line.total)!==minor(target.confirmedTotal))return false;
    seen.add(line.itemId);
  }
  for(const line of p.record.value.items){
    const target=wanted.get(line.itemId);
    if(!target||Number(line.quantity)!==target.confirmed||
       minor(line.unitPrice)!==minor(target.unitPrice)||
       minor(line.total)!==minor(target.confirmedTotal))return false;
  }
  return true;
}
