import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context={module:{exports:{}}};vm.runInNewContext(readFileSync(new URL('../public/telegram-offline.js',import.meta.url),'utf8'),context);const policy=context.module.exports;
test('server outage uses only fresh cache for same linked identity',()=>{
 const now=1e10,c={savedAt:now-24*3600000,data:{ok:true,telegramUserId:'123',appUserId:'a',parties:[]},items:[]};
 assert.equal(policy.validCache(c,'123',now),true);
 assert.equal(policy.validCache(c,'456',now),false);
 assert.equal(policy.MAX_CACHE_AGE,30*24*3600000); assert.equal(policy.validCache({...c,savedAt:now-29*24*3600000},'123',now),true); assert.equal(policy.validCache({...c,savedAt:now-30*24*3600000+1},'123',now),true); assert.equal(policy.validCache({...c,savedAt:now-30*24*3600000},'123',now),false);
 assert.equal(policy.validCache({...c,savedAt:now+1},'123',now),false);
 assert.equal(policy.validCache(null,'123',now),false);
});
test('network and proxy errors are eligible; permission and invalid session errors are not',()=>{
 for(const error of [{name:'TypeError'},{name:'AbortError'},{httpStatus:503},{httpStatus:404,gateway:true},{httpStatus:200,gateway:true}])assert.equal(policy.isUnavailable(error),true);
 for(const error of [{httpStatus:401,gateway:true},{httpStatus:403},{httpStatus:404,applicationCode:true},{httpStatus:422},{message:'MINI_QUEUE_OWNER_CHANGED'}])assert.equal(policy.isUnavailable(error),false);
});
test('cash customer resolved by code only; local search and selecting full name',()=>{
 assert.equal(policy.cashCustomerId([{id:'other',code:'CUST-0002'},{id:'cash',code:'CUST-0001'}]),'cash');
 assert.equal(policy.cashCustomerId([{id:'other',code:'CUST-0002'}]),'');
 assert.equal(policy.searchCatalog([{id:'a',name:'ورق',code:'PRI-00001'}],'PRI').length,1);
 let selected=0;policy.selectCustomerText({select(){selected++}});assert.equal(selected,1);
});
test('cashier integration uses fresh cash default for new invoices, verified cache, local outbox and offline searches',()=>{
 const js=readFileSync(new URL('../public/telegram-pos.js',import.meta.url),'utf8');
 assert.match(js,/selectKind\('sale'\);resetCashCustomer\(\)/);
 assert.match(js,/sel.value=offline.cashCustomerId\(state.people\)/);
 assert.doesNotMatch(js,/telegram_pos_last_customer/);
 assert.match(js,/await enqueue\(id,'invoice'/);
 assert.match(js,/await outbox.confirm\(r.id,receipt\)/);
 assert.match(js,/offline.searchCatalog\(localCatalog,query\)/);
 assert.match(js,/offline.selectCustomerText\(el\('customerSearch'\)\)/);
});

test('approximate Arabic customer lookup ranks exact codes and normalized names above typo matches',()=>{
 const parties=[{id:'a',name:'أحمد مهدي',code:'CUST-0002'},{id:'b',name:'محمد سليم',code:'CUST-0003'},{id:'c',name:'أحمد محمود',code:'CUST-0004'}];
 assert.equal(policy.matchParties(parties,'احمد مهدى')[0].id,'a');
 assert.equal(policy.matchParties(parties,'احمد مهد')[0].id,'a');
 assert.equal(policy.matchParties(parties,'احمد مهدي')[0].id,'a');
 assert.equal(policy.matchParties(parties,'احمد مهديي')[0].id,'a');
 assert.equal(policy.matchParties(parties,'CUST-0003')[0].id,'b');
 assert.equal(policy.matchParties(parties,'كركدن').length,0);
});
