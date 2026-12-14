import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type JsonObject} from '../src/sync-next/types';

const source=(file:string)=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
const between=(text:string,start:string,end:string)=>{
  const i=text.indexOf(start),j=text.indexOf(end,i+start.length);
  assert.ok(i>=0&&j>i,'Missing code markers: '+start);
  return text.slice(i,j);
};

test('employee adjustments are one durable command and survive offline restart',async()=>{
  const workspace='employee-adj-'+crypto.randomUUID(),namespace='employee-ns-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,namespace);
  const id='ded-'+crypto.randomUUID();
  const record:JsonObject={id,employeeId:'emp-123',employeeName:'Example',amount:25,
    date:'2026-12-14',reason:'Test',status:'pending'};
  const command=await local.enqueue([{entity:'employeeDeductions',id,value:record}],
    'employee-adjustment-create-'+id,undefined,undefined,
    new Map([[recordKey('employeeDeductions',id),null]]));
  assert.equal((await local.pending()).length,1);
  await local.close();
  const reopened=new LocalSyncDb(workspace,namespace);
  const pending=await reopened.pending();
  assert.equal(pending.length,1);
  assert.equal(pending[0].id,command.id);
  assert.equal(pending[0].changes.length,1);
  assert.equal((await reopened.listVisibleGrouped(['employeeDeductions'])).employeeDeductions[0].value?.status,'pending');
  await reopened.close();
});

test('approved/payroll status cannot be overwritten with a stale cancellation baseline',async()=>{
  const workspace='ded-cas-'+crypto.randomUUID(),namespace='ded-cas-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,namespace);
  const id='ded-'+crypto.randomUUID(),key=recordKey('employeeDeductions',id);
  const posted:JsonObject={id,employeeId:'emp-1',amount:20,status:'deducted'};
  const first=await local.enqueue([{entity:'employeeDeductions',id,value:posted}]);
  await local.ack(first.id,[{entity:'employeeDeductions',id,value:posted,version:1}]);
  const stale:JsonObject={...posted,status:'pending'};
  await assert.rejects(
    ()=>local.enqueue([{entity:'employeeDeductions',id,value:{...posted,status:'cancelled'}}],
      'employee-adjustment-cancel-'+crypto.randomUUID(),undefined,undefined,
      new Map([[key,stale]])),
    /PURCHASE_CONCURRENT_MODIFICATION_REOPEN/
  );
  assert.equal((await local.pending()).length,0);
  const saved=await local.listVisibleGrouped(['employeeDeductions']);
  assert.equal(saved.employeeDeductions[0].value?.status,'deducted');
  await local.close();
});

test('employee master and adjustment screens wait for durable local saves',()=>{
  const context=source('context/AccountingContext.tsx');
  const masters=between(context,'const employeeMasterWriteInFlight=','const employeePostingInFlight=');
  assert.match(masters,/await queueCatalogBundle\('employees'/);
  assert.doesNotMatch(masters,/persistLocalRecord|removeLocalRecord|registerDeletedDoc/);
  assert.ok(masters.indexOf('await queueCatalogBundle')<masters.indexOf('setEmployees(prev'));
  const adjustments=between(context,'const employeeAdjustmentWriteInFlight=','const createDraftPayrollSheet:');
  assert.match(adjustments,/await queueCatalogBundle\(entity/);
  assert.match(adjustments,/previous\.status!=='pending'/);
  assert.doesNotMatch(adjustments,/persistLocalRecord|removeLocalRecord|registerDeletedDoc/);
  const modal=source('components/EmployeeAdjustmentsModal.tsx');
  assert.match(modal,/await addEmployeeDeduction\(/);
  assert.match(modal,/await addEmployeeIncentive\(/);
  assert.match(modal,/submissionInFlight\.current=true/);
  const employees=source('components/EmployeesView.tsx');
  assert.match(employees,/await addEmployee\(empData\)/);
  assert.match(employees,/await updateEmployee\(editingEmployee\.id,empData\)/);
  assert.match(employees,/await deleteEmployee\(emp\.id\)/);
  const autocomplete=source('components/common/AutocompleteCombobox.tsx');
  assert.match(autocomplete,/const saved=await addEmployee\(created\)/);
  assert.doesNotMatch(autocomplete,/unifiedRepository\.put\('employees'/);
  const view=source('components/EmployeeAdjustmentsView.tsx');
  assert.match(view,/await cancelEmployeeDeduction\(/);
  assert.match(view,/await cancelEmployeeIncentive\(/);
});

test('legacy clearing edits never perform unverified balance or journal rewrites',()=>{
  const context=source('context/AccountingContext.tsx');
  const clearing=between(context,'const updateDebtClearing=','const adjustTreasuryBalance = (');
  assert.match(clearing,/success:false/);
  assert.doesNotMatch(clearing,/updateParty\(|setJournalEntries\(|setDebtClearings\(|persistLocalRecord\(/);
});
