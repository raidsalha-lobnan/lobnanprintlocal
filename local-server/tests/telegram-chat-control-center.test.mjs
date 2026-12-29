import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramHub} from '../telegram-hub.mjs';
import {telegramMainInlineMenu,TELEGRAM_REPORT_COMMANDS,
 isTelegramDashboardMessage,isTelegramAlertsMessage} from '../telegram-bot-menu.mjs';
import {getTelegramChatControlCenter,telegramChatDashboardText,telegramChatAlertsText,
 telegramChatDashboardButtons,telegramChatAlertsButtons} from '../telegram-chat-control-center.mjs';

const now=new Date('2026-12-08T15:00:00Z');
const fakeData={
 asOf:now.toISOString(),range:{label:'اليوم'},permissions:{sales:true,inventory:true},
 sales:{invoiceCount:2,currencies:[
  {currency:'ILS',invoices:1,total:120,cash:90,bank:30,remaining:0},
  {currency:'USD',invoices:1,total:20,cash:null,bank:null,remaining:null}]},
 stock:{lowStockCount:2},
 notices:{drafts:0,deliveryPending:1,failedReports:0},
 alerts:[{code:'TELEGRAM_PENDING',level:'info',label:'إشعارات بانتظار التسليم',count:1}]
};
test('Telegram native menu has all basic choices, opening authenticated entry forms and finance launcher',()=>{
 const buttons=telegramMainInlineMenu().inline_keyboard.flat();
 assert.equal(buttons.filter(b=>b.web_app).length,3);
 assert.ok(buttons.filter(b=>b.web_app).every(b=>b.web_app.url.includes('/telegram-pos')));
 for(const callback of ['chat_dashboard_today','chat_alerts','menu_reports','admin_drive_status'])
  assert.ok(buttons.some(b=>b.callback_data===callback));
 assert.deepEqual(TELEGRAM_REPORT_COMMANDS.map(c=>c.command),
  ['menu','invoice','voucher','reports','dashboard','alerts','drive']);
 assert.equal(isTelegramDashboardMessage('/dashboard'),true);
 assert.equal(isTelegramAlertsMessage('/alerts'),true);
});
test('dashboard and alerts are plain Telegram messages with buttons and no external links',()=>{
 const dashboard=telegramChatDashboardText(fakeData);
 const alerts=telegramChatAlertsText(fakeData);
 assert.match(dashboard,/120\.00/);
 assert.match(dashboard,/20\.00/);
 assert.match(dashboard,/PostgreSQL/);
 assert.match(alerts,/إشعارات بانتظار التسليم/);
 for(const markup of [telegramChatDashboardButtons(),telegramChatAlertsButtons()]){
  assert.ok(markup.inline_keyboard.flat().every(b=>b.callback_data&&!b.web_app&&!b.url));
  assert.ok(markup.inline_keyboard.flat().some(b=>b.callback_data==='menu_main'));
 }
 assert.ok(telegramChatDashboardButtons('week').inline_keyboard.flat()
  .some(b=>b.callback_data==='chat_dashboard_week'));
});
function fakeAuthorizedPool(invoiceDate='2026-12-08'){
 const calls=[];
 const pool={query:async(sql,args=[])=>{
  calls.push({sql,args});
  if(sql.includes('FROM sync_telegram_pos_links'))
   return {rows:[{app_user_id:'linked-account',profile:{
    id:'linked-account',status:'active',roleId:'role-admin',allowedBranchIds:['*']}}]};
  if(sql.includes("entity='roles'"))return {rows:[{value:{code:'SYS_ADMIN',permissions:{}}}]};
  if(sql.includes("entity='invoices'"))return {rows:[{
   record_id:'sale1',value:{isAccountingPosted:true,date:invoiceDate,
    totalAmount:150,currency:'ILS',cashPaidAmount:150,bankPaidAmount:0,remainingAmount:0}
  }]};
  if(sql.includes("entity='inventory'"))return {rows:[]};
  return {rows:[{count:0}]};
 }};
 return {pool,calls};
}
test('chat control center requires linked private account and PostgreSQL access policy',async()=>{
 const {pool,calls}=fakeAuthorizedPool();
 const r=await getTelegramChatControlCenter({
  pool,workspace:'lobnan_main',telegramId:'123',chatId:'123',now
 });
 assert.equal(r.sales.currencies[0].total,150);
 assert.equal(r.source,'PostgreSQL');
 assert.ok(calls.some(x=>x.sql.includes('sync_telegram_pos_links')&&x.args[1]==='123'));
 await assert.rejects(
  ()=>getTelegramChatControlCenter({pool,workspace:'lobnan_main',
   telegramId:'123',chatId:'999',now}),/TELEGRAM_CHAT_PRIVATE_REQUIRED/);
});
test('unlinked Telegram user cannot see a dashboard or any financial values',async()=>{
 let queries=0;
 const pool={query:async()=>{queries++;return {rows:[]}}};
 await assert.rejects(()=>getTelegramChatControlCenter({
  pool,workspace:'lobnan_main',telegramId:'222',chatId:'222',now
 }),/TELEGRAM_ACCOUNT_NOT_LINKED/);
 assert.equal(queries,1);
});
test('native chat callbacks edit current message, never enqueue dashboard in accounting inbox',async()=>{
 // The callback uses the real current time, unlike the separate fixed-date
 // unit case. Seed a current Cairo-day sale so the metric is meaningful
 // regardless of the date the CI suite is run.
 const parts=new Intl.DateTimeFormat('en-US',{
  timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(new Date());
 const value=kind=>parts.find(p=>p.type===kind).value;
 const today=[value('year'),value('month'),value('day')].join('-');
 const {pool:db,calls}=fakeAuthorizedPool(today);
 const requests=[];
 let lastId=0;
 const transactional={
  query:async(sql,args=[])=>{
   calls.push({sql,args});
   if(sql.includes('SELECT last_update_id')&&sql.includes('FOR UPDATE'))
    return {rows:[{last_update_id:lastId}]};
   if(sql.includes('UPDATE sync_telegram_bot_offsets SET last_update_id')){
    lastId=args[2];return {rows:[],rowCount:1};
   }
   // The transactional client must read the same authorized fixture records
   // as the main pool; otherwise a valid invoice silently disappears.
   if(/^\s*SELECT\b/i.test(sql))return db.query(sql,args);
   return {rows:[],rowCount:1};
  },release(){}
 };
 const pool={query:db.query,connect:async()=>transactional};
 const hub=new TelegramHub(pool,'lobnan_main',async(url,opts)=>{
  requests.push({url,body:JSON.parse(opts.body)});
  return {ok:true,json:async()=>({ok:true})};
 },null);
 const callback={
  update_id:25,callback_query:{
   id:'callback-25',data:'chat_dashboard_today',
   message:{message_id:50,chat:{id:123,type:'private'}},
   from:{id:123,first_name:'User'}
  }
 };
 await hub.ingest(callback,'100','100:secret');
 assert.equal(lastId,25);
 assert.ok(requests.some(q=>q.url.endsWith('/answerCallbackQuery')));
 const edit=requests.find(q=>q.url.endsWith('/editMessageText'));
 assert.equal(edit.body.message_id,50);
 assert.match(edit.body.text,/150\.00/);
 assert.equal(requests.some(q=>q.url.endsWith('/sendMessage')),false);
 assert.equal(calls.some(c=>c.sql.includes('INSERT INTO sync_telegram_inbox')),false);
});
test('reports and alerts remain in Telegram chat; invalid access fails closed',async()=>{
 const events=[];
 const transactional={
  query:async(sql,args=[])=>{
   if(sql.includes('SELECT last_update_id')&&sql.includes('FOR UPDATE'))
    return {rows:[{last_update_id:0}]};
   return {rows:[]};
  },release(){}
 };
 const hub=new TelegramHub({
  query:async()=>({rows:[]}),connect:async()=>transactional
 },'lobnan_main',async(url,opts)=>{events.push({url,data:JSON.parse(opts.body)});return{
  ok:true,json:async()=>({ok:true})
 }});
 await hub.ingest({update_id:1,message:{
  text:'/alerts',chat:{id:555,type:'private'},from:{id:555},message_id:1
 }},'100','100:secret');
 assert.ok(events.some(x=>x.url.endsWith('/sendMessage')&&
  x.data.text.includes('تحقّق من ربط حساب تلجرام')));
 assert.equal(events.some(x=>x.data?.reply_markup?.inline_keyboard?.flat()
  ?.some(b=>b.web_app)),false);
});
