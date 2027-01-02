import {invoiceVoucherOrigin} from './invoice-payment-evidence.compiled.mjs';
import {validateJournal} from './sync-domain.mjs';
import {failure,minor,money,voucherMoney,linkedId,isLinkedReceipt,isLinkedPayment,validRate,convert} from './voucher-amendment-money.mjs';
const bad=()=>failure('LINKED_SETTLEMENT_BASELINE_REVIEW');
const own=(row,id)=>row?.value&&row.record_id===id&&row.value.id===id&&Number.isSafeInteger(Number(row.version))&&Number(row.version)>0;
const signed=(j,code)=>(j.lines||[]).filter(l=>l.accountCode===code).reduce((n,l)=>n+minor(l.debit)-minor(l.credit),0);
export function linkedSettlementJournals(vouchers,journals,code,direction,partyId){
 const all=[];
 for(const v of vouchers){
  const js=journals.filter(j=>j.referenceId===v.id);
  if(js.filter(j=>j.referenceType===v.type).length!==1||new Set(js.map(j=>j.id)).size!==js.length||
     js.some(j=>!([v.type,'voucher_amendment','voucher_treasury_correction','voucher_reversal'].includes(j.referenceType))||
      (j.lines||[]).some(l=>l.accountCode===code&&l.counterpartyId!==partyId)))bad();
  for(const j of js)validateJournal(j);
  const settled=-direction*js.reduce((n,j)=>n+signed(j,code),0);
  const m=voucherMoney(v),reversed=v.status==='reversed';
  if(reversed?(!v.reversalCommandId||settled!==0||js.filter(j=>j.referenceType==='voucher_reversal').length!==1):
     (settled!==m.relief+m.discountBase||js.some(j=>j.referenceType==='voucher_reversal')))bad();
  all.push(...js);
 }
 return all;
}
/** Prove the document's historical carrying balance from the source journal,
 * all linked settlement vouchers and all their compensation/reversal rows.
 * Initial invoice tender evidence is NOT another settlement. Changing the
 * allocation is one companion write in the same trusted voucher command. */
export function planLinkedAmendment(old,proposed,ctx,{cancel=false}={}){
 const id=linkedId(old),receipt=isLinkedReceipt(old),entity=receipt?'invoices':'purchases';
 if(!id||!ctx||ctx.hasReturns||!own(ctx.documentRow,id)||!Array.isArray(ctx.voucherRows)||!Array.isArray(ctx.journalRows))bad();
 const row=ctx.documentRow,d=row.value,currency=d.currency||'ILS',rate=validRate(currency,d.exchangeRate??1);
 if(d._deleted||d.isDeleted||d.deletedAt||d.isOfficial!==true||d.workflowStatus==='quotation'||
    receipt&&d.isAccountingPosted!==true||
    (receipt?(d.counterpartyType??'customer')!=='customer':(d.counterpartyType??'supplier')!=='supplier')||
    (receipt?(d.counterpartyId||d.customerId):(d.counterpartyId||d.supplierId))!==old.partyId||
    d.subCustomerId||old.subCustomerId||proposed.partyId!==old.partyId||(proposed.partyType??'customer')!==(old.partyType??'customer')||
    old.currency&&old.currency!==currency||proposed.currency!==currency||proposed.date<d.date||proposed.discountAmount>0)bad();
 const related=ctx.voucherRows.filter(r=>r.value&&(receipt?r.value.referenceInvoiceId===id:r.value.relatedDocType==='purchase_settlement'&&r.value.relatedDocId===id));
 if(new Set(related.map(r=>r.record_id)).size!==related.length||!related.some(r=>r.record_id===old.id&&r.value.id===old.id&&r.value.status!=='reversed'))bad();
 // Unknown related settlement schemes cannot be guessed from a number.
 if(ctx.voucherRows.some(r=>r.value&&!related.includes(r)&&
    (r.value.relatedDocId!==id||!(receipt?['sale','revision']:['purchase','revision']).includes(invoiceVoucherOrigin(r.value)))))bad();
 const code=receipt?'1201':'2101',direction=receipt?1:-1;
 const journals=ctx.journalRows.map(r=>r.value).filter(Boolean);
 const source=journals.filter(j=>j.referenceId===id&&(receipt?['pos_invoice','invoice_correction'].includes(j.referenceType):['purchase','purchase_correction'].includes(j.referenceType)));
 if(source.filter(j=>j.referenceType===(receipt?'pos_invoice':'purchase')).length!==1)bad();
 const ownerLine=l=>l.accountCode===code&&l.counterpartyId&&l.counterpartyId!==old.partyId;
 if(source.some(j=>(j.lines||[]).some(ownerLine)))bad();
 for(const j of source)validateJournal(j);
 let activeNative=0,activeRelief=0,cash=0,bank=0;
 for(const r of related){
  const v=r.value;
  if(!own(r,r.record_id)||linkedId(v)!==id||v.partyId!==old.partyId||v.subCustomerId||(v.currency||'ILS')!==currency||v.discountAmount>0)bad();
  const m=voucherMoney(v),js=journals.filter(j=>j.referenceId===v.id);
  if(js.filter(j=>j.referenceType===v.type).length!==1||js.some(j=>!([v.type,'voucher_amendment','voucher_treasury_correction','voucher_reversal'].includes(j.referenceType))||(j.lines||[]).some(ownerLine)))bad();
  for(const j of js)validateJournal(j);
  const settled=-direction*js.reduce((n,j)=>n+signed(j,code),0);
  if(v.status==='reversed'){
   if(!v.reversalCommandId||settled!==0||js.filter(j=>j.referenceType==='voucher_reversal').length!==1)bad();
   continue;
  }
  if(settled!==m.relief||js.some(j=>j.referenceType==='voucher_reversal'))bad();
  activeNative+=m.native;activeRelief+=m.relief;
  if(v.id!==old.id){if(v.paymentMethod==='cash')cash+=m.relief;else bank+=m.relief;}
 }
 const total=minor(d.totalAmount),paid=minor(d.paidAmount??0),baseTotal=minor(d.baseTotalAmount??(currency==='ILS'?d.totalAmount:undefined)),basePaid=minor(d.basePaidAmount??(currency==='ILS'?(d.paidAmount??0):undefined));
 const remaining=total-paid,baseRemaining=baseTotal-basePaid,tracked=minor((receipt?d.receiptVoucherTotalBase:d.paymentVoucherTotalBase)??0);
 if(total<=0||baseTotal<=0||paid<0||basePaid<0||remaining<0||baseRemaining<0||
    receipt&&(minor(d.remainingAmount)!==remaining||minor(d.baseRemainingAmount??(currency==='ILS'?d.remainingAmount:undefined))!==baseRemaining)||
    tracked!==activeRelief||paid<activeNative||basePaid<activeRelief||
    Math.abs(convert(paid-activeNative,rate)-(basePaid-activeRelief))>1||
    direction*source.reduce((n,j)=>n+signed(j,code),0)-activeRelief!==baseRemaining)bad();
 const oldMoney=voucherMoney(old),beforeNative=remaining+oldMoney.native,beforeBase=baseRemaining+oldMoney.relief;
 const amount=cancel?0:minor(proposed.amount);
 if(amount<0||amount>beforeNative||beforeBase<=0)bad();
 const relief=amount===0?0:amount===oldMoney.native?oldMoney.relief:amount===beforeNative?beforeBase:
  Number((2n*BigInt(amount)*BigInt(beforeBase)+BigInt(beforeNative))/(2n*BigInt(beforeNative)));
 if(amount>0&&(relief<=0||relief>beforeBase||amount<beforeNative&&relief===beforeBase))bad();
 const nextPaid=paid-oldMoney.native+amount,nextBase=basePaid-oldMoney.relief+relief,nextTracked=tracked-oldMoney.relief+relief;
 if(nextPaid<0||nextPaid>total||nextBase<0||nextBase>baseTotal||(nextPaid===total)!==(nextBase===baseTotal))bad();
 const value={...d,paidAmount:money(nextPaid),basePaidAmount:money(nextBase),status:nextPaid===0?'unpaid':nextPaid===total?'paid':'partial',
  [receipt?'receiptVoucherTotalBase':'paymentVoucherTotalBase']:money(nextTracked)};
 if(receipt){
  value.remainingAmount=money(total-nextPaid);value.baseRemainingAmount=money(baseTotal-nextBase);
  const directBase=basePaid-activeRelief;
  let c=minor(d.cashBaseAmount??money(convert(minor(d.cashPaidAmount??0),d.cashExchangeRate??rate)));
  let b=minor(d.bankBaseAmount??money(convert(minor(d.bankPaidAmount??0),d.bankExchangeRate??rate)));
  if(c+b!==directBase)bad();
  cash+=c+(proposed.paymentMethod==='cash'?relief:0);bank+=b+(proposed.paymentMethod==='cash'?0:relief);
  if(cash+bank!==nextBase)bad();
  value.paymentStatus=nextPaid===0?(d.paymentMethod==='credit'?'credit':'unpaid'):
   cash>0&&bank>0?'paid_cash_bank':cash>0?(nextPaid===total?'paid_cash':'partially_paid_cash'):(nextPaid===total?'paid_bank':'partially_paid_bank');
 }
 return {relief,change:{entity,id,expectedVersion:Number(row.version),value}};
}

export async function loadLinkedAmendmentContext(client,workspace,v,access){
  const sourceId=linkedId(v);
  if(sourceId){
   const entity=isLinkedReceipt(v)?'invoices':'purchases';
   const documents=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND value IS NOT NULL FOR UPDATE",[workspace,entity,sourceId])).rows;
   if(documents.length!==1||!access.canRead(entity,documents[0].value,sourceId))failure('PERMISSION_DENIED',403);
   const related=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value IS NOT NULL AND (value->>'referenceInvoiceId'=$2 OR value->>'relatedDocId'=$2) FOR UPDATE",[workspace,sourceId])).rows;
   const js=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) AND value IS NOT NULL FOR UPDATE",[workspace,[sourceId,...related.map(r=>r.record_id)]])).rows;
   const returns=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND (entity='salesReturns' OR entity='purchaseReturns') AND (value->>'invoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'originalInvoiceId'=$2 OR value->>'purchaseInvoiceId'=$2 OR value->>'sourcePurchaseId'=$2 OR value->>'originalPurchaseId'=$2) LIMIT 1",[workspace,sourceId])).rows;
   if(related.some(r=>!access.canRead('vouchers',r.value,r.record_id))||js.some(r=>!access.canRead('journalEntries',r.value,r.record_id)))failure('PERMISSION_DENIED',403);
   return {documentRow:documents[0],voucherRows:related,journalRows:js,hasReturns:returns.length>0};
  }
 return null;
}
