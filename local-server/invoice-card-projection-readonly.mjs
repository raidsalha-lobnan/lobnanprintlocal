/**
 * Conservative read-only comparison between a customer's cached card and
 * the signed opening plus all uniquely posted customer-only invoices.
 * This is an investigative hint, not evidence that a cache can be changed.
 * In particular, unknown manual journals or old UI-only operations may exist.
 * Never expose identifiers or money amounts.
 */
const cent = raw => {
 if(raw===null||raw===undefined||raw==='')return null;
 const n=Number(raw),v=Math.round(n*100);
 return Number.isFinite(n)&&Number.isSafeInteger(v)&&
   Math.abs(n*100-v)<0.00001?v:null;
};
const active = r=>r?.value!=null&&r.value._deleted!==true&&!r.value.deletedAt;
const vals = rows => rows.filter(active);
const monetaryFields=['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount',
 'cashBaseAmount','bankBaseAmount','receiptVoucherTotalBase'];

function signedOpening(p){
 const raw=p.openingBalance??p.initialBalance??0;
 const v=cent(raw);
 if(v===null)return null;
 // Some imported records store a negative signed credit directly; modern
 // records keep positive magnitude and mark the credit side separately.
 if(v<0)return v;
 return p.openingBalanceType==='credit'?-v:v;
}
function journalIsBalanced(j){
 if(!Array.isArray(j.lines)||!j.lines.length)return false;
 let net=0;
 for(const line of j.lines){
   const debit=cent(line.debit??0),credit=cent(line.credit??0);
   if(debit===null||credit===null||debit<0||credit<0)return false;
   net+=debit-credit;
 }
 return net===0;
}
function arOf(j){
 let total=0;
 for(const line of j.lines||[]){
   if(String(line.accountCode)!=='1201')continue;
   total+=cent(line.debit??0)-cent(line.credit??0);
 }
 return total;
}

export function assessInvoiceCardProjection({
 invoiceRow,partyRow,ownedInvoices=[],ownedJournals=[],
 vouchers=[],childParties=[],otherDocuments=[],directJournals=[]
}){
 if(!active(invoiceRow)||!active(partyRow))throw Error('CARD_PROJECTION_CASE_MISSING');
 const party=partyRow.value,target=invoiceRow.value;
 const pid=partyRow.record_id,iid=invoiceRow.record_id;
 if(target.customerId!==pid)throw Error('CARD_PROJECTION_OWNER_MISMATCH');
 const all=vals(ownedInvoices);
 const jRows=vals(ownedJournals);
 const ids=new Set(all.map(r=>r.record_id));
 const duplicates=ids.size!==all.length;
 let posted=0,unposted=0,invalid=0,paid=0,nonILS=0,subCustomer=0;
 let receivableNet=0;
 for(const row of all){
   const inv=row.value,id=row.record_id;
   const linked=jRows.filter(j=>j.value.referenceId===id);
   if(inv.isAccountingPosted!==true){
     unposted++;
     if(linked.some(j=>['pos_invoice','invoice_correction'].includes(j.value.referenceType))||
       monetaryFields.some(k=>Number(inv[k]||0)!==0))invalid++;
     continue;
   }
   posted++;
   if(monetaryFields.some(k=>Number(inv[k]||0)!==0))paid++;
   if(![undefined,null,'ILS','₪'].includes(inv.currency)||Number(inv.exchangeRate??1)!==1)nonILS++;
   if(inv.subCustomerId)subCustomer++;
   const total=cent(inv.baseTotalAmount??inv.totalAmount);
   const sale=linked.filter(j=>j.value.referenceType==='pos_invoice');
   const approved=linked.every(j=>j.value.referenceType!=='invoice_correction'||
     j.value.approvedRevision===true&&j.value.internalCorrection===true);
   const allowed=linked.every(j=>['pos_invoice','cogs','invoice_correction'].includes(j.value.referenceType));
   const balanced=linked.every(j=>journalIsBalanced(j.value));
   const ar=linked.reduce((n,j)=>n+arOf(j.value),0);
   if(inv.customerId!==pid||inv.counterpartyType&&inv.counterpartyType!=='customer'||
     total===null||total<0||sale.length!==1||!approved||!allowed||!balanced||
     ar!==total){invalid++;continue;}
   receivableNet+=ar;
 }
 const stored=cent(party.balance),opening=signedOpening(party);
 const targetAmount=cent(target.baseTotalAmount??target.totalAmount);
 const activeVouchers=vals(vouchers);
 const validOwner=party.type==='customer'&&!party.isSubCustomer&&
   ids.has(iid)&&!duplicates;
 const linkedExtras=directJournals.filter(active).filter(r=>
   !ids.has(r.value.referenceId)&&!activeVouchers.some(v=>v.record_id===r.value.referenceId));
 const blockers={
   invalidInvoiceLedgerCount:invalid,
   invoicesWithRecordedPaymentCount:paid,
   invoicesOutsideILSCount:nonILS,
   invoicesWithSubCustomerCount:subCustomer,
   childPartyCount:vals(childParties).length,
   activeVoucherCount:activeVouchers.length,
   otherPartyDocumentCount:vals(otherDocuments).length,
   additionalPartyJournalCount:linkedExtras.length
 };
 const clean=validOwner&&opening!==null&&stored!==null&&targetAmount!==null&&
   posted>0&&Object.values(blockers).every(n=>n===0);
 const expected=clean?opening+receivableNet:null;
 return {
   scope:'ONE_CUSTOMER_INVOICE_ONLY_PROJECTION',
   readOnly:true,
   storedOpeningIsCredit:opening===null?null:opening<0,
   openingBalanceRepresentation:p.openingBalance===undefined?'legacy_initial':'opening_balance',
   postedCustomerInvoiceCount:posted,
   excludedUnpostedInvoiceCount:unposted,
   ...blockers,
   comparisonPossible:clean,
   projectedCardMatchesStoredCard:clean?expected===stored:null,
   projectedCardMinusStoredEqualsCurrentInvoice:clean?expected-stored===targetAmount:null,
   // Correctness of historical party-only operations is not proved here.
   isProofForAccountingMutation:false,
   readyForAutomaticCorrection:false
 };
}
