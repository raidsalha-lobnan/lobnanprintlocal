import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import {CentralBusinessOperations} from '../src/business/centralBusinessOperations';
import {buildCentralInvoiceWorkflowEdit} from '../src/business/invoiceWorkflowEdit';
import {UnifiedRepository} from '../src/sync-next/repository';
import {LocalSyncDb} from '../src/sync-next/localDb';
import type {Invoice} from '../src/types';
import type {SyncCoordinator} from '../src/sync-next/coordinator';
import type {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import {recordKey} from '../src/sync-next/types';

const invoice:Invoice={
  id:'inv-pos-official-01',invoiceNumber:'INV-00010889',
  date:'2026-12-13',type:'pos',customerName:'Buyer A',customerId:'p1',
  items:[{itemId:'sku1',itemName:'Paper',quantity:2,unitPrice:80,total:160} as any],
  subtotal:160,discountTotal:0,taxRate:0,taxAmount:0,
  totalAmount:160,paidAmount:50,remainingAmount:110,
  paymentMethod:'credit',status:'partial',workflowStatus:'print_internal',
  isAccountingPosted:true,isOfficial:true,postedAt:'2026-12-12T00:00:00Z',
  createdAt:'2026-12-12T00:00:00Z',
  notes:'Original',
  statusHistory:[]
} as Invoice;
const cursor={seconds:0,nanoseconds:0,eventId:'baseline',sequence:1};
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('workflow metadata changes preserve immutable invoice ID, posted money, stock, and serial',()=>{
  const old=JSON.stringify(invoice);
  const result=buildCentralInvoiceWorkflowEdit(invoice,{
    workflowStatus:'ready',printFinishedAt:'2026-12-13T08:00:00Z',
    printFinishedBy:'operator A'
  },{userId:'usr-1',userName:'Operator A',notes:'ready for pickup'},
  new Date('2026-12-13T08:00:00Z'),'status-one');
  assert.equal(result.id,invoice.id);
  assert.equal(result.invoiceNumber,invoice.invoiceNumber);
  assert.equal(result.isAccountingPosted,true);
  assert.equal(result.postedAt,invoice.postedAt);
  assert.equal(result.totalAmount,160);
  assert.equal(result.paidAmount,50);
  assert.equal(result.remainingAmount,110);
  assert.deepEqual(result.items,invoice.items);
  assert.equal(result.status,'partial','delivery workflow is NOT payment settlement');
  assert.equal(result.statusHistory?.length,1);
  assert.equal(result.statusHistory?.[0].id,'status-one');
  assert.equal(JSON.stringify(invoice),old,'source data is immutable');
});

test('a same-status note creates one audit-history entry without posting any financial effect',()=>{
  const updated=buildCentralInvoiceWorkflowEdit(invoice,
    {workflowStatus:invoice.workflowStatus},
    {userName:'Operator B',notes:'checked delivery note'},
    new Date('2026-12-13T08:00:00Z'),'status-note');
  assert.equal(updated.workflowStatus,invoice.workflowStatus);
  assert.equal(updated.statusHistory?.length,1);
  assert.equal(updated.statusHistory?.[0].notes,'checked delivery note');
  assert.equal(updated.statusHistory?.[0].newStatus,updated.statusHistory?.[0].previousStatus);
  assert.equal(updated.totalAmount,invoice.totalAmount);
  assert.equal(updated.invoiceNumber,invoice.invoiceNumber);
});

test('no financial, structural, identity, or direct posted accounting update can enter metadata command',()=>{
  for(const changes of [
    {totalAmount:200},{paidAmount:160},{remainingAmount:0},
    {invoiceNumber:'INV-99999999'},{id:'second-invoice'},
    {items:[]},{isAccountingPosted:false},{status:'delivered'},
    {warehouse:'wrong-branch'},{paymentMethod:'cash'},
    {statusHistory:[]}
  ]){
    assert.throws(()=>buildCentralInvoiceWorkflowEdit(invoice,changes as Partial<Invoice>,
      {},new Date(),'test'),/INVOICE_FINANCIAL_UPDATE_REQUIRES_CENTRAL_REVISION/);
  }
  assert.throws(()=>buildCentralInvoiceWorkflowEdit({...invoice,isAccountingPosted:false},
    {workflowStatus:'delivered'},{},new Date(),'status-two'),
    /INVOICE_ATOMIC_POSTING_REQUIRED/);
  assert.throws(()=>buildCentralInvoiceWorkflowEdit({
    ...invoice,workflowStatus:'quotation'
  },{workflowStatus:'ready'},{},new Date(),'status-two'),
  /INVOICE_QUOTATION_CONVERSION/);
});

test('central workflow saves one offline versioned invoice command and never creates a second sale',async()=>{
  const workspace='phase5-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,'phase5-operations');
  let requests=0;
  const repo=new UnifiedRepository(local,{
    requestSync:()=>{requests++;}
  } as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  try{
    await local.initializeAuthoritativeSnapshot([{
      key:recordKey('invoices',invoice.id),entity:'invoices',
      id:invoice.id,version:7,value:invoice as any
    }],cursor);
    const saved=await bus.execute({type:'invoice.workflow.update',invoiceId:invoice.id,
      updates:{workflowStatus:'ready',printFinishedAt:'2026-12-13T08:00:00Z'},
      actor:{userName:'worker A'}});
    assert.equal(saved.state,'saved-locally');
    const queue=await local.pending();
    assert.equal(queue.length,1);
    assert.equal(queue[0].id,saved.state==='saved-locally'?saved.localCommandId:'');
    assert.equal(queue[0].invoiceRevision,undefined);
    assert.equal(queue[0].atomicInvoiceId,undefined);
    assert.deepEqual(queue[0].changes.map(c=>[c.entity,c.id,c.expectedVersion]),
      [['invoices',invoice.id,7]]);
    assert.equal(queue[0].changes[0].value?.invoiceNumber,invoice.invoiceNumber);
    assert.equal(queue[0].changes[0].value?.workflowStatus,'ready');
    assert.equal(requests,1,'only the existing coordinator gets one notification');
    assert.equal((await local.confirmedInvoice(invoice.id))?.value?.invoiceNumber,invoice.invoiceNumber);
    await assert.rejects(()=>bus.execute({type:'invoice.workflow.update',
      invoiceId:invoice.id,updates:{workflowStatus:'delivered'},actor:{}}),
      /INVOICE_HAS_PENDING_LOCAL_CHANGES/);
    assert.deepEqual((await local.pending()).map(x=>x.id),queue.map(x=>x.id));
    await local.close();
    const reopened=new LocalSyncDb(workspace,'phase5-operations');
    try{
      assert.deepEqual((await reopened.pending()).map(x=>x.id),queue.map(x=>x.id),
        'offline workflow must retain the SAME immutable operation ID after restart');
    }finally{await reopened.close();}
  }finally{
    await local.close().catch(()=>{});
  }
});

test('unconfirmed invoices or local conflicts cannot be edited as an approved workflow',async()=>{
  const local=new LocalSyncDb('phase5-guards-'+crypto.randomUUID(),'phase5-guards');
  const repo=new UnifiedRepository(local,{requestSync:()=>{}} as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  try{
    await assert.rejects(()=>bus.execute({type:'invoice.workflow.update',
      invoiceId:invoice.id,updates:{notes:'sneak in'},actor:{}}),
      /INVOICE_CONFIRMED_BASELINE_REQUIRED/);
    assert.equal((await local.pending()).length,0);
  }finally{await local.close();}
});

test('shared operation facade reuses server transport and preserves stable voucher command identity',async()=>{
  const calls:Array<unknown>=[];
  const transport={
    push:async(cmd:any)=>{
      calls.push(cmd);
      return {commandId:cmd.id,changes:[]};
    },
    fetchRecordsById:async(refs:any)=>{
      calls.push(refs);return [];
    },
    fetchReceiptAmendmentContext:async()=>{throw Error('NOT_USED')}
  } as unknown as LocalHttpSyncTransport;
  const operations=new CentralBusinessOperations('w1',transport,{} as any,{} as any);
  assert.deepEqual(await operations.fetchAuthoritativeAttachmentReferences([]),[]);
  assert.equal(calls.length,0);
  const keys=[{entity:'invoices' as const,id:invoice.id,version:4}];
  await operations.fetchAuthoritativeAttachmentReferences(keys);
  assert.deepEqual(calls[0],keys);
  const command={id:'receipt-post-abc0001',workspaceId:'w1',
    createdAt:0,attempts:0,retryAt:0,status:'pending' as const,
    changes:[{entity:'vouchers' as const,id:'vch-001',expectedVersion:0,
      value:{id:'vch-001',type:'payment',amount:10}}]};
  await operations.postVoucherAtomic(command);
  assert.equal(calls.length,2);
  assert.equal(calls[1],command,'same authoritative financial request and id');
  await assert.rejects(()=>operations.postVoucherAtomic({
    ...command,changes:[...command.changes,{entity:'parties',id:'p1',
      expectedVersion:1,value:{id:'p1'}}]
  }),/CENTRAL_VOUCHER_ATOMIC_COMMAND_INVALID/);
  assert.equal(calls.length,2);
});

test('remaining financial bundles use ONE pass-through with identical IDs, payload and optimistic baselines',async()=>{
 const sent:unknown[][]=[];
 const fakeRepository={commit:async(...args:unknown[])=>{
   sent.push(args);
   return 'stable-original-operation-id';
 }};
 const remote={
   push:async()=>{throw Error('UNEXPECTED_NETWORK_CALL')},
   fetchRecordsById:async()=>{throw Error('UNEXPECTED_NETWORK_CALL')},
   fetchReceiptAmendmentContext:async()=>{throw Error('UNEXPECTED_NETWORK_CALL')}
 };
 const operations=new CentralBusinessOperations('workspace',remote as any,{} as any,fakeRepository as any);
 const changes=[{entity:'expenses' as const,id:'expense-1',
   value:{id:'expense-1',amount:19}}];
 const versionMap=new Map<string,any>([[recordKey('expenses','expense-1'),null]]);
 const commandId=await operations.queueDurableChanges(changes,'expense-operation-1',undefined,versionMap);
 assert.equal(commandId,'stable-original-operation-id');
 assert.equal(sent.length,1);
 assert.equal(sent[0][0],changes,'the same command bundle is forwarded without regeneration');
 assert.equal(sent[0][1],'expense-operation-1');
 assert.equal(sent[0][2],undefined);
 assert.equal(sent[0][3],versionMap,'the same expected-value check is passed to IndexedDB');
});

test('workshop-only invoice visibility changes preserve its original finance and posting status',()=>{
 const original={...invoice,isWorkshopVisible:true};
 const result=buildCentralInvoiceWorkflowEdit(original,
   {isWorkshopVisible:false},{userName:'Worker'},
   new Date('2026-12-13T13:00:00.000Z'),'audit-status-hidden');
 assert.equal(result.isWorkshopVisible,false);
 assert.equal(result.id,invoice.id);
 assert.equal(result.invoiceNumber,invoice.invoiceNumber);
 assert.equal(result.workflowStatus,invoice.workflowStatus);
 assert.equal(result.status,invoice.status);
 assert.equal(result.isAccountingPosted,true);
 assert.equal(result.totalAmount,invoice.totalAmount);
 assert.equal(result.statusHistory?.length,0);
});

test('standalone print order enters the shared durable outbox exactly once, with zero accounting effects',async()=>{
  const workspace='print-central-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,'print-central-'+crypto.randomUUID());
  let syncRequests=0;
  const repo=new UnifiedRepository(local,{
    requestSync:()=>{syncRequests++;}
  } as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  const remote={
    push:async()=>{throw Error('NO_HTTP_FOR_WORKSHOP_LOCAL_SAVE')},
    fetchRecordsById:async()=>{throw Error('NO_REMOTE_READ_FOR_CREATE')},
    fetchReceiptAmendmentContext:async()=>{throw Error('NO_REMOTE_READ_FOR_CREATE')}
  };
  const operations=new CentralBusinessOperations(workspace,remote as any,bus,repo);
  const order={
    id:'job-00000000-0000-4000-8000-000000000123',
    orderNumber:'JOB-2026-0101',createdAt:'2026-12-13',
    customerId:'party1',customerName:'Customer',
    totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,
    items:[{itemId:'line-1',itemName:'Poster'}],status:'design'
  } as any;
  try{
    const saved=await operations.queueStandalonePrintOrder(order);
    assert.ok(saved);
    assert.equal(syncRequests,1);
    const commands=await local.pending();
    assert.equal(commands.length,1,'one enqueue, not old React + remote writer duplicate');
    assert.deepEqual(commands[0].changes.map(c=>[c.entity,c.id]),
      [['printOrders',order.id]]);
    assert.equal(commands[0].changes[0].value?.depositPaid,0);
    await assert.rejects(()=>operations.queueStandalonePrintOrder({
      ...order,id:'job-00000000-0000-4000-8000-000000000124',
      depositPaid:50
    }),/PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER/);
    assert.equal((await local.pending()).length,1);
  }finally{await local.close();}
});

test('architecture: secure invoice workflow and all voucher commands have exactly one composition root',()=>{
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  const context=read('src/context/AccountingContext.tsx');
  const center=read('src/business/centralBusinessOperations.ts');
  assert.equal((runtime.match(/new LocalHttpSyncTransport\(/g)||[]).length,1);
  assert.equal((runtime.match(/new CentralBusinessOperations\(/g)||[]).length,1);
  assert.match(boot,/return \{repository,commandBus,operations,coordinator,local,remote,stop/);
  assert.doesNotMatch(context,/new LocalHttpSyncTransport\(/);
  assert.doesNotMatch(context,/getLocalSyncConfig\(/);
  assert.match(context,/operations\.queuePostedInvoiceRevision\(/);
  assert.match(context,/operations\.queueAtomicPosSale\(/);
  assert.match(context,/operations\.queueAtomicPurchase\(/);
  assert.match(context,/operations\.postVoucherAtomic\(/);
  assert.match(context,/operations\.amendReceiptAtomic\(/);
  assert.match(context,/operations\.updateInvoiceWorkflow\(/);
  assert.equal((context.match(/\brepo\.put\(/g)||[]).length,0,
    'all direct single-record writes must use the command bus');
  assert.equal((context.match(/queueRecordSave\(/g)||[]).length,2);
  assert.equal((context.match(/\brepo\.commit\(/g)||[]).length,0,
    'do not let AccountingContext create a second independent commit path');
  assert.equal((context.match(/queueCanonicalChanges\(/g)||[]).length,16);
  assert.equal((context.match(/queueCanonicalChanges\(changes,standaloneTreasuryCommandId\(request\)/g)||[]).length,1,'both standalone operations must share one durable atomic path');
  assert.match(center,/return this\.repository\.commit\(changes,commandId,atomicInvoiceId,expectedValues\)/);
  assert.match(context,/if\(secureLoginEnabled\(\)\)\{\s*const operations=operationsRef\.current/);
  assert.doesNotMatch(center,/new LocalHttpSyncTransport\(|new SyncCoordinator\(|new LocalSyncDb\(/);
  assert.match(context,/if\(secureLoginEnabled\(\)\)\s*throw new Error\('VOUCHER_REQUIRES_CENTRAL_ATOMIC_POSTING/);
});

test('pending invoice financial revision cannot be overwritten by a generic workflow edit',async()=>{
  const workspace='phase5-financial-revision-guard-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,'phase5-revision-guard');
  let syncRequests=0;
  const repo=new UnifiedRepository(local,{requestSync:()=>{syncRequests++;}} as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  try{
    await local.initializeAuthoritativeSnapshot([{
      key:recordKey('invoices',invoice.id),entity:'invoices',id:invoice.id,
      version:7,value:invoice as any
    }],cursor);
    const financial=await local.enqueue([{
      entity:'invoices',id:invoice.id,value:{...invoice,totalAmount:180} as any
    }],'financial-revision-'+crypto.randomUUID(),undefined,7);
    assert.equal(financial.invoiceRevision,true);
    const prior=await local.pending();
    // The local projection deliberately hides unconfirmed financial revisions.
    // It must never authorize a different full-record save to race the revision.
    await assert.rejects(()=>bus.execute({
      type:'invoice.workflow.update',invoiceId:invoice.id,
      updates:{workflowStatus:'ready'},actor:{userName:'Cashier'}
    }),/INVOICE_HAS_PENDING_FINANCIAL_REVISION_REVIEW_FIRST/);
    assert.deepEqual(await local.pending(),prior,'no new invoice or duplicate revision');
    assert.equal(syncRequests,0);
  }finally{await local.close();}
});

test('a concurrent invoice workflow read cannot replace a newer durable invoice change',async()=>{
  const workspace='phase5-workflow-cas-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,'phase5-workflow-cas');
  let requests=0;
  const repo=new UnifiedRepository(local,{requestSync:()=>{requests++;}} as unknown as SyncCoordinator);
  try{
    await local.initializeAuthoritativeSnapshot([{
      key:recordKey('invoices',invoice.id),entity:'invoices',id:invoice.id,
      version:7,value:invoice as any
    }],cursor);
    let reads=0;
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const delayedRepo={
      getVisibleByIds:async(keys:Parameters<UnifiedRepository['getVisibleByIds']>[0])=>{
        const result=await repo.getVisibleByIds(keys);
        if(++reads===2)release();
        await gate;
        return result;
      },
      put:repo.put.bind(repo),
      tombstone:repo.tombstone.bind(repo)
    };
    const bus=new BusinessCommandBus(delayedRepo,()=>true);
    const results=await Promise.allSettled([
      bus.execute({type:'invoice.workflow.update',invoiceId:invoice.id,
        updates:{notes:'first edit'},actor:{userName:'A'}}),
      bus.execute({type:'invoice.workflow.update',invoiceId:invoice.id,
        updates:{notes:'second edit'},actor:{userName:'B'}})
    ]);
    assert.equal(reads,2);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(results.filter(x=>x.status==='rejected').length,1);
    const queue=await local.pending();
    assert.equal(queue.length,1);
    assert.equal(queue[0].changes[0].id,invoice.id);
    assert.equal(queue[0].changes[0].expectedVersion,7);
    assert.equal(queue[0].changes[0].value?.invoiceNumber,invoice.invoiceNumber);
    assert.equal(requests,1);
  }finally{await local.close();}
});

test('unposted invoice -> ready uses ONE durable revision of existing ID and waits for server posting',async()=>{
  const workspace='initial-posting-'+crypto.randomUUID(),ns='initial-posting-ns-'+crypto.randomUUID();
  const original:Invoice={...invoice,
    id:'inv-pos-initial-workflow-1',invoiceNumber:'INV-00010890',
    isAccountingPosted:false,postedAt:undefined,
    paidAmount:0,remainingAmount:160,
    status:'unpaid',workflowStatus:'print_internal',statusHistory:[]
  };
  const local=new LocalSyncDb(workspace,ns);
  let notifications=0,network=0;
  const repo=new UnifiedRepository(local,{
    requestSync:()=>{notifications++;}
  } as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  const operations=new CentralBusinessOperations(workspace,{
    push:async()=>{network++;throw Error('MUST_NOT_POST_BEFORE_COORDINATOR')},
    fetchRecordsById:async()=>{throw Error('UNEXPECTED_NETWORK')},
    fetchReceiptAmendmentContext:async()=>{throw Error('UNEXPECTED_NETWORK')}
  } as any,bus,repo);
  try{
    await local.initializeAuthoritativeSnapshot([{
      key:recordKey('invoices',original.id),entity:'invoices',
      id:original.id,version:4,value:original as any
    }],cursor);
    const saved=await operations.updateInvoiceWorkflow(original.id,{
      workflowStatus:'ready',printFinishedAt:'2026-12-13T11:00:00Z',
      printFinishedBy:'Workshop worker'
    },{userName:'Workshop worker',userId:'operator-1'});
    assert.equal(saved.state,'saved-locally');
    const queued=await local.pending();
    assert.equal(queued.length,1);
    assert.equal(queued[0].id,saved.state==='saved-locally'?saved.localCommandId:'');
    assert.equal(queued[0].invoiceRevision,true);
    assert.equal(queued[0].atomicInvoiceId,undefined);
    assert.deepEqual(queued[0].changes.map(change=>[change.entity,change.id,change.expectedVersion]),
      [['invoices',original.id,4]]);
    assert.equal(queued[0].changes[0].value?.isAccountingPosted,false);
    assert.equal(queued[0].changes[0].value?.invoiceNumber,original.invoiceNumber);
    assert.equal(queued[0].changes[0].value?.workflowStatus,'ready');
    assert.equal(notifications,1);
    assert.equal(network,0,'all financial effects are server-owned');
    assert.equal((await local.confirmedInvoice(original.id))?.value?.isAccountingPosted,false,
      'unapproved accounting transition is never displayed as posted');
    await assert.rejects(()=>operations.updateInvoiceWorkflow(original.id,{
      workflowStatus:'delivered'
    },{}),/INVOICE_HAS_PENDING_LOCAL_CHANGES/);
    assert.equal((await local.pending()).length,1);
    await local.close();
    const reopened=new LocalSyncDb(workspace,ns);
    try{
      assert.deepEqual((await reopened.pending()).map(c=>c.id),[queued[0].id]);
    }finally{await reopened.close();}
  }finally{await local.close().catch(()=>{});}
});
