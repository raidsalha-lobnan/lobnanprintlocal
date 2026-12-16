import test from 'node:test';
import assert from 'node:assert/strict';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {verifyInvoiceRevisionBaseline} from '../invoice-revision-baseline.mjs';
import {assessFinancialChains} from '../financial-chain-audit.mjs';

const original=(type,paid)=>({
  id:'inv-pos-example-920',invoiceNumber:'INV-00000920',date:'2026-12-01',
  isOfficial:true,isAccountingPosted:true,workflowStatus:'new',
  postedAt:'2026-12-01T14:12:00Z',warehouse:'main',
  counterpartyType:type,counterpartyId:type==='employee'?'emp-1':'cust-1',
  customerId:type==='employee'?'emp-1':'cust-1',
  employeeId:type==='employee'?'emp-1':undefined,
  customerName:type==='employee'?'موظف اختبار':'زبون اختبار',
  subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,additionalCharges:0,
  totalAmount:100,baseTotalAmount:100,paidAmount:paid,basePaidAmount:paid,
  remainingAmount:100-paid,baseRemainingAmount:100-paid,
  paymentMethod:paid?'bank_transfer':'credit',
  paymentStatus:paid?'paid':'credit',
  cashPaidAmount:0,cashBaseAmount:0,bankPaidAmount:paid,bankBaseAmount:paid,
  bankTreasuryCode:'CASH-1106',cashTreasuryCode:'CASH-1101',
  currency:'ILS',exchangeRate:1,statusHistory:[],
  items:[{itemId:'serv-1',itemName:'خدمة اختبار',category:'services',
   quantity:1,unitPrice:100,total:100,discount:0,tax:0}]
});
const sale=(account,deposit=0)=>({record_id:'sale',version:1,value:{
  id:'sale',referenceId:'inv-pos-example-920',referenceType:'pos_invoice',
  lines:[...(deposit?[{accountCode:'1102',debit:100,credit:0}]
                   :[{accountCode:account,debit:100,credit:0}]),
         {accountCode:'4101',debit:0,credit:100}]
}});
const reclass={record_id:'old-reclass',version:1,value:{
  id:'old-reclass',referenceId:'inv-pos-example-920',
  referenceType:'counterparty_reclassification',employeeId:'emp-1',
  sourceInvoiceNumber:'INV-00000920',
  lines:[{accountCode:'1104',debit:100,credit:0},
         {accountCode:'1201',debit:0,credit:100}]
}};
function fixture(source, {missingTarget=false}={}){
  const writes=[],requests=new Map();
  const journal=source.counterpartyType==='employee'
    ?[sale('1201'),reclass]
    :source.counterpartyType==='supplier'?[sale('2101')]
    :[sale('1201',source.paidAmount)];
  const dbTreasury={record_id:'bank-1',id:'bank-1',version:1,value:{
    id:'bank-1',name:'MalChat wallet',type:'digital_wallet',status:'active',accountCode:'CASH-1106',balance:250,
    currency:'ILS',currencyBalances:{ILS:250},transactions:[]
  }};
  const customer={record_id:'cust-1',id:'cust-1',version:5,value:{
    id:'cust-1',type:'customer',name:'زبون اختبار',balance:0
  }};
  const employee={record_id:'emp-1',id:'emp-1',version:5,value:{
    id:'emp-1',name:'موظف اختبار'
  }};
  const alternateEmployee={record_id:'emp-2',id:'emp-2',version:5,value:{
    id:'emp-2',name:'موظف بديل'
  }};
  const supplier={record_id:'sup-1',id:'sup-1',version:5,value:{
    id:'sup-1',type:'supplier',name:'مورد اختبار',balance:100
  }};
  const client={async query(sql,params=[]){
    if(sql.startsWith('SELECT request_fingerprint'))return {rows:requests.has(params[1])?[requests.get(params[1])]:[]};
    if(sql.startsWith('INSERT INTO sync_invoice_revision_requests')){
      requests.set(params[1],{request_fingerprint:params[3],actor_id:params[4],receipt:JSON.parse(params[5])});
      return {rows:[]};
    }
    if(sql.includes("entity='invoices'"))return {rows:[{version:1,value:source}]};
    if(sql.includes("entity='journalEntries'"))return {rows:journal};
    if(sql.includes("entity='stockMovements'"))return {rows:[]};
    if(sql.includes("entity='warehouses'"))return {rows:[{id:'wh-1',value:{id:'wh-1',name:'main'}}]};
    if(sql.includes("entity='treasuries'"))return {rows:[dbTreasury]};
    if(sql.includes("entity='inventory'"))return {rows:[]};
    if(sql.includes('entity=$2')&&params[1]==='parties')return {rows:missingTarget?[]:[customer,supplier].filter(p=>p.id===params[2])};
    if(sql.includes('entity=$2')&&params[1]==='employees')return {rows:missingTarget?[]:[employee,alternateEmployee].filter(e=>e.id===params[2])};
    if(sql.includes("entity='parties'"))return {rows:missingTarget?[]:[customer,supplier]};
    if(sql.includes("entity='employees'"))return {rows:missingTarget?[]:[employee,alternateEmployee]};
    if(sql.startsWith('INSERT INTO sync_workspaces')||sql.startsWith('SELECT next_sequence'))return {rows:[]};
    throw Error('UNHANDLED_QUERY: '+sql.slice(0,160));
  }};
  return {writes,journal,service:{
    withTx:async callback=>callback(client),
    pushInTx:async(_workspace,command,_actor,_client,approvedId)=>{
      assert.equal(approvedId,source.id);
      writes.push(command);return {commandId:command.id,changes:command.changes};
    }
  }};
}
const send=(source,proposal,f,commandId='rev-920')=>revisePostedInvoice(f.service,'lobnan_main',{
  commandId,invoiceId:source.id,expectedVersion:1,proposed:proposal
},'admin',{canReviseInvoice:()=>true});

test('employee credit 100 -> cash customer paid to bank 100 is one atomic correction, not a new sale',async()=>{
  const src=original('employee',0);
  const proposed={...src,counterpartyType:'customer',counterpartyId:'cust-1',
   customerId:'cust-1',employeeId:undefined,customerName:'زبون اختبار',
   paymentMethod:'bank_transfer',paymentStatus:'paid',paidAmount:100,
   basePaidAmount:100,bankPaidAmount:100,bankBaseAmount:100,
   remainingAmount:0,baseRemainingAmount:0};
  const f=fixture(src),receipt=await send(src,proposed,f);
  assert.equal(f.writes.length,1);
  assert.equal(receipt.changes.filter(c=>c.entity==='invoices').length,1);
  const amended=receipt.changes.find(c=>c.entity==='invoices').value;
  assert.equal(amended.invoiceNumber,src.invoiceNumber);
  assert.equal(amended.customerId,'cust-1');
  assert.equal(amended.paidAmount,100);
  assert.equal(amended.statusHistory.at(-1).revisionChanges.counterpartyType.previous,'employee');
  const finance=receipt.changes.filter(c=>c.entity==='journalEntries'&&c.value.correctionKind==='financial');
  assert.equal(finance.length,2,'separate transfer and collection records');
  const transfer=finance.find(c=>c.value.counterpartyTransfer);
  assert.ok(transfer);
  assert.equal(transfer.value.counterpartyTransfer.outstandingTransferred,100);
  assert.equal(transfer.value.lines.find(l=>l.accountCode==='1104').credit,100);
  assert.equal(transfer.value.lines.find(l=>l.accountCode==='1201').debit,100);
  const settle=finance.find(c=>!c.value.counterpartyTransfer);
  assert.equal(settle.value.lines.find(l=>l.accountCode==='1201').credit,100);
  assert.equal(settle.value.lines.find(l=>l.accountCode==='1102').debit,100);
  assert.equal(receipt.changes.filter(c=>c.entity==='stockMovements').length,0);
  assert.equal(receipt.changes.filter(c=>c.entity==='parties').length,0);
  assert.equal(receipt.changes.find(c=>c.entity==='treasuries').value.balance,350);
  const voucher=receipt.changes.find(c=>c.entity==='vouchers').value;
  assert.equal(voucher.partyId,'cust-1');assert.equal(voucher.accountCode,'1201');
  assert.equal(voucher.partyType,'customer');
  assert.equal(receipt.changes.find(c=>c.entity==='treasuryTransactions').value.contraAccountCode,'1201');
  const again=await send(src,proposed,f);
  assert.deepEqual(again,JSON.parse(JSON.stringify(receipt)));
  assert.equal(f.writes.length,1,'idempotency must prevent repeated bank receipt');
});

test('original rejected 920: card wallet paid 100 with stale credit badge normalizes to paid_bank and GL 1102',async()=>{
  const src=original('employee',0);
  const proposed={...src,counterpartyType:'customer',counterpartyId:'cust-1',
    customerId:'cust-1',employeeId:undefined,customerName:'زبون اختبار',
    paymentMethod:'card',paymentStatus:'credit',status:'paid',
    paidAmount:100,basePaidAmount:100,bankPaidAmount:100,bankBaseAmount:100,
    remainingAmount:0,baseRemainingAmount:0,bankTreasuryCode:'CASH-1106',
    treasuryAccountCode:'CASH-1106'};
  const f=fixture(src);
  const receipt=await send(src,proposed,f,'fae3089e-7471-4b61-8377-1c3e72aa5963');
  const updated=receipt.changes.find(c=>c.entity==='invoices').value;
  assert.equal(updated.paymentStatus,'paid_bank');
  assert.equal(updated.status,'paid');
  assert.equal(updated.customerId,'cust-1');
  assert.equal(updated.invoiceNumber,'INV-00000920');
  assert.equal(updated.paidAmount,100);
  const financial=receipt.changes.filter(c=>c.entity==='journalEntries');
  assert.equal(financial.length,2);
  assert.equal(financial.flatMap(c=>c.value.lines).some(l=>l.accountCode==='CASH-1106'),false);
  assert.equal(financial.flatMap(c=>c.value.lines).some(l=>l.accountCode==='1102'&&l.debit===100),true);
  assert.equal(receipt.changes.find(c=>c.entity==='treasuryTransactions').value.treasuryId,'bank-1');
  assert.equal(receipt.changes.find(c=>c.entity==='treasuries').value.balance,350);
  assert.equal(receipt.changes.filter(c=>c.entity==='stockMovements').length,0);
  assert.equal(receipt.changes.filter(c=>c.entity==='inventory').length,0);
  // The real authorized revision has one debtor-transfer journal AND one
  // settlement journal, but only ONE internal voucher and treasury movement.
  // The audit must not misclassify it as a missing independent receipt.
  const records=entity=>receipt.changes.filter(x=>x.entity===entity)
    .map(x=>({record_id:x.id,value:x.value}));
  const auditData={
    invoices:records('invoices'),vouchers:records('vouchers'),
    journalEntries:records('journalEntries'),treasuries:records('treasuries')
  };
  const audit=d=>assessFinancialChains(d).byType.VOUCHER_JOURNAL_CARDINALITY;
  assert.equal(audit(auditData),undefined,
    'exact approved transfer and collection must count as one source-backed revision');
  const transfer=records('journalEntries').find(x=>x.value.counterpartyTransfer);
  assert.ok(transfer);
  const brokenTransfer={...transfer,value:{...transfer.value,
    counterpartyTransfer:{...transfer.value.counterpartyTransfer,
      outstandingTransferred:transfer.value.counterpartyTransfer.outstandingTransferred+1}}};
  const duplicate=records('journalEntries').find(x=>!x.value.counterpartyTransfer);
  for(const bad of [
    {...auditData,journalEntries:[brokenTransfer,duplicate]},
    {...auditData,journalEntries:[{...transfer,record_id:'unproven-transfer'},duplicate]},
    {...auditData,journalEntries:[transfer,duplicate,{...duplicate,record_id:'unexpected-financial'}]},
    {...auditData,journalEntries:[transfer]},
    {...auditData,treasuries:records('treasuries').map(t=>({...t,value:{
      ...t.value,transactions:[]}}))},
    {...auditData,journalEntries:[transfer,{...duplicate,value:{
      ...duplicate.value,lines:duplicate.value.lines.map(l=>
        l.accountCode==='1102'?{...l,debit:99}:l)}}]}
  ])assert.equal(audit(bad),1,
    'missing, duplicated, misposted or unverified evidence must remain flagged');

});

test('later revisions preserve the verifiable historical employee reclassification',async()=>{
  const source=original('employee',0);
  const proposed={...source,counterpartyType:'customer',counterpartyId:'cust-1',
   customerId:'cust-1',employeeId:undefined,customerName:'زبون اختبار',
   paymentMethod:'bank_transfer',paymentStatus:'paid',paidAmount:100,
   basePaidAmount:100,bankPaidAmount:100,bankBaseAmount:100,
   remainingAmount:0,baseRemainingAmount:0};
  const f=fixture(source);
  const receipt=await send(source,proposed,f,'rev-historical-920');
  const approved=receipt.changes.find(c=>c.entity==='invoices').value;
  const approvedCorrections=receipt.changes.filter(c=>c.entity==='journalEntries')
    .map(c=>({value:c.value}));
  const future={...approved,notes:'ملاحظة جديدة بعد تغيير جهة الفاتورة'};
  const plan=verifyInvoiceRevisionBaseline({
   invoice:approved,proposed:future,
   journals:[...f.journal,...approvedCorrections],movements:[]
  });
  assert.deepEqual(plan.accountDeltas,{});
  assert.deepEqual(plan.paymentDeltas,{});
  assert.equal(plan.stockDeltas.length,0);
  assert.throws(()=>verifyInvoiceRevisionBaseline({
   invoice:approved,proposed:future,journals:[...f.journal,...approvedCorrections
     .filter(c=>!c.value.counterpartyTransfer)],movements:[]
  }),/REVISION_RECLASSIFICATION_UNVERIFIED/);
});

test('paid customer 100 -> employee credit 100 reverses only verified bank payment and assigns employee ledger',async()=>{
  const src=original('customer',100);
  const proposed={...src,counterpartyType:'employee',counterpartyId:'emp-1',
   customerId:'emp-1',employeeId:'emp-1',customerName:'موظف اختبار',
   paymentMethod:'credit',paymentStatus:'credit',paidAmount:0,basePaidAmount:0,
   bankPaidAmount:0,bankBaseAmount:0,remainingAmount:100,baseRemainingAmount:100,
   revisionSettlementEvidence:{kind:'operator_verified_correction',
    reason:'تصحيح قبض بنكي مثبت خطأ في السجل',confirmedAt:'2026-12-08T11:35:00Z'}};
  const f=fixture(src),receipt=await send(src,proposed,f,'rev-921');
  assert.equal(f.writes.length,1);
  const journal=receipt.changes.find(c=>c.entity==='journalEntries'&&c.value.correctionKind==='financial').value;
  assert.equal(journal.lines.find(l=>l.accountCode==='1104').debit,100);
  assert.equal(journal.lines.find(l=>l.accountCode==='1102').credit,100);
  assert.equal(receipt.changes.find(c=>c.entity==='treasuries').value.balance,150);
  const voucher=receipt.changes.find(c=>c.entity==='vouchers').value;
  assert.equal(voucher.accountCode,'1104');
  assert.equal(voucher.partyType,'employee');assert.equal(voucher.employeeId,'emp-1');
  assert.equal(receipt.changes.find(c=>c.entity==='invoices').value.customerId,'emp-1');
});

test('new target identity must exist in the correct authorized directory',async()=>{
  const src=original('employee',0);
  const proposed={...src,counterpartyType:'customer',counterpartyId:'cust-1',
   customerId:'cust-1',employeeId:undefined,customerName:'زبون اختبار'};
  const f=fixture(src,{missingTarget:true});
  await assert.rejects(send(src,proposed,f),/INVOICE_COUNTERPARTY_NOT_FOUND/);
  assert.equal(f.writes.length,0);
});

test('changing to another employee with unchanged payment keeps the employee control account',async()=>{
  const src=original('employee',0);
  const proposal={...src,customerName:'موظف بديل',customerId:'emp-1',
    counterpartyId:'emp-1',notes:'تعديل بيانات وصفية'};
  const f=fixture(src),receipt=await send(src,proposal,f,'rev-employee-notes');
  assert.equal(receipt.changes.filter(c=>c.entity==='treasuries').length,0);
});

test('employee to another employee remains auditable and permits future edits',async()=>{
  const source=original('employee',0);
  const proposed={...source,counterpartyType:'employee',counterpartyId:'emp-2',
    customerId:'emp-2',employeeId:'emp-2',customerName:'موظف بديل'};
  const f=fixture(source),r=await send(source,proposed,f,'employee-1-to-2');
  const newInvoice=r.changes.find(c=>c.entity==='invoices').value;
  assert.equal(newInvoice.customerId,'emp-2');
  assert.equal(r.changes.filter(c=>c.entity==='journalEntries').length,0);
  const future={...newInvoice,notes:'مراجعة الموظف بعد النقل'};
  const plan=verifyInvoiceRevisionBaseline({
    invoice:newInvoice,proposed:future,journals:f.journal,movements:[]
  });
  assert.deepEqual(plan.accountDeltas,{});
  assert.equal(plan.stockDeltas.length,0);
  assert.throws(()=>verifyInvoiceRevisionBaseline({
    invoice:{...newInvoice,statusHistory:[]},proposed:future,journals:f.journal,movements:[]
  }),/REVISION_RECLASSIFICATION_UNVERIFIED/);
});

test('supplier unpaid balance transfers to a bank-paid customer without changing sales revenue',async()=>{
  const employeeInvoice=original('employee',0);
  const source={...employeeInvoice,counterpartyType:'supplier',counterpartyId:'sup-1',
    customerId:'sup-1',employeeId:undefined,customerName:'مورد اختبار'};
  const proposed={...source,counterpartyType:'customer',counterpartyId:'cust-1',
    customerId:'cust-1',customerName:'زبون اختبار',paymentMethod:'bank_transfer',
    paidAmount:100,basePaidAmount:100,bankPaidAmount:100,bankBaseAmount:100,
    paymentStatus:'paid',remainingAmount:0,baseRemainingAmount:0};
  const f=fixture(source),r=await send(source,proposed,f,'rev-supplier-to-customer');
  assert.equal(f.writes.length,1);
  const transfer=r.changes.find(c=>c.value?.counterpartyTransfer).value;
  assert.equal(transfer.lines.find(l=>l.accountCode==='2101').credit,100);
  assert.equal(transfer.lines.find(l=>l.accountCode==='1201').debit,100);
  assert.equal(r.changes.find(c=>c.entity==='parties'&&c.id==='sup-1').value.balance,0);
  assert.equal(r.changes.find(c=>c.entity==='treasuries').value.balance,350);
  assert.equal(r.changes.filter(c=>c.entity==='stockMovements').length,0);
  assert.equal(r.changes.filter(c=>c.entity==='journalEntries'&&c.value.lines.some(l=>l.accountCode==='4101')).length,0);
});

test('a paid invoice cannot be made unpaid by silently subtracting bank funds',async()=>{
  const source=original('customer',100);
  const proposed={...source,counterpartyType:'employee',counterpartyId:'emp-1',
    customerId:'emp-1',employeeId:'emp-1',paymentMethod:'credit',
    paidAmount:0,basePaidAmount:0,bankPaidAmount:0,bankBaseAmount:0,
    remainingAmount:100,baseRemainingAmount:100};
  const f=fixture(source);
  await assert.rejects(send(source,proposed,f,'rev-no-evidence'),
    /INVOICE_REVISION_SETTLEMENT_REVERSAL_REQUIRES_EVIDENCE/);
  assert.equal(f.writes.length,0,'no bank movements or ledger commands may be approved');
});

test('editing a customer sale to collect earlier debt keeps tender on invoice only',async()=>{
  const src=original('customer',0);
  const proposed={...original('customer',400),remainingAmount:0,baseRemainingAmount:0};
  const {changes}=await send(src,proposed,fixture(src));
  const amended=changes.find(c=>c.entity==='invoices').value;
  assert.equal(amended.baseRemainingAmount,0);
  assert.equal(amended.status,'paid');
  assert.equal(changes.find(c=>c.entity==='treasuries').value.balance,650);
  assert.equal(changes.filter(c=>c.entity==='vouchers').length,0);
  assert.equal(changes.find(c=>c.entity==='parties').value.balance,-400);
});
