import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
import {buildNewAtomicPosSale} from '../atomic-pos-builder.compiled.mjs';
import {loadDeletedInvoiceAuditProof} from '../deleted-invoice-audit-proof.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
test('isolated PostgreSQL: production approval, sale, changed recipe, historic edit, idempotency and deletion preserve original evidence',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-production-'+crypto.randomUUID(),svc=new SyncService(pool);
  const push=(id,changes,extra={})=>svc.push(workspace,{id,workspaceId:workspace,changes,...extra});
  const snapshot=async()=> (await svc.bootstrap(workspace)).records;
  const item=(id,code,price)=>({id,code,name:id,category:'print_raw',barcode:'',unit:'piece',stockQuantity:0,warehouseStock:{wh:0},warehouseStocks:{main:0},purchasePrice:price,sellingPrice:100,minAlertQuantity:0});
  const blank=item('blank','PRI-0001',70),ink=item('ink','PRI-0002',100),paper=item('paper','PRI-0003',50),printed=item('printed','PRI-0004',0);
  const party={id:'p',code:'CUST-0002',name:'Customer',type:'customer',balance:0};
  await push('seed',[
   record('parties','p',party),...([blank,ink,paper,printed].map(v=>record('inventory',v.id,v))),
   record('warehouses','wh',{id:'wh',name:'main',status:'active',branchId:'b1'}),
   record('roles','admin',{id:'admin',code:'SYS_ADMIN',permissions:{view:true,view_pos:true,view_invoices:true,edit:true,soft_delete:true,view_inventory:true}}),
   ...[['1201','asset'],['4101','revenue'],['5101','expense'],['1301','asset']].map(([code,type])=>record('accounts','acc-'+code,{id:'acc-'+code,code,name:code,type,balance:0}))
  ]);
  const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'admin',allowedBranchIds:['b1']});
  const components=[{itemId:'blank',inputQuantity:1,outputQuantity:1,standardUnitCost:70},{itemId:'ink',inputQuantity:1,outputQuantity:1000,standardUnitCost:100,estimatedCostPerOutput:.1},{itemId:'paper',inputQuantity:1,outputQuantity:100,standardUnitCost:50}];
  const v1={itemId:'printed',versionId:'v1',effectiveAt:new Date(Date.now()-1000).toISOString(),components};
  let rows=await snapshot(),p=rows.find(x=>x.id==='printed');
  await push('approve-v1',[record('inventory','printed',{...p.value,productionRecipeDraft:components,productionCostVersions:[v1]},p.version)]);
  rows=await snapshot();const get=id=>rows.find(x=>x.id===id);
  const createdAt=new Date().toISOString();
  const {posting}=buildNewAtomicPosSale({invoiceId:'inv-pos-production-pg',commandId:'post-production',createdAt,items:[{item:get('printed').value,quantity:10,unitPrice:100}],customerId:'p',customerName:'Customer',paymentMethod:'credit',options:{branchId:'b1',warehouse:'main'},vatRate:0,inventory:rows.filter(r=>r.entity==='inventory'),parties:rows.filter(r=>r.entity==='parties')});
  const changes=[posting.invoice,...posting.journals,...posting.stockMovements,...posting.partyChanges,...posting.inventoryChanges].map(c=>({...c,expectedVersion:get(c.id)?.version||0}));
  const receipt=await push('post-production',changes,{atomicInvoiceId:posting.invoiceId});
  assert.deepEqual(await push('post-production',changes,{atomicInvoiceId:posting.invoiceId}),JSON.parse(JSON.stringify(receipt)));
  rows=await snapshot();assert.equal(get('printed').value.stockQuantity,0);assert.equal(get('blank').value.stockQuantity,-10);assert.equal(get('ink').value.stockQuantity,-.01);assert.equal(get('acc-5101').value.balance,706);
  const sale=get(posting.invoiceId),original=structuredClone(sale.value);
  const oldMovements=rows.filter(r=>r.entity==='stockMovements').map(r=>structuredClone(r));
  const changed=components.map(c=>c.itemId==='ink'?{...c,estimatedCostPerOutput:2}:c);
  p=get('printed');const v2={itemId:'printed',versionId:'v2',effectiveAt:new Date(Math.max(Date.now(),Date.parse(createdAt)+1)).toISOString(),components:changed};
  await push('approve-v2',[record('inventory','printed',{...p.value,productionRecipeDraft:changed,productionCostVersions:[v1,v2]},p.version)]);
  rows=await snapshot();assert.deepEqual(get(posting.invoiceId).value,original);assert.deepEqual(rows.filter(r=>r.entity==='stockMovements'),oldMovements);
  const proposed={...original,items:original.items.map(l=>({...l,quantity:20,total:2000})),subtotal:2000,totalAmount:2000,baseTotalAmount:2000,remainingAmount:2000,baseRemainingAmount:2000};
  const rev={commandId:'rev-production',invoiceId:posting.invoiceId,expectedVersion:sale.version,proposed};
  const revised=await revisePostedInvoice(svc,workspace,rev,'u1',access);
  assert.deepEqual(await revisePostedInvoice(svc,workspace,rev,'u1',access),JSON.parse(JSON.stringify(revised)));
  rows=await snapshot();assert.equal(get('blank').value.stockQuantity,-20);assert.equal(get('acc-5101').value.balance,1412);assert.equal(get(posting.invoiceId).value.productionCostBasis.printed.versionId,'v1');
  const deletion={commandId:'delete-production',invoiceId:posting.invoiceId,expectedVersion:get(posting.invoiceId).version,confirmed:true};
  await revisePostedInvoice(svc,workspace,deletion,'u1',access,{deleteConfirmed:true});
  rows=await snapshot();assert.equal(get('blank').value.stockQuantity,0);assert.equal(get('ink').value.stockQuantity,0);assert.equal(get('paper').value.stockQuantity,0);assert.equal(get('acc-5101').value.balance,0);assert.equal(get('acc-1201').value.balance,0);
  for(const old of oldMovements)assert.deepEqual(get(old.id).value,old.value);
  const data={invoices:rows.filter(r=>r.entity==='invoices'&&r.value).map(r=>({...r,record_id:r.id})),journalEntries:rows.filter(r=>r.entity==='journalEntries').map(r=>({...r,record_id:r.id})),stockMovements:rows.filter(r=>r.entity==='stockMovements').map(r=>({...r,record_id:r.id}))};
  const proof=await loadDeletedInvoiceAuditProof(pool,workspace,data);assert.equal(proof.length,1);assert.equal(proof[0].netStock,0);
 }finally{await pool.end()}
});
