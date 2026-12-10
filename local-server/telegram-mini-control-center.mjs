// Read-only, access-scoped Telegram Mini App control center.
// Never calculate accounting facts from pending browser/outbox changes.
const isoDateAt=(now,timeZone='Africa/Cairo')=>{
 const parts=new Intl.DateTimeFormat('en-US',{
  timeZone,year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(now);
 const get=part=>parts.find(x=>x.type===part)?.value||'';
 return [get('year'),get('month'),get('day')].join('-');
};
const subtractDays=(iso,days)=>{
 const date=new Date(iso+'T12:00:00.000Z');date.setUTCDate(date.getUTCDate()-days);
 return date.toISOString().slice(0,10);
};
export function miniDashboardDateRange(period='today',now=new Date()){
 const end=isoDateAt(now);
 if(period==='today')return {from:end,to:end,label:'اليوم'};
 if(period==='week')return {from:subtractDays(end,6),to:end,label:'آخر 7 أيام'};
 if(period==='month')return {from:end.slice(0,7)+'-01',to:end,label:'هذا الشهر'};
 const error=new Error('TELEGRAM_DASHBOARD_PERIOD_INVALID');
 error.status=422;throw error;
}
const number=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
const currencyCode=value=>{
 const normalized=String(value||'').trim().toUpperCase();
 return /^[A-Z]{3,5}$/.test(normalized)?normalized:'UNKNOWN';
};
const rounded=value=>Math.round((value+Number.EPSILON)*100)/100;
const currentInvoice=value=>value&&value.isAccountingPosted===true&&value._deleted!==true&&
 value.isDeleted!==true&&value.cancelled!==true&&value.isCancelled!==true&&
 !['cancelled','void','draft'].includes(String(value.status||'').toLowerCase());
export function summarizeMiniDashboardSales(records,canRead,{from,to}){
 const byCurrency=new Map();
 let count=0;
 for(const record of records){
  const value=record.value;
  if(!currentInvoice(value)||!canRead('invoices',value,record.record_id))continue;
  const date=String(value.date||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<from||date>to)continue;
  const amount=number(value.totalAmount);
  if(amount===null)continue;
  const currency=currencyCode(value.currency);
  const group=byCurrency.get(currency)||{currency,invoices:0,total:0,cash:0,bank:0,remaining:0,breakdownComplete:true};
  group.invoices++;group.total+=amount;count++;
  // Don't invent cash/bank splits for legacy invoices with no evidence.
  const cash=number(value.cashPaidAmount);
  const bank=number(value.bankPaidAmount);
  const remaining=number(value.remainingAmount);
  if(cash===null||bank===null||remaining===null||Math.abs(cash+bank+remaining-amount)>0.02)group.breakdownComplete=false;
  else {group.cash+=cash;group.bank+=bank;group.remaining+=remaining;}
  byCurrency.set(currency,group);
 }
 return {invoiceCount:count,currencies:[...byCurrency.values()]
  .sort((a,b)=>a.currency.localeCompare(b.currency))
  .map(x=>({
   currency:x.currency,invoices:x.invoices,total:rounded(x.total),
   cash:x.breakdownComplete?rounded(x.cash):null,
   bank:x.breakdownComplete?rounded(x.bank):null,
   remaining:x.breakdownComplete?rounded(x.remaining):null
  }))};
}
export function miniLowStockItems(records,canRead){
 return records.filter(record=>{
  const value=record.value;
  if(!value||value._deleted===true||!canRead('inventory',value,record.record_id))return false;
  if(['copy_scan','services'].includes(value.category)||String(value.barcode||'')==='DELIVERY')return false;
  const stock=Number(value.stockQuantity),threshold=Number(value.minAlertQuantity);
  return Number.isFinite(stock)&&Number.isFinite(threshold)&&threshold>=0&&stock<=threshold;
 }).map(x=>({name:String(x.value.name||x.value.code||'صنف').slice(0,100),
  code:String(x.value.code||'').slice(0,40),
  available:Number(x.value.stockQuantity),minimum:Number(x.value.minAlertQuantity)}))
 .sort((a,b)=>a.available-b.available||a.name.localeCompare(b.name,'ar'));
}
export function buildMiniDashboardAlerts({lowStockCount=0,drafts=0,deliveryPending=0,failedReports=0}={}){
 const alerts=[];
 if(failedReports>0)alerts.push({code:'REPORT_FAILURE',level:'warning',
  label:'تقارير لم تكتمل',count:failedReports});
 if(lowStockCount>0)alerts.push({code:'LOW_STOCK',level:'warning',
  label:'أصناف وصلت حد التنبيه',count:lowStockCount});
 if(deliveryPending>0)alerts.push({code:'TELEGRAM_PENDING',level:'info',
  label:'إشعارات تلجرام تنتظر التسليم',count:deliveryPending});
 if(drafts>0)alerts.push({code:'SAVED_DRAFTS',level:'info',
  label:'مسودات تلجرام لم تعتمد بعد',count:drafts});
 return alerts;
}
export async function getMiniControlCenter({pool,workspace,auth,period='today',now=new Date()}){
 if(!auth?.user?.id||!auth?.telegramUserId||typeof auth.access?.can!=='function'||
   typeof auth.access?.canRead!=='function'){
  const e=new Error('TELEGRAM_DASHBOARD_NOT_AUTHORIZED');e.status=403;throw e;
 }
 const range=miniDashboardDateRange(period,now);
 const permissions={
  sales:auth.access.can('view_dashboard')||auth.access.can('view_accounting'),
  inventory:auth.access.can('view_inventory'),
  accounting:auth.access.can('view_accounting')
 };
 // These five reads are independent, read-only and access-scoped. Starting
 // them together removes round-trip latency from each Telegram screen load,
 // without caching financial totals or widening the caller's permissions.
 const [salesRows,inventoryRows,ownDrafts,pending,reports]=await Promise.all([
  permissions.sales?pool.query(
   "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'date'>=$2 AND value->>'date'<=$3 ORDER BY record_id LIMIT 25001",
   [workspace,range.from,range.to]):Promise.resolve({rows:[]}),
  permissions.inventory?pool.query(
   "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='inventory' ORDER BY record_id LIMIT 25001",
   [workspace]):Promise.resolve({rows:[]}),
  pool.query(
   "SELECT count(*)::integer AS count FROM sync_telegram_pos_drafts WHERE workspace=$1 AND telegram_user_id=$2 AND app_user_id=$3 AND status='draft'",
   [workspace,auth.telegramUserId,auth.user.id]),
  pool.query(
   'SELECT count(*)::integer AS count FROM sync_telegram_recipients WHERE workspace=$1 AND chat_id=$2 AND delivered_at IS NULL',
   [workspace,auth.telegramUserId]),
  pool.query(
   "SELECT count(*)::integer AS count FROM sync_telegram_inbox WHERE workspace=$1 AND payload->>'telegramUserId'=$2 AND failed_at IS NOT NULL AND received_at>=now()-interval '7 days'",
   [workspace,auth.telegramUserId])
 ]);
 if(salesRows.rows.length>25000)throw new Error('TELEGRAM_DASHBOARD_INVOICE_SET_TOO_LARGE');
 if(inventoryRows.rows.length>25000)throw new Error('TELEGRAM_DASHBOARD_INVENTORY_SET_TOO_LARGE');
 const lowStock=permissions.inventory?miniLowStockItems(inventoryRows.rows,auth.access.canRead):[];
 const metrics={
  lowStockCount:lowStock.length,
  drafts:Number(ownDrafts.rows[0]?.count||0),
  deliveryPending:Number(pending.rows[0]?.count||0),
  failedReports:Number(reports.rows[0]?.count||0)
 };
 return {
  ok:true,source:'PostgreSQL',asOf:now.toISOString(),
  range,permissions,
  sales:permissions.sales?summarizeMiniDashboardSales(salesRows.rows,auth.access.canRead,range):null,
  stock:permissions.inventory?{lowStockCount:lowStock.length,items:lowStock.slice(0,8)}:null,
  notices:metrics,
  alerts:buildMiniDashboardAlerts(metrics)
 };
}
