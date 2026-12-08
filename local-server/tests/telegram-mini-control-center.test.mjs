import test from 'node:test';
import assert from 'node:assert/strict';
import {
 miniDashboardDateRange,summarizeMiniDashboardSales,miniLowStockItems,
 buildMiniDashboardAlerts,getMiniControlCenter
} from '../telegram-mini-control-center.mjs';

const now=new Date('2026-12-08T21:30:00.000Z');
const invoice=(id,date,total,currency,additional={})=>({
 record_id:id,value:{
  isAccountingPosted:true,date,totalAmount:total,currency,
  cashPaidAmount:total,bankPaidAmount:0,remainingAmount:0,...additional
 }
});
const item=(id,stock,alert,additional={})=>({
 record_id:id,value:{name:id,code:id,category:'printing',stockQuantity:stock,
  minAlertQuantity:alert,...additional}
});
test('Cairo today rolls over independently of UTC date',()=>{
 assert.deepEqual(miniDashboardDateRange('today',now),
  {from:'2026-12-08',to:'2026-12-08',label:'اليوم'});
 assert.deepEqual(miniDashboardDateRange('week',now),
  {from:'2026-12-02',to:'2026-12-08',label:'آخر 7 أيام'});
 assert.deepEqual(miniDashboardDateRange('month',now),
  {from:'2026-12-01',to:'2026-12-08',label:'هذا الشهر'});
 assert.equal(miniDashboardDateRange('today',new Date('2026-12-08T22:30:00Z')).from,'2026-12-09');
 assert.throws(()=>miniDashboardDateRange('all',now),/TELEGRAM_DASHBOARD_PERIOD_INVALID/);
});
test('approved sales are grouped by currency, not combined into misleading total',()=>{
 const records=[
  invoice('allow','2026-12-08',100,'ILS'),
  invoice('usd','2026-12-08',20,'USD'),
  invoice('private','2026-12-08',9000,'ILS'),
  invoice('yesterday','2026-12-07',70,'ILS'),
  invoice('draft','2026-12-08',300,'ILS',{isAccountingPosted:false}),
  invoice('cancelled','2026-12-08',99,'ILS',{cancelled:true}),
  invoice('legacy','2026-12-08',7,'ILS',{cashPaidAmount:undefined,bankPaidAmount:undefined,remainingAmount:undefined})
 ];
 const summary=summarizeMiniDashboardSales(records,(_entity,_value,id)=>id!=='private',
  {from:'2026-12-08',to:'2026-12-08'});
 assert.equal(summary.invoiceCount,3);
 assert.deepEqual(summary.currencies,[
  {currency:'ILS',invoices:2,total:107,cash:null,bank:null,remaining:null},
  {currency:'USD',invoices:1,total:20,cash:20,bank:0,remaining:0}
 ]);
});
test('low inventory excludes unauthorized, services and deleted products',()=>{
 const rows=[
  item('visible',2,5),
  item('private',1,10),
  item('service',0,5,{category:'services'}),
  item('not-low',10,5),
  item('removed',0,5,{_deleted:true})
 ];
 assert.deepEqual(miniLowStockItems(rows,(_kind,_value,id)=>id!=='private'),
  [{name:'visible',code:'visible',available:2,minimum:5}]);
});
test('alerts count is derived only from verified input and never fabricated',()=>{
 assert.deepEqual(buildMiniDashboardAlerts({}),[]);
 assert.deepEqual(buildMiniDashboardAlerts({drafts:3,deliveryPending:2}).map(a=>a.code),
  ['TELEGRAM_PENDING','SAVED_DRAFTS']);
});
test('server control center uses verified session, workspace, user and scoped queries',async()=>{
 const queries=[];
 const fake={query:async(sql,args)=>{
  queries.push({sql,args});
  if(sql.includes("entity='invoices'"))return {rows:[
   invoice('visible','2026-12-08',120,'ILS'),invoice('denied','2026-12-08',300,'ILS')
  ]};
  if(sql.includes("entity='inventory'"))return {rows:[item('stock-low',1,4)]};
  if(sql.includes('sync_telegram_pos_drafts'))return {rows:[{count:2}]};
  if(sql.includes('sync_telegram_recipients'))return {rows:[{count:1}]};
  if(sql.includes('sync_telegram_inbox'))return {rows:[{count:0}]};
  throw Error('UNEXPECTED_QUERY');
 }};
 const auth={
  telegramUserId:'12345',user:{id:'real-active-user'},
  access:{can:perm=>['view','view_pos','view_invoices','view_inventory','view_dashboard'].includes(perm),
   canRead:(_entity,_value,id)=>id!=='denied'}
 };
 const result=await getMiniControlCenter({pool:fake,workspace:'lobnan_main',auth,period:'today',now});
 assert.equal(result.source,'PostgreSQL');
 assert.equal(result.sales.invoiceCount,1);
 assert.equal(result.sales.currencies[0].total,120);
 assert.equal(result.stock.lowStockCount,1);
 assert.equal(result.notices.drafts,2);
 assert.equal(result.notices.deliveryPending,1);
 assert.equal(result.alerts.length,3);
 assert.ok(queries.every(q=>q.args[0]==='lobnan_main'));
 assert.ok(queries.some(q=>q.sql.includes('sync_telegram_pos_drafts')&&q.args[1]==='12345'&&q.args[2]==='real-active-user'));
 assert.ok(queries.some(q=>q.sql.includes('sync_telegram_recipients')&&q.args[1]==='12345'));
});
test('unauthorized users cannot query sales or inventory, nor learn their counts',async()=>{
 const queries=[];
 const pool={query:async(sql)=>{queries.push(sql);return {rows:[{count:0}]};}};
 const auth={telegramUserId:'5',user:{id:'restricted'},
  access:{can:()=>false,canRead:()=>false}};
 const value=await getMiniControlCenter({pool,workspace:'a',auth,now});
 assert.equal(value.sales,null);
 assert.equal(value.stock,null);
 assert.equal(value.permissions.sales,false);
 assert.ok(queries.every(sql=>!sql.includes("entity='invoices'")&&!sql.includes("entity='inventory'")));
 await assert.rejects(()=>getMiniControlCenter({pool,workspace:'a',
  auth:{...auth,telegramUserId:''},now}),/TELEGRAM_DASHBOARD_NOT_AUTHORIZED/);
});
test('database failure is never replaced with a fake green health status',async()=>{
 const pool={query:async()=>{throw Error('DATABASE_OFFLINE');}};
 await assert.rejects(()=>getMiniControlCenter({pool,workspace:'a',now,
 auth:{telegramUserId:'15',user:{id:'u'},access:{can:()=>false,canRead:()=>false}}}),/DATABASE_OFFLINE/);
});
