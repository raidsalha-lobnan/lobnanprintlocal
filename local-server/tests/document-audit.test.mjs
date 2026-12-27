import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readDocumentAudit,validateDocumentAudit} from '../document-audit.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {AUDIT_ENTITIES,auditCanonical,auditSummary,taxAuditValue} from '../document-audit-projection.mjs';

const req={query:'INV-1',entities:['invoices','vouchers','taxInvoices'],keys:[{entity:'invoices',id:'local-id'}]};
const invoice={id:'local-id',invoiceNumber:'NEW-1',branchId:'b1',companyId:'c1',totalAmount:500,items:[{price:500}]};
const access=await resolveAccess({query:async()=>({rows:[{value:{code:'AUDITOR',permissions:{view:true,view_accounting:true,view_invoices:true}}}]})},'w',{id:'u',roleId:'r',status:'active',companyId:'c1',allowedBranchIds:['b1']});
const hash=v=>createHash('sha256').update(auditCanonical(v)).digest('hex');
test('reject arbitrary entities, malformed keys and insufficient permissions before connecting',async()=>{
 for(const bad of [{...req,query:'x'},{...req,entities:['users']},{...req,keys:[{entity:'users',id:'x'}]},{...req,keys:Array(26).fill(req.keys[0])}])assert.throws(()=>validateDocumentAudit(bad),/INVALID_DOCUMENT_AUDIT_QUERY/);
 await assert.rejects(readDocumentAudit({connect(){assert.fail('connected without permission');}},'w',{can:()=>false},req),/DOCUMENT_AUDIT_PERMISSION_DENIED/);
});
test('bounded exact-ID lookup, permission filter, read-only transaction and bound search',async()=>{
 const calls=[];let released=false;
 const pool={connect:async()=>({release(){released=true;},async query(sql,params=[]){
  calls.push([sql,params]);
  if(sql.includes('FROM unnest'))return {rows:[{entity:'invoices',record_id:'local-id',version:'7',value:invoice},{entity:'invoices',record_id:'forbidden',version:'8',value:{...invoice,branchId:'b2'}}]};
  return {rows:[]};
 }})};
 const result=await readDocumentAudit(pool,'w',access,{...req,query:"' OR 1=1 --"});
 assert.equal(result.readOnly,true);assert.equal(result.source,'postgresql');
 assert.equal(result.records.length,1);assert.equal(result.records[0].fingerprint,hash(invoice));
 assert.equal(result.records[0].version,7);assert.equal(result.records[0].summary.number,'NEW-1');
 assert.equal(calls[0][0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 assert.equal(calls.at(-1)[0],'COMMIT');assert.ok(released);
 assert.ok(calls.every(([sql])=>!/^\s*(UPDATE|INSERT|DELETE|ALTER|TRUNCATE)/i.test(sql)));
 assert.ok(calls.some(([sql,p])=>sql.includes('LIMIT 26')&&p.includes("' OR 1=1 --")&&!sql.includes("' OR 1=1 --")));
});
test('failure rolls back and releases connection',async()=>{
 const calls=[];let released=false;
 await assert.rejects(readDocumentAudit({connect:async()=>({release(){released=true;},async query(sql){calls.push(sql);if(sql.startsWith('SELECT'))throw Error('timeout');return {rows:[]};}})},'w',access,req),/timeout/);
 assert.equal(calls.at(-1),'ROLLBACK');assert.equal(released,true);
});
test('summary and full-content hash detect changes without confusing document types',()=>{
 assert.equal(auditSummary('salesReturns','r',{returnNumber:'SR-1',invoiceNumber:'INV-1'}).number,'SR-1');
 assert.equal(auditSummary('journalEntries','j',{lines:[{debit:40,credit:0},{debit:0,credit:40}]}).debit,40);
 assert.equal(hash({...invoice,token:'secret'}),hash(invoice));
 assert.notEqual(hash({...invoice,items:[{price:501}]}),hash(invoice));
 const tax={id:'t',data:{customer:'x'},serial:'123',totalCents:500,updatedAt:'2026-12-01T00:00:00.000Z'};
 assert.equal(hash(taxAuditValue({...tax,renderedPng:'first'})),hash(taxAuditValue({...tax,renderedPng:'other'})));
});
test('real PostgreSQL: isolated fixtures, all document kinds and no cross-workspace or branch disclosure', {skip:!process.env.TEST_DATABASE_URL},async()=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
 const client=await pool.connect();
 try{
  await client.query('CREATE TEMP TABLE sync_records(workspace text,entity text,record_id text,version bigint,value jsonb,PRIMARY KEY(workspace,entity,record_id))');
  await client.query('CREATE TEMP TABLE tax_print_archive(workspace text,id text,serial text,serial_num bigint,payload jsonb,PRIMARY KEY(workspace,id))');
  const role=await resolveAccess({query:async()=>({rows:[{value:{code:'AUDITOR',permissions:{view:true,view_accounting:true,view_invoices:true,view_inventory:true}}}]})},'w',{id:'u',roleId:'r',status:'active',companyId:'c1',allowedBranchIds:['b1']});
  for(const e of AUDIT_ENTITIES.filter(e=>e!=='taxInvoices'))for(const [workspace,branch,company,id] of [['w','b1','c1','visible'],['w','b2','c1','hidden'],['w','b1','c2','other-company'],['other','b1','c1','other-workspace']])
   await client.query('INSERT INTO sync_records VALUES($1,$2,$3,7,$4)',[workspace,e,id,{id,branchId:branch,companyId:company,description:'audit needle',amount:100}]);
  await client.query('INSERT INTO sync_records VALUES($1,$2,$3,8,$4)',['w','invoices','local-id',invoice]);
  await client.query('INSERT INTO sync_records VALUES($1,$2,$3,9,NULL)',['w','invoices','deleted']);
  const tax={id:'tax-1',serial:'100',data:{customer:'audit needle',date:'2026-12-01'},totalCents:500,updatedAt:'2026-12-01T00:00:00.000Z',renderedPng:'large-secret-raster'};
  await client.query('INSERT INTO tax_print_archive VALUES($1,$2,$3,$4,$5)',['w',tax.id,tax.serial,100,tax]);
  await client.query('INSERT INTO tax_print_archive VALUES($1,$2,$3,$4,$5)',['other','tax-hidden','101',101,{...tax,id:'tax-hidden'}]);
  const original=(await client.query('SELECT * FROM sync_records ORDER BY workspace,entity,record_id')).rows;
  const p={connect:async()=>({query:(...args)=>client.query(...args),release(){}})};
  const result=await readDocumentAudit(p,'w',role,{query:'audit needle',entities:AUDIT_ENTITIES,keys:[{entity:'invoices',id:'local-id'},{entity:'invoices',id:'hidden'},{entity:'invoices',id:'deleted'}]});
  assert.equal(result.records.length,AUDIT_ENTITIES.length+1);
  assert.ok(result.records.every(r=>['visible','local-id','tax-1'].includes(r.id)));
  assert.equal(result.records.find(r=>r.id==='tax-1').fingerprint,hash(taxAuditValue(tax)));
  assert.ok(!JSON.stringify(result).includes('large-secret-raster'));
  assert.equal(result.records.find(r=>r.id==='local-id').fingerprint,hash(invoice));
  assert.deepEqual((await client.query('SELECT * FROM sync_records ORDER BY workspace,entity,record_id')).rows,original);
 }finally{client.release();await pool.end();}
});
