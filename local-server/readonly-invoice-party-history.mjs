import {pathToFileURL} from 'node:url';
import {assessInvoiceCardProjection} from './invoice-card-projection-readonly.mjs';
import {classifyExcludedCustomerSources} from './readonly-excluded-customer-sources.mjs';

/**
 * One immutable production snapshot. The result contains only boolean/count
 * evidence, never party IDs, names, invoice IDs, command IDs or money values.
 * It MUST NOT initiate an accounting repair from these diagnostic hints.
 */
const minor = raw => {
  if(raw===null||raw===undefined||raw==='')return null;
  const n=Number(raw),m=Math.round(n*100);
  return Number.isFinite(n)&&Number.isSafeInteger(m)&&
    Math.abs(n*100-m)<0.00001?m:null;
};
const active = row => row?.value!=null&&row.value._deleted!==true;
const changesOf = event => {
  const value=typeof event?.changes==='string'?JSON.parse(event.changes):event?.changes;
  if(!Array.isArray(value))throw Error('AUDIT_EVENT_CHANGES_NOT_ARRAY');
  return value;
};
const same = (a,b) => a!==null&&b!==null&&a===b;

export function summarizeInvoicePartyHistory({
 invoiceRow,partyRow,journals=[],revisionRequests=[],events=[],
 allCustomers=[],arAccounts=[],vouchers=[],voucherJournals=[]
}){
  if(!active(invoiceRow)||!active(partyRow))throw Error('AUDIT_CASE_INCOMPLETE');
  const invoice=invoiceRow.value,party=partyRow.value;
  const invoiceId=invoiceRow.record_id,partyId=partyRow.record_id;
  if(invoice.customerId!==partyId)throw Error('AUDIT_CUSTOMER_OWNER_MISMATCH');
  const proof=invoice.quantityCorrectionProof||{};
  const repairCommand=typeof proof.commandId==='string'?proof.commandId:'';
  const proved=revisionRequests.filter(x=>
    x.request_id===repairCommand&&
    (x.receipt?.confirmedQuantityAudit?.invoiceId===invoiceId||
     x.receipt?.oneCaseRepairAudit?.invoiceId===invoiceId)
  );

  const ordered=[...events].sort((a,b)=>Number(a.sequence)-Number(b.sequence));
  const arRows=arAccounts.filter(active).filter(r=>String(r.value.code)==='1201');
  const arId=arRows.length===1?arRows[0].record_id:null;
  let invoiceEventCount=0,partyEventCount=0,originalInvoiceEvent=null,repairEvent=null;
  let invoiceEventPartyChangeCount=0,invoiceEventArControlChangeCount=0;
  const partyTimeline=[];
  for(const event of ordered){
    const changes=changesOf(event);
    const invoiceChange=changes.find(x=>x.entity==='invoices'&&x.id===invoiceId);
    const partyChange=changes.find(x=>x.entity==='parties'&&x.id===partyId);
    if(invoiceChange){
      invoiceEventCount++;
      if(partyChange)invoiceEventPartyChangeCount++;
      if(arId&&changes.some(x=>x.entity==='accounts'&&x.id===arId))
        invoiceEventArControlChangeCount++;
      if(!originalInvoiceEvent&&invoiceChange.version===1)
        originalInvoiceEvent={sequence:Number(event.sequence),
          originalAmount:minor(invoiceChange.value?.baseTotalAmount??invoiceChange.value?.totalAmount),
          hasParty:!!partyChange};
    }
    if(partyChange){
      partyEventCount++;
      partyTimeline.push({sequence:Number(event.sequence),balance:minor(partyChange.value?.balance)});
    }
    if(repairCommand&&event.command_id===repairCommand)
      repairEvent={sequence:Number(event.sequence),changes};
  }
  const accountNet=journals.filter(active).flatMap(r=>
    r.value.referenceId===invoiceId&&Array.isArray(r.value.lines)?r.value.lines:[])
    .filter(line=>String(line.accountCode)==='1201')
    .reduce((sum,line)=>{
      const d=minor(line.debit??0),c=minor(line.credit??0);
      return d===null||c===null?null:sum===null?null:sum+d-c;
    },0);
  const currentInvoiceAmount=minor(invoice.baseTotalAmount??invoice.totalAmount);
  const verifiedCorrections=journals.filter(r=>active(r)&&
    r.value.referenceId===invoiceId&&
    r.value.referenceType==='invoice_correction'&&
    r.value.approvedRevision===true&&r.value.internalCorrection===true);
  const repairChangedParty=repairEvent?
    repairEvent.changes.some(x=>x.entity==='parties'&&x.id===partyId):null;
  const repairChangedStock=repairEvent?
    repairEvent.changes.some(x=>['stockMovements','inventory'].includes(x.entity)):null;
  const eventsAfterRepair=repairEvent?
    partyTimeline.filter(x=>x.sequence>repairEvent.sequence):[];
  const currentCard=minor(party.balance);
  const latestPartyBalance=partyTimeline.length?partyTimeline.at(-1).balance:null;
  const ar=arRows;
  const allCardBalances=allCustomers.filter(r=>active(r)&&r.value.type==='customer')
    .map(r=>minor(r.value.balance));
  const totalCards=allCardBalances.every(x=>x!==null)?
    allCardBalances.reduce((a,b)=>a+b,0):null;
  const control=ar.length===1?minor(ar[0].value.balance):null;
  const arGapValid=totalCards!==null&&control!==null&&currentInvoiceAmount!==null;
  const someHistoricalPartyEventHasInvalidBalance=partyTimeline.some(x=>x.balance===null);
  const subId=typeof invoice.subCustomerId==='string'?invoice.subCustomerId:'';
  const liveVouchers=vouchers.filter(r=>active(r)&&!r.value.deletedAt);
  const tiedToInvoice=v=>[v.referenceInvoiceId,v.relatedDocId,v.invoiceId,v.sourceInvoiceId]
    .some(x=>x===invoiceId);
  const inPartyScope=v=>v.partyId===partyId||!!subId&&
    (v.partyId===subId||v.subCustomerId===subId);
  const linked=liveVouchers.filter(r=>tiedToInvoice(r.value));
  const receipts=liveVouchers.filter(r=>r.value.type==='receipt'&&
    (inPartyScope(r.value)||tiedToInvoice(r.value)));
  const currentReceipts=receipts.filter(r=>!['reversed','cancelled','void'].includes(r.value.status));
  const linkedReceipts=currentReceipts.filter(r=>tiedToInvoice(r.value));
  const otherPartyReceipts=currentReceipts.filter(r=>inPartyScope(r.value)&&
    !tiedToInvoice(r.value));
  const activeReceiptJournals=voucherJournals.filter(active).filter(r=>
    r.value.referenceType==='receipt');
  const journalCountFor=receipt=>activeReceiptJournals.filter(r=>
    r.value.referenceId===receipt.record_id).length;
  const receiptStandaloneJournalCount=currentReceipts.filter(r=>
    journalCountFor(r)===1).length;
  const receiptNoStandaloneJournalCount=currentReceipts.filter(r=>
    journalCountFor(r)===0).length;
  const receiptMultipleStandaloneJournalsCount=currentReceipts.filter(r=>
    journalCountFor(r)>1).length;
  return {
    audit:'READ_ONLY_INVOICE_PARTY_HISTORY',
    immutableInvoiceEventCount:invoiceEventCount,
    historicalPartyEventCount:partyEventCount,
    invoiceEventsIncludingCustomerCardChange:invoiceEventPartyChangeCount,
    invoiceEventsIncluding1201ControlChange:invoiceEventArControlChangeCount,
    originalInvoiceEventPresent:!!originalInvoiceEvent,
    originalInvoiceEventIncludedPartyChange:originalInvoiceEvent?
      originalInvoiceEvent.hasParty:null,
    originalInvoiceEventAmountMatchesCurrent:originalInvoiceEvent?
      same(originalInvoiceEvent.originalAmount,currentInvoiceAmount):null,
    approvedRepairProofRecorded:proved.length===1&&proof.customerBalanceNotModified===true,
    approvedRepairEventPresent:!!repairEvent,
    approvedRepairChangedParty:repairChangedParty,
    approvedRepairChangedStock:repairChangedStock,
    approvedCorrectionJournalCount:verifiedCorrections.length,
    invoice1201NetMatchesCurrentInvoice:same(accountNet,currentInvoiceAmount),
    currentCardMatchesLastRecordedEvent:same(currentCard,latestPartyBalance),
    invalidHistoricalPartyBalances:someHistoricalPartyEventHasInvalidBalance?1:0,
    partyEventsAfterRepair:repairEvent?eventsAfterRepair.length:null,
    // Voucher presence is a lead, not a complete receipt/treasury/AR proof.
    invoiceHasSubCustomer:!!subId,
    invoiceHasRecordedPayment:['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount']
      .some(k=>Number(invoice[k]||0)>0),
    invoiceRelatedVoucherCount:linked.length,
    invoiceRelatedActiveReceiptCount:linkedReceipts.length,
    otherCustomerActiveReceiptCount:otherPartyReceipts.length,
    relevantReversedReceiptCount:receipts.length-currentReceipts.length,
    receiptWithOneStandaloneJournalCount:receiptStandaloneJournalCount,
    receiptWithoutStandaloneJournalCount:receiptNoStandaloneJournalCount,
    receiptWithMultipleStandaloneJournalsCount:receiptMultipleStandaloneJournalsCount,
    invoiceRelatedVoucherWithDifferentParty:linked.some(r=>
      !!r.value.partyId&&!inPartyScope(r.value)),
    cashOrOtherReceiptMightExplainDifference:'not_assessed',
    arControlGapHasValidInputs:arGapValid,
    addingExactlyOneCurrentInvoiceAmountToCustomerCardWouldClose1201Gap:
      arGapValid ? totalCards+currentInvoiceAmount===control:null,
    readyForAutomaticCorrection:false
  };
}

export async function auditInvoicePartyHistoryReadOnly(pool,workspace,invoiceNumber){
 if(typeof workspace!=='string'||!/^[a-zA-Z0-9_.:-]{1,120}$/.test(workspace)||
    typeof invoiceNumber!=='string'||!/^INV-[0-9]{4,16}$/.test(invoiceNumber))
   throw Error('AUDIT_INVALID_INPUT');
 const client=await pool.connect();let begun=false;
 try {
   await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   begun=true;
   const invoices=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'invoiceNumber'=$2 AND value IS NOT NULL",
     [workspace,invoiceNumber])).rows;
   if(invoices.length!==1)throw Error('AUDIT_INVOICE_UNIQUE_MATCH_REQUIRED');
   const invoiceRow=invoices[0],iid=invoiceRow.record_id;
   const pid=invoiceRow.value?.customerId;
   if(typeof pid!=='string'||!pid)throw Error('AUDIT_INVOICE_HAS_NO_CUSTOMER');
   const parties=(await client.query(
     "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
     [workspace,pid])).rows;
   if(parties.length!==1||!active(parties[0]))throw Error('AUDIT_CUSTOMER_NOT_FOUND');
   const journals=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
     [workspace,iid])).rows;
   const revisionRequests=(await client.query(
     'SELECT request_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2',
     [workspace,iid])).rows;
   const invoiceMatch=JSON.stringify([{entity:'invoices',id:iid}]);
   const customerMatch=JSON.stringify([{entity:'parties',id:pid}]);
   const events=(await client.query(
     'SELECT sequence,command_id,changes FROM sync_events WHERE workspace=$1 AND (changes @> $2::jsonb OR changes @> $3::jsonb) ORDER BY sequence',
     [workspace,invoiceMatch,customerMatch])).rows;
   const allCustomers=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND value IS NOT NULL",
     [workspace])).rows;
   const arAccounts=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'='1201'",
     [workspace])).rows;
   const subId=typeof invoiceRow.value?.subCustomerId==='string'?invoiceRow.value.subCustomerId:'';
   const vouchers=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value IS NOT NULL AND (value->>'partyId'=$2 OR value->>'referenceInvoiceId'=$3 OR value->>'relatedDocId'=$3 OR value->>'invoiceId'=$3 OR value->>'sourceInvoiceId'=$3 OR ($4<>'' AND (value->>'partyId'=$4 OR value->>'subCustomerId'=$4)))",
     [workspace,pid,iid,subId])).rows;
   const ids=vouchers.map(v=>v.record_id);
   const voucherJournals=ids.length?(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[])",
     [workspace,ids])).rows:[];
   const report=summarizeInvoicePartyHistory({
     invoiceRow,partyRow:parties[0],journals,revisionRequests,events,
     allCustomers,arAccounts,vouchers,voucherJournals
   });
   // A separate candidate-only customer projection. It cannot authorize
   // an adjustment: unknown legacy documents and card-only updates still
   // require human accounting review.
   const ownedInvoices=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'customerId'=$2 AND value IS NOT NULL",
     [workspace,pid])).rows;
   const ownedIds=ownedInvoices.map(x=>x.record_id);
   const ownedJournals=ownedIds.length?(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) AND value IS NOT NULL",
     [workspace,ownedIds])).rows:[];
   const allPartyVouchers=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value IS NOT NULL AND (value->>'partyId'=$2 OR value->>'subCustomerId'=$2 OR value->>'referenceInvoiceId'=ANY($3::text[]) OR value->>'relatedDocId'=ANY($3::text[]) OR value->>'invoiceId'=ANY($3::text[]) OR value->>'sourceInvoiceId'=ANY($3::text[]))",
     [workspace,pid,ownedIds])).rows;
   const voucherIds=allPartyVouchers.map(x=>x.record_id);
   const childPartyCount=Number((await client.query(
     "SELECT count(*)::int AS n FROM sync_records WHERE workspace=$1 AND entity='parties' AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND value->>'deletedAt' IS NULL AND (value->>'parentPartyId'=$2 OR value->>'parentCustomerId'=$2)",
     [workspace,pid])).rows[0]?.n??0);
   const otherDocumentCount=Number((await client.query(
     "SELECT count(*)::int AS n FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'partyId'=$3 OR value->>'customerId'=$3 OR value->>'counterpartyId'=$3 OR value->>'supplierId'=$3 OR value->>'invoiceId'=ANY($4::text[]) OR value->>'referenceInvoiceId'=ANY($4::text[]) OR value->>'relatedDocId'=ANY($4::text[]) OR value->>'sourceInvoiceId'=ANY($4::text[]) OR value->>'associatedInvoiceId'=ANY($4::text[]))",
     [workspace,['salesReturns','purchaseReturns','purchases','debtClearings','printOrders','treasuryTransactions','cheques'],pid,ownedIds])).rows[0]?.n??0);
   const directPartyJournalCount=Number((await client.query(
     "SELECT count(*)::int AS n FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'referenceId'=$2 OR value->>'counterpartyId'=$2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'lines')='array' THEN value->'lines' ELSE '[]'::jsonb END) line WHERE line->>'accountCode'='1201' AND line->>'counterpartyId'=$2)) AND COALESCE(value->>'referenceId','')<>ALL($3::text[]) AND COALESCE(value->>'referenceId','')<>ALL($4::text[])",
     [workspace,pid,ownedIds,voucherIds])).rows[0]?.n??0);
   report.customerCardProjection=assessInvoiceCardProjection({
     invoiceRow,partyRow:parties[0],ownedInvoices,ownedJournals,
     vouchers:allPartyVouchers,childPartyCount,otherDocumentCount,
     directPartyJournalCount
   });
   const otherDocuments=(await client.query(
     "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'partyId'=$3 OR value->>'customerId'=$3 OR value->>'counterpartyId'=$3 OR value->>'supplierId'=$3 OR value->>'invoiceId'=ANY($4::text[]) OR value->>'referenceInvoiceId'=ANY($4::text[]) OR value->>'relatedDocId'=ANY($4::text[]) OR value->>'sourceInvoiceId'=ANY($4::text[]) OR value->>'associatedInvoiceId'=ANY($4::text[]))",
     [workspace,['salesReturns','purchaseReturns','purchases','debtClearings','printOrders','treasuryTransactions','cheques'],pid,ownedIds])).rows;
   const directPartyJournals=(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value IS NOT NULL AND value->>'_deleted' IS DISTINCT FROM 'true' AND (value->>'referenceId'=$2 OR value->>'counterpartyId'=$2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'lines')='array' THEN value->'lines' ELSE '[]'::jsonb END) line WHERE line->>'accountCode'='1201' AND line->>'counterpartyId'=$2)) AND COALESCE(value->>'referenceId','')<>ALL($3::text[]) AND COALESCE(value->>'referenceId','')<>ALL($4::text[])",
     [workspace,pid,ownedIds,voucherIds])).rows;
   if(otherDocuments.length!==otherDocumentCount||
      directPartyJournals.length!==directPartyJournalCount)
      throw Error('AUDIT_EXCLUDED_SOURCE_COUNT_CHANGED_IN_READONLY_SNAPSHOT');
   const otherDocIds=otherDocuments.map(x=>x.record_id);
   const documentJournals=otherDocIds.length?(await client.query(
     "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) AND value IS NOT NULL",
     [workspace,otherDocIds])).rows:[];
   const p=parties[0].value;
   const rawOpening=Number(p.openingBalance??p.initialBalance??0);
   const signedOpening=Number.isFinite(rawOpening)?
      (rawOpening<0?rawOpening:p.openingBalanceType==='credit'?-rawOpening:rawOpening):null;
   report.excludedCustomerSources=classifyExcludedCustomerSources({
     partyId:pid,ownedInvoiceIds:ownedIds,
     targetInvoiceAmount:invoiceRow.value.baseTotalAmount??invoiceRow.value.totalAmount,
     signedOpening,otherDocuments,directPartyJournals,documentJournals
   });
   await client.query('COMMIT');begun=false;
   return report;
 }catch(e){
   if(begun)await client.query('ROLLBACK').catch(()=>{});
   throw e;
 }finally{client.release();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const workspace=process.argv[2]||'lobnan_main';
 const invoiceNumber=process.argv[3];
 if(!process.env.PGPASSWORD)throw Error('AUDIT_PRIVATE_PASSWORD_REQUIRED');
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({host:'127.0.0.1',port:5432,user:'lobnan_pg_admin',
   password:process.env.PGPASSWORD,database:workspace,max:1,connectionTimeoutMillis:10000});
 try {
   const result=await auditInvoicePartyHistoryReadOnly(pool,workspace,invoiceNumber);
   console.log(JSON.stringify(result,null,2));
 }catch(error){
   console.error('AUDIT_READ_ONLY_FAILED',String(error?.message||error).replace(/INV-[0-9]+/g,'INV-REDACTED'));
   process.exitCode=1;
 }finally{await pool.end();}
}
