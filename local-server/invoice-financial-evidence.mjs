const value=row=>row?.value||row||{};
const amountMinor=(raw)=>{
 const n=Number(raw??0);
 if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>0.00001)return null;
 return Math.round(n*100);
};
const money=minor=>minor===null?null:Number((minor/100).toFixed(2));

/**
 * Targeted, non-mutating invoice proof from the ORIGINAL journal and stock
 * records returned in one PostgreSQL repeatable-read snapshot.
 *
 * The ledger can have the historical 7000-unit COGS while physically issuing
 * only 15 units. Never assume preserved COGS or invent 6985 units of stock.
 * Cash and party caches need independent checks before executing a correction.
 */
export function summarizePostedInvoiceFinancialEvidence({
 invoice,journals=[],movements=[],partyRecord=null
}){
 const invoiceId=String(invoice?.id||'');
 const journalCounts={sales:0,cogs:0,corrections:0,other:0};
 const sums=Object.create(null);
 let valid=true;
 const links=[];
 for(const raw of journals){
  const j=value(raw);
  if(j.referenceId!==invoiceId)continue;
  if(j.referenceType==='pos_invoice')journalCounts.sales++;
  else if(j.referenceType==='cogs')journalCounts.cogs++;
  else if(j.referenceType==='invoice_correction')journalCounts.corrections++;
  else journalCounts.other++;
  links.push(String(raw.record_id||j.id||''));
  if(!Array.isArray(j.lines)){valid=false;continue;}
  for(const line of j.lines){
   const account=String(line?.accountCode||'');
   const debit=amountMinor(line?.debit??0),credit=amountMinor(line?.credit??0);
   if(!account||debit===null||credit===null||debit<0||credit<0){
    valid=false;continue;
   }
   sums[account]=(sums[account]||0)+debit-credit;
  }
 }
 const owned=movements.filter(raw=>{
  const m=value(raw);
  return (m.sourceInvoiceId||m.referenceId)===invoiceId;
 });
 const rawCost={signedMinor:0,qtyByItem:Object.create(null),invalid:false};
 for(const raw of owned){
  const m=value(raw),qty=Number(m.quantity);
  const cost=amountMinor(m.totalValue);
  const type=String(m.type||'');
  const sign=type==='in_adjustment'?-1:(
    ['out_sale','out_adjustment'].includes(type)?1:0);
  if(sign===0||!m.itemId||!Number.isFinite(qty)||qty<=0||
     cost===null||cost<0){rawCost.invalid=true;continue;}
  rawCost.qtyByItem[m.itemId]=(rawCost.qtyByItem[m.itemId]||0)+sign*qty;
  rawCost.signedMinor+=sign*cost;
 }
 const linkedCost=valid?money(sums['5101']??0):null;
 const verifiedPhysicalCost=rawCost.invalid?null:money(rawCost.signedMinor);
 const difference=linkedCost===null||verifiedPhysicalCost===null?null:
  money((sums['5101']||0)-rawCost.signedMinor);
 const party=partyRecord?.value||partyRecord||null;
 const invoiceAmount=amountMinor(invoice?.baseTotalAmount??invoice?.totalAmount);
 const invoiceOutstanding=amountMinor(invoice?.baseRemainingAmount??
  invoice?.remainingAmount??0);
 return {
  invoiceId,
  sourceInvoiceTotal:money(invoiceAmount),
  sourceInvoiceOutstanding:money(invoiceOutstanding),
  linkedAccountEvidence:{
   receivable1201NetDebit:valid?money(sums['1201']||0):null,
   sales4101NetCredit:valid?money(-(sums['4101']||0)):null,
   tax2103NetCredit:valid?money(-(sums['2103']||0)):null,
   delivery2104NetCredit:valid?money(-(sums['2104']||0)):null,
   cost5101NetDebit:linkedCost,
   inventory1301NetCredit:valid?money(-(sums['1301']||0)):null
  },
  exactOwnedStock:{
   movementCount:owned.length,
   totalCostOfPhysicalIssues:verifiedPhysicalCost,
   perItemQuantities:Object.entries(rawCost.qtyByItem).slice(0,50)
     .map(([itemId,quantity])=>({itemId,quantity})),
   invalidMovementCost:rawCost.invalid
  },
  differenceBetweenPostedCOGSAndPhysicalIssues:difference,
  journalCounts,linkedJournalIds:links.slice(0,40),
  party:{
   id:String(partyRecord?.record_id||party?.id||''),
   version:partyRecord?.version??null,
   cachedBalance:party?money(amountMinor(party.balance)):null,
   evidenceForOtherPartyDocuments:'not_assessed'
  },
  invalidJournalLine:!valid,
  correctionAuthorized:false,
  readOnly:true,
  warning:'These are linked general-ledger and exact-owner stock facts, NOT a validated current customer balance, refund, or approval to correct entries. The correcting command needs a fresh locked PostgreSQL transaction.'
 };
}
