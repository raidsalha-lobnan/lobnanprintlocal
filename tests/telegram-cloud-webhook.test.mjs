import test from 'node:test';
import assert from 'node:assert/strict';
import {routeCloudTelegramUpdate,privateTelegramUpdate,cloudUnavailableReply,TELEGRAM_CLOUD_RELAY_PATH,TELEGRAM_CLOUD_SECRET_HEADER} from '../local-server/telegram-cloud-webhook.mjs';
import {telegramCloudWebhook} from '../api/index.js';
import {TelegramHub} from '../local-server/telegram-hub.mjs';
const secret='s'.repeat(64),origin='https://server.example';
const message=(text,id=99)=>({update_id:id,message:{text,chat:{type:'private',id:42},from:{id:42},message_id:1}});
const options={origin,secret,fetcher:async()=>{throw new TypeError('tunnel down');}};
function response(){
 return {code:0,data:null,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(body){this.data=body;return this;}};
}
test('all entry commands respond in Telegram without a server, no official document or posting',async()=>{
 for(const [command,mode] of [['/menu','menu'],['/invoice','invoice'],['/voucher','voucher'],['/start','menu']]){
  const r=await routeCloudTelegramUpdate(message(command),options);
  assert.equal(r.method,'sendMessage');assert.equal(r.chat_id,42);
  assert.match(r.text,/غير متاح/);
  assert.ok(r.reply_markup.inline_keyboard.flat().some(b=>new URL(b.web_app.url).searchParams.get('mode')===mode));
  assert.equal(r.ok,undefined);
 }
 for(const command of ['/reports','/dashboard','/alerts','/drive','/stop']){
  const r=await routeCloudTelegramUpdate(message(command),options);
  assert.equal(r.method,'sendMessage');assert.ok(r.text.includes('السيرفر'));
  assert.doesNotMatch(r.text,/تم إيقاف الاشتراك|تم الاعتماد/);
 }
});
test('callbacks are acknowledged without implying success; no fake financial values',()=>{
 const update={update_id:100,callback_query:{id:'cb',data:'chat_dashboard_today',from:{id:42},message:{chat:{id:42,type:'private'}}}};
 const r=cloudUnavailableReply(update);
 assert.equal(r.method,'answerCallbackQuery');assert.equal(r.callback_query_id,'cb');
 assert.match(r.text,/لم يتأكد/);
});
test('cloud forwards only verified private updates to fixed origin and suppresses fallback only on exact ACK',async()=>{
 let forwarded=0;
 const update=message('/invoice');
 const ack=await routeCloudTelegramUpdate(update,{...options,fetcher:async(url,init)=>{
  forwarded++;assert.equal(url,origin+TELEGRAM_CLOUD_RELAY_PATH);assert.equal(init.headers[TELEGRAM_CLOUD_SECRET_HEADER],secret);
  assert.deepEqual(JSON.parse(init.body),update);assert.equal(init.redirect,'error');
  return {ok:true,json:async()=>({ok:true,updateId:update.update_id,transport:'telegram-cloud-v1'})};
 }});
 assert.equal(forwarded,1);assert.deepEqual(ack,{});
 for(const bogus of [{ok:true},{ok:true,updateId:100,transport:'telegram-cloud-v1'},{ok:true,updateId:99,transport:'wrong'}]){
  assert.equal((await routeCloudTelegramUpdate(update,{...options,fetcher:async()=>({ok:true,json:async()=>bogus})})).method,'sendMessage');
 }
 const group=message('/menu');group.message.chat.type='group';
 const mismatch=message('/menu');mismatch.message.from.id=43;
 for(const invalid of [group,mismatch,{},message('/menu','99')]){
  assert.equal(privateTelegramUpdate(invalid),null);
  assert.deepEqual(await routeCloudTelegramUpdate(invalid,{...options,fetcher:()=>{throw Error('must not forward');}}),{});
 }
});
test('Vercel requires server-side webhook secret for probe and all updates',async()=>{
 for(const [provided,configured,expected] of [[undefined,secret,403],['x'.repeat(64),secret,403],[secret,undefined,503]]){
  const res=response();
  await telegramCloudWebhook({method:'POST',headers:{[TELEGRAM_CLOUD_SECRET_HEADER]:provided},body:{probe:'telegram-cloud-v1'}},res,{secret:configured,fetcher:()=>{throw Error('must not forward');}});
  assert.equal(res.code,expected);
 }
 const res=response();
 await telegramCloudWebhook({method:'POST',headers:{[TELEGRAM_CLOUD_SECRET_HEADER]:secret},body:{probe:'telegram-cloud-v1'}},res,{secret,fetcher:async()=>({ok:true,json:async()=>({ok:true,transport:'telegram-cloud-v1',probe:true})})});
 assert.deepEqual(res.data,{ok:true,transport:'telegram-cloud-v1'});
 const unavailable=response();
 await telegramCloudWebhook({method:'POST',headers:{[TELEGRAM_CLOUD_SECRET_HEADER]:secret},body:{probe:'telegram-cloud-v1'}},unavailable,{secret,fetcher:options.fetcher});
 assert.equal(unavailable.code,503);
 const outage=response();
 await telegramCloudWebhook({method:'POST',headers:{[TELEGRAM_CLOUD_SECRET_HEADER]:secret},body:message('/voucher')},outage,{secret,fetcher:options.fetcher});
 assert.equal(outage.code,200);assert.equal(outage.data.method,'sendMessage');
});
test('register webhook only after proof; no bot token in cloud and never drop updates',async()=>{
 const calls=[];
 const hub=new TelegramHub({},'test',async(url,init)=>{
  calls.push({url,init});
  if(url.includes('vercel.app'))return {ok:true,json:async()=>({ok:true,transport:'telegram-cloud-v1'})};
  return {ok:true,json:async()=>({ok:true,result:true})};
 });
 const token='123:local-bot-secret';
 assert.equal(await hub.configureCloudWebhook(token,secret),true);
 assert.equal(await hub.configureCloudWebhook(token,secret),true);
 assert.equal(calls.length,2);
 assert.ok(!JSON.stringify(calls[0]).includes(token));assert.equal(calls[0].init.headers[TELEGRAM_CLOUD_SECRET_HEADER],secret);
 const payload=JSON.parse(calls[1].init.body);
 assert.equal(payload.drop_pending_updates,false);assert.equal(payload.max_connections,1);
 assert.equal(payload.secret_token,secret);
 const failed=new TelegramHub({},'test',async()=>({ok:false}));
 assert.equal(await failed.configureCloudWebhook(token,secret),false);
 assert.equal(await failed.configureCloudWebhook(token,''),false);
});
