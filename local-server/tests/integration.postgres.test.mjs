import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
const url=process.env.TEST_DATABASE_URL;
test('real PostgreSQL: concurrent invoice allocation, retry safety, and rollback', {skip:!url}, async()=>{
 const pool=new pg.Pool({connectionString:url,max:10});
 try {
  const ddl=await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8');
  await pool.query(ddl);
  const workspace='ci-'+crypto.randomUUID();
  const svc=new SyncService(pool);
  const make=(i)=>({id:'command-'+i,workspaceId:workspace,changes:[{entity:'invoices',id:'invoice-'+i,expectedVersion:0,value:{id:'invoice-'+i,invoiceNumber:'TEMP-'+i}}]});
  const commands=Array.from({length:15},(_,i)=>make(i));
  const receipts=await Promise.all(commands.map(c=>svc.push(workspace,c)));
  const numbers=receipts.map(r=>r.changes[0].value.invoiceNumber);
  assert.equal(new Set(numbers).size,15,'no duplicate official invoice numbers');
  assert.deepEqual([...numbers].sort(),Array.from({length:15},(_,i)=>'INV-'+String(i+1).padStart(8,'0')),'gap-free allocation');
  assert.equal(await svc.head(workspace),15);
  assert.deepEqual(await svc.push(workspace,commands[0]),receipts[0],'re-sending command does not create a second invoice');
  assert.equal(await svc.head(workspace),15,'retry does not advance event cursor');
  const bad={id:'failing-transaction',workspaceId:workspace,changes:[
   {entity:'parties',id:'not-committed',expectedVersion:0,value:{id:'not-committed',code:'CUST-CI-ROLLBACK',name:'Transient'}},
   {entity:'invoices',id:'invoice-0',expectedVersion:0,value:{id:'invoice-0',invoiceNumber:'TEMP-stale'}}
  ]};
  await assert.rejects(svc.push(workspace,bad),e=>e.message==='VERSION_CONFLICT');
  assert.equal(await svc.head(workspace),15,'failed transaction cannot advance cursor');
  const snap=await svc.bootstrap(workspace);
  assert.equal(snap.records.some(r=>r.id==='not-committed'),false,'failed transaction rolls back all rows');
  assert.equal(snap.cursor.sequence,15);
  assert.equal((await svc.pull(workspace,0,100)).length,15);
 } finally {await pool.end();}
});

test('real PostgreSQL: purchase numbers share a central lock with sales; retries and rollback preserve claims', {skip:!url}, async()=>{
 const pool=new pg.Pool({connectionString:url,max:10});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-purchase-number-'+crypto.randomUUID();
  const svc=new SyncService(pool);
  // This fixture exists only in the isolated CI database, never production.
  await pool.query('INSERT INTO sync_workspaces(id,next_invoice) VALUES($1,906)',[workspace]);
  const make=i=>{
   const id='pur-'+i,n='TEMP-PUR-'+id;
   return {id:'purchase-'+i,workspaceId:workspace,changes:[
    {entity:'purchases',id,expectedVersion:0,value:{id,invoiceNumber:n,totalAmount:10,paidAmount:0}},
    {entity:'journalEntries',id:'je-'+id,expectedVersion:0,value:{id:'je-'+id,entryNumber:'JE-'+n,referenceType:'purchase',referenceId:id,description:'Purchase '+n,lines:[{accountCode:'1301',debit:10,credit:0},{accountCode:'2101',debit:0,credit:10}]}},
    {entity:'stockMovements',id:'sm-'+id+'-sku',expectedVersion:0,value:{id:'sm-'+id+'-sku',referenceType:'purchase',referenceNumber:n,itemId:'sku',type:'in_purchase',quantity:1}}
   ]};
  };
  const sale={id:'new-sale',workspaceId:workspace,changes:[{entity:'invoices',id:'sale',expectedVersion:0,value:{id:'sale',invoiceNumber:'TEMP-sale'}}]};
  const cmds=Array.from({length:8},(_,i)=>make(i));
  const [salesReceipt,...receipts]=await Promise.all([svc.push(workspace,sale),...cmds.map(c=>svc.push(workspace,c))]);
  assert.equal(salesReceipt.changes[0].value.invoiceNumber,'INV-00000907');
  const numbers=receipts.map(r=>r.changes.find(c=>c.entity==='purchases').value.invoiceNumber);
  assert.deepEqual([...numbers].sort(),Array.from({length:8},(_,i)=>'PUR-'+String(i+1).padStart(8,'0')));
  for(const [i,r] of receipts.entries()){
   const doc=r.changes.find(c=>c.entity==='purchases').value;
   const journal=r.changes.find(c=>c.entity==='journalEntries').value;
   const movement=r.changes.find(c=>c.entity==='stockMovements').value;
   assert.equal(journal.referenceId,doc.id);assert.equal(journal.entryNumber,'JE-'+doc.invoiceNumber);
   assert.equal(movement.referenceId,doc.id);assert.equal(movement.referenceNumber,doc.invoiceNumber);
   assert.deepEqual(await svc.push(workspace,cmds[i]),r);
  }
  const bad=make('bad');bad.changes[1].expectedVersion=1;
  await assert.rejects(svc.push(workspace,bad));
  const next=await svc.push(workspace,make('next'));
  assert.equal(next.changes.find(c=>c.entity==='purchases').value.invoiceNumber,'PUR-00000009');
  const claimRows=await pool.query("SELECT invoice_number,invoice_id FROM invoice_claims WHERE workspace=$1",[workspace]);
  assert.equal(claimRows.rows.length,10);assert.ok(!claimRows.rows.some(c=>c.invoice_id==='pur-bad'));
  const snapshot=await svc.bootstrap(workspace);
  assert.equal(snapshot.records.filter(r=>r.entity==='purchases').length,9);
 }finally{await pool.end();}
});

test('real PostgreSQL: catalog registry evolves without changing SKU identity and unit rename preserves financial data', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query(await fs.readFile(new URL('../catalog-registry-v2.sql',import.meta.url),'utf8'));
  const {stableJson}=await import('../settings-field-patch.mjs');
  const workspace='ci-registry-'+crypto.randomUUID(),svc=new SyncService(pool);
  const cats=[{id:'print_raw',name:'Printing',prefix:'PRI'},{id:'stationery',name:'Stationery',prefix:'BOK'},{id:'office_supplies',name:'Accessories',prefix:'ACC'}];
  const units=[{id:'unit-ea',code:'u_ea',name:'Piece',symbol:'EA',calculationType:'unit'}];
  const stock={id:'item-existing',name:'Paper',category:'print_raw',code:'PRI-00001',unit:'EA',stockQuantity:7,purchasePrice:4,sellingPrice:9};
  const historical={id:'old-invoice',invoiceNumber:'INV-0001',items:[{itemId:stock.id,unit:'EA',quantity:1,total:9}],totalAmount:9};
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  await pool.query("INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'settings','global',1,$2),($1,'invoices','old-invoice',1,$3)",[workspace,{id:'global',categories:cats,unitsOfMeasure:units},historical]);
  await pool.query("INSERT INTO sync_catalog_admin_migrations(workspace,migration_id,backup_file,summary) VALUES($1,'catalog-pri-bok-acc-2026-11-10-v2-105','ci-only','{}')",[workspace]);
  await pool.query("INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'inventory',$2,1,$3)",[workspace,stock.id,stock]);
  const patch=(id,field,old,value,version)=>({id,workspaceId:workspace,changes:[{entity:'settings',id:'global',expectedVersion:version,value:{id:'global',_settingsPatchV1:true,changes:{[field]:value},before:{[field]:crypto.createHash('sha256').update(stableJson(old)).digest('hex')}}}]});
  const added=[...cats.map(c=>c.id==='print_raw'?{...c,name:'Print Shop'}:c),{id:'category-books',name:'Books',prefix:'BKS'}];
  const one=await svc.push(workspace,patch('registry-one','categories',cats,added,1));
  const registered=one.changes[0].value.categories;
  assert.deepEqual(registered,added.map((c,i)=>({...c,serialNumber:i+1})));
  const changed=registered.map(c=>c.id==='category-books'?{...c,prefix:'LIB'}:c);
  await svc.push(workspace,patch('registry-two','categories',registered,changed,2));
  const newItem={id:'item-books',name:'Book',category:'category-books',code:'LIB-00001',unit:'EA',stockQuantity:0,purchasePrice:2,sellingPrice:3};
  await svc.push(workspace,{id:'new-book',workspaceId:workspace,changes:[{entity:'inventory',id:newItem.id,expectedVersion:0,value:newItem}]});
  const bad=changed.map(c=>c.id==='category-books'?{...c,prefix:'BKS'}:c);
  await assert.rejects(svc.push(workspace,patch('bad-prefix','categories',changed,bad,3)),/CATALOG_USED_PREFIX_IMMUTABLE/);
  await assert.rejects(pool.query("UPDATE sync_records SET value=jsonb_set(value,'{categories}',$2::jsonb) WHERE workspace=$1 AND entity='settings' AND record_id='global'",[workspace,JSON.stringify(bad)]),/CATALOG_USED_PREFIX_IMMUTABLE/);
  const renamed=[{...units[0],name:'Single piece',symbol:'PC'}];
  const receipt=await svc.push(workspace,patch('unit-rename','unitsOfMeasure',units,renamed,3));
  assert.equal(receipt.changes.length,3);
  assert.equal(receipt.changes[0].value.unitsOfMeasure[0].serialNumber,1);
  const snapshot=(await svc.bootstrap(workspace)).records;
  const current=snapshot.find(r=>r.id===stock.id).value;
  assert.deepEqual(current,{...stock,unit:'Single piece',unitId:'unit-ea',unitCode:'u_ea',unitCalculationType:'unit'});
  assert.deepEqual(snapshot.find(r=>r.id===historical.id).value,historical);
  assert.equal(snapshot.find(r=>r.id===newItem.id).value.code,'LIB-00001');
  assert.deepEqual(await svc.push(workspace,patch('unit-rename','unitsOfMeasure',units,renamed,3)),receipt);
 }finally{await pool.end();}
});

test('daily usage isolates workspaces and persists counters across server restarts',{skip:!url},async()=>{
 const {dailyUsage}=await import('../daily-usage.mjs');
 const pool=new pg.Pool({connectionString:url});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='usage-'+crypto.randomUUID(),other=workspace+'-other';
  await pool.query('INSERT INTO sync_workspaces(id) VALUES ($1),($2)',[workspace,other]);
  for(const id of [workspace,other]){
   await pool.query(`INSERT INTO sync_events(workspace,sequence,command_id,changes,committed_at)
    VALUES ($1,1,'bundle',$2,'2026-12-16T08:01:00Z'),($1,2,'old',$2,'2026-12-16T07:59:00Z')`,
    [id,JSON.stringify([{entity:'invoices',version:1,value:{}},{entity:'invoices',version:2,value:{}},{entity:'parties',version:3,value:null}])]);
  }
  const now=()=>new Date('2026-12-16T09:00:00Z');
  for(const id of [workspace,workspace,other]){
   const meter=dailyUsage(pool,id,now);
   meter.observe('/api/v1/head','GET',200,{},12);
   meter.recordTraffic('read','head',true,10);
   await meter.flush();
  }
  const {days}=await dailyUsage(pool,workspace,now).report();
  assert.equal(days.length,31);
  const d=days[0];
  assert.deepEqual([d.day,d.created,d.updated,d.deleted,d.writes,d.reads],['2026-12-16',1,1,1,2,2]);
  assert.deepEqual(d.entities.invoices,{created:1,updated:1,deleted:0});
  assert.equal(d.entities.parties.deleted,1);
  assert.equal(d.traffic.reduce((n,b)=>n+b.success,0),2);
  assert.equal(d.readReady,false);
  assert.equal(days[1].writes,2);
  assert.equal(days[1].reads,null);
  assert.equal(days[2].writes,0);
 }finally{await pool.end();}
});

test('real PostgreSQL: resumable picture-heavy purchase commits all effects exactly once after full reassembly',{skip:!url},async()=>{
 const {stageSyncPart,receivedSyncParts,commitSyncParts,identifyChunkedRequest,PUSH_PART_BYTES}=await import('../chunked-sync-ingest.mjs');
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-chunked-'+crypto.randomUUID(), actor='ci-cashier',svc=new SyncService(pool);
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  const id='pur-images',n='TEMP-PUR-'+id;
  const photos='data:image/jpeg;base64,'+'x'.repeat(2_590_000);
  const request={id:'purchase-with-images',workspaceId:workspace,changes:[
   {entity:'purchases',id,expectedVersion:0,value:{id,invoiceNumber:n,totalAmount:10,paidAmount:0,imageThumbnail:photos}},
   {entity:'journalEntries',id:'je-'+id,expectedVersion:0,value:{id:'je-'+id,entryNumber:'JE-'+n,referenceType:'purchase',referenceId:id,description:'Purchase '+n,lines:[{accountCode:'1301',debit:10,credit:0},{accountCode:'2101',debit:0,credit:10}]}},
   {entity:'stockMovements',id:'sm-'+id+'-sku',expectedVersion:0,value:{id:'sm-'+id+'-sku',referenceType:'purchase',referenceNumber:n,itemId:'sku',type:'in_purchase',quantity:1}}
  ]};
  const bytes=Buffer.from(JSON.stringify({workspaceId:workspace,kind:'push',request}));
  const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  const manifest={commandId:'v2-'+sha256,sha256,totalParts:Math.ceil(bytes.length/PUSH_PART_BYTES)};
  const stage=index=>stageSyncPart(pool,workspace,actor,{...manifest,index,
    dataBase64:bytes.subarray(index*PUSH_PART_BYTES,(index+1)*PUSH_PART_BYTES).toString('base64')});
  const submit=()=>commitSyncParts(pool,workspace,actor,manifest,
    async envelope=>assert.deepEqual(envelope.request,request),
    envelope=>svc.push(workspace,envelope.request,actor),identifyChunkedRequest);
  await stage(0);
  assert.deepEqual(await receivedSyncParts(pool,workspace,actor,manifest),{received:[0]});
  await assert.rejects(submit,/SYNC_PARTS_INCOMPLETE/);
  assert.equal(await svc.head(workspace),0);
  for(let i=1;i<manifest.totalParts;i++)await stage(i);
  const receipt=await submit();
  assert.equal(receipt.changes.length,3);
  assert.equal(receipt.changes.find(c=>c.entity==='purchases').value.imageThumbnail,photos);
  assert.equal(await svc.head(workspace),1);
  // Simulate loss of the final HTTP reply after PostgreSQL committed. The
  // chunks may have been cleaned, but the financial receipt is idempotent.
  for(let i=0;i<manifest.totalParts;i++)await stage(i);
  assert.deepEqual(await submit(),receipt);
  assert.equal(await svc.head(workspace),1);
  const snapshot=await svc.bootstrap(workspace);
  assert.equal(snapshot.records.filter(c=>c.entity==='purchases').length,1);
  assert.equal(snapshot.records.filter(c=>c.entity==='journalEntries').length,1);
  assert.equal(snapshot.records.filter(c=>c.entity==='stockMovements').length,1);
 }finally{await pool.end();}
});
