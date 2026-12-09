import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {resolveAccess,filterEvents} from '../access-policy.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
test('isolated PostgreSQL: deletion preserves immutable audit, reverses sale stock/debt/cash, checks rights and idempotency',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 const workspace='ci-delete-'+crypto.randomUUID(),svc=new SyncService(pool);
 const push=(id,changes,extra={})=>svc.push(workspace,{id,workspaceId:workspace,changes,...extra});
 const party={id:'p',code:'CUST-0099',name:'Customer',type:'customer',balance:0};
 const stock={id:'paper',code:'PRI-0099',name:'Paper',category:'print_raw',stockQuantity:10,purchasePrice:4,warehouseStocks:{main:10},warehouseStock:{wh:10}};
 const treasury={id:'treasury-cash-main',code:'CASH-1101',accountCode:'CASH-1101',name:'Cash',type:'cash_box',isDefault:true,status:'active',currency:'ILS',balance:0,currencyBalances:{ILS:0},transactions:[]};
 const permissions={view:true,view_pos:true,view_invoices:true,soft_delete:true,view_inventory:true,view_accounting:true};
 await push('seed',[
  record('parties','p',party),record('inventory','paper',stock),record('warehouses','wh',{id:'wh',name:'main',status:'active',branchId:'b1'}),
  record('treasuries',treasury.id,treasury),record('roles','delete-role',{id:'delete-role',code:'WORKER',permissions}),
  ...[['1201','asset'],['4101','revenue'],['5101','expense'],['1301','asset'],['1101','asset']].map(([code,type])=>record('accounts','acc-'+code,{id:'acc-'+code,code,name:code,type,balance:0}))
 ]);
 const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'delete-role',companyId:'c1',allowedBranchIds:['b1']});
 const denied=await resolveAccess(pool,workspace,{id:'u2',status:'active',roleId:'delete-role',companyId:'c1',allowedBranchIds:['b1'],customPermissions:{soft_delete:false}});
 const other=await resolveAccess(pool,workspace,{id:'u3',status:'active',roleId:'delete-role',companyId:'c1',allowedBranchIds:['b2']});
 for(const [id,paid] of [['credit-sale',0],['paid-sale',20],['mixed-sale',8]]){
 const before=(await svc.bootstrap(workspace)).records;
 const item=before.find(x=>x.id==='paper'),debtor=before.find(x=>x.id==='p');
 const invoice={id,invoiceNumber:'TEMP-'+id,customerId:'p',counterpartyType:'customer',counterpartyId:'p',companyId:'c1',branchId:'b1',warehouse:'main',date:'2026-12-03',totalAmount:20,baseTotalAmount:20,paidAmount:paid,basePaidAmount:paid,remainingAmount:20-paid,exchangeRate:1,currency:'ILS',paymentMethod:paid?'cash':'credit',cashTreasuryCode:'CASH-1101',cashPaidAmount:paid,cashBaseAmount:paid,subtotal:20,discountTotal:0,taxAmount:0,additionalCharges:0,isAccountingPosted:true,items:[{itemId:'paper',quantity:2,unitPrice:10,total:20,discount:0,category:'print_raw'}]};
 const posted=await push('post-'+id,[
  record('invoices',id,invoice),
  record('journalEntries','revenue-'+id,{id:'revenue-'+id,referenceType:'pos_invoice',referenceId:id,branchId:'b1',lines:[...(paid?[{accountCode:'1101',debit:paid,credit:0}]:[]),...(20-paid?[{accountCode:'1201',debit:20-paid,credit:0}]:[]),{accountCode:'4101',debit:0,credit:20}]}),
  record('journalEntries','cost-'+id,{id:'cost-'+id,referenceType:'cogs',referenceId:id,branchId:'b1',lines:[{accountCode:'5101',debit:8,credit:0},{accountCode:'1301',debit:0,credit:8}]}),
  record('stockMovements','move-'+id,{id:'move-'+id,sourceInvoiceId:id,referenceType:'pos_invoice',referenceNumber:'TEMP-'+id,date:invoice.date,warehouse:'main',itemId:'paper',itemCode:'PRI-0099',itemName:'Paper',category:'print_raw',type:'out_sale',quantity:2,unitPrice:4,totalValue:8,balanceBefore:10,balanceAfter:8}),
  ...(paid===20?[]:[record('parties','p',{...debtor.value,balance:debtor.value.balance+20-paid},debtor.version)]),
  record('inventory','paper',{...item.value,stockQuantity:8,warehouseStocks:{main:8},warehouseStock:{wh:8}},item.version)
 ],{atomicInvoiceId:id});
 const request={commandId:'delete-'+id,invoiceId:id,expectedVersion:1,confirmed:true,...(id==='credit-sale'?{recoverLegacy:true}:{})};
 if(id==='credit-sale'){
  // Construct an old invoice without cost metadata, then use the same immutable server metadata migration as production.
  const row=posted.changes.find(x=>x.entity==='invoices'),{costPostingEvidence,...old}=row.value;
  await pool.query("UPDATE sync_records SET value=$3 WHERE workspace=$1 AND entity='invoices' AND record_id=$2",[workspace,id,JSON.stringify(old)]);
  await pool.query("UPDATE sync_events SET changes=(SELECT jsonb_agg(CASE WHEN x->>'entity'='invoices' AND x->>'id'=$3 THEN jsonb_set(x,'{value}',$4::jsonb) ELSE x END ORDER BY n) FROM jsonb_array_elements(changes) WITH ORDINALITY AS t(x,n)) WHERE workspace=$1 AND command_id=$2",[workspace,'post-'+id,id,JSON.stringify(old)]);
  const proof='a'.repeat(64),migration={...old,costPostingEvidence:{...costPostingEvidence,source:'verified_legacy_stock_movements',recovery:{proofHash:proof,costJournalId:'cost-'+id,movementIds:['move-'+id]}}};
  await svc.withTx(client=>svc.pushInTx(workspace,{id:'recover-cost-'+proof,workspaceId:workspace,changes:[record('invoices',id,migration,1)]},null,client,id));
  await assert.rejects(revisePostedInvoice(svc,workspace,{...request,recoverLegacy:undefined},'u1',access,{deleteConfirmed:true}),/VERSION_CONFLICT/);
  // Changing business content invalidates recovery, even if the cost proof remains.
  await pool.query("UPDATE sync_records SET value=jsonb_set(value,'{notes}','\"changed\"'::jsonb) WHERE workspace=$1 AND entity='invoices' AND record_id=$2",[workspace,id]);
  await assert.rejects(revisePostedInvoice(svc,workspace,request,'u1',access,{deleteConfirmed:true}),/VERSION_CONFLICT/);
  await pool.query("UPDATE sync_records SET value=$3 WHERE workspace=$1 AND entity='invoices' AND record_id=$2",[workspace,id,JSON.stringify(migration)]);
 }
 const del=(r,a=access,actor='u1')=>revisePostedInvoice(svc,workspace,r,actor,a,{deleteConfirmed:true});
 const head=await svc.head(workspace);
 await assert.rejects(del({...request,confirmed:false}),/INVALID_INVOICE_REVISION_REQUEST/);
 await assert.rejects(del(request,denied,'u2'),/PERMISSION_DENIED/);
 await assert.rejects(del(request,other,'u3'),/PERMISSION_DENIED/);
 await assert.rejects(push('unsafe-'+id,[record('invoices',id,null,1)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
 assert.equal(await svc.head(workspace),head);
 if(paid){
  // The old fixture claimed that a sale was paid but provided NO recorded
  // deposit. Deleting it must fail closed, not synthesize a cash withdrawal.
  await assert.rejects(del(request),/INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED/);
  assert.equal(await svc.head(workspace),head);
  // Seed proven historical POS receipt in this *isolated test database*.
  // The ordinary public/atomic write API deliberately rejects treasury
  // changes unrelated to the invoice's authorized posting bundle.
  // This models a genuine existing original cash deposit and preserves all
  // prior history so deletion can create an attributable reversal.
  const currentCash=(await svc.bootstrap(workspace)).records
   .find(row=>row.id===treasury.id);
  const originalDeposit={
   id:'tx-pos-'+id+'-cash',treasuryId:treasury.id,
   type:'deposit',referenceType:'pos_sale',referenceId:id,
   voucherNumber:invoice.invoiceNumber,date:invoice.date,
   currency:'ILS',amount:paid,actualAmount:paid,baseAmount:paid,
   exchangeRate:1,balanceAfter:paid
  };
  const provenTreasury={...currentCash.value,balance:paid,
   currencyBalances:{ILS:paid},
   transactions:[originalDeposit,...(currentCash.value.transactions||[])]};
  const seeded=await pool.query(
   "UPDATE sync_records SET value=$3::jsonb,version=version+1 WHERE workspace=$1 AND entity='treasuries' AND record_id=$2",
   [workspace,treasury.id,JSON.stringify(provenTreasury)]);
  assert.equal(seeded.rowCount,1);
 }
 const receipt=await del(request);
 assert.equal(receipt.changes.find(x=>x.entity==='invoices').value,null);
 assert.deepEqual(await del(request),receipt);
 assert.equal(await svc.head(workspace),head+1);
 await assert.rejects(del({...request,commandId:'again-'+id}),/NOT_FOUND/);
 const rows=(await svc.bootstrap(workspace)).records;
 assert.equal(rows.find(x=>x.id==='paper').value.stockQuantity,10);
 assert.equal(rows.find(x=>x.id==='p').value.balance,0);
 assert.equal(rows.find(x=>x.id===treasury.id).value.balance,0);
 for(const code of ['1201','4101','5101','1301','1101'])assert.equal(rows.find(x=>x.id==='acc-'+code).value.balance,0);
 assert.equal(rows.find(x=>x.id==='revenue-'+id).value.referenceType,'pos_invoice');
 assert.equal(rows.find(x=>x.id==='move-'+id).value.type,'out_sale');
 const audit=(await pool.query('SELECT receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',[workspace,request.commandId])).rows[0].receipt.deletionAudit;
 assert.equal(audit.invoice.invoiceNumber,posted.changes.find(x=>x.entity==='invoices').value.invoiceNumber);
 assert.equal(audit.actorId,'u1');
 const events=await svc.pull(workspace,head);
 assert.ok(filterEvents(events,access)[0].changes.some(x=>x.id===id&&x.value===null));
 assert.ok(!filterEvents(events,other)[0].changes.some(x=>x.id===id));
 }
 }finally{await pool.end();}
});

import {deletePostedPurchase} from '../purchase-deletion-service.mjs';
test('isolated PostgreSQL: purchase deletion reverses supplier, stock and original linked payments without reusing serials',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 const workspace='ci-purchase-delete-'+crypto.randomUUID(),svc=new SyncService(pool);
 const push=(id,changes)=>svc.push(workspace,{id,workspaceId:workspace,changes});
 const supplier={id:'supplier',code:'SUP-0099',name:'Supplier',type:'supplier',balance:0};
 const item={id:'paper',code:'PRI-0099',name:'Paper',category:'print_raw',stockQuantity:10,purchasePrice:4,warehouseStock:{wh:10},warehouseStocks:{main:10}};
 const t={id:'treasury-cash-main',code:'CASH-1101',accountCode:'CASH-1101',name:'Cash',type:'cash_box',isDefault:true,status:'active',currency:'ILS',balance:100,currencyBalances:{ILS:100},transactions:[]};
 const permissions={view:true,view_inventory:true,soft_delete:true,view_accounting:true};
 await push('seed',[
  record('parties',supplier.id,supplier),record('inventory','paper',item),record('warehouses','wh',{id:'wh',name:'main',status:'active',branchId:'b1'}),
  record('roles','purchase-delete-role',{id:'purchase-delete-role',code:'WORKER',permissions}),
  ...[['2101','liability'],['1301','asset'],['2103','liability'],['1101','asset'],['3101','equity']].map(([code,type])=>record('accounts','acc-'+code,{id:'acc-'+code,code,name:code,type,balance:['1101','3101'].includes(code)?100:0})),
  record('journalEntries','opening',{id:'opening',referenceType:'opening',lines:[{accountCode:'1101',debit:100,credit:0},{accountCode:'3101',debit:0,credit:100}]})
 ]);
 // Existing historical treasury in the isolated fixture.
 await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[workspace,'treasuries',t.id,t]);
 const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',roleId:'purchase-delete-role',allowedBranchIds:['b1']});
 const denied=await resolveAccess(pool,workspace,{id:'u2',status:'active',roleId:'purchase-delete-role',allowedBranchIds:['b1'],customPermissions:{soft_delete:false}});
 const wrongBranch=await resolveAccess(pool,workspace,{id:'u3',status:'active',roleId:'purchase-delete-role',allowedBranchIds:['b2']});
 for(const [id,paid] of [['pur-credit',0],['pur-paid',20],['pur-mixed',8]]){
 const snapshot=(await svc.bootstrap(workspace)).records,stock=snapshot.find(x=>x.id==='paper'),party=snapshot.find(x=>x.id===supplier.id),treasury=snapshot.find(x=>x.id===t.id);
 const number='TEMP-'+id,invoice={id,invoiceNumber:number,inventoryLedgerAccountCode:'1301',supplierId:supplier.id,supplierName:supplier.name,counterpartyType:'supplier',counterpartyId:supplier.id,branchId:'b1',warehouseId:'wh',warehouseName:'main',date:'2026-12-03',currency:'ILS',exchangeRate:1,subtotal:18,taxRate:0,taxAmount:2,totalAmount:20,baseTotalAmount:20,paidAmount:paid,basePaidAmount:paid,cashPaidAmount:paid,cashTreasuryAccountCode:'CASH-1101',paymentMethod:paid?'cash':'credit',items:[{itemId:'paper',itemName:'Paper',quantity:2,unitPrice:9,total:18}]};
 const lines=[{accountCode:'1301',debit:18,credit:0},{accountCode:'2103',debit:2,credit:0},...(20-paid?[{accountCode:'2101',debit:0,credit:20-paid}]:[]),...(paid?[{accountCode:'1101',debit:0,credit:paid}]:[])];
 const changes=[record('purchases',id,invoice),record('inventory','paper',{...stock.value,stockQuantity:12,purchasePrice:9,warehouseStock:{wh:12},warehouseStocks:{main:12}},stock.version),
  record('stockMovements','sm-'+id+'-paper',{id:'sm-'+id+'-paper',itemId:'paper',type:'in_purchase',referenceType:'purchase',referenceId:id,sourcePurchaseId:id,referenceNumber:number,warehouseId:'wh',quantity:2,unitPrice:9,totalValue:18,balanceBefore:10,balanceAfter:12,date:invoice.date}),
  record('journalEntries','je-'+id,{id:'je-'+id,referenceType:'purchase',referenceId:id,lines}),
  ...(paid===20?[]:[record('parties',supplier.id,{...party.value,balance:-(20-paid)},party.version)])];
 if(paid){
  const tx={id:'tx-'+id+'-cash',treasuryId:t.id,type:'withdrawal',currency:'ILS',amount:paid,exchangeRate:1,baseAmount:-paid,referenceType:'purchase',referenceId:id,voucherNumber:'PAY-'+number+'-C',date:invoice.date};
  changes.push(record('treasuries',t.id,{...treasury.value,balance:100-paid,currencyBalances:{ILS:100-paid},transactions:[tx,...treasury.value.transactions]},treasury.version));
  changes.push(record('vouchers','vch-'+id+'-cash',{id:'vch-'+id+'-cash',type:'payment',voucherNumber:'PAY-'+number+'-C',partyId:supplier.id,partyType:'supplier',relatedDocType:'purchase',relatedDocId:id,amount:paid,baseAmount:paid,currency:'ILS',paymentMethod:'cash',treasuryAccountCode:t.accountCode,accountCode:'2101',branchId:'b1'}));
 }
 for(const line of lines){const a=snapshot.find(x=>x.id==='acc-'+line.accountCode);const sign=['asset','expense'].includes(a.value.type)?1:-1;changes.push(record('accounts',a.id,{...a.value,balance:a.value.balance+sign*(line.debit-line.credit)},a.version));}
 const posted=await push('post-'+id,changes);
 const req={commandId:'delete-'+id,invoiceId:id,expectedVersion:1,confirmed:true};
 const del=(r,a=access,actor='u1')=>deletePostedPurchase(svc,workspace,r,actor,a);
 const head=await svc.head(workspace);
 await assert.rejects(del({...req,confirmed:false}),/INVALID_PURCHASE_DELETE_REQUEST/);
 await assert.rejects(del(req,denied,'u2'),/PERMISSION_DENIED/);
 await assert.rejects(del(req,wrongBranch,'u3'),/PERMISSION_DENIED/);
 await assert.rejects(push('unsafe-'+id,[record('purchases',id,null,1)]),/FINANCIAL_RECORD_REQUIRES_REVERSAL/);
 const receipt=await del(req);
 assert.equal(receipt.changes.find(x=>x.entity==='purchases').value,null);
 assert.deepEqual(await del(req),JSON.parse(JSON.stringify(receipt)));
 assert.equal(await svc.head(workspace),head+1);
 const rows=(await svc.bootstrap(workspace)).records;
 assert.equal(rows.find(x=>x.id==='paper').value.stockQuantity,10);
 assert.equal(rows.find(x=>x.id==='paper').value.purchasePrice,9);
 assert.equal(rows.find(x=>x.id===supplier.id).value.balance,0);
 assert.equal(rows.find(x=>x.id===t.id).value.balance,100);
 for(const code of ['2101','1301','2103','1101','3101'])assert.equal(rows.find(x=>x.id==='acc-'+code).value.balance,['1101','3101'].includes(code)?100:0);
 if(paid)assert.equal(rows.find(x=>x.id==='vch-'+id+'-cash').value,null);
 assert.equal(rows.find(x=>x.id==='je-'+id).value.referenceType,'purchase');
 assert.equal(rows.find(x=>x.id==='sm-'+id+'-paper').value.type,'in_purchase');
 const audit=(await pool.query('SELECT receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',[workspace,req.commandId])).rows[0].receipt.deletionAudit;
 assert.equal(audit.invoice.invoiceNumber,posted.changes.find(x=>x.entity==='purchases').value.invoiceNumber);
 assert.equal(audit.vouchers.length,paid?1:0);
 assert.equal(audit.actorId,'u1');
 const events=await svc.pull(workspace,head);
 assert.ok(filterEvents(events,access)[0].changes.some(x=>x.id===id&&x.value===null));
 assert.ok(!filterEvents(events,wrongBranch)[0].changes.some(x=>x.id===id));
 }
 const serials=(await pool.query("SELECT invoice_number FROM invoice_claims WHERE workspace=$1 AND invoice_number LIKE 'PUR-%' ORDER BY invoice_number",[workspace])).rows;
 assert.deepEqual(serials.map(r=>r.invoice_number),['PUR-00000001','PUR-00000002','PUR-00000003']);
 }finally{await pool.end();}
});
