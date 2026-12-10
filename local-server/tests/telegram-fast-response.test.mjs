import test from 'node:test';
import assert from 'node:assert/strict';
import {getMiniControlCenter} from '../telegram-mini-control-center.mjs';
import {TelegramHub} from '../telegram-hub.mjs';

const now=new Date('2026-12-08T16:00:00Z');

test('independent authorized Telegram dashboard queries start together, never awaiting prior SQL',async()=>{
 const pending=[],queries=[];
 const pool={query:(sql,args)=>{
  queries.push({sql,args});
  return new Promise(resolve=>pending.push(()=>resolve({
   rows:sql.includes('count(*)')?[{count:0}]:[]
  })));
 }};
 const auth={telegramUserId:'42',user:{id:'u1'},
  access:{can:key=>['view_dashboard','view_inventory'].includes(key),
   canRead:()=>true}};
 const job=getMiniControlCenter({pool,workspace:'lobnan_main',auth,now});
 try{
  assert.equal(queries.length,5,'parallel reads must be issued without awaiting a prior query');
  assert.ok(queries.every(q=>q.args[0]==='lobnan_main'));
  assert.ok(queries.some(q=>q.sql.includes("entity='invoices'")));
  assert.ok(queries.some(q=>q.sql.includes("entity='inventory'")));
 }finally{for(const release of pending)release();}
 const result=await job;
 assert.equal(result.source,'PostgreSQL');
 assert.equal(result.sales.invoiceCount,0);
 assert.equal(result.stock.lowStockCount,0);
});

test('unauthorized Telegram dashboard still runs no invoice or inventory SQL',async()=>{
 const queries=[];
 const pool={query:async(sql,args)=>{
  queries.push(sql);
  return {rows:[{count:0}]};
 }};
 const auth={telegramUserId:'12',user:{id:'limited'},
  access:{can:()=>false,canRead:()=>false}};
 const result=await getMiniControlCenter({pool,workspace:'lobnan_main',auth,now});
 assert.equal(queries.length,3);
 assert.ok(queries.every(sql=>!sql.includes("entity='invoices'")&&!sql.includes("entity='inventory'")));
 assert.equal(result.sales,null);
 assert.equal(result.stock,null);
});

test('inbox wake happens only after committed report request and never on replay',async()=>{
 const statements=[];
 let offset=0;
 const client={query:async(sql,args=[])=>{
  statements.push(sql);
  if(sql.includes('SELECT last_update_id')&&sql.includes('FOR UPDATE'))
   return {rows:[{last_update_id:offset}]};
  if(sql.includes('UPDATE sync_telegram_bot_offsets SET last_update_id'))
   offset=args[2];
  return {rows:[],rowCount:1};
 },release(){}};
 const pool={connect:async()=>client,query:async()=>({rows:[]})};
 const hub=new TelegramHub(pool,'lobnan_main');
 hub.serverReportQueue=true;
 const woken=[];
 hub.onServerReportQueued=()=>{woken.push(statements.at(-1));};
 const message={update_id:50,message:{text:'محمد',message_id:50,
  from:{id:12},chat:{id:12,type:'private'}}};
 await hub.ingest(message,'100','100:secret');
 assert.deepEqual(woken,['COMMIT'],'only committed requests may wake the worker');
 await hub.ingest(message,'100','100:secret');
 assert.equal(woken.length,1,'Telegram replays must not trigger a second job');
 const before=statements.length;
 await hub.ingest({...message,update_id:51,message:{
  ...message.message,chat:{id:12,type:'supergroup'}
 }},'100','100:secret');
 assert.equal(woken.length,1,'group chats cannot trigger private account reports');
 assert.ok(statements.length>before);
});

test('Telegram getUpdates starts without waiting for slow Bot API menu maintenance',async()=>{
 let releaseMenu,startedGetUpdates=false;
 const hub=new TelegramHub({
  query:async()=>({rows:[{last_update_id:0}]}),
  connect:async()=>{throw new Error('NO_MESSAGES_EXPECTED');}
 },'lobnan_main',async()=>{
  startedGetUpdates=true;return {ok:true,json:async()=>({ok:true,result:[]})};
 });
 hub.configuration=async()=>({enabled:true,botToken:'100:secure'});
 hub.seedDefaultChat=async()=>{};
 hub.configureTelegramMenu=()=>new Promise(resolve=>{releaseMenu=resolve;});
 const polling=hub.pollOnce();
 try{
  // A microtask turn gives the synchronous transport setup time to start.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(startedGetUpdates,true,'Bot API setup must not gate long polling');
  assert.equal(await polling,0);
 }finally{releaseMenu?.();}
});
