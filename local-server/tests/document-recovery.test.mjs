import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverDocument,inspectDocumentRecovery} from '../document-recovery.mjs';
import {fingerprint} from '../sync-domain.mjs';
const workspace='test',actor='operator';
const v={id:'vch-test',voucherNumber:'AUTO-RECEIPT',type:'receipt',date:'2026-12-24',partyId:'party',partyName:'Party',
 partyType:'customer',amount:2500,baseAmount:8000,discountAmount:0,baseDiscountAmount:0,exchangeRate:3.2,currency:'USD',
 treasuryAccountCode:'CASH-1102',accountCode:'1201',paymentMethod:'bank_transfer'};
const original={entity:'vouchers',id:v.id,expectedVersion:0,value:{...v,date:'',amount:2600,baseAmount:8479}};
const command={id:'receipt-post-test',workspaceId:workspace,changes:[{...original,value:v}]};
const access={profile:{id:actor},canChange:()=>true,can:()=>true,canRead:()=>true};
const body={original,command};
function setup(options={}){
 const queries=[],posts=[];
 const client={query:async(sql)=>{
  queries.push(sql);
  if(sql.includes('FROM sync_commands WHERE'))return {rows:options.prior?[options.prior]:[]};
  if(sql.includes('FROM sync_invoice_revision_requests'))return {rows:options.revision?[options.revision]:[]};
  if(sql.includes('SELECT version,value FROM sync_records'))return {rows:options.record?[options.record]:[]};
  if(sql.includes('jsonb_array_elements'))return {rows:options.effect?[{}]:[]};
  if(sql.includes('FROM sync_events'))return {rows:options.event?[{}]:[]};
  if(sql.includes('record_id<>'))return {rows:options.duplicate?[{}]:[]};
  return {rows:[]};
 }};
 const service={withTx:fn=>fn(client),pushInTx:async(w,c,a,conn)=>{assert.equal(w,workspace);assert.equal(a,actor);assert.equal(conn,client);posts.push(c);return {commandId:c.id,changes:[]}}};
 return {service,queries,posts};
}
test('new voucher recovery verifies under workspace lock and preserves the exact original ID',async()=>{
 const {service,queries,posts}=setup();
 await recoverDocument(service,workspace,body,actor,access);
 assert.match(queries[1],/FOR UPDATE/);
 assert.deepEqual(posts,[command]);
 assert.equal(queries.filter(q=>q.includes('record_id<>')).length,2);
});
for(const [name,options] of Object.entries({orphan:{effect:true},event:{event:true},similar:{duplicate:true},record:{record:{version:1,value:v}},tombstone:{record:{version:1,value:null}}})){
 test('prior '+name+' prevents new posting',async()=>{
  const {service,posts}=setup(options);
  await assert.rejects(recoverDocument(service,workspace,body,actor,{...access,admin:true}),/DOCUMENT_RECOVERY_(PRIOR_EFFECT|POSSIBLE_DUPLICATE)/);
  assert.deepEqual(posts,[]);
 });
}
test('exact replay works, changed request and foreign actor fail without another posting',async()=>{
 const prior={fingerprint:fingerprint(command),actor_id:actor,receipt:{changes:[{entity:'vouchers',id:v.id}]}};
 const {service,posts}=setup({prior});
 await recoverDocument(service,workspace,body,actor,access);
 const changed={...command,changes:[{...command.changes[0],value:{...v,date:'2026-12-25'}}]};
 await assert.rejects(recoverDocument(service,workspace,{original,command:changed},actor,access),/IDEMPOTENCY_KEY_REUSED|DOCUMENT_RECOVERY_ALREADY_COMMITTED/);
 await assert.rejects(recoverDocument(service,workspace,body,'foreign',{...access,profile:{id:'foreign'}}),/COMMAND_OWNER_MISMATCH/);
 assert.equal(posts.length,1);
});
test('inspect respects document visibility and actor ownership, never posts',async()=>{
 const {service,posts}=setup({record:{version:1,value:v}});
 assert.equal((await inspectDocumentRecovery(service,workspace,{commandId:command.id,original},actor,access)).record.id,v.id);
 await assert.rejects(inspectDocumentRecovery(service,workspace,{commandId:command.id,original},actor,{...access,canRead:()=>false}),/PERMISSION_DENIED/);
 assert.deepEqual(posts,[]);
});
test('linked, unrelated, invalid date and unauthorized corrections cannot use recovery endpoint',async()=>{
 const {service,posts}=setup();
 for(const override of [{referenceInvoiceId:'inv'},{date:''},{id:'different'}]){
  await assert.rejects(recoverDocument(service,workspace,{original,command:{...command,changes:[{...command.changes[0],value:{...v,...override}}]}},actor,access));
 }
 await assert.rejects(recoverDocument(service,workspace,body,actor,{...access,canChange:()=>false}),/ENTITY_PERMISSION_DENIED/);
 assert.deepEqual(posts,[]);
});
