import test from 'node:test';
import assert from 'node:assert/strict';
import {proveDeletedInvoice} from '../deleted-invoice-audit-proof.mjs';
import {assessFinancialChains} from '../financial-chain-audit.mjs';
import {assessWorkspaceRecords} from '../operational-health-audit.mjs';
const row=(record_id,value)=>({record_id,value:{id:record_id,...value}});
test('deleted invoice proof requires exact signed reversal and original stock identity',()=>{
 const id='inv-1',original=row('old',{type:'out_sale',itemId:'item',quantity:1,totalValue:90,balanceBefore:5,balanceAfter:4,referenceType:'pos_invoice',referenceNumber:'TEMP-'+id});
 const correction=row('new',{type:'in_adjustment',itemId:'item',quantity:1,totalValue:90,balanceBefore:4,balanceAfter:5,referenceType:'invoice_correction',sourceInvoiceId:id,approvedRevision:true,internalCorrection:true});
 const j=(id2,type,lines)=>row(id2,{referenceType:type,referenceId:id,lines});
 const line=(accountCode,debit,credit)=>({accountCode,debit,credit});
 const sales=j('sale','pos_invoice',[line('1201',100,0),line('4101',0,100)]);
 const cogs=j('cogs','cogs',[line('5101',90,0),line('1301',0,90)]);
 const reverse=j('rev','invoice_correction',[line('1201',0,100),line('4101',100,0),line('5101',0,90),line('1301',90,0)]);
 const receipt={deletionAudit:{actorId:'actor',invoice:{id,invoiceNumber:'INV-1',costPostingEvidence:{source:'verified_legacy_stock_movements',physicalItemCount:1,totalCost:90,recovery:{movementIds:['old'],costJournalId:'cogs'}}}},changes:[{entity:'invoices',id,value:null},{entity:'stockMovements',id:'new',value:correction.value},{entity:'journalEntries',id:'rev',value:reverse.value}]};
 const args={invoiceId:id,tombstone:true,receipt,journals:[sales,cogs,reverse],stock:[original,correction]};
 const proof=proveDeletedInvoice(args);assert.ok(proof);
 const data={invoices:[],journalEntries:args.journals,stockMovements:args.stock,inventory:[row('item',{})],verifiedDeletedInvoices:[proof]};
 assert.equal(assessFinancialChains(data).byType.STOCK_SOURCE_INVOICE_MISSING,undefined);
 assert.equal(assessWorkspaceRecords(data).byType.JOURNAL_INVOICE_ID_NOT_FOUND,undefined);
 assert.equal(assessWorkspaceRecords(data).byType.EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING,undefined);
 assert.equal(proveDeletedInvoice({...args,tombstone:false}),null);
 assert.equal(proveDeletedInvoice({...args,stock:[correction]}),null);
 assert.equal(proveDeletedInvoice({...args,journals:[sales,cogs]}),null);
 assert.equal(proveDeletedInvoice({...args,stock:[original,{...correction,value:{...correction.value,quantity:2}}]}),null);
 assert.equal(assessFinancialChains({...data,verifiedDeletedInvoices:[]}).byType.STOCK_SOURCE_INVOICE_MISSING,1);
});
test('embedded purchase voucher requires original invoice journal and exact treasury movement',()=>{
 const pid='pur-1',v=row('vch-'+pid+'-bank',{type:'payment',partyId:'p',paymentMethod:'bank_transfer',currency:'ILS',exchangeRate:1,amount:3219,baseAmount:3219,relatedDocType:'purchase',relatedDocId:pid,voucherNumber:'PAY-PUR-1-B',treasuryAccountCode:'CASH-1102'});
 const p=row(pid,{supplierId:'p',totalAmount:3219,paidAmount:3219,basePaidAmount:3219});
 const t=row('bank',{accountCode:'CASH-1102',type:'bank_account',transactions:[{referenceId:pid,referenceType:'purchase',type:'withdrawal',baseAmount:-3219,amount:3219,currency:'ILS',exchangeRate:1,voucherNumber:v.value.voucherNumber}]});
 const j=row('j',{referenceType:'purchase',referenceId:pid,lines:[{accountCode:'1301',debit:3219,credit:0},{accountCode:'1102',debit:0,credit:3219}]});
 const data={purchases:[p],vouchers:[v],treasuries:[t],journalEntries:[j]};
 const audit=assessFinancialChains(data);
 assert.equal(audit.byType.VOUCHER_JOURNAL_CARDINALITY,undefined);
 assert.equal(audit.verifiedEmbeddedPurchaseVouchers.length,1);
 assert.equal(assessFinancialChains({...data,purchases:[{...p,value:{...p.value,basePaidAmount:3319,paymentVoucherTotalBase:100}}]}).byType.VOUCHER_JOURNAL_CARDINALITY,undefined);
 assert.equal(assessFinancialChains({...data,treasuries:[]}).byType.VOUCHER_JOURNAL_CARDINALITY,1);
 assert.equal(assessFinancialChains({...data,journalEntries:[{...j,value:{...j.value,lines:[{accountCode:'1301',debit:3000,credit:0},{accountCode:'1102',debit:0,credit:3000}]}}]}).byType.VOUCHER_JOURNAL_CARDINALITY,1);
});


test('read-only operational snapshot verifies documentary invoice deletion before suppressing orphan errors',async()=>{
 const {runWorkspaceReadOnlyAudit}=await import('../operational-health-audit.mjs');
 const iid='inv1',original=row('out1',{
   type:'out_sale',itemId:'item',quantity:1,totalValue:90,
   balanceBefore:5,balanceAfter:4,referenceType:'pos_invoice',referenceNumber:'TEMP-'+iid
 });
 const correction=row('back1',{
   type:'in_adjustment',itemId:'item',quantity:1,totalValue:90,balanceBefore:4,
   balanceAfter:5,referenceType:'invoice_correction',sourceInvoiceId:iid,
   approvedRevision:true,internalCorrection:true
 });
 const line=(accountCode,debit,credit)=>({accountCode,debit,credit});
 const sales=row('sales1',{referenceType:'pos_invoice',referenceId:iid,
   lines:[line('1201',100,0),line('4101',0,100)]});
 const cogs=row('cost1',{referenceType:'cogs',referenceId:iid,
   lines:[line('5101',90,0),line('1301',0,90)]});
 const reversal=row('reversal1',{referenceType:'invoice_correction',referenceId:iid,
   lines:[line('1201',0,100),line('4101',100,0),line('5101',0,90),line('1301',90,0)]});
 const receipt={deletionAudit:{
   actorId:'actor',invoice:{id:iid,invoiceNumber:'INVOICE-EXAMPLE',
     costPostingEvidence:{source:'verified_legacy_stock_movements',
     physicalItemCount:1,totalCost:90,recovery:{movementIds:['out1'],costJournalId:'cost1'}}}
 },changes:[
   {entity:'invoices',id:iid,value:null},
   {entity:'stockMovements',id:'back1',value:correction.value},
   {entity:'journalEntries',id:'reversal1',value:reversal.value}
 ]};
 const data={
   invoices:[{record_id:iid,version:2,value:null}],
   journalEntries:[sales,cogs,reversal],
   stockMovements:[original,correction],
   inventory:[row('item',{name:'test'})]
 };
 const before=JSON.stringify(data);
 const inspect=async(hasProof)=>{
   const sqls=[];let released=false;
   const pool={async connect(){return{
     async query(sql,params=[]){
       sqls.push(sql);
       if(sql.startsWith('SELECT record_id,version,value FROM sync_records'))
         return {rows:data[params[1]]||[]};
       if(sql.startsWith('SELECT receipt FROM sync_invoice_revision_requests'))
         return {rows:hasProof?[{receipt}]:[]};
       if(sql.startsWith('SELECT value IS NULL AS deleted'))
         return {rows:[{deleted:true}]};
       if(sql.startsWith('SELECT count(*)::int AS committed_commands'))
         return {rows:[{committed_commands:0,distinct_commands:0}]};
       if(sql.startsWith('SELECT count(*)::bigint AS count'))
         return {rows:[{count:0,max_sequence:0}]};
       return {rows:[]};
     },release(){released=true;}
   }}};
   const result=await runWorkspaceReadOnlyAudit(pool,'w1');
   assert.equal(released,true);
   assert.match(sqls[0],/REPEATABLE READ READ ONLY/);
   assert.ok(sqls.every(s=>/^(BEGIN|SELECT|COMMIT)\b/.test(s)));
   return result;
 };
 const proved=await inspect(true);
 assert.equal(proved.verifiedDeletedInvoiceCount,1);
 assert.deepEqual(proved.missingInvoiceEvidence,{
   unverifiedTombstoneRefs:0,unverifiedSoftDeletedRefs:0,noInvoiceRecordRefs:0
 });
 assert.equal(proved.financialChains.byType.STOCK_SOURCE_INVOICE_MISSING,undefined);
 assert.equal(proved.byType.EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING,undefined);
 assert.equal(proved.byType.JOURNAL_INVOICE_ID_NOT_FOUND,undefined);
 const unproved=await inspect(false);
 assert.equal(unproved.verifiedDeletedInvoiceCount,0);
 assert.deepEqual(unproved.missingInvoiceEvidence,{
   unverifiedTombstoneRefs:1,unverifiedSoftDeletedRefs:0,noInvoiceRecordRefs:0
 });
 assert.equal(unproved.financialChains.byType.STOCK_SOURCE_INVOICE_MISSING,1);
 assert.equal(unproved.byType.EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING,1);
 assert.equal(unproved.byType.JOURNAL_INVOICE_ID_NOT_FOUND,2);
 const {classifyMissingInvoiceReferenceEvidence}=await import('../operational-health-audit.mjs');
 assert.deepEqual(classifyMissingInvoiceReferenceEvidence({...data,invoices:[]},[]),{
   unverifiedTombstoneRefs:0,unverifiedSoftDeletedRefs:0,noInvoiceRecordRefs:1
 });
 assert.deepEqual(classifyMissingInvoiceReferenceEvidence({
   ...data,invoices:[row(iid,{_deleted:true})]
 },[]),{
   unverifiedTombstoneRefs:0,unverifiedSoftDeletedRefs:1,noInvoiceRecordRefs:0
 });
 assert.equal(JSON.stringify(data),before,'audit must not modify any records');
});
