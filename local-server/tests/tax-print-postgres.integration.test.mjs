import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {taxSave,taxList,taxGet,taxSavePayment} from '../tax-print-archive.mjs';
const url=process.env.TEST_DATABASE_URL;
const access={can:()=>true};
const make=(serial)=>({id:crypto.randomUUID(),serial,createdAt:'2026-11-29T11:00:00.000Z',updatedAt:'2026-11-29T11:00:00.000Z',data:{serial,date:'2026-11-29',customer:'عميل',address:'',note:'',words:'',vat:'0',lines:[{item:'طباعة',qty:'1',price:'5'}],size:27,cancelEmpty:true,headerSizes:{},style:'playpen',playpenWeight:300,contextual:true,alternate:'standard',applyStamp:false},stampData:'',renderedPng:'data:image/png;base64,iVBORw0KGgo=',totalCents:500});
test('isolated PostgreSQL tax archive: concurrent serial conflict, idempotency, revision and no financial records', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 const workspace='ci-tax-'+crypto.randomUUID();
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const first={requestId:crypto.randomUUID(),record:make('000551')};
  const second={requestId:crypto.randomUUID(),record:make('000551')};
  const results=await Promise.allSettled([taxSave(pool,workspace,first,'actor-a',access),taxSave(pool,workspace,second,'actor-b',access)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const winner=results[0].status==='fulfilled'?first:second,actor=winner===first?'actor-a':'actor-b';
  const retry=await taxSave(pool,workspace,winner,actor,access);assert.equal(retry.next,'000552');
  const compact=await taxSave(pool,workspace,{...winner,compactReceipt:true},actor,access);
  assert.deepEqual(compact,{record:{id:winner.record.id,serial:winner.record.serial,updatedAt:winner.record.updatedAt},next:'000552'});
  assert.equal(compact.record.renderedPng,undefined);
  assert.deepEqual(retry.record,winner.record);
  const otherDeviceList=await taxList(pool,workspace,access);assert.equal(otherDeviceList.next,'000552');assert.equal(otherDeviceList.records[0].id,winner.record.id);
  assert.deepEqual(await taxGet(pool,workspace,winner.record.id,access),winner.record);
  const legacyEdit=await taxGet(pool,workspace,winner.record.id,access,true);
  assert.equal(legacyEdit.renderedPng,'');assert.equal(legacyEdit.fieldsOnly,true);assert.deepEqual(legacyEdit.data,winner.record.data);
  assert.deepEqual(await taxGet(pool,workspace,winner.record.id,access),winner.record);
  const nextData=make('000552');
  const next={requestId:crypto.randomUUID(),record:{...nextData,data:{...nextData.data,currency:'USD'},renderedPng:'',templateVersion:'tax-v1'}};
  const compactNew=await taxSave(pool,workspace,{...next,compactReceipt:true},'actor-b',access);
  assert.deepEqual(compactNew,{record:{id:next.record.id,serial:next.record.serial,updatedAt:next.record.updatedAt},next:'000553'});
  assert.deepEqual(await taxGet(pool,workspace,next.record.id,access),next.record);
  const edit={requestId:crypto.randomUUID(),expectedUpdatedAt:winner.record.updatedAt,record:{...winner.record,updatedAt:'2026-11-29T12:00:00.000Z',data:{...winner.record.data,customer:'تعديل'}}};
  const otherActor=actor==='actor-a'?'actor-b':'actor-a';
  await taxSave(pool,workspace,edit,otherActor,access);
  assert.deepEqual(await taxGet(pool,workspace,winner.record.id,access),edit.record);
  assert.equal((await taxList(pool,workspace,access)).records.find(x=>x.id===winner.record.id).customer,'تعديل');
  await assert.rejects(taxSave(pool,workspace,{...edit,requestId:crypto.randomUUID()},actor,access),/TAX_RECORD_CHANGED/);
  const list=await taxList(pool,workspace,access);assert.equal(list.records.length,2);assert.equal(list.next,'000553');
  assert.equal(list.records.find(x=>x.id===next.record.id).currency,'USD');
  assert.equal(list.records.find(x=>x.id===next.record.id).totalCents,next.record.totalCents);
  assert.equal(list.records.find(x=>x.id===winner.record.id).currency,undefined);
  for(const table of ['sync_records','sync_events','sync_commands','invoice_claims'])assert.equal(Number((await pool.query('SELECT count(*) FROM '+table+' WHERE workspace=$1',[workspace])).rows[0].count),0);
 }finally{await pool.query('DELETE FROM tax_print_requests WHERE workspace=$1',[workspace]).catch(()=>{});await pool.query('DELETE FROM tax_print_archive WHERE workspace=$1',[workspace]).catch(()=>{});await pool.end();}
});

test('tax payment metadata is versioned, idempotent, workspace-scoped and independent of invoice edits and accounting', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 const workspace='ci-tax-payment-'+crypto.randomUUID();
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const first={requestId:crypto.randomUUID(),record:make('000561')};
  await taxSave(pool,workspace,first,'actor-a',access);
  const list=await taxList(pool,workspace,access);
  assert.equal(list.paymentTrackingVersion,1);assert.equal(list.records[0].payment,null);
  const body={id:first.record.id,requestId:crypto.randomUUID(),expectedRevision:0,payment:{status:'paid',date:'2026-12-30',method:'bank',place:'بنك فلسطين',reference:'12345',notes:'تحويل بنكي'}};
  await assert.rejects(taxSavePayment(pool,workspace,body,'actor-b',{can:key=>key!=='edit'}),/TAX_ARCHIVE_PERMISSION_DENIED/);
  await assert.rejects(taxSavePayment(pool,workspace+'-other',body,'actor-a',access),/TAX_NOT_FOUND/);
  const confirmed=await taxSavePayment(pool,workspace,body,'actor-a',access);
  assert.equal(confirmed.payment.revision,1);assert.equal(confirmed.payment.status,'paid');assert.equal(confirmed.payment.updatedBy,'actor-a');assert.equal(confirmed.payment.requestId,undefined);
  assert.deepEqual(await taxSavePayment(pool,workspace,body,'actor-a',access),confirmed);
  await assert.rejects(taxSavePayment(pool,workspace,{...body,payment:{...body.payment,notes:'different'}},'actor-a',access),/TAX_PAYMENT_REQUEST_REUSED/);
  assert.deepEqual((await taxList(pool,workspace,access)).records[0].payment,confirmed.payment);
  assert.deepEqual(await taxGet(pool,workspace,first.record.id,access),first.record);
  const edit={requestId:crypto.randomUUID(),expectedUpdatedAt:first.record.updatedAt,record:{...first.record,updatedAt:'2026-11-29T12:00:00.000Z',data:{...first.record.data,customer:'Edited'}}};
  await taxSave(pool,workspace,edit,'actor-b',access);
  assert.deepEqual(await taxGet(pool,workspace,first.record.id,access),edit.record);
  assert.deepEqual((await taxList(pool,workspace,access)).records[0].payment,confirmed.payment);
  const results=await Promise.allSettled([
   taxSavePayment(pool,workspace,{...body,requestId:crypto.randomUUID(),expectedRevision:1,payment:{status:'unpaid'}},'actor-b',access),
   taxSavePayment(pool,workspace,{...body,requestId:crypto.randomUUID(),expectedRevision:1,payment:{...body.payment,notes:'New note'}},'actor-a',access)
  ]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.match(results.find(r=>r.status==='rejected').reason.message,/TAX_PAYMENT_CHANGED/);
  const last=await taxSavePayment(pool,workspace,{...body,requestId:crypto.randomUUID(),expectedRevision:2,payment:{status:'unpaid'}},'actor-a',access);
  assert.equal(last.payment.status,'unpaid');assert.equal(last.payment.notes,'');assert.equal(last.payment.reference,'');
  assert.deepEqual(await taxGet(pool,workspace,first.record.id,access),edit.record);
  assert.equal((await taxList(pool,workspace,access)).next,'000562');
  for(const table of ['sync_records','sync_events','sync_commands','invoice_claims'])assert.equal(Number((await pool.query('SELECT count(*) FROM '+table+' WHERE workspace=$1',[workspace])).rows[0].count),0);
  assert.equal(Number((await pool.query('SELECT count(*) FROM tax_print_requests WHERE workspace=$1',[workspace])).rows[0].count),2);
 }finally{await pool.query('DELETE FROM tax_print_requests WHERE workspace=$1',[workspace]).catch(()=>{});await pool.query('DELETE FROM tax_print_archive WHERE workspace=$1',[workspace]).catch(()=>{});await pool.end();}
});
