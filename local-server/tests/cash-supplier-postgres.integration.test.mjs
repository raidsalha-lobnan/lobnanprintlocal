import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import crypto from 'node:crypto';import pg from 'pg';
import {SyncService} from '../sync-service.mjs';import {ensureCashSupplier} from '../ensure-cash-supplier.mjs';
const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL: seed is idempotent, preserves original supplier, separate child and general guard',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 const service=new SyncService(pool),w='supplier-test-'+crypto.randomUUID();
 const push=(id,changes,actor=null)=>service.push(w,{id,workspaceId:w,changes},actor);
 const original={id:'existing',code:'SUPP-0001',name:'Existing vendor',type:'supplier',balance:-90};
 await push('seed-existing',[{entity:'parties',id:'existing',expectedVersion:0,value:original}]);
 const g=await ensureCashSupplier(service,w);
 assert.equal(g.created,true);assert.equal(g.code,'SUPP-0002');
 assert.equal((await ensureCashSupplier(service,w)).created,false);
 const child={id:'s1',code:'SUB-0001',type:'supplier',name:'Vendor A',isSubCustomer:true,parentPartyId:g.id,balance:0};
 await push('add-child',[{entity:'parties',id:child.id,expectedVersion:0,value:child}],'admin');
 await assert.rejects(push('duplicate-child',[{entity:'parties',id:'s2',expectedVersion:0,value:{...child,id:'s2',code:'SUB-0002'}}],'admin'),/SUB_SUPPLIER_ALREADY_EXISTS/);
 const rows=(await service.bootstrap(w)).records;
 assert.deepEqual(rows.find(r=>r.id==='existing').value,original);
 assert.equal(rows.find(r=>r.id===g.id).value.balance,0);
 assert.deepEqual(rows.find(r=>r.id===child.id).value,child);
 }finally{await pool.end();}
});
