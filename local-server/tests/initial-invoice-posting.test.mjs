import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVerifiedInitialInvoicePosting} from '../initial-invoice-posting.mjs';
import {validateAtomicInvoicePosting} from '../atomic-invoice-posting.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';

const invoice={
 id:'inv-pos-initial-001',invoiceNumber:'INV-00000042',
 type:'pos',date:'2026-12-13',createdAt:'2026-12-13T08:00:00.000Z',
 isOfficial:true,isAccountingPosted:false,workflowStatus:'print_internal',
 customerId:'party-1',counterpartyId:'party-1',counterpartyType:'customer',
 customerName:'Existing customer',warehouse:'Main',
 items:[{itemId:'sku-1',itemName:'Paper',category:'print_raw',
   quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
 subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
 totalAmount:100,baseTotalAmount:100,paidAmount:0,basePaidAmount:0,
 remainingAmount:100,baseRemainingAmount:100,paymentMethod:'credit',
 currency:'ILS',exchangeRate:1,status:'unpaid',notes:'Original',
 statusHistory:[]
};
const proposed={
 ...invoice,workflowStatus:'ready',printFinishedBy:'Workshop',
 printFinishedAt:'2026-12-13T11:00:00.000Z',
 statusHistory:[{
   id:'st-request-1',date:'2026-12-13',createdAt:'2026-12-13T11:00:00.000Z',
   previousStatus:'print_internal',newStatus:'ready',notes:'ready'
 }]
};
const party={id:'party-1',name:'Existing customer',code:'CUST-0042',
 type:'customer',balance:10};
const stock={id:'sku-1',name:'Paper',code:'PAP-1',category:'print_raw',
 purchasePrice:25,stockQuantity:8,sellingPrice:50};
function fixture(options={}){
 const requestReceipts=new Map();
 let posts=0;
 const rows={
  parties:[{record_id:'party-1',version:3,value:party}],
  inventory:[{record_id:'sku-1',version:6,value:stock}],
  warehouses:[{record_id:'w-main',version:1,value:{id:'w-main',name:'Main'}}]
 };
 const source=options.invoice||invoice;
 const queries=[];
 const client={async query(sql,params){
   queries.push([sql,params]);
   if(sql.startsWith('INSERT INTO sync_workspaces')||
      sql.startsWith('SELECT next_sequence,next_invoice'))return {rows:[{
        next_sequence:1,next_invoice:42
      }]};
   if(sql.startsWith('SELECT request_fingerprint')){
     const cached=requestReceipts.get(params[1]);
     return {rows:cached?[cached]:[]};
   }
   if(sql.startsWith('INSERT INTO sync_invoice_revision_requests')){
     requestReceipts.set(params[1],{
       request_fingerprint:params[3],actor_id:params[4],
       receipt:JSON.parse(params[5])
     });return {rows:[]};
   }
   if(sql.includes("entity='invoices'")&&sql.startsWith('SELECT version,value'))
     return {rows:[{version:4,value:source}]};
   if(sql.includes('entity=ANY($3::text[])')&&sql.includes('FROM sync_records'))
     return {rows:options.evidence?[{entity:'journalEntries',record_id:'already-posted'}]:[]};
   if(sql.includes('entity=$2')&&sql.includes('record_id=ANY')){
     const list=rows[params[1]]||[];
     return {rows:list.filter(x=>params[2].includes(x.record_id))};
   }
   if(sql.includes("entity='warehouses'"))return {
     rows:options.multiWarehouse?[...rows.warehouses,{
       record_id:'w-second',version:1,value:{id:'w-second',name:'Other'}
     }]:rows.warehouses
   };
   throw Error('unexpected query '+sql);
 }};
 const service={
   withTx:async fn=>fn(client),
   pushInTx:async(_workspace,command,_actor,_client,...scope)=>{
     posts++;
     assert.equal(scope[0],invoice.id,'server revision authorizes this invoice ID');
     assert.equal(scope.at(-1),invoice.id,'trusted initial scope is never a public flag');
     validateAtomicInvoicePosting(command,invoice.id);
     const changed=command.changes.map(c=>({...c,version:c.expectedVersion+1}));
     return {commandId:command.id,changes:changed};
   }
 };
 return {client,service,queries,get posts(){return posts}};
}

test('unposted -> ready builds one fully balanced, version-checked posting for the SAME invoice identity',async()=>{
 const f=fixture();
 const cmd='initial-post-cmd-001';
 const changes=await buildVerifiedInitialInvoicePosting(
   f.client,'workspace',invoice,proposed,4,cmd,'operator-1','Workshop');
 const post=changes.find(c=>c.entity==='invoices');
 assert.equal(post.id,invoice.id);
 assert.equal(post.expectedVersion,4);
 assert.equal(post.value.invoiceNumber,invoice.invoiceNumber);
 assert.equal(post.value.createdAt,invoice.createdAt);
 assert.equal(post.value.isAccountingPosted,true);
 assert.ok(post.value.postedAt);
 assert.equal(post.value.workflowStatus,'ready');
 assert.equal(post.value.status,'unpaid');
 assert.equal(post.value.statusHistory.length,1);
 assert.equal(post.value.statusHistory[0].userId,'operator-1',
   'server actor attribution, not an untrusted client identity');
 const revenue=changes.filter(c=>c.entity==='journalEntries'&&c.value.referenceType==='pos_invoice');
 const cost=changes.filter(c=>c.entity==='journalEntries'&&c.value.referenceType==='cogs');
 const movement=changes.filter(c=>c.entity==='stockMovements');
 const updatedStock=changes.find(c=>c.entity==='inventory');
 const updatedParty=changes.find(c=>c.entity==='parties');
 assert.equal(revenue.length,1);
 assert.equal(cost.length,1);
 assert.equal(movement.length,1);
 assert.equal(revenue[0].expectedVersion,0);
 assert.equal(revenue[0].value.referenceId,invoice.id);
 assert.equal(revenue[0].value.lines.find(l=>l.accountCode==='1201').debit,100);
 assert.equal(cost[0].value.lines.find(l=>l.accountCode==='5101').debit,50);
 assert.equal(movement[0].value.referenceNumber,invoice.invoiceNumber);
 assert.equal(movement[0].value.balanceBefore,8);
 assert.equal(movement[0].value.balanceAfter,6);
 assert.equal(updatedStock.expectedVersion,6);
 assert.equal(updatedParty.expectedVersion,3);
 assert.equal(updatedParty.value.balance,110);
 const command={id:cmd,workspaceId:'workspace',atomicInvoiceId:invoice.id,changes};
 assert.equal(validateAtomicInvoicePosting(command,invoice.id),true);
 assert.throws(()=>validateAtomicInvoicePosting(command),
   /ATOMIC_POSTING_NEW_INVOICE_REQUIRED/,
   'untrusted public push cannot post a pre-existing invoice');
 assert.equal(f.queries.filter(([sql])=>sql.includes("entity='inventory'")).length,0,
   'targeted inventory lookup uses exactly the requested IDs, not a full catalog');
 assert.ok(f.queries.some(([sql,values])=>
   sql.includes('record_id=ANY($3::text[])')&&values[1]==='inventory'&&
   values[2].join(',')==='sku-1'));
});

test('server revision endpoint retries the same request ID without a second journal, stock or receivable delta',async()=>{
 const f=fixture();
 const request={commandId:'initial-ready-request',invoiceId:invoice.id,expectedVersion:4,
   proposed};
 const access={canReviseInvoice:()=>true,profile:{fullName:'Workshop'}};
 const receipt=await revisePostedInvoice(f.service,'workspace',request,
  'operator-1',access);
 const retry=await revisePostedInvoice(f.service,'workspace',request,
  'operator-1',access);
 assert.deepEqual(retry,receipt);
 assert.equal(f.posts,1);
 assert.equal(receipt.commandId,request.commandId);
 assert.equal(receipt.changes.filter(c=>c.entity==='invoices').length,1);
 assert.equal(receipt.changes.filter(c=>c.entity==='journalEntries').length,2);
 assert.equal(receipt.changes.filter(c=>c.entity==='stockMovements').length,1);
 assert.equal(receipt.changes.filter(c=>c.entity==='parties').length,1);
 assert.equal(receipt.changes.filter(c=>c.entity==='inventory').length,1);
 await assert.rejects(revisePostedInvoice(f.service,'workspace',
   {...request,proposed:{...proposed,notes:'changed on retry'}},
   'operator-1',access),/INVOICE_REVISION_ID_REUSED/);
 assert.equal(f.posts,1);
});

test('prior payment, existing journal evidence, multiple warehouses and mismatched totals fail BEFORE posting',async()=>{
 const cases=[
   {source:{...invoice,paidAmount:10,remainingAmount:90},error:/INITIAL_POSTING_PRIOR_PAYMENT/},
   {source:invoice,evidence:true,error:/INITIAL_POSTING_EXISTING_FINANCIAL_EVIDENCE/},
   {source:{...invoice,totalAmount:120,remainingAmount:120},
     error:/INITIAL_POSTING_ARITHMETIC_REVIEW/},
   {source:invoice,multiWarehouse:true,error:/INITIAL_POSTING_MULTIPLE_WAREHOUSE_REQUIRES_STOCK_REVIEW/}
 ];
 for(const item of cases){
   const f=fixture({invoice:item.source,evidence:item.evidence,multiWarehouse:item.multiWarehouse});
   await assert.rejects(revisePostedInvoice(f.service,'workspace',{
     commandId:'block-'+crypto.randomUUID(),invoiceId:invoice.id,
     expectedVersion:4,proposed:{...item.source,...proposed,
       id:invoice.id,invoiceNumber:invoice.invoiceNumber,
       // The proposed metadata must retain the exact original financial fields.
       items:item.source.items,totalAmount:item.source.totalAmount,
       paidAmount:item.source.paidAmount,remainingAmount:item.source.remainingAmount}
   },'operator-1',{canReviseInvoice:()=>true,profile:{}}),item.error);
   assert.equal(f.posts,0);
 }
});

test('unauthorized/stale version/quotation transition cannot bypass central posting',async()=>{
 const f=fixture();
 const request={commandId:'denied-initial-post',invoiceId:invoice.id,
   expectedVersion:4,proposed};
 await assert.rejects(revisePostedInvoice(f.service,'workspace',request,
   'user-denied',{canReviseInvoice:()=>false}),/INVOICE_REVISION_PERMISSION_DENIED/);
 await assert.rejects(revisePostedInvoice(f.service,'workspace',
   {...request,expectedVersion:3},'operator-1',
   {canReviseInvoice:()=>true}),/VERSION_CONFLICT/);
 await assert.rejects(revisePostedInvoice(f.service,'workspace',
   {...request,proposed:{...proposed,invoiceNumber:'INV-99999999'}},
   'operator-1',{canReviseInvoice:()=>true}),/INVOICE_REVISION_IDENTITY_IMMUTABLE/);
 assert.equal(f.posts,0);
});
