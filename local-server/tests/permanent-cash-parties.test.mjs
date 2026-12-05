import test from 'node:test';
import assert from 'node:assert/strict';
import {planCashPartyProvision,ensurePermanentCashParties,guardCashCustomerCreation}
 from '../permanent-cash-parties.mjs';
import {planCashSupplierSerialMigration}
 from '../cash-party-code-migration-plan.mjs';
const row=(record_id,code,name,type='supplier',balance=0)=>({
 record_id,version:1,value:{id:record_id,code,name,type,balance,openingBalance:0}
});
const cashCustomer=row('pt-old-cash','CUST-0001','زبون نقدي','customer');
const cashSupplier=row('pt-cash-supplier','SUPP-0002','مورد نقدي');
const ordinary=row('vendor','SUPP-0001','Vendor','supplier',8010);

test('new workspace provisions both universal cash identities with first codes',async()=>{
 const planned=planCashPartyProvision([]);
 assert.equal(planned.newCustomer,true);
 assert.equal(planned.newSupplier,true);
 assert.equal(planned.supplierCode,'SUPP-0001');
 let pushed;
 const service={
  withTx:fn=>fn({query:async()=>({rows:[]})}),
  pushInTx:async(workspace,command,actor,client)=>{
   pushed={workspace,command,actor};
   return {changes:command.changes.map(c=>({...c,version:1}))};
  }
 };
 const out=await ensurePermanentCashParties(service,'brand-new-workspace');
 assert.equal(out.createdCustomer,true);assert.equal(out.createdSupplier,true);
 assert.equal(pushed.workspace,'brand-new-workspace');
 assert.equal(pushed.actor,null);
 assert.deepEqual(pushed.command.changes.map(c=>[c.id,c.value.code]),[
  ['pt-cust-1','CUST-0001'],['pt-cash-supplier','SUPP-0001']]);
 assert.deepEqual(pushed.command.changes.map(c=>c.value.balance),[0,0]);
});

test('legacy cash customer is kept under its actual ID, never recreated',()=>{
 const plan=planCashPartyProvision([cashCustomer,cashSupplier,ordinary]);
 assert.equal(plan.customerId,'pt-old-cash');
 assert.equal(plan.newCustomer,false);
 assert.equal(plan.migrationRequired,true);
 assert.equal(plan.supplierCode,'SUPP-0002');
 assert.equal(plan.newSupplier,false);
});
test('fresh workspace is idempotent after provisioning',()=>{
 const a=row('pt-cust-1','CUST-0001','زبون نقدي','customer');
 const b=row('pt-cash-supplier','SUPP-0001','مورد نقدي');
 assert.deepEqual([planCashPartyProvision([a,b]).newCustomer,
  planCashPartyProvision([a,b]).newSupplier],[false,false]);
});
test('first supplier code cannot be taken by a vendor before seed',()=>{
 assert.throws(()=>planCashPartyProvision([ordinary]),/NUMBER_OCCUPIED/);
});
test('duplicate default names or malformed protected records require review',()=>{
 assert.throws(()=>planCashPartyProvision([cashCustomer,
  row('fake','CUST-0003','زبون نقدي','customer')]),/DUPLICATE/);
 assert.throws(()=>planCashPartyProvision([cashCustomer,
  row('pt-cash-supplier','SUPP-0001','Wrong')]),/IDENTITY_REVIEW/);
});
test('client cannot fabricate the cash customer even with the right ID',()=>{
 const good={entity:'parties',id:'pt-cust-1'};
 const data={id:good.id,code:'CUST-0001',name:'زبون نقدي',
  type:'customer',balance:0,openingBalance:0};
 assert.doesNotThrow(()=>guardCashCustomerCreation(good,null,data,null,true));
 assert.throws(()=>guardCashCustomerCreation(good,null,data,null),/SERVER_ONLY/);
 assert.throws(()=>guardCashCustomerCreation(good,null,data,'staff'),/SERVER_ONLY/);
 assert.throws(()=>guardCashCustomerCreation({...good,id:'fake'},null,data,null),/SERVER_ONLY/);
 assert.throws(()=>guardCashCustomerCreation(good,null,{...data,balance:3},null),/SERVER_ONLY/);
});
test('audited legacy supplier migration swaps only display codes',()=>{
 const plan=planCashSupplierSerialMigration([cashCustomer,cashSupplier,ordinary]);
 assert.equal(plan.customerId,cashCustomer.record_id);
 assert.deepEqual(plan.changes.map(c=>[c.id,c.from,c.to]),[
  ['vendor','SUPP-0001','SUPP-0002'],
  ['pt-cash-supplier','SUPP-0002','SUPP-0001']]);
 assert.equal(ordinary.value.balance,8010);
 assert.equal(cashSupplier.value.code,'SUPP-0002');
});
test('migration is a no-op after numbers have been swapped',()=>{
 const a={...ordinary,value:{...ordinary.value,code:'SUPP-0002'}};
 const b={...cashSupplier,value:{...cashSupplier.value,code:'SUPP-0001'}};
 const plan=planCashSupplierSerialMigration([cashCustomer,a,b]);
 assert.equal(plan.alreadyApplied,true);
 assert.deepEqual(plan.changes,[]);
});
test('migration stops on extra code collision or missing default',()=>{
 assert.throws(()=>planCashSupplierSerialMigration([cashCustomer,cashSupplier,ordinary,
  row('duplicate','SUPP-0001','Duplicate')]),/DUPLICATE_OR_MISSING/);
 assert.throws(()=>planCashSupplierSerialMigration([cashCustomer,ordinary]),/CASH_SUPPLIER_REVIEW/);
});

test('commercial new workspace with only two defaults needs no migration',()=>{
 const customer=row('pt-cust-1','CUST-0001','زبون نقدي','customer');
 const supplier=row('pt-cash-supplier','SUPP-0001','مورد نقدي');
 const plan=planCashSupplierSerialMigration([customer,supplier]);
 assert.equal(plan.alreadyApplied,true);
 assert.equal(plan.changes.length,0);
});
