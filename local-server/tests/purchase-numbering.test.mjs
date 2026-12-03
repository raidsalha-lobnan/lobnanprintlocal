import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNumber} from '../sync-domain.mjs';
import {nextPurchaseNumber,claimNewPurchase,applyPurchaseClaim,preserveConfirmedPurchaseTransactionNumbers} from '../purchase-numbering.mjs';
test('sales continue their existing counter with eight digits; purchase counters ignore the year',()=>{
 assert.equal(makeNumber(907),'INV-00000907');
 assert.equal(nextPurchaseNumber([]),'PUR-00000001');
 assert.equal(nextPurchaseNumber(['PUR-2025-0099','PUR-2026-000003','PUR-00000101','INV-99999999','TEMP-PUR-abc']),'PUR-00000102');
 assert.throws(()=>makeNumber(100000000),/SALES_SERIAL_EXHAUSTED/);
 assert.throws(()=>nextPurchaseNumber(['PUR-99999999']),/PURCHASE_SERIAL_EXHAUSTED/);
});
test('claims use all historical years and permanent claims, reject an unlinked new document',async()=>{
 const calls=[]; const client={query:async(sql,args)=>{
 calls.push({sql,args});
 if(sql.includes("value->>'invoiceNumber'"))return {rows:[{code:'PUR-2025-000003'}]};
 if(sql.includes('SELECT invoice_number'))return {rows:[{code:'PUR-00000007'}]};
 return {rows:[]};
 }};
 const changes=[{entity:'purchases',id:'pur-a',expectedVersion:0,value:{invoiceNumber:'TEMP-PUR-pur-a'}},{entity:'journalEntries',id:'je-a',expectedVersion:0,value:{referenceType:'purchase',referenceId:'pur-a',lines:[{accountCode:'1301',debit:10,credit:0},{accountCode:'2101',debit:0,credit:10}]}}];
 const claim=await claimNewPurchase(client,'lobnan_main',{changes});
 assert.equal(claim.number,'PUR-00000008');
 assert.deepEqual(calls.at(-1).args,['lobnan_main','PUR-00000008','pur-a']);
 await assert.rejects(claimNewPurchase(client,'lobnan_main',{changes:changes.slice(0,1)}),/PURCHASE_NUMBER_REQUIRES_LINKED_POSTING/);
});
test('only purchase-linked new evidence is rewritten; UUIDs, amounts, earlier snapshots and unrelated text stay unchanged',()=>{
 const claim={id:'pur-a',oldNumber:'TEMP-PUR-pur-a',number:'PUR-00000008'};
 const n=claim.oldNumber;
 const doc=applyPurchaseClaim({entity:'purchases',id:claim.id},{id:claim.id,invoiceNumber:n,totalAmount:100,supplierInvoiceNumber:'A001'},claim);
 assert.equal(doc.id,claim.id);assert.equal(doc.invoiceNumber,claim.number);assert.equal(doc.tempInvoiceNumber,n);assert.equal(doc.totalAmount,100);
 const j={referenceType:'purchase',referenceId:claim.id,entryNumber:'JE-'+n,description:'Purchase '+n,lines:[{description:n,debit:100,credit:0}]};
 assert.deepEqual(applyPurchaseClaim({entity:'journalEntries',id:'j'},j,claim),{...j,entryNumber:'JE-'+claim.number,description:'Purchase '+claim.number,lines:[{description:claim.number,debit:100,credit:0}]});
 const unrelated={...j,referenceId:'pur-b'};
 assert.deepEqual(applyPurchaseClaim({entity:'journalEntries',id:'other'},unrelated,claim),unrelated);
 const move={referenceType:'purchase',referenceNumber:n,quantity:2};
 assert.deepEqual(applyPurchaseClaim({entity:'stockMovements',id:'sm-pur-a-sku'},move,claim),{...move,referenceNumber:claim.number,referenceId:claim.id,sourcePurchaseId:claim.id});
 const tx={id:'tx1',referenceType:'purchase',referenceId:'pur-b',voucherNumber:'PAY-PUR-00000007',amount:5,description:'Confirmed purchase'};
 const newer={id:'tx2',referenceType:'purchase',referenceId:'pur-a',voucherNumber:'PAY-'+n,amount:7};
 const treasury=applyPurchaseClaim({entity:'treasuries',id:'t'},{balance:88,transactions:[tx,newer]},claim);
 assert.deepEqual(treasury.transactions,[tx,{...newer,voucherNumber:'PAY-'+claim.number}]);
 const next={balance:80,transactions:[{...tx,voucherNumber:'PAY-TEMP-PUR-pur-b',description:'Old offline text'},newer]};
 const restored=preserveConfirmedPurchaseTransactionNumbers({transactions:[tx]},next);
 assert.deepEqual(restored,{balance:80,transactions:[tx,newer]});
});

test('obsolete device cannot create a new purchase on the retired inventory ledger',async()=>{
 const changes=[{entity:'purchases',id:'pur-old',expectedVersion:0,value:{invoiceNumber:'TEMP-PUR-pur-old'}},{entity:'journalEntries',id:'je-old',expectedVersion:0,value:{referenceType:'purchase',referenceId:'pur-old',lines:[{accountCode:'1302',debit:100,credit:0},{accountCode:'2101',debit:0,credit:100}]}}];
 const client={query:async()=>{throw Error('UNEXPECTED_SQL_BEFORE_VALIDATION')}};
 await assert.rejects(claimNewPurchase(client,'ci-inventory',{changes}),/PURCHASE_INVENTORY_LEDGER_UPDATE_REQUIRED/);
 changes[1].value.lines[0].accountCode='5201';
 await assert.rejects(claimNewPurchase(client,'ci-inventory',{changes}),/PURCHASE_INVENTORY_DEBIT_REQUIRED/);
});
