import {listMiniRevisions,openMiniRevision,commitMiniRevision} from '../telegram-mini-revisions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {reviseCashierDocument} from '../cashier-document-revision.mjs';
import {deletePostedPurchase} from '../purchase-deletion-service.mjs';
import {buildReturnEffectsFromSnapshot} from '../atomic-return-validation.mjs';
import {buildPurchasePostingChanges} from '../purchase-revision-core.compiled.mjs';
import {readEffectiveCashierPosting} from '../cashier-revision-evidence.mjs';
const url=process.env.TEST_DATABASE_URL;
const access={can:()=>true,canRead:()=>true,canDeletePurchase:()=>true,profile:{id:'tester',fullName:'Tester'}};
const now='2026-12-01T12:00:00Z',date='2026-12-01';
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
async function fixture(pool){
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 const workspace='cashier-revision-'+crypto.randomUUID(),svc=new SyncService(pool);
 const push=(id,changes,extra={})=>svc.push(workspace,{id,workspaceId:workspace,changes,...extra});
 const accounts=[['4101','revenue'],['2103','liability'],['1301','asset'],['5101','expense'],['1201','asset'],['2101','liability'],['1101','asset'],['1102','asset'],['3101','equity'],['1104','asset']].map(([code,type])=>({id:'a-'+code,code,type,name:code,balance:code==='1101'||code==='1102'?500:code==='1301'?50:code==='3101'?1050:0}));
 const item={id:'paper',code:'PRI-00001',name:'Paper',category:'print_raw',stockQuantity:10,warehouseStock:{wh:10},warehouseStocks:{Main:10},purchasePrice:5,unit:'piece'};
 const supplier={id:'supplier',code:'SUP-0001',name:'Vendor',type:'supplier',balance:0},customer={id:'customer',code:'CUST-0002',name:'Buyer',type:'customer',balance:0};
 const treasury=(id,accountCode,type)=>({id,code:accountCode,accountCode,name:id,type,isDefault:type==='cash_box',status:'active',currency:'ILS',balance:500,currencyBalances:{ILS:500},transactions:[]});
 const cash=treasury('treasury-cash-main','CASH-1101','cash_box'),bank=treasury('bank','CASH-1102','bank_account');
 await push('seed',[record('branches','b1',{id:'b1',status:'active',name:'Main'}),record('warehouses','wh',{id:'wh',name:'Main',branchId:'b1',status:'active'}),record('parties',supplier.id,supplier),record('parties',customer.id,customer),record('inventory',item.id,item),...accounts.map(a=>record('accounts',a.id,a)),record('journalEntries','opening',{id:'opening',referenceType:'opening',lines:[{accountCode:'1101',debit:500,credit:0},{accountCode:'1102',debit:500,credit:0},{accountCode:'1301',debit:50,credit:0},{accountCode:'3101',debit:0,credit:1050}]})]);
 // Historical fixture: existing funded treasuries are seeded in this isolated DB, not via a new master-data command.
 for(const t of [cash,bank])await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[workspace,'treasuries',t.id,t]);
 const snapshot=async()=> (await svc.bootstrap(workspace)).records;
 const lookup=(rows,e,id)=>rows.find(r=>r.entity===e&&r.id===id);
 const get=async(e,id)=>lookup(await snapshot(),e,id)?.value;
 const postPurchase=async(id,q,price,paid)=>{
  const rows=await snapshot(),v=e=>rows.filter(r=>r.entity===e&&r.value).map(r=>r.value);
  const total=q*price,doc={id,invoiceNumber:'TEMP-'+id,date,createdAt:now,supplierId:supplier.id,supplierName:supplier.name,counterpartyId:supplier.id,counterpartyType:'supplier',branchId:'b1',warehouseId:'wh',warehouseName:'Main',items:[{itemId:'paper',itemName:'Paper',quantity:q,unitPrice:price,discount:0,tax:0,total}],subtotal:total,taxRate:0,taxAmount:0,totalAmount:total,paidAmount:paid,baseTotalAmount:total,basePaidAmount:paid,paymentMethod:paid?'cash':'credit',cashPaidAmount:paid,cashPaymentCurrency:'ILS',cashPaymentExchangeRate:1,cashTreasuryAccountCode:'CASH-1101',currency:'ILS',exchangeRate:1};
  const changes=buildPurchasePostingChanges({newPur:doc,groupedItems:new Map([['paper',{quantity:q,netCost:total}]]),stockValuesBase:new Map([['paper',total]]),inventory:v('inventory'),parties:v('parties'),accounts:v('accounts'),accountIds:new Map(v('accounts').map(a=>[a.code,a.id])),currencies:[],verifiedPayments:paid?[{kind:'cash',amount:paid,rate:1,currency:'ILS',treasuryCode:'CASH-1101',base:paid,treasury:v('treasuries').find(t=>t.id===cash.id)}]:[],baseTotalAmount:total,baseSubtotal:total,baseTaxAmount:0,unpaidBase:total-paid,now,warehouses:v('warehouses')});
  return push('post-'+id,changes.map(c=>({...c,expectedVersion:Number(lookup(rows,c.entity,c.id)?.version||0)})));
 };
 const postReturn=async(entity,id,sourceId,q,settlementType,treasuryAccountCode)=>{
  const changes=await svc.withTx(async client=>{
   const {expected,byKey}=await buildReturnEffectsFromSnapshot(client,workspace,{entity,id,value:{id,date,createdAt:now,[entity==='salesReturns'?'invoiceId':'purchaseInvoiceId']:sourceId,items:[{itemId:'paper',quantity:q}],settlementType,treasuryAccountCode}});
   return expected.map(c=>({...c,expectedVersion:Number(byKey.get(c.entity+'\u001f'+c.id)?.version||0)}));
  });
  return push('post-'+id,changes);
 };
 const revise=(req,a=access,actor='tester')=>reviseCashierDocument(svc,workspace,req,actor,a);
 return {workspace,svc,push,snapshot,get,postPurchase,postReturn,revise};
}
const purProposal=(quantity,unitPrice,bank=0)=>({date,counterpartyType:'supplier',counterpartyId:'supplier',warehouseId:'wh',currency:'ILS',exchangeRate:1,taxRate:0,overallDiscount:0,additionalCharges:0,items:[{itemId:'paper',quantity,unitPrice,discount:0,notes:'new'}],cash:{amount:0,currency:'ILS',rate:1,code:'CASH-1101'},bank:{amount:bank,currency:'ILS',rate:1,code:'CASH-1102'},notes:'amended'});
test('PostgreSQL purchase revisions reverse and reapply exact effects, preserve number, support repeated edits and deletion', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});try{
 const f=await fixture(pool),id='pur-test';
 await f.postPurchase(id,2,50,40);
 const original=await f.get('purchases',id);
 const req={entity:'purchases',documentId:id,commandId:'rev-1',expectedVersion:1,confirmed:true,proposed:purProposal(3,60,70)};
 const head=await f.svc.head(f.workspace);
 await assert.rejects(f.push('unsafe-edit',[record('purchases',id,{...original,notes:'unsafe'},1)]),/POSTED_PURCHASE_REQUIRES_SERVER_REVISION/);
 await assert.rejects(f.revise(req,{...access,can:()=>false}),/PERMISSION_DENIED/);
 await assert.rejects(f.revise({...req,expectedVersion:2}),/VERSION_CONFLICT/);
 await assert.rejects(f.revise({...req,proposed:purProposal(3,60,190)}),/PAYMENT_EXCEEDS/);
 assert.equal(await f.svc.head(f.workspace),head);
 const r=await f.revise(req);assert.equal(r.changes[0].value.invoiceNumber,original.invoiceNumber);
 assert.deepEqual(await f.revise(req),JSON.parse(JSON.stringify(r)));
 assert.equal(await f.svc.head(f.workspace),head+1);
 assert.equal((await f.get('inventory','paper')).stockQuantity,13);
 assert.equal((await f.get('parties','supplier')).balance,-110);
 assert.equal((await f.get('treasuries','treasury-cash-main')).balance,500);
 assert.equal((await f.get('treasuries','bank')).balance,430);
 assert.equal((await f.get('accounts','a-1301')).balance,230);
 assert.equal((await f.get('accounts','a-2101')).balance,110);
 const proof=await readEffectiveCashierPosting(pool,f.workspace,'purchases',id);
 assert.ok(proof.transactionIds.length===1&&proof.voucherIds.length===1);
 const r2=await f.revise({...req,commandId:'rev-2',expectedVersion:2,proposed:purProposal(4,60,70)});
 assert.equal(r2.changes.filter(c=>c.entity==='treasuries'||c.entity==='vouchers').length,0);
 assert.equal((await f.get('inventory','paper')).stockQuantity,14);
 assert.equal((await f.get('parties','supplier')).balance,-170);
 assert.equal((await f.get('treasuries','bank')).balance,430);
 assert.equal((await readEffectiveCashierPosting(pool,f.workspace,'purchases',id)).voucherIds[0],proof.voucherIds[0]);
 const notes=await f.revise({...req,commandId:'rev-notes',expectedVersion:3,proposed:{mode:'notes',notes:'description only'}});
 assert.equal(notes.changes.length,1);
 const outbox=(await pool.query("SELECT changes FROM sync_telegram_outbox WHERE workspace=$1 AND command_id='rev-notes'",[f.workspace])).rows[0];
 assert.equal(outbox.changes[0].cashierRevision,true);
 await deletePostedPurchase(f.svc,f.workspace,{commandId:'delete-after-revision',invoiceId:id,expectedVersion:4,confirmed:true},'tester',access);
 assert.equal(await f.get('purchases',id),null);
 assert.equal((await f.get('inventory','paper')).stockQuantity,10);
 assert.equal((await f.get('parties','supplier')).balance,0);
 assert.equal((await f.get('treasuries','bank')).balance,500);
 assert.equal((await f.get('accounts','a-1301')).balance,50);
 assert.equal((await f.get('accounts','a-2101')).balance,0);
 assert.equal((await f.get('journalEntries','je-'+id)).referenceType,'purchase');
 assert.equal((await pool.query("SELECT count(*)::int n FROM invoice_claims WHERE workspace=$1 AND invoice_number LIKE 'PUR-%'",[f.workspace])).rows[0].n,1);
 }finally{await pool.end();}
});
test('PostgreSQL purchase and sales return revisions enforce original quantities and correct settlement and cost', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});try{
 const f=await fixture(pool);
 await f.postPurchase('pur-source',10,10,0);
 await f.postReturn('purchaseReturns','prn-test','pur-source',3,'bank_refund','CASH-1102');
 const pr=await f.get('purchaseReturns','prn-test');
 const req={entity:'purchaseReturns',documentId:pr.id,commandId:'rev-pr',expectedVersion:1,confirmed:true,proposed:{date,items:[{itemId:'paper',quantity:4}],settlementType:'credit_balance',notes:'revised'}};
 await assert.rejects(f.revise({...req,proposed:{...req.proposed,items:[{itemId:'paper',quantity:11}]}}),/RETURN_RECALCULATION_FAILED/);
 const r=await f.revise(req);assert.equal(r.changes[0].value.returnNumber,pr.returnNumber);
 assert.equal((await f.get('inventory','paper')).stockQuantity,16);
 assert.equal((await f.get('parties','supplier')).balance,-60);
 assert.equal((await f.get('treasuries','bank')).balance,500);
 await f.revise({...req,commandId:'rev-pr2',expectedVersion:2,proposed:{...req.proposed,items:[{itemId:'paper',quantity:2}]}});
 assert.equal((await f.get('inventory','paper')).stockQuantity,18);
 assert.equal((await f.get('parties','supplier')).balance,-80);
 const rows=await f.snapshot(),stock=rows.find(r=>r.entity==='inventory'&&r.id==='paper'),debtor=rows.find(r=>r.entity==='parties'&&r.id==='customer');
 const sale={id:'sale',invoiceNumber:'TEMP-sale',date,customerId:'customer',counterpartyId:'customer',counterpartyType:'customer',customerName:'Buyer',branchId:'b1',warehouse:'Main',isAccountingPosted:true,items:[{itemId:'paper',itemName:'Paper',quantity:5,unitPrice:20,discount:0,tax:0,total:100,category:'print_raw'}],subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,totalAmount:100,baseTotalAmount:100,paidAmount:0,basePaidAmount:0,remainingAmount:100,paymentMethod:'credit',exchangeRate:1,currency:'ILS'};
 await f.push('post-sale',[record('invoices',sale.id,sale),record('journalEntries','revenue-sale',{id:'revenue-sale',referenceType:'pos_invoice',referenceId:'sale',branchId:'b1',lines:[{accountCode:'1201',debit:100,credit:0},{accountCode:'4101',debit:0,credit:100}]}),record('journalEntries','cost-sale',{id:'cost-sale',referenceType:'cogs',referenceId:'sale',branchId:'b1',lines:[{accountCode:'5101',debit:50,credit:0},{accountCode:'1301',debit:0,credit:50}]}),record('stockMovements','source-movement',{id:'source-movement',itemId:'paper',sourceInvoiceId:'sale',referenceId:'sale',referenceType:'pos_invoice',referenceNumber:'TEMP-sale',type:'out_sale',quantity:5,unitPrice:10,totalValue:50,warehouseId:'wh',warehouse:'Main',branchId:'b1',date,balanceBefore:18,balanceAfter:13}),record('inventory','paper',{...stock.value,stockQuantity:13,warehouseStock:{wh:13},warehouseStocks:{Main:13}},stock.version),record('parties','customer',{...debtor.value,balance:100},debtor.version)],{atomicInvoiceId:'sale'});
 await f.postReturn('salesReturns','srn-test','sale',2,'credit_balance');
 const sr=await f.get('salesReturns','srn-test');
 const a={entity:'salesReturns',documentId:sr.id,commandId:'rev-sr',expectedVersion:1,confirmed:true,proposed:{date,items:[{itemId:'paper',quantity:3}],settlementType:'cash_refund',treasuryAccountCode:'CASH-1101',notes:'changed'}};
 const result=await f.revise(a);
 assert.equal(result.changes[0].value.returnNumber,sr.returnNumber);
 assert.equal((await f.get('inventory','paper')).stockQuantity,16);
 assert.equal((await f.get('parties','customer')).balance,100);
 assert.equal((await f.get('treasuries','treasury-cash-main')).balance,440);
 assert.equal((await f.get('accounts','a-5101')).balance,20);
 }finally{await pool.end();}
});

test('Telegram uses linked actor, confirmed total, version, same document number and idempotent revision', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});try{
 const f=await fixture(pool),id='pur-tg-test';
 await f.postPurchase(id,2,50,40);
 const service={workspace:f.workspace,pool,syncService:f.svc},auth={telegramUserId:'123',user:{id:'tester'},access};
 const list=await listMiniRevisions(service,auth,'purchase','PUR');assert.ok(list.documents.some(r=>r.id===id));
 const original=await openMiniRevision(service,auth,'purchase',id);
 const req={kind:'purchase',documentId:id,commandId:'tg-rev-'+crypto.randomUUID(),expectedVersion:original.version,expectedOwner:'123:tester',confirmed:true,proposed:{...purProposal(3,60,70),expectedTotal:180}};
 const head=await f.svc.head(f.workspace);
 await assert.rejects(commitMiniRevision(service,auth,{...req,expectedOwner:'other:tester'}),/OWNER_CHANGED/);
 await assert.rejects(commitMiniRevision(service,auth,{...req,proposed:{...req.proposed,expectedTotal:179}}),/TOTAL_CHANGED/);
 assert.equal(await f.svc.head(f.workspace),head);
 const receipt=await commitMiniRevision(service,auth,req);assert.equal(receipt.number,original.number);assert.equal(receipt.totalAmount,180);
 assert.deepEqual(await commitMiniRevision(service,auth,req),receipt);assert.equal(await f.svc.head(f.workspace),head+1);
 await assert.rejects(commitMiniRevision(service,auth,{...req,commandId:'tg-rev-'+crypto.randomUUID()}),/VERSION_CONFLICT/);
 await f.postReturn('purchaseReturns','tg-prn','pur-tg-test',3,'credit_balance');
 const ret=await openMiniRevision(service,auth,'purchaseReturn','tg-prn');assert.equal(ret.source.items[0].remaining,3);
 const rr={kind:'purchaseReturn',documentId:ret.id,commandId:'tg-rev-'+crypto.randomUUID(),expectedVersion:ret.version,expectedOwner:'123:tester',confirmed:true,proposed:{date,items:[{itemId:'paper',quantity:2}],settlementType:'credit_balance',notes:'updated',expectedTotal:120}};
 assert.equal((await commitMiniRevision(service,auth,rr)).number,ret.number);
 assert.equal((await f.get('inventory','paper')).stockQuantity,11);
 }finally{await pool.end();}
});

test('PostgreSQL source purchase price correction preserves later settlement and its immutable evidence',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});try{
  const f=await fixture(pool),id='pur-linked-source';
  await f.postPurchase(id,2,100,0);
  // A verified pre-existing legacy ILS supplier settlement. Its journal and
  // bank movement are historically distinct from the purchase's initial tender.
  const v={id:'later-linked',type:'payment',voucherNumber:'PAY-LATER',date:'2026-12-02',partyId:'supplier',partyType:'supplier',partyName:'Vendor',relatedDocType:'purchase_settlement',relatedDocId:id,currency:'ILS',exchangeRate:1,amount:60,baseAmount:60,paymentMethod:'bank_transfer',treasuryAccountCode:'CASH-1102',accountCode:'2101',status:'active'};
  const j={id:'je-later-linked',referenceId:v.id,referenceType:'payment',date:v.date,lines:[{accountCode:'2101',debit:60,credit:0,counterpartyId:'supplier'},{accountCode:'1102',debit:0,credit:60}]};
  const insert=(entity,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[f.workspace,entity,value.id,value]);
  await insert('vouchers',v);await insert('journalEntries',j);
  const patch=(entity,key,p)=>pool.query('UPDATE sync_records SET value=value || $4::jsonb,version=version+1 WHERE workspace=$1 AND entity=$2 AND record_id=$3',[f.workspace,entity,key,JSON.stringify(p)]);
  await patch('purchases',id,{paidAmount:60,basePaidAmount:60,paymentVoucherTotalBase:60,status:'partial'});
  await patch('parties','supplier',{balance:-140});
  await patch('accounts','a-2101',{balance:140});await patch('accounts','a-1102',{balance:440});
  const tx={id:'tx-later-linked',referenceId:v.id,referenceType:'payment',date:v.date,type:'withdrawal',currency:'ILS',amount:60,baseAmount:-60,exchangeRate:1,voucherNumber:v.voucherNumber};
  await patch('treasuries','bank',{balance:440,currencyBalances:{ILS:440},transactions:[tx]});
  const bank=await f.get('treasuries','bank');
  const req={entity:'purchases',documentId:id,commandId:'rev-linked-source',expectedVersion:2,confirmed:true,proposed:purProposal(3,100,0)};
  const result=await f.revise(req);
  const out=result.changes.find(c=>c.entity==='purchases').value;
  assert.equal(out.totalAmount,300);assert.equal(out.paidAmount,60);assert.equal(out.basePaidAmount,60);assert.equal(out.paymentVoucherTotalBase,60);
  assert.equal((await f.get('parties','supplier')).balance,-240);
  assert.deepEqual(await f.get('vouchers',v.id),v);assert.deepEqual(await f.get('journalEntries',j.id),j);assert.deepEqual(await f.get('treasuries','bank'),bank);
  assert.equal((await f.get('accounts','a-2101')).balance,240);
  await assert.rejects(f.revise({...req,commandId:'rev-below-settlement',expectedVersion:3,proposed:purProposal(1,50,0)}),/LINKED_SETTLEMENT_BASELINE_REVIEW/);
  const again=await f.revise({...req,commandId:'rev-linked-source-again',expectedVersion:3,proposed:purProposal(4,100,0)});
  assert.equal(again.changes.find(c=>c.entity==='purchases').value.paidAmount,60);
  assert.deepEqual(await f.get('treasuries','bank'),bank);
 }finally{await pool.end();}
});
