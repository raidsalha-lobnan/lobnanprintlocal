/**
 * Specific historical customer-card cache correction candidate.
 * No invoice, account 1201, journal, voucher, treasury or stock updates.
 * A correction is only possible after full same-snapshot evidence checks,
 * a local privileged operator confirmation and a versioned sync command.
 */
import {SyncService} from './sync-service.mjs';
import {InputError} from './sync-domain.mjs';

export const CASE = Object.freeze({
 invoiceNumber:'INV-00001178',
 invoiceCents:54000,invoiceCount:38,
 invoiceNetCents:1113400,
 openingCents:-34200,clearanceCents:-553400,
 storedCents:471800,expectedCents:525800
});
export const COMMAND_ID='verified-card-cache-reconcile-inv-00001178-v1';
const minor=raw=>{
 if(raw===null||raw===undefined||raw==='')return null;
 const n=Number(raw),c=Math.round(n*100);
 return Number.isFinite(n)&&Number.isSafeInteger(c)&&
   Math.abs(n*100-c)<0.00001?c:null;
};
const fail=code=>{throw new InputError('CARD_RECONCILE_'+code,409)};
const val=r=>r?.value??{};
const active=r=>r?.value!==null&&r?.value!==undefined&&r.value?._deleted!==true&&!r.value?.deletedAt;
const lines=j=>Array.isArray(j?.lines)?j.lines:[];
const eventChanges=e=>{
 const c=typeof e.changes==='string'?JSON.parse(e.changes):e.changes;
 if(!Array.isArray(c))fail('MALFORMED_HISTORY');
 return c;
};
const journalNet=(j,code,partyId=null)=>{
 let result=0;
 for(const line of lines(j)){
  if(String(line.accountCode)!==code)continue;
  if(partyId!==null&&line.counterpartyId!==partyId)continue;
  const d=minor(line.debit??0),c=minor(line.credit??0);
  if(d===null||c===null||d<0||c<0)fail('INVALID_JOURNAL_LINE');
  result+=d-c;
 }
 return result;
};
const balanced=j=>{
 if(lines(j).length===0)return false;
 let net=0;
 for(const l of lines(j)){
  const d=minor(l.debit??0),c=minor(l.credit??0);
  if(d===null||c===null||d<0||c<0)return false;
  net+=d-c;
 }
 return net===0;
};
const signedOpening=p=>{
 const n=minor(p.openingBalance??p.initialBalance??0);
 if(n===null)return null;
 return n<0?n:p.openingBalanceType==='credit'?-n:n;
};

export function verifyOneCaseCustomerCardCacheEvidence({
 invoiceRow,partyRow,ownedInvoices=[],invoiceJournals=[],
 otherDocuments=[],extraJournals=[],allVouchers=[],
 events=[],arAccounts=[],allParties=[]
}){
 const pid=partyRow?.record_id,iid=invoiceRow?.record_id;
 if(!active(invoiceRow)||!active(partyRow)||!pid||!iid||
    val(invoiceRow).invoiceNumber!==CASE.invoiceNumber||
    val(invoiceRow).customerId!==pid||val(partyRow).type!=='customer'||
    val(partyRow).isSubCustomer||val(partyRow).code==='CUST-0001')
  fail('INVOICE_PARTY_IDENTITY');
 const p=partyRow.value;
 const amount=minor(val(invoiceRow).baseTotalAmount??val(invoiceRow).totalAmount);
 const stored=minor(p.balance);
 if(amount!==CASE.invoiceCents||signedOpening(p)!==CASE.openingCents||
    stored!==CASE.storedCents||!Number.isSafeInteger(Number(partyRow.version))||
    Number(partyRow.version)<1)
  fail('ORIGINAL_BALANCE_OR_INVOICE_CHANGED');
 if(Array.isArray(p.balanceReconciliations)&&p.balanceReconciliations.some(x=>x?.id===COMMAND_ID))
  fail('ALREADY_RECONCILED');
 const owned=ownedInvoices.filter(active),ids=new Set(owned.map(x=>x.record_id));
 if(owned.length!==CASE.invoiceCount||ids.size!==CASE.invoiceCount||!ids.has(iid))
  fail('INVOICE_COUNT_OR_DUPLICATION');
 const journals=invoiceJournals.filter(active);
 let invoiced=0;
 for(const row of owned){
  const inv=row.value;
  const total=minor(inv.baseTotalAmount??inv.totalAmount);
  if(inv.customerId!==pid||inv.isAccountingPosted!==true||
     inv.counterpartyType&&inv.counterpartyType!=='customer'||
     !!inv.subCustomerId||!['ILS','₪',undefined,null].includes(inv.currency)||
     Number(inv.exchangeRate??1)!==1||total===null||total<0||
     ['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount',
      'receiptVoucherTotalBase'].some(k=>Number(inv[k]||0)!==0))
   fail('UNVERIFIED_INVOICE_OR_PAYMENT');
  const linked=journals.filter(j=>j.value.referenceId===row.record_id);
  if(linked.filter(j=>j.value.referenceType==='pos_invoice').length!==1||
     linked.some(j=>!['pos_invoice','cogs','invoice_correction'].includes(j.value.referenceType)||
       !balanced(j.value)||
       j.value.referenceType==='invoice_correction'&&
       (j.value.approvedRevision!==true||j.value.internalCorrection!==true)))
   fail('INVOICE_JOURNAL_PROOF');
  const net=linked.reduce((n,j)=>n+journalNet(j.value,'1201'),0);
  if(net!==total)fail('POSTED_AR_MISMATCH');
  invoiced+=total;
 }
 if(journals.some(j=>!ids.has(j.value.referenceId))||invoiced!==CASE.invoiceNetCents)
  fail('INVOICE_SUM_CHANGED');
 if(allVouchers.some(active))fail('VOUCHER_REQUIRES_REVIEW');
 const docs=otherDocuments.filter(active);
 if(docs.length!==1||docs[0].entity!=='debtClearings'||
    !['partyId','customerId','counterpartyId'].some(k=>docs[0].value[k]===pid)||
    minor(docs[0].value.amount)!==-CASE.clearanceCents)
  fail('DEBT_CLEARANCE_PROOF');
 const extra=extraJournals.filter(active);
 if(extra.length!==2||new Set(extra.map(x=>x.record_id)).size!==2)
  fail('EXTRA_JOURNAL_CARDINALITY');
 const opening=extra.filter(j=>j.value.referenceType==='party_opening');
 const clearing=extra.filter(j=>j.value.referenceId===docs[0].record_id);
 if(opening.length!==1||clearing.length!==1||opening[0].record_id===clearing[0].record_id||
    !balanced(opening[0].value)||!balanced(clearing[0].value)||
    !['clearance','debt_clearing'].includes(clearing[0].value.referenceType))
  fail('OPENING_OR_CLEARANCE_JOURNAL');
 const sources=opening[0].value.openingSources||[];
 const ownedOpening=sources.filter(x=>x.partyId===pid&&x.type==='customer');
 if(opening[0].value.partyOpeningVersion!==1||ownedOpening.length!==1||
    ownedOpening[0].signedMinor!==CASE.openingCents||
    journalNet(opening[0].value,'1201',pid)!==CASE.openingCents||
    journalNet(clearing[0].value,'1201',pid)!==CASE.clearanceCents)
  fail('PARTY_ALLOCATION_MISMATCH');
 const ordered=events.slice().sort((a,b)=>Number(a.sequence)-Number(b.sequence));
 const invoiceEvents=ordered.filter(e=>eventChanges(e).some(c=>c.entity==='invoices'&&c.id===iid));
 const historical=invoiceEvents.find(e=>eventChanges(e).some(c=>
   c.entity==='invoices'&&c.id===iid&&Number(c.version)===1));
 if(invoiceEvents.length!==2||!historical||invoiceEvents.some(e=>
   eventChanges(e).some(c=>c.entity==='parties'&&c.id===pid)))
  fail('INVOICE_CARD_EVENT_HISTORY_CHANGED');
 const partyEvents=ordered.filter(e=>eventChanges(e).some(c=>c.entity==='parties'&&c.id===pid));
 if(!partyEvents.length||minor(eventChanges(partyEvents.at(-1)).find(c=>
   c.entity==='parties'&&c.id===pid)?.value?.balance)!==stored)
  fail('PARTY_EVENT_CHAIN_MISMATCH');
 const clearanceEvents=ordered.filter(e=>eventChanges(e).some(c=>
   c.entity==='journalEntries'&&c.id===clearing[0].record_id));
 if(clearanceEvents.length!==1||!eventChanges(clearanceEvents[0]).some(c=>
   c.entity==='parties'&&c.id===pid))
  fail('CLEARANCE_CARD_ATOMICITY');
 const latestEarlier=partyEvents.filter(e=>Number(e.sequence)<Number(clearanceEvents[0].sequence)).at(-1);
 const currentClearing=eventChanges(clearanceEvents[0]).find(c=>c.entity==='parties'&&c.id===pid);
 if(!latestEarlier)fail('CLEARANCE_PRIOR_BALANCE_NOT_PROVEN');
 const before=minor(eventChanges(latestEarlier).find(c=>c.entity==='parties'&&c.id===pid)?.value?.balance);
 const after=minor(currentClearing?.value?.balance);
 if(before===null||after===null||after-before!==CASE.clearanceCents)
  fail('CLEARANCE_PARTY_DELTA');
 const accounts=arAccounts.filter(active).filter(a=>a.value.code==='1201');
 if(accounts.length!==1||accounts[0].value.type!=='asset')fail('CONTROL_ACCOUNT_MISSING');
 const control=minor(accounts[0].value.balance);
 const customers=allParties.filter(active).filter(x=>x.value.type==='customer');
 const cards=customers.map(x=>minor(x.value.balance));
 if(control===null||cards.includes(null)||customers.some(x=>x.value.isSubCustomer&&
   (x.value.parentPartyId===pid||x.value.parentCustomerId===pid))||
   cards.reduce((a,b)=>a+b,0)+CASE.invoiceCents!==control)
  fail('CONTROL_ACCOUNT_DIFFERENCE_CHANGED');
 const expected=CASE.openingCents+invoiced+CASE.clearanceCents;
 if(expected!==CASE.expectedCents||expected-stored!==CASE.invoiceCents)
  fail('PROJECTION_NOT_EXACT');
 return {
  invoiceNumber:CASE.invoiceNumber,
  sourceInvoiceId:iid,partyId:pid,partyVersion:Number(partyRow.version),
  beforeCents:stored,afterCents:expected,adjustmentCents:CASE.invoiceCents,
  invoiceCount:owned.length,extraDocumentCount:docs.length,
  invoiceEventsMissingCard:invoiceEvents.length,
  approved:true
 };
}
