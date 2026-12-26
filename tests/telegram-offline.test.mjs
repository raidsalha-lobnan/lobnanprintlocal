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

test('verified prior device starts from cache immediately; no network promise or stale balances',async()=>{
 const now=Date.now(),cache={savedAt:now-1000,data:{ok:true,telegramUserId:'123',appUserId:'a',
  parties:[{id:'p',name:'عميل',balance:150,phone:'private'}],
  suppliers:[{id:'s',balance:300,phone:'private'}],drafts:[{draftId:'server-draft'}],
  canReceipts:true,canPayments:true,canPurchases:true},items:[{id:'i'}]};
 let calls=0;
 const result=await policy.startup(cache,'123',now,()=>{calls++;return new Promise(()=>{});});
 assert.equal(calls,0);assert.equal(result.verified,false);
 assert.equal(result.data.parties[0].balance,undefined);assert.equal(result.data.parties[0].phone,undefined);
 assert.equal(result.data.suppliers[0].balance,undefined);
 assert.equal(result.data.drafts.length,0);
 assert.equal(result.data.canReceipts,true);assert.equal(result.data.canPayments,true);
 assert.equal(result.items[0].id,'i');
});

test('uncached, expired or mismatched Telegram account must bootstrap from server',async()=>{
 const now=Date.now(),cache={savedAt:now-policy.MAX_CACHE_AGE,data:{ok:true,telegramUserId:'123',appUserId:'a',parties:[]},items:[]};
 for(const c of [null,cache,{...cache,savedAt:now,data:{...cache.data,telegramUserId:'456'}}]){
  let calls=0;
  await assert.rejects(policy.startup(c,'123',now,async()=>{calls++;throw Error('OFFLINE_CACHE_REQUIRED');}),/OFFLINE_CACHE_REQUIRED/);
  assert.equal(calls,1);
 }
 await assert.rejects(policy.startup(null,'123',now,async()=>({ok:true,telegramUserId:'456',appUserId:'other',parties:[]})),/OWNER_UNVERIFIED/);
 const first=await policy.startup(null,'123',now,async()=>({ok:true,telegramUserId:'123',appUserId:'a',parties:[]}));
 assert.equal(first.verified,true);
});


test('Telegram offline and verified results use natural SKU before limit without changing queued objects',()=>{
 const items=[{id:'44',code:'PRI-44',name:'item'},{id:'10',code:'PRI-10',name:'item'},
  {id:'2',code:'PRI-2',name:'item'},{id:'1',code:'PRI-1',name:'item'}];
 const before=JSON.stringify(items);
 assert.deepEqual(Array.from(policy.searchCatalog(items,'PRI'),x=>x.id),['1','2','10','44']);
 assert.deepEqual(Array.from(policy.orderCatalogMatches(items,'PRI'),x=>x.id),['1','2','10','44']);
 assert.equal(policy.searchCatalog(items,'PRI-44')[0],items[0]);
 const many=Array.from({length:80},(_,i)=>({id:String(80-i),code:'PRI-'+String(80-i),name:'item'}));
 assert.deepEqual(Array.from(policy.searchCatalog(many,'PRI'),x=>x.id),Array.from({length:35},(_,i)=>String(i+1)));
 assert.equal(JSON.stringify(items),before);
});

test('offline dropdown shows most sold items with exact searches and category/SKU ties',()=>{
 const items=[{id:'acc',code:'ACC-1',name:'item',category:'office_supplies',salesFrequency90:5},
  {id:'pri10',code:'PRI-10',name:'item',category:'print_raw',salesFrequency90:5},
  {id:'pri2',code:'PRI-2',name:'item',category:'print_raw',salesFrequency90:5},
  {id:'book',code:'BOK-1',name:'item',category:'stationery',salesFrequency90:9}];
 const before=JSON.stringify(items);
 assert.deepEqual(Array.from(policy.searchCatalog(items,''),x=>x.id),['book','pri2','pri10','acc']);
 assert.equal(policy.searchCatalog(items,'ACC-1')[0].id,'acc');
 assert.equal(JSON.stringify(items),before);
});
