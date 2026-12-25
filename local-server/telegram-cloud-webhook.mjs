// Cloud transport is only a Telegram command router. No financial credentials,
// balances, posting API, database or official document generation live here.
import {timingSafeEqual} from 'node:crypto';
import {
 TELEGRAM_LAUNCHER_URL, TELEGRAM_VOUCHERS_URL, telegramQuickInvoiceUrl,
 isTelegramMenuMessage, isTelegramQuickInvoiceMessage, isTelegramVoucherMessage,
 isTelegramReportsMessage, telegramMainInlineMenu,
 isTelegramMainMenuCallback
} from './telegram-bot-menu.mjs';

export const TELEGRAM_CLOUD_WEBHOOK_URL='https://lobnanprintlocal.vercel.app/api/telegram/webhook';
export const TELEGRAM_CLOUD_RELAY_PATH='/api/v1/telegram/cloud-update';
export const TELEGRAM_CLOUD_SECRET_HEADER='x-telegram-bot-api-secret-token';
export const validCloudSecret=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{32,256}$/.test(value);
export function matchesCloudSecret(provided,expected){
 if(!validCloudSecret(expected)||!validCloudSecret(provided)||provided.length!==expected.length)return false;
 return timingSafeEqual(Buffer.from(provided),Buffer.from(expected));
}

// Keep only the update types already handled by TelegramHub; no groups or
// anonymous/channel identities. The secret, not these user-controlled fields,
// authenticates the delivery.
export function privateTelegramUpdate(update){
 if(!Number.isSafeInteger(update?.update_id)||update.update_id<0)return null;
 const m=update.message,c=update.callback_query;
 if(Boolean(m)===Boolean(c))return null;
 const chat=m?.chat||c?.message?.chat,from=m?.from||c?.from;
 if(chat?.type!=='private'||!Number.isSafeInteger(chat.id)||chat.id<=0||
   chat.id!==from?.id||from?.is_bot===true)return null;
 if(m&&typeof m.text!=='string')return null;
 if(c&&(typeof c.id!=='string'||typeof c.data!=='string'))return null;
 return {chatId:chat.id,text:m?.text?.trim()||'',callback:c?.data||''};
}

const reply=(chatId,text,reply_markup)=>({method:'sendMessage',chat_id:chatId,text,reply_markup});
const openMenu={inline_keyboard:[[{text:'فتح القائمة الرئيسية',web_app:{url:TELEGRAM_LAUNCHER_URL}}]]};
const status='السيرفر المحاسبي غير متاح الآن. يمكن فتح الفواتير والسندات وحفظها محليًا على جهاز سبق ربطه وتحميل بياناته. الترحيل والأرقام الرسمية بعد عودة الاتصال.';
export function cloudUnavailableReply(update){
 const p=privateTelegramUpdate(update);
 if(!p)return {};
 const {chatId,text,callback}=p;
 if(update.callback_query)return {method:'answerCallbackQuery',callback_query_id:update.callback_query.id,
  text:'لم يتأكد تنفيذ الطلب. افتح القائمة الرئيسية من الزر الدائم بجوار خانة الكتابة، أو أعد المحاولة بعد عودة السيرفر.',show_alert:true};
 if(isTelegramVoucherMessage(text))return reply(chatId,status,{inline_keyboard:[
  [{text:'فتح سند قبض أو صرف',web_app:{url:TELEGRAM_VOUCHERS_URL}}],...openMenu.inline_keyboard
 ]});
 if(isTelegramQuickInvoiceMessage(text))return reply(chatId,status,{inline_keyboard:[
  [{text:'فتح شاشة الفاتورة',web_app:{url:telegramQuickInvoiceUrl(text)}}],...openMenu.inline_keyboard
 ]});
 if(isTelegramMenuMessage(text)||isTelegramMainMenuCallback(callback))return reply(chatId,
  status+(/^\/start(?:@\w+)?(?:\s|$)/i.test(text)?' لم يتم تأكيد الاشتراك في الإشعارات.':''),
  // Every offline navigation button must work without another chat command.
  {inline_keyboard:[...telegramMainInlineMenu().inline_keyboard.slice(0,2),...openMenu.inline_keyboard]});
 if(isTelegramReportsMessage(text)||callback==='menu_reports')return reply(chatId,
  'يمكن فتح القائمة، لكن الكشوفات والأرصدة تتطلب اتصالًا مباشرًا بالسيرفر. لم يتم جلب أرقام مالية.',
  openMenu);
 if(/^\/(?:stop|unsubscribe)(?:@\w+)?$/i.test(text)||text==='إلغاء الاشتراك')return reply(chatId,
  'لم يتأكد إيقاف الاشتراك بسبب تعذر الاتصال بالسيرفر. أعد طلب الإيقاف بعد عودة الاتصال.',openMenu);
 return reply(chatId,'لم يتأكد تنفيذ الطلب على السيرفر. لا توجد بيانات مالية حديثة؛ أعد المحاولة بعد عودة الاتصال.',openMenu);
}

// Telegram permits a Bot API method to be returned in the webhook response.
// The cloud therefore needs only a webhook secret, NOT the bot token or DB.
// Forward the original authenticated update to the existing private hub when
// available; if no exact ACK, provide navigation/status only, never a write ACK.
async function relayToPrivateServer(update,{fetcher=fetch,origin,secret,timeoutMs=3500}){
 if(!validCloudSecret(secret))throw Error('TELEGRAM_CLOUD_NOT_CONFIGURED');
 try{
  const upstream=new URL(origin);
  if(upstream.protocol!=='https:'||upstream.origin!==origin)throw Error('INVALID_ORIGIN');
  const response=await fetcher(new URL(TELEGRAM_CLOUD_RELAY_PATH,upstream).href,{
   method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeoutMs),
   headers:{'content-type':'application/json',skip_zrok_interstitial:'1',[TELEGRAM_CLOUD_SECRET_HEADER]:secret},
   body:JSON.stringify(update)
  });
  return response.ok?await response.json():null;
 }catch{return null;}
}
export async function probeCloudRelay(options){
 const ack=await relayToPrivateServer({probe:'telegram-cloud-v1'},options);
 return ack?.ok===true&&ack.transport==='telegram-cloud-v1'&&ack.probe===true;
}
export async function routeCloudTelegramUpdate(update,options){
 if(!privateTelegramUpdate(update))return {};
 const ack=await relayToPrivateServer(update,options);
 if(ack?.ok===true&&ack.updateId===update.update_id&&ack.transport==='telegram-cloud-v1')return {};
 return cloudUnavailableReply(update);
}
