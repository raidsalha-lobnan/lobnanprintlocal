import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {readFileSync} from 'node:fs';
import {commitMiniFinance,listMiniFinance,previewMiniPayroll,miniFinanceCapabilities} from '../telegram-mini-finance.mjs';
const date='2025-01-01';
const auth={telegramUserId:'123',user:{id:'operator'},access:{admin:true,profile:{id:'operator'},can:()=>true,canRead:()=>true,canChange:()=>true}};
const row=(entity,value,version=1)=>({entity,record_id:value.id,version,value});
const db=[
 row('employees',{id:'emp',name:'Employee',code:'E1',salaryType:'monthly',salaryAmount:1000,allowances:50,status:'active'}),
 row('employeeAdvances',{id:'adv',employeeId:'emp',amount:100,date,status:'pending',employeePostingVersion:3,disbursedImmediately:true,recoveryEntries:[],recoveryPlan:{mode:'fixed',period:'monthly',startDate:date,value:25}}),
 row('employeeDeductions',{id:'ded',employeeId:'emp',amount:10,date,status:'pending'}),
 row('employeeIncentives',{id:'inc',employeeId:'emp',amount:20,date,status:'pending'})
];
const readPool={query:async(sql,args)=>({rows:db.filter(x=>args[1].includes(x.entity))})};
test('Telegram payroll preview matches Windows calculation and eligible advance allocation',async()=>{
 const service={pool:readPool,workspace:'w'};
 const p=await previewMiniPayroll(service,auth,{startDate:date,endDate:date,calculationSystem:'monthly',employeeIds:['emp']});
 assert.equal(p.items[0].basicSalary,1000);
 assert.equal(p.items[0].netSalary,1035);
 assert.deepEqual(p.items[0].advanceAllocations,[{advanceId:'adv',amount:25}]);
 assert.equal(p.items[0].eligible[0].remaining,100);
 for(const hidden of ['employeeAdvances','employeeDeductions','employeeIncentives']){
  await assert.rejects(previewMiniPayroll(service,{...auth,access:{...auth.access,canRead:e=>e!==hidden}},{startDate:date,endDate:date,calculationSystem:'monthly',employeeIds:['emp']}),/PAYROLL_SCOPE_DENIED/);
 }
 await assert.rejects(previewMiniPayroll(service,{...auth,access:{...auth.access,canRead:()=>false}},{startDate:date,endDate:date,calculationSystem:'monthly',employeeIds:['emp']}),/NOT_VISIBLE/);
});
test('read models and capabilities respect financial permissions and do not expose payment histories',async()=>{
 const service={pool:readPool,workspace:'w'},p=await listMiniFinance(service,auth,'employees');
 assert.equal(p.records.employeeAdvances[0].remainingAmount,100);
 assert.equal(p.records.employees[0].name,'Employee');
 assert.equal(p.records.employees[0].paymentHistory,undefined);
 const limited={...auth,access:{...auth.access,canRead:e=>e!=='employees'}};
 assert.deepEqual((await listMiniFinance(service,limited,'employees')).records.employeeAdvances,[]);
 assert.equal(miniFinanceCapabilities({can:p=>p==='view_accounting'}).receive,false);
 await assert.rejects(listMiniFinance(service,{...auth,access:{...auth.access,can:()=>false}},'employees'),/PERMISSION_DENIED/);
});
test('receipt ledger replay verifies identity and exact payload before any posting',async()=>{
 const id=crypto.randomUUID(),body={action:'createDeduction',employeeId:'emp',date,amount:10,reason:'Test'},fingerprint=crypto.createHash('sha256').update(JSON.stringify({body:Object.fromEntries(Object.keys(body).sort().map(k=>[k,body[k]])),kind:'employee'})).digest('hex');
 const receipt={ok:true,draftId:id,kind:'employee',recordId:'ded-'+id,commandId:'mini-employee-'+id,number:'ded-'+id,status:'pending'};
 const queries=[],client={query:async(sql)=>{queries.push(sql);return {rows:sql.includes('FROM sync_telegram_financial_requests')?[{telegram_user_id:'123',app_user_id:'operator',fingerprint,kind:'employee',receipt}]:[]}}};
 const service={workspace:'w',syncService:{withTx:fn=>fn(client),pushInTx:()=>assert.fail('replay must not post')}};
 assert.deepEqual(await commitMiniFinance(service,auth,id,'employee',body),receipt);
 assert.ok(queries[1].includes('FOR UPDATE'));
 await assert.rejects(commitMiniFinance(service,auth,id,'employee',{...body,amount:11}),/REQUEST_REUSED/);
 await assert.rejects(commitMiniFinance(service,{...auth,telegramUserId:'456'},id,'employee',body),/OWNER_MISMATCH/);
});
test('new finance UI uses same durable enqueue and central routes; never directly changes balances',()=>{
 const js=readFileSync(new URL('../../public/telegram-finance.js',import.meta.url),'utf8');
 assert.match(js,/await enqueue\(requestId,kind,body,true\)/);
 assert.match(js,/void flushQueue\(\)/);
 assert.match(js,/finance\/payroll-preview/);
 assert.match(js,/finance\/list/);
 const server=readFileSync(new URL('../telegram-mini-finance.mjs',import.meta.url),'utf8');
 assert.match(server,/authorizeCommand\(client,workspace,auth.access,command\)/);
 assert.match(server,/pushInTx\(workspace,command,auth.user.id,client\)/);
 assert.match(server,/INSERT INTO sync_telegram_financial_requests/);
});
