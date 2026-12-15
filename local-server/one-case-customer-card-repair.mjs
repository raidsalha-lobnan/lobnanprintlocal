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


/** The preview issues SELECTs only. Apply locks the workspace first and
 * builds the SAME proof from the currently committed PostgreSQL records.
 * A sync command then advances one party version and publishes one sync event.
 */
async function loadOneCase(client,workspace){
 const invoiceRows=(await client.query(
  "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'invoiceNumber'=$2 AND value IS NOT NULL",
  [workspace,CASE.invoiceNumber])).rows;
 if(invoiceRows.length!==1)fail('INVOICE_UNIQUE_REQUIRED');
 const invoiceRow=invoiceRows[0],pid=invoiceRow.value?.customerId;
 if(typeof pid!=='string'||!pid)fail('CUSTOMER_ID_UNAVAILABLE');
 const partyRows=(await client.query(
  "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
  [workspace,pid])).rows;
 if(partyRows.length!==1)fail('PARTY_UNIQUE_REQUIRED');
 const partyRow=partyRows[0];
 const ownedInvoices=(await client.query(
  "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'customerId'=$2 AND value IS NOT NULL",
  [workspace,pid])).rows;
 const invIds=ownedInvoices.map(x=>x.record_id);
 const invoiceJournals=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) AND value IS NOT NULL",
  [workspace,invIds])).rows;
 const allVouchers=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value IS NOT NULL AND (value->>'partyId'=$2 OR value->>'subCustomerId'=$2 OR value->>'referenceInvoiceId'=ANY($3::text[]) OR value->>'relatedDocId'=ANY($3::text[]) OR value->>'invoiceId'=ANY($3::text[]) OR value->>'sourceInvoiceId'=ANY($3::text[]))",
  [workspace,pid,invIds])).rows;
 const voucherIds=allVouchers.map(x=>x.record_id);
 const otherDocuments=(await client.query(
  "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'partyId'=$3 OR value->>'customerId'=$3 OR value->>'counterpartyId'=$3 OR value->>'supplierId'=$3 OR value->>'invoiceId'=ANY($4::text[]) OR value->>'referenceInvoiceId'=ANY($4::text[]) OR value->>'relatedDocId'=ANY($4::text[]) OR value->>'sourceInvoiceId'=ANY($4::text[]) OR value->>'associatedInvoiceId'=ANY($4::text[]))",
  [workspace,['salesReturns','purchaseReturns','purchases','debtClearings','printOrders','treasuryTransactions','cheques'],pid,invIds])).rows;
 const extraJournals=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'referenceId'=$2 OR value->>'counterpartyId'=$2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'lines')='array' THEN value->'lines' ELSE '[]'::jsonb END) line WHERE line->>'accountCode'='1201' AND line->>'counterpartyId'=$2)) AND COALESCE(value->>'referenceId','')<>ALL($3::text[]) AND COALESCE(value->>'referenceId','')<>ALL($4::text[])",
  [workspace,pid,invIds,voucherIds])).rows;
 const invMarker=JSON.stringify([{entity:'invoices',id:invoiceRow.record_id}]);
 const partyMarker=JSON.stringify([{entity:'parties',id:pid}]);
 const events=(await client.query(
  "SELECT sequence,changes FROM sync_events WHERE workspace=$1 AND (changes @> $2::jsonb OR changes @> $3::jsonb) ORDER BY sequence",
  [workspace,invMarker,partyMarker])).rows;
 const arAccounts=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'='1201'",
  [workspace])).rows;
 const allParties=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND value IS NOT NULL",
  [workspace])).rows;
 return {
  invoiceRow,partyRow,ownedInvoices,invoiceJournals,otherDocuments,
  extraJournals,allVouchers,events,arAccounts,allParties
 };
}
const status=(p,kind)=>({
 status:kind,readOnly:kind==='PREVIEW',
 invoiceNumber:CASE.invoiceNumber,
 invoiceCount:p.invoiceCount,postedInvoiceTotal:CASE.invoiceNetCents/100,
 signedOpening:CASE.openingCents/100,clearingAmount:CASE.clearanceCents/100,
 currentCard:p.beforeCents/100,provenLedgerCard:p.afterCents/100,
 cardOnlyDelta:p.adjustmentCents/100,
 noInvoiceJournalTreasuryStockOrAccount1201Write:true,
 localAdminApprovalRequired:kind==='PREVIEW'
});

export async function runOneCaseCustomerCardRepair(pool,{workspace='lobnan_main',apply=false}={}){
 const isolatedTest=!!process.env.TEST_DATABASE_URL&&/^ci-one-card-[a-z0-9-]{8,120}$/.test(workspace);
 if(workspace!=='lobnan_main'&&!isolatedTest)fail('WORKSPACE_NOT_ALLOWED');
 if(apply && (process.env.CARD_CORRECTION_APPROVAL!=='APPROVE-INV-00001178-540'||
              process.env.CARD_CORRECTION_ALL_DEVICES_SYNCED!=='YES'))
   fail('LOCAL_OPERATOR_APPROVAL_REQUIRED');
 const service=new SyncService(pool);
 if(!apply){
  const client=await pool.connect();
  try{
   await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const proof=verifyOneCaseCustomerCardCacheEvidence(await loadOneCase(client,workspace));
   await client.query('COMMIT');
   return status(proof,'PREVIEW');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
  finally{client.release()}
 }
 return service.withTx(async client=>{
  // Global workspace serialization prevents races with sales, receipts and
  // offline clients arriving on the shared synchronization server.
  const locked=(await client.query(
   'SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace])).rows;
  if(locked.length!==1)fail('WORKSPACE_NOT_FOUND');
  const previous=(await client.query(
   'SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,COMMAND_ID])).rows;
  if(previous.length){
   if(previous.length!==1)fail('DUPLICATE_RECONCILIATION_COMMAND');
   const old=previous[0].receipt?.changes||[];
   if(old.length!==1||old[0].entity!=='parties'||
      minor(old[0].value?.balance)!==CASE.expectedCents||
      old[0].value?.balanceReconciliations?.some?.(x=>x.id===COMMAND_ID)!==true)
    fail('RECONCILIATION_RECEIPT_CONFLICT');
   return {
    status:'ALREADY_APPLIED',invoiceNumber:CASE.invoiceNumber,
    balance:CASE.expectedCents/100,repeatWritePrevented:true
   };
  }
  const data=await loadOneCase(client,workspace);
  const p=verifyOneCaseCustomerCardCacheEvidence(data);
  const now=new Date().toISOString();
  const previousHistory=Array.isArray(data.partyRow.value.balanceReconciliations)
   ?data.partyRow.value.balanceReconciliations:[];
  const updated={...data.partyRow.value,balance:p.afterCents/100,
   balanceReconciliations:[...previousHistory,{
    id:COMMAND_ID,at:now,source:'VERIFIED_HISTORICAL_INVOICE_CARD_CACHE_LAG',
    sourceInvoiceId:p.sourceInvoiceId,
    previousBalance:p.beforeCents/100,correctedBalance:p.afterCents/100,
    adjustment:p.adjustmentCents/100,invoiceCount:p.invoiceCount,
    postedToGeneralLedger:false,originalDocumentsUnchanged:true,
    noAdditionalJournal:true,operatorApproved:true
   }]
  };
  const command={
   id:COMMAND_ID,workspaceId:workspace,
   changes:[{entity:'parties',id:p.partyId,expectedVersion:p.partyVersion,value:updated}]
  };
  const receipt=await service.pushInTx(workspace,command,null,client);
  if(receipt.changes.length!==1||receipt.changes[0].entity!=='parties'||
     receipt.changes[0].id!==p.partyId||
     minor(receipt.changes[0].value?.balance)!==p.afterCents)
    fail('UNEXPECTED_SYNC_CHANGES');
  return {...status(p,'APPLIED'),syncEventPublished:true,
   idempotencyKey:COMMAND_ID};
 });
}
