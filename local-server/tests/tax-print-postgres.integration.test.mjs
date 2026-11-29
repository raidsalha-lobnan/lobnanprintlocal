import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {taxSave,taxList,taxGet} from '../tax-print-archive.mjs';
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
  const otherDeviceList=await taxList(pool,workspace,access);assert.equal(otherDeviceList.next,'000552');assert.equal(otherDeviceList.records[0].id,winner.record.id);
  assert.deepEqual(await taxGet(pool,workspace,winner.record.id,access),winner.record);
  const next={requestId:crypto.randomUUID(),record:make('000552')};
  await taxSave(pool,workspace,next,'actor-b',access);
  const edit={requestId:crypto.randomUUID(),expectedUpdatedAt:winner.record.updatedAt,record:{...winner.record,updatedAt:'2026-11-29T12:00:00.000Z',data:{...winner.record.data,customer:'تعديل'}}};
  const otherActor=actor==='actor-a'?'actor-b':'actor-a';
  await taxSave(pool,workspace,edit,otherActor,access);
  assert.deepEqual(await taxGet(pool,workspace,winner.record.id,access),edit.record);
  assert.equal((await taxList(pool,workspace,access)).records.find(x=>x.id===winner.record.id).customer,'تعديل');
  await assert.rejects(taxSave(pool,workspace,{...edit,requestId:crypto.randomUUID()},actor,access),/TAX_RECORD_CHANGED/);
  const list=await taxList(pool,workspace,access);assert.equal(list.records.length,2);assert.equal(list.next,'000553');
  for(const table of ['sync_records','sync_events','sync_commands','invoice_claims'])assert.equal(Number((await pool.query('SELECT count(*) FROM '+table+' WHERE workspace=$1',[workspace])).rows[0].count),0);
 }finally{await pool.query('DELETE FROM tax_print_requests WHERE workspace=$1',[workspace]).catch(()=>{});await pool.query('DELETE FROM tax_print_archive WHERE workspace=$1',[workspace]).catch(()=>{});await pool.end();}
});
