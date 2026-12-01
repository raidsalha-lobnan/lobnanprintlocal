import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {buildReturnEffectsFromSnapshot} from '../atomic-return-validation.mjs';
import {commitMiniReturn} from '../telegram-mini-returns.mjs';
const url=process.env.TEST_DATABASE_URL;
test('PostgreSQL: linked returns, exact ledger effects, replay, conflicting quantities and independent numbers',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 const workspace='ci-return-'+crypto.randomUUID();
 const now='2026-12-01T12:00:00Z';
 const svc=new SyncService(pool);
 const customer={id:'customer',code:'CUST-0002',name:'Customer',type:'customer',balance:99};
 const supplier={id:'supplier',code:'SUP-0001',name:'Supplier',type:'supplier',balance:-110};
 const accounts=[['4101','revenue',90],['2103','liability',-1],['1301','asset',25],['1302','asset',100],['5101','expense',25],['1201','asset',99],['2101','liability',110],['1101','asset',100],['1102','asset',100]].map(([code,type,balance])=>({id:'account-'+code,code,type,balance,name:code}));
 const sale={id:'sale',invoiceNumber:'INV-00000001',date:'2026-12-01',customerId:'customer',counterpartyId:'customer',counterpartyType:'customer',customerName:'Customer',branchId:'b1',isAccountingPosted:true,items:[{itemId:'paper',itemName:'Paper',quantity:5,unitPrice:20,discount:10}],subtotal:100,discountTotal:10,taxRate:10,taxAmount:9,totalAmount:99,exchangeRate:1,currency:'ILS',costPostingEvidence:{version:1,kind:'posted_cogs',physicalItemCount:1,totalCost:25,source:'atomic_pos_stock_movements'}};
 const purchase={id:'purchase',invoiceNumber:'PUR-00000001',date:'2026-12-01',supplierId:'supplier',supplierName:'Supplier',counterpartyType:'supplier',counterpartyId:'supplier',branchId:'b1',warehouseId:'w1',warehouseName:'Main',items:[{itemId:'paper',itemName:'Paper',quantity:10,unitPrice:10,total:100,tax:10}],subtotal:100,taxRate:10,taxAmount:10,totalAmount:110,currency:'ILS',currencySymbol:'₪',exchangeRate:1};
 const stock={id:'paper',code:'PRI-00001',name:'Paper',category:'print_raw',stockQuantity:10,warehouseStock:{w1:10},purchasePrice:10};
 const cash={id:'treasury-cash-main',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',isDefault:true,balance:100,currencyBalances:{ILS:100},transactions:[]};
 const bank={id:'bank',name:'Bank',accountCode:'CASH-1102',type:'bank_account',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]};
 const seed=async(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[workspace,e,v.id,v]);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  await seed('parties',customer);await seed('parties',supplier);
  for(const a of accounts)await seed('accounts',a);
  await seed('branches',{id:'b1',name:'Main',status:'active'});
  await seed('warehouses',{id:'w1',name:'Main',branchId:'b1',status:'active'});
  await seed('inventory',stock);await seed('invoices',sale);await seed('purchases',purchase);
  await seed('stockMovements',{id:'source-movement',itemId:'paper',sourceInvoiceId:'sale',type:'out_sale',referenceType:'pos_invoice',quantity:5,totalValue:25,warehouseId:'w1',branchId:'b1'});
  await seed('treasuries',cash);await seed('treasuries',bank);
  const command=async(entity,id,quantity,settlementType='credit_balance',treasuryAccountCode)=>svc.withTx(async client=>{
   const doc={id,postingVersion:2,date:'2026-12-01',createdAt:now,[entity==='salesReturns'?'invoiceId':'purchaseInvoiceId']:entity==='salesReturns'?'sale':'purchase',items:[{itemId:'paper',quantity}],settlementType,treasuryAccountCode};
   const {expected,byKey}=await buildReturnEffectsFromSnapshot(client,workspace,{entity,id,value:doc});
   return {id:'test-'+id,workspaceId:workspace,changes:expected.map(c=>({...c,expectedVersion:Number(byKey.get(c.entity+'\u001f'+c.id)?.version||0)}))};
  });
  const first=await command('salesReturns','srn-first',2);
  const stale=await command('salesReturns','srn-stale',4);
  const forged=structuredClone(first);forged.id='forged';forged.changes.find(c=>c.entity==='parties').value.balance=1;
  await assert.rejects(svc.push(workspace,forged),/RETURN_EFFECT_MISMATCH/);
  const r=await svc.push(workspace,first);
  assert.equal(r.changes.find(c=>c.entity==='salesReturns').value.returnNumber,'SRN-00000001');
  assert.deepEqual(await svc.push(workspace,first),r);
  await assert.rejects(svc.push(workspace,stale),/RETURN_RECALCULATION_FAILED|RETURN_QUANTITY_EXCEEDS_SOURCE|RETURN_EFFECT_MISMATCH/);
  const second=await command('purchaseReturns','prn-first',3,'bank_refund','CASH-1102');
  const p=await svc.push(workspace,second);
  assert.equal(p.changes.find(c=>c.entity==='purchaseReturns').value.returnNumber,'PRN-00000001');
  const snapshot=(await svc.bootstrap(workspace)).records;
  const get=(entity,id)=>snapshot.find(c=>c.entity===entity&&c.id===id)?.value;
  assert.equal(get('inventory','paper').stockQuantity,9);
  assert.equal(get('parties','customer').balance,59.4);
  assert.equal(get('parties','supplier').balance,-110);
  assert.equal(get('treasuries','bank').balance,133);
  assert.equal(get('accounts','account-5101').balance,15);
  assert.equal(get('accounts','account-1301').balance,35);
  assert.equal(snapshot.filter(c=>c.entity==='salesReturns').length,1);
  assert.equal(snapshot.filter(c=>c.entity==='purchaseReturns').length,1);
  assert.equal(snapshot.filter(c=>c.entity==='journalEntries').length,2);
  for(const row of snapshot.filter(c=>c.entity==='journalEntries'))assert.equal(Math.round(row.value.lines.reduce((s,l)=>s+l.debit-l.credit,0)*100),0);
  // Real Telegram worker uses the same PostgreSQL transaction and idempotent receipt.
  const service={workspace,pool,syncService:svc},auth={user:{id:'tester'},access:{profile:{id:'tester'},can:()=>true,canRead:()=>true,canChange:()=>true}};
  for(const [kind,sourceId,expectedTotal,prefix] of [['saleReturn','sale',19.8,'SRN'],['purchaseReturn','purchase',11,'PRN']]){
   const draftId=crypto.randomUUID(),body={documentType:kind,sourceId,date:'2026-12-01',items:[{itemId:'paper',quantity:1}],expectedTotal,settlementType:'credit_balance'};
   await pool.query("INSERT INTO sync_telegram_pos_drafts(workspace,draft_id,telegram_user_id,app_user_id,body) VALUES($1,$2,$3,$4,$5)",[workspace,draftId,'123','tester',body]);
   const run=()=>svc.withTx(async client=>{const draft=(await client.query('SELECT * FROM sync_telegram_pos_drafts WHERE workspace=$1 AND draft_id=$2 FOR UPDATE',[workspace,draftId])).rows[0];return commitMiniReturn(service,client,auth,draftId,draft)});
   const committed=await run();assert.equal(committed.invoiceNumber,prefix+'-00000002');assert.equal(committed.totalAmount,expectedTotal);
   const replay=await run();assert.equal(replay.alreadyPosted,true);assert.equal(replay.invoiceId,committed.invoiceId);
  }
 }finally{await pool.end();}
});
