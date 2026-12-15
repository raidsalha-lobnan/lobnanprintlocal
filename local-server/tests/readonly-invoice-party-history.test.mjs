import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeInvoicePartyHistory,auditInvoicePartyHistoryReadOnly}
 from '../readonly-invoice-party-history.mjs';

const id='inv-example',pid='customer-synthetic',cmd='quantity-repair-synthetic';
const invoiceRow={record_id:id,version:2,value:{
 id,customerId:pid,invoiceNumber:'INV-00009991',isOfficial:true,
 totalAmount:60,baseTotalAmount:60,
 quantityCorrectionProof:{commandId:cmd,sourceVersion:1,customerBalanceNotModified:true}
}};
const partyRow={record_id:pid,value:{id:pid,type:'customer',balance:140,
 openingBalance:-12}};
const journal=(id,type,debit,credit)=>({record_id:id,value:{
 id,referenceId:'inv-example',referenceType:type,
 ...(type==='invoice_correction'?{approvedRevision:true,internalCorrection:true}:{}),
 lines:[{accountCode:'1201',debit,credit}]
}});
const journals=[
 journal('old-sale','pos_invoice',300,0),
 journal('cogs','cogs',0,0),
 journal('correction-financial','invoice_correction',0,240),
 journal('correction-cogs','invoice_correction',0,0)
];
const revisionRequests=[{request_id:cmd,receipt:{
 confirmedQuantityAudit:{invoiceId:id,partyBalanceUnchanged:true}
}}];
const events=[
 {sequence:1,command_id:'create-customer',changes:[
   {entity:'parties',id:pid,version:1,value:{balance:100}}
 ]},
 {sequence:2,command_id:'original-invoice',changes:[
   {entity:'invoices',id,version:1,value:{totalAmount:300}},
   {entity:'parties',id:pid,version:2,value:{balance:400}}
 ]},
 {sequence:3,command_id:cmd,changes:[
   {entity:'invoices',id,version:2,value:invoiceRow.value},
   {entity:'journalEntries',id:'correction-financial',version:1,value:{}},
   {entity:'journalEntries',id:'correction-cogs',version:1,value:{}}
 ]},
 {sequence:4,command_id:'post-historical-reconciliation',changes:[
   {entity:'parties',id:pid,version:3,value:{balance:140}}
 ]}
];
const allCustomers=[partyRow,{record_id:'other',value:{type:'customer',balance:0}}];
const arAccounts=[{record_id:'ar',value:{code:'1201',balance:200}}];
const input={invoiceRow,partyRow,journals,revisionRequests,events,
  allCustomers,arAccounts};

test('one-shot history distinguishes approved journal-only invoice correction from later customer-card event',()=>{
 const before=JSON.stringify(input);
 const r=summarizeInvoicePartyHistory(input);
 assert.deepEqual({
   invoice:r.immutableInvoiceEventCount,
   party:r.historicalPartyEventCount,
   original:r.originalInvoiceEventPresent,
   originalWasParty:r.originalInvoiceEventIncludedPartyChange,
   repaired:r.approvedRepairProofRecorded,
   repairEvent:r.approvedRepairEventPresent,
   repairTouchedParty:r.approvedRepairChangedParty,
   repairTouchedStock:r.approvedRepairChangedStock,
   corrections:r.approvedCorrectionJournalCount,
   journalMatches:r.invoice1201NetMatchesCurrentInvoice,
   laterCard:r.partyEventsAfterRepair,
   lastCardMatches:r.currentCardMatchesLastRecordedEvent,
   matchesControl:r.addingExactlyOneCurrentInvoiceAmountToCustomerCardWouldClose1201Gap,
   safeToModify:r.readyForAutomaticCorrection
 },{invoice:2,party:3,original:true,originalWasParty:true,
     repaired:true,repairEvent:true,repairTouchedParty:false,
     repairTouchedStock:false,corrections:2,journalMatches:true,
     laterCard:1,lastCardMatches:true,matchesControl:true,safeToModify:false});
 assert.equal(JSON.stringify(input),before,'read-only, no cached values changed');
 const printed=JSON.stringify(r);
 for(const secret of [pid,id,cmd,'INV-00009991','140','200'])
   assert.equal(printed.includes(secret),false,'no sensitive row or amount in result');
});

test('voucher evidence counts distinguish invoice-linked, other-party and reversed receipts safely',()=>{
 const vouchers=[
  {record_id:'v-linked',value:{type:'receipt',partyId:pid,relatedDocId:id}},
  {record_id:'v-other',value:{type:'receipt',partyId:pid,referenceInvoiceId:'other-invoice'}},
  {record_id:'v-reversed',value:{type:'receipt',partyId:pid,status:'reversed'}},
  {record_id:'v-cross-party',value:{type:'receipt',partyId:'different-party',referenceInvoiceId:id}},
  {record_id:'v-ignored',value:{type:'receipt',partyId:'different-party',referenceInvoiceId:'other-invoice'}}
 ];
 const voucherJournals=[{record_id:'j-linked',value:{
   referenceId:'v-linked',referenceType:'receipt',lines:[{accountCode:'1201',credit:1}]
 }}];
 const r=summarizeInvoicePartyHistory({...input,vouchers,voucherJournals});
 assert.equal(r.invoiceRelatedVoucherCount,2);
 assert.equal(r.invoiceRelatedActiveReceiptCount,2);
 assert.equal(r.otherCustomerActiveReceiptCount,1);
 assert.equal(r.relevantReversedReceiptCount,1);
 assert.equal(r.receiptWithOneStandaloneJournalCount,1);
 assert.equal(r.receiptWithoutStandaloneJournalCount,2);
 assert.equal(r.receiptWithMultipleStandaloneJournalsCount,0);
 assert.equal(r.invoiceRelatedVoucherWithDifferentParty,true);
 assert.equal(r.invoiceEventsIncludingCustomerCardChange,1);
 assert.equal(r.invoiceHasRecordedPayment,false);
 assert.equal(r.readyForAutomaticCorrection,false);
 for(const secret of ['v-linked','v-other','different-party',pid,id,'INV-00009991']){
   assert.equal(JSON.stringify(r).includes(secret),false);
 }
});

test('unknown history or incomplete proof remains unknown/negative, never permits repair',()=>{
 const r=summarizeInvoicePartyHistory({...input,events:[],revisionRequests:[],arAccounts:[]});
 assert.equal(r.originalInvoiceEventPresent,false);
 assert.equal(r.originalInvoiceEventIncludedPartyChange,null);
 assert.equal(r.approvedRepairProofRecorded,false);
 assert.equal(r.approvedRepairEventPresent,false);
 assert.equal(r.approvedRepairChangedParty,null);
 assert.equal(r.partyEventsAfterRepair,null);
 assert.equal(r.addingExactlyOneCurrentInvoiceAmountToCustomerCardWouldClose1201Gap,null);
 assert.equal(r.readyForAutomaticCorrection,false);
});

test('driver uses one repeatable read-only snapshot and only SELECT queries',async()=>{
 const commands=[];let released=false;
 const pool={async connect(){return {
   async query(sql,params=[]){
     commands.push(sql);
     if(sql.startsWith('BEGIN'))return {rows:[]};
     if(sql.startsWith('COMMIT'))return {rows:[]};
     if(sql.includes('count(*)::int AS n'))return {rows:[{n:0}]};
     if(sql.includes('SELECT entity,record_id,value FROM sync_records'))return {rows:[]};
     if(sql.includes("AND COALESCE(value->>'referenceId'"))return {rows:[]};
     if(sql.includes("entity='invoices'"))return {rows:[invoiceRow]};
     if(sql.includes("entity='parties' AND record_id"))return {rows:[partyRow]};
     if(sql.includes("entity='vouchers'"))return {rows:[]};
     if(sql.includes("entity='journalEntries'"))return {rows:journals};
     if(sql.includes('FROM sync_invoice_revision_requests'))return {rows:revisionRequests};
     if(sql.includes('FROM sync_events'))return {rows:events};
     if(sql.includes("entity='parties' AND value"))return {rows:allCustomers};
     if(sql.includes("entity='accounts'"))return {rows:arAccounts};
     throw Error('unexpected audit query '+sql);
   },release(){released=true;}
 }}};
 const r=await auditInvoicePartyHistoryReadOnly(pool,'lobnan_main','INV-00009991');
 assert.equal(r.approvedRepairProofRecorded,true);
 assert.equal(released,true);
 assert.match(commands[0],/REPEATABLE READ READ ONLY/);
 assert.equal(commands.at(-1),'COMMIT');
 assert.ok(commands.every(sql=>/^(BEGIN|SELECT|COMMIT)\b/.test(sql)),
   'transaction must never issue DML, DDL or autonomous writes');
 assert.equal(r.readyForAutomaticCorrection,false);
});

test('launcher never logs secret and calls the fixed no-write script',()=>{
 const ps=readFileSync(new URL('../../scripts/audit-invoice-party-history.ps1',import.meta.url),'utf8');
 assert.match(ps,/ConvertTo-SecureString/);
 assert.match(ps,/readonly-invoice-party-history\.mjs/);
 assert.match(ps,/Remove-Item Env:PGPASSWORD/);
 assert.doesNotMatch(ps,/Invoke-RestMethod|git reset|git push|DELETE FROM|UPDATE sync_records/);
});
