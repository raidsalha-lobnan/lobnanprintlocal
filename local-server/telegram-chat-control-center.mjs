import {resolveAccess} from './access-policy.mjs';
import {getMiniControlCenter} from './telegram-mini-control-center.mjs';

const validTelegramId=id=>/^\d{1,20}$/.test(String(id||''));
const formatNumber=value=>Number(value||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export function telegramChatDashboardButtons(period='today'){
 return {inline_keyboard:[
  [{text:'اليوم',callback_data:'chat_dashboard_today'},
   {text:'7 أيام',callback_data:'chat_dashboard_week'},
   {text:'هذا الشهر',callback_data:'chat_dashboard_month'}],
  [{text:'🔄 تحديث الملخص',callback_data:'chat_dashboard_'+period},
   {text:'🔔 التنبيهات',callback_data:'chat_alerts'}],
  [{text:'🏠 القائمة الرئيسية',callback_data:'menu_main'}]
 ]};
}
export function telegramChatAlertsButtons(){
 return {inline_keyboard:[
  [{text:'🔄 تحديث التنبيهات',callback_data:'chat_alerts'},
   {text:'📊 لوحة المتابعة',callback_data:'chat_dashboard_today'}],
  [{text:'🏠 القائمة الرئيسية',callback_data:'menu_main'}]
 ]};
}
export function telegramChatDashboardText(data){
 const date=new Date(data.asOf).toLocaleString('ar-EG',{
  dateStyle:'short',timeStyle:'short',timeZone:'Africa/Cairo'
 });
 const lines=[
  '📊 لوحة متابعة لبنان — '+data.range.label,
  '✅ قراءة مباشرة من PostgreSQL',
  '',
  data.sales
   ?'🧾 فواتير البيع المعتمدة: '+data.sales.invoiceCount
   :'🧾 المبيعات: غير متاحة حسب الصلاحيات'
 ];
 for(const group of data.sales?.currencies||[]){
  lines.push('💰 '+group.currency+': '+formatNumber(group.total)+' ('+group.invoices+' فاتورة)');
  if(group.cash!==null){
   lines.push('   نقدي '+formatNumber(group.cash)+
    ' | بنكي '+formatNumber(group.bank)+
    ' | متبقٍ '+formatNumber(group.remaining));
  }
 }
 if(data.stock){
  lines.push('📦 أصناف عند حد التنبيه: '+data.stock.lowStockCount);
 }else lines.push('📦 المخزون: غير متاح حسب الصلاحيات');
 lines.push('📝 مسودات تلجرام: '+data.notices.drafts);
 lines.push('', '🕒 آخر قراءة: '+date);
 lines.push('الأرقام المعتمدة فقط؛ لا تشمل الحركات المحلية غير المرحّلة.');
 return lines.join('\n');
}
export function telegramChatAlertsText(data){
 const date=new Date(data.asOf).toLocaleString('ar-EG',{
  dateStyle:'short',timeStyle:'short',timeZone:'Africa/Cairo'
 });
 const lines=['🔔 تنبيهات لبنان', '✅ تم الاتصال بقاعدة PostgreSQL',''];
 if(data.alerts?.length){
  for(const alert of data.alerts)lines.push('• '+alert.label+': '+alert.count);
 }else lines.push('لا توجد تنبيهات ضمن الفحوصات المتاحة.');
 lines.push('', '🕒 آخر قراءة: '+date,
  'تنبيه: هذا الفحص لا يثبت سلامة مزامنة جميع الأجهزة؛ التنبيهات تتبع صلاحية المستخدم.');
 return lines.join('\n');
}
export async function getTelegramChatControlCenter({pool,workspace,telegramId,chatId,
 adminUserId='',period='today',now=new Date()}){
 if(!validTelegramId(telegramId)||String(telegramId)!==String(chatId)){
  const err=new Error('TELEGRAM_CHAT_PRIVATE_REQUIRED');err.status=403;throw err;
 }
 const users=await pool.query(
  `SELECT l.app_user_id,p.value AS profile FROM sync_telegram_pos_links l
    JOIN sync_auth_users a ON a.workspace=l.workspace AND a.user_id=l.app_user_id AND a.status='active'
    JOIN sync_records p ON p.workspace=l.workspace AND p.entity='users' AND p.record_id=l.app_user_id
    WHERE l.workspace=$1 AND l.telegram_user_id=$2`,
  [workspace,String(telegramId)]);
 if(users.rows.length!==1){
  const err=new Error('TELEGRAM_ACCOUNT_NOT_LINKED');err.status=403;throw err;
 }
 const profile=users.rows[0].profile;
 const access=await resolveAccess(pool,workspace,profile,adminUserId);
 if(!access.can('view')){
  const err=new Error('TELEGRAM_CHAT_NOT_ALLOWED');err.status=403;throw err;
 }
 return getMiniControlCenter({
  pool,workspace,period,now,
  auth:{telegramUserId:String(telegramId),user:profile,access}
 });
}
