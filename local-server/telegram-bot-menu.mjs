export const TELEGRAM_MINI_POS_URL='https://lobnanprintlocal.vercel.app/telegram-pos';
// Entry shortcuts must select the form explicitly; the management Mini App
// remains a separate opt-in destination and never intercepts accounting entry.
export const TELEGRAM_INVOICE_URL=TELEGRAM_MINI_POS_URL+'?mode=invoice';
export const TELEGRAM_MAIN_MENU_LABEL = '📋 القائمة الرئيسية';
export const TELEGRAM_PROGRAM_URL='https://lobnanprintlocal.vercel.app/?telegram=home';
export const TELEGRAM_LAUNCHER_URL=TELEGRAM_MINI_POS_URL+'?mode=menu';
export const TELEGRAM_LAUNCHER_REVISION='telegram-launcher-v2';
export const telegramCloudMenuButton=()=>({type:'web_app',text:'القائمة الرئيسية',web_app:{url:TELEGRAM_LAUNCHER_URL}});
export const TELEGRAM_VOUCHERS_URL='https://lobnanprintlocal.vercel.app/telegram-pos?mode=voucher';
export const TELEGRAM_DRIVE_ADMIN_URL='https://lobnanprintlocal.vercel.app/?open=settings_backup';

export const TELEGRAM_REPORT_COMMANDS = Object.freeze([
  {command:'menu',description:'القائمة الرئيسية'},
  {command:'invoice',description:'فاتورة مبيعات - مشتريات - مصروفات'},
  {command:'voucher',description:'سند قبض - صرف'},
  {command:'reports',description:'الكشوفات والتقارير في المحادثة'},
  {command:'dashboard',description:'لوحة المتابعة داخل المحادثة'},
  {command:'alerts',description:'تنبيهات النظام داخل المحادثة'},
  {command:'drive',description:'حالة النسخ والمرفقات لمدير النظام'}
]);

export function telegramMainInlineMenu(){
 return {inline_keyboard:[
  // Only data-entry forms need a Telegram Mini App. All main choices and
  // informational screens are native Telegram inline buttons in this chat.
  [{text:'🧾 فواتير المبيعات والمشتريات',web_app:{url:TELEGRAM_INVOICE_URL}}],
  [{text:'💳 سند قبض أو صرف',web_app:{url:TELEGRAM_VOUCHERS_URL}}],
  [{text:'الشيكات والرواتب والخزائن',web_app:{url:TELEGRAM_LAUNCHER_URL}}],
  [{text:'📊 لوحة المتابعة',callback_data:'chat_dashboard_today'},
   {text:'🔔 التنبيهات',callback_data:'chat_alerts'}],
  [{text:'📑 الكشوفات والتقارير',callback_data:'menu_reports'},
   {text:'💾 حالة النسخ',callback_data:'admin_drive_status'}]
 ]};
}
/** The public list is navigation only. Financial data remains protected by the
 * authenticated, permission-checked reporting service.
 */
export function telegramReportsInlineMenu(){
  return {
    inline_keyboard: [
      [
        {text:'📑 كشف حساب عميل',callback_data:'menu_customer_statement'},
        {text:'📑 كشف حساب مورد',callback_data:'menu_supplier_statement'}
      ],
      [
        {text:'📦 أصناف العميل',callback_data:'menu_customer_items'},
        {text:'💰 حركة الخزينة',callback_data:'menu_treasury_report'}
      ],
      [
        {text:'🧾 كشف المبيعات',callback_data:'menu_sales_report'},
        {text:'🛒 كشف المشتريات',callback_data:'menu_purchases_report'}
      ],
      [
        {text:'📊 نواقص المخزون',callback_data:'menu_inventory_report'},
        {text:'💳 كشف المصروفات',callback_data:'menu_expenses_report'}
      ],
      [
        {text:'👤 كشف حساب موظف',callback_data:'menu_employee_statement'},
        {text:'🏠 القائمة الرئيسية',callback_data:'menu_main'}
      ]
    ]
  };
}

// Remove the old reply keyboard from previously registered chats.
export function telegramPersistentMainMenuKeyboard(){return {remove_keyboard:true};}

export const telegramMenuText='القائمة الرئيسية — يمكنك فتح الفواتير والسندات من الزر الدائم بجانب خانة الكتابة، حتى عند توقف السيرفر بعد تحميل بياناتك مسبقًا.';
export const telegramReportsText='اختر الكشف أو التقرير المطلوب:';
export function isTelegramDashboardMessage(text){
 const value=String(text||'').trim();
 return /^\/dashboard(?:@\w+)?$/i.test(value)||['لوحة المتابعة','المتابعة','ملخص المبيعات'].includes(value);
}
export function isTelegramAlertsMessage(text){
 const value=String(text||'').trim();
 return /^\/alerts(?:@\w+)?$/i.test(value)||['التنبيهات','تنبيهات النظام'].includes(value);
}
export function isTelegramReportsMessage(text){
 const n=String(text||'').trim().replace(/\s+/g,' ');
 return /^\/(?:reports|report)(?:@\w+)?(?:\s.*)?$/i.test(n)||['عرض الكشوفات والتقارير','تقارير','التقارير','الكشوفات','قائمة الكشوفات'].includes(n);
}
export function isTelegramVoucherMessage(text){
 const n=String(text||'').trim().replace(/\s+/g,' ');
 return /^\/voucher(?:@\w+)?(?:\s.*)?$/i.test(n)||n==='سند قبض - صرف';
}
export function isTelegramMenuMessage(text){
 const normalized=String(text||'').trim().replace(/\s+/g,' ');
 return /^\/(?:start|menu|help)(?:@\w+)?(?:\s.*)?$/i.test(normalized)||
 ['📋 القائمة الرئيسية','القائمة الرئيسية','القائمة','ابدأ','بدء'].includes(normalized);
}

export function isTelegramStartMessage(text){
  const normalized=String(text||'').trim();
  return /^\/(?:start|subscribe)(?:@\w+)?(?:\s.*)?$/i.test(normalized)||
    ['ابدأ','بدء'].includes(normalized);
}

export function isTelegramQuickInvoiceMessage(value){
 const text=String(value||'').trim();
 return /^\/(?:invoice|sale)(?:@\w+)?(?:\s.*)?$/i.test(text)||
   text==='فاتورة مبيعات - مشتريات - مصروفات'||text==='إنشاء فاتورة كاشير'||/^(?:➕\s*)?فاتورة جديدة$/u.test(text)||/^(?:بيع\s+|فاتورة\s+)/u.test(text);
}
export function telegramQuickInvoiceUrl(value){
 const text=String(value||'').trim();
 const normalized=/^(?:بيع|فاتورة)\s+/u.test(text)?text:'';
 return TELEGRAM_INVOICE_URL+(normalized?'&quick='+encodeURIComponent(normalized.slice(0,180)):'');
}
export function isTelegramMainMenuCallback(callback){
  return String(callback||'')==='menu_main';
}
