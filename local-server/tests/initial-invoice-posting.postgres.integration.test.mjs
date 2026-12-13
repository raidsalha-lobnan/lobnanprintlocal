import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {resolveAccess} from '../access-policy.mjs';

const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});

test('REAL PostgreSQL: existing unposted invoice becomes ONE atomic posted sale with unchanged number and ID; retries have zero effects',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-initial-'+crypto.randomUUID(),service=new SyncService(pool);
  const push=(id,changes,extra={})=>service.push(workspace,{
    id,workspaceId:workspace,changes,...extra
  });
  const id='inv-pos-existing-initial';
  const party={id:'party1',code:'CUST-0002',name:'Customer',type:'customer',
    balance:10};
  const stock={id:'sku1',code:'PRI-0010',name:'Paper',category:'print_raw',
    stockQuantity:8,purchasePrice:25,sellingPrice:50,
    warehouseStocks:{Main:8}};
  const permission={view:true,view_pos:true,view_invoices:true,
    add:true,edit:true,view_inventory:true,view_accounting:true};
  await push('seed',[
    record('parties','party1',party),
    record('inventory','sku1',stock),
    record('warehouses','wh1',{id:'wh1',name:'Main',status:'active',branchId:'b1'}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:permission}),
    ...[['1201','asset'],['4101','revenue'],['5101','expense'],['1301','asset']]
      .map(([code,type])=>record('accounts','acc-'+code,{
        id:'acc-'+code,code,name:'Account '+code,type,balance:0
      }))
  ]);
  const invoice={
    id,invoiceNumber:'TEMP-'+id,type:'pos',date:'2026-12-13',
    customerId:'party1',counterpartyId:'party1',counterpartyType:'customer',
    customerName:'Customer',branchId:'b1',warehouse:'Main',
    items:[{itemId:'sku1',itemName:'Paper',category:'print_raw',
      quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
    subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
    totalAmount:100,baseTotalAmount:100,paidAmount:0,basePaidAmount:0,
    remainingAmount:100,baseRemainingAmount:100,
    currency:'ILS',exchangeRate:1,paymentMethod:'credit',
    status:'unpaid',workflowStatus:'print_internal',isAccountingPosted:false,
    createdAt:'2026-12-13T08:00:00.000Z',statusHistory:[]
  };
  const created=await push('draft-initial',[record('invoices',id,invoice)],
    {atomicInvoiceId:id});
  const baseline=created.changes.find(row=>row.entity==='invoices');
  assert.equal(baseline.value.invoiceNumber,'INV-00000001');
  assert.equal(baseline.value.isOfficial,true);
  assert.equal(baseline.value.isAccountingPosted,false);
  assert.equal(baseline.version,1);
  let rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(row=>row.entity==='journalEntries').length,0);
  assert.equal(rows.filter(row=>row.entity==='stockMovements').length,0);
  assert.equal(rows.find(row=>row.id==='sku1').value.stockQuantity,8);
  assert.equal(rows.find(row=>row.id==='party1').value.balance,10);

  const access=await resolveAccess(pool,workspace,{
    id:'user1',status:'active',roleId:'role1',allowedBranchIds:['b1']
  });
  const draft={
    ...baseline.value,workflowStatus:'ready',
    printFinishedAt:'2026-12-13T11:00:00.000Z',
    printFinishedBy:'Workshop',
    statusHistory:[{
      id:'st-client-1',previousStatus:'print_internal',
      newStatus:'ready',notes:'ready for delivery',
      date:'2026-12-13',createdAt:'2026-12-13T11:00:00.000Z'
    }]
  };
  const request={commandId:'approve-existing-invoice',
    invoiceId:id,expectedVersion:baseline.version,proposed:draft};
  const start=await service.head(workspace);
  const receipt=await revisePostedInvoice(service,workspace,request,
    'user1',access);
  assert.deepEqual(await revisePostedInvoice(service,workspace,request,
    'user1',access),JSON.parse(JSON.stringify(receipt)));
  assert.equal(await service.head(workspace),start+1);
  rows=(await service.bootstrap(workspace)).records;
  const posted=rows.find(row=>row.entity==='invoices'&&row.id===id);
  assert.equal(posted.version,2);
  assert.equal(posted.value.invoiceNumber,baseline.value.invoiceNumber);
  assert.equal(posted.value.tempInvoiceNumber,baseline.value.tempInvoiceNumber);
  assert.equal(posted.value.createdAt,baseline.value.createdAt);
  assert.equal(posted.value.isAccountingPosted,true);
  assert.ok(posted.value.postedAt);
  assert.equal(posted.value.status,'unpaid');
  assert.equal(posted.value.workflowStatus,'ready');
  assert.equal(rows.filter(row=>row.entity==='invoices').length,1);
  const revenue=rows.filter(row=>row.entity==='journalEntries'&&
    row.value.referenceType==='pos_invoice');
  const cost=rows.filter(row=>row.entity==='journalEntries'&&
    row.value.referenceType==='cogs');
  const movement=rows.filter(row=>row.entity==='stockMovements');
  assert.equal(revenue.length,1);
  assert.equal(cost.length,1);
  assert.equal(movement.length,1);
  assert.equal(revenue[0].value.referenceId,id);
  assert.equal(movement[0].value.sourceInvoiceId,id);
  assert.equal(movement[0].value.referenceNumber,baseline.value.invoiceNumber);
  assert.equal(movement[0].value.balanceBefore,8);
  assert.equal(movement[0].value.balanceAfter,6);
  assert.equal(rows.find(row=>row.id==='sku1').value.stockQuantity,6);
  assert.equal(rows.find(row=>row.id==='party1').value.balance,110);
  const account=code=>rows.find(row=>row.id==='acc-'+code)?.value?.balance;
  assert.equal(account('1201'),100);
  assert.equal(account('4101'),100);
  assert.equal(account('5101'),50);
  assert.equal(account('1301'),-50);
  assert.equal((await pool.query(
    'SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',
    [workspace])).rows[0].n,1,'initial posting cannot reserve another invoice serial');
  await assert.rejects(revisePostedInvoice(service,workspace,{
    ...request,commandId:'another-device-stale-posting'
  },'u1',access),/VERSION_CONFLICT/,
    'a competing device cannot classify this already-posted invoice as a new sale');
  assert.equal((await pool.query(
    'SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',
    [workspace])).rows[0].n,1);
  await assert.rejects(push('forged-initial',[
    record('invoices',id,posted.value,posted.version)
  ],{atomicInvoiceId:id}),/ATOMIC_POSTING_NEW_INVOICE_REQUIRED/);
  assert.equal(await service.head(workspace),start+1);
 }finally{await pool.end();}
});

test('REAL PostgreSQL: multi-warehouse initial sale updates only the selected warehouse, never a second invoice',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-initial-multi-'+crypto.randomUUID(),svc=new SyncService(pool);
  const push=(id,changes,extra={})=>svc.push(workspace,{id,workspaceId:workspace,changes,...extra});
  const id='inv-pos-existing-multi';
  const item={id:'sku1',code:'PRI-0010',name:'Paper',category:'print_raw',
    stockQuantity:8,warehouseStock:{'wh-main':6,'wh-back':2},
    warehouseStocks:{Main:6,Back:2},purchasePrice:25,sellingPrice:50};
  await push('seed-multi',[
    record('inventory',item.id,item),
    record('parties','party1',{id:'party1',code:'CUST-0002',name:'Customer',type:'customer',balance:10}),
    record('warehouses','wh-main',{id:'wh-main',name:'Main',branchId:'b1',status:'active'}),
    record('warehouses','wh-back',{id:'wh-back',name:'Back',branchId:'b1',status:'active'}),
    record('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{
      view:true,view_pos:true,view_invoices:true,add:true,edit:true,view_inventory:true,
      view_accounting:true}}),
    ...[['1201','asset'],['4101','revenue'],['5101','expense'],['1301','asset']]
      .map(([code,type])=>record('accounts','acc-'+code,{
        id:'acc-'+code,code,name:code,type,balance:0
      }))
  ]);
  const draft={id,invoiceNumber:'TEMP-'+id,
    customerId:'party1',counterpartyType:'customer',counterpartyId:'party1',
    customerName:'Customer',date:'2026-12-13',createdAt:'2026-12-13T08:00:00.000Z',
    branchId:'b1',warehouse:'Main',warehouseId:'wh-main',type:'pos',
    items:[{itemId:'sku1',itemName:'Paper',category:'print_raw',
      quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
    subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
    totalAmount:100,baseTotalAmount:100,paidAmount:0,basePaidAmount:0,
    remainingAmount:100,baseRemainingAmount:100,
    currency:'ILS',exchangeRate:1,paymentMethod:'credit',status:'unpaid',
    workflowStatus:'print_internal',isAccountingPosted:false,statusHistory:[]
  };
  const created=await push('create-multi',[record('invoices',id,draft)],{atomicInvoiceId:id});
  const old=created.changes.find(c=>c.entity==='invoices');
  const proposed={...old.value,workflowStatus:'ready',
    statusHistory:[{id:'st-request',previousStatus:'print_internal',
      newStatus:'ready',date:'2026-12-13',notes:'ready'}]};
  const access=await resolveAccess(pool,workspace,{
    id:'u1',status:'active',roleId:'role1',allowedBranchIds:['b1']
  });
  const req={commandId:'approve-multi-existing',invoiceId:id,
    expectedVersion:old.version,proposed};
  const before=await svc.head(workspace);
  const first=await revisePostedInvoice(svc,workspace,req,'u1',access);
  assert.deepEqual(await revisePostedInvoice(svc,workspace,req,'u1',access),
    JSON.parse(JSON.stringify(first)));
  assert.equal(await svc.head(workspace),before+1);
  const rows=(await svc.bootstrap(workspace)).records;
  const current=rows.find(r=>r.entity==='inventory'&&r.id==='sku1').value;
  assert.equal(current.stockQuantity,6);
  assert.deepEqual(current.warehouseStock,{'wh-main':4,'wh-back':2});
  assert.deepEqual(current.warehouseStocks,{Main:4,Back:2});
  const movement=rows.filter(r=>r.entity==='stockMovements');
  assert.equal(movement.length,1);
  assert.equal(movement[0].value.warehouseId,'wh-main');
  assert.equal(movement[0].value.warehouseName,'Main');
  assert.equal(movement[0].value.warehouseBalanceBefore,6);
  assert.equal(movement[0].value.warehouseBalanceAfter,4);
  assert.equal(movement[0].value.balanceBefore,8);
  assert.equal(movement[0].value.balanceAfter,6);
  assert.equal(movement[0].value.referenceNumber,old.value.invoiceNumber);
  const invoices=rows.filter(r=>r.entity==='invoices');
  assert.equal(invoices.length,1);
  assert.equal(invoices[0].value.invoiceNumber,old.value.invoiceNumber);
  assert.equal(invoices[0].value.isAccountingPosted,true);
  assert.equal(rows.filter(r=>r.entity==='journalEntries').length,2);
  assert.equal(rows.find(r=>r.entity==='parties'&&r.id==='party1').value.balance,110);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',
    [workspace])).rows[0].n,1);
 }finally{await pool.end();}
});
