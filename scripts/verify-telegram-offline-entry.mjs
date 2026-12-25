// Real Chromium + actual production HTML, scripts and IndexedDB. The Telegram
// identity and backend responses are synthetic; no production account is used.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

const chrome=process.env.CHROME_PATH||'google-chrome';
const temp=mkdtempSync(join(tmpdir(),'telegram-offline-entry-'));
const html=readFileSync('dist/telegram-pos.html','utf8');
const mock=()=>{
 const fixture={ok:true,appUserId:'fixture-owner',telegramUserId:'42',displayName:'Fixture',
  parties:[{id:'cash',code:'CUST-0001',name:'Cash'},{id:'customer',code:'CUST-0002',name:'Customer',balance:420}],
  suppliers:[{id:'supplier',code:'SUP-001',name:'Supplier'}],subCustomers:[],employees:[],expenseAccounts:[],
  treasuries:[{id:'treasury',accountCode:'CASH-1101',type:'cash_box',status:'active'}],
  warehouses:[{id:'warehouse',name:'Warehouse'}],drafts:[],canPurchases:true,canReceipts:true,canPayments:true,
  canExpenses:false,canClearings:false,canPrintOrders:false,vatRate:0};
 const items=[{id:'paper',code:'ITM-01',name:'Paper',unit:'unit',sellingPrice:10,purchasePrice:5,stockQuantity:55}];
 const initData=new URLSearchParams({user:JSON.stringify({id:42}),auth_date:'1',hash:'synthetic'}).toString();
 window.Telegram={WebApp:{initData,ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){}}}};
 window.confirm=()=>true;
 window.__calls=[];
 window.__errors=[];
 window.addEventListener('error',e=>window.__errors.push(String(e.error||e.message)));
 window.addEventListener('unhandledrejection',e=>window.__errors.push(String(e.reason)));
 if(!sessionStorage.getItem('fixture-seeded')){
  localStorage.setItem('lobnan:tg:cache:v1:42',JSON.stringify({data:fixture,items,savedAt:Date.now()}));
  sessionStorage.setItem('fixture-seeded','1');
 }
 const original=window.fetch.bind(window),json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
 window.fetch=async(url,options={})=>{
  if(!String(url).startsWith('https://offline-test.invalid/'))return original(url,options);
  const method=String(url).split('/mini/')[1],body=JSON.parse(options.body);
  window.__calls.push({method,body});
  const mode=sessionStorage.getItem('fixture-mode')||'offline';
  if(mode==='offline'){
   // The real timeout has not elapsed while the operator opens and saves.
   return new Promise((_,reject)=>{
    if(options.signal.aborted)reject(new DOMException('offline','AbortError'));
    else options.signal.addEventListener('abort',()=>reject(new DOMException('offline','AbortError')),{once:true});
   });
  }
  if(mode==='denied')return json({code:'TELEGRAM_MINI_LINKED_USER_UNAVAILABLE'},403);
  if(method==='bootstrap')return json(fixture);
  if(method==='catalog')return json({ok:true,items,nextCursor:null});
  if(method==='search')return json({ok:true,items});
  if(method==='queued/commit'){
   const id=body.draftId;
   if(!sessionStorage.getItem('fixture-lost-ack')){
    sessionStorage.setItem('fixture-lost-ack','1');
    return json({ok:true,draftId:id,invoiceId:'invalid-id',invoiceNumber:'INVALID'});
   }
   return json(body.kind==='invoice'
    ?{ok:true,draftId:id,invoiceId:'inv-pos-'+id,invoiceNumber:'TEST-1',customerName:'Cash',totalAmount:10}
    :{ok:true,draftId:id,voucherId:'vch-tg-'+id,voucherNumber:'TEST-'+body.body.type,partyName:'Fixture'});
  }
  if(method==='control-center')return json({code:'NO_FIXTURE_REPORT'},503);
  throw Error('Unexpected fixture API '+method);
 };
};
const fixtureHtml=html.replace('<script src="https://telegram.org/js/telegram-web-app.js"></script>',
 '<script>('+mock.toString()+')();</script>');
assert.notEqual(fixtureHtml,html,'Telegram harness not injected');
const contentTypes={'.js':'application/javascript','.css':'text/css','.html':'text/html'};
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 res.setHeader('Cache-Control','no-store');
 if(path==='/telegram-pos.html'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(fixtureHtml);}
 if(path==='/active-server-config.js'){res.setHeader('Content-Type','application/javascript');return res.end('window.LOBNAN_ACTIVE_SERVER={apiOrigin:"https://offline-test.invalid"};');}
 const file=resolve('dist','.'+path);
 if(!file.startsWith(resolve('dist')+'/')||!existsSync(file)){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',contentTypes[extname(file)]||'application/octet-stream');res.end(readFileSync(file));
});
let processChrome,ws,chromeLogs='';
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/telegram-pos.html?mode=menu';
 processChrome=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
  '--no-first-run','--remote-debugging-port=0','--user-data-dir='+join(temp,'profile'),url],{stdio:['ignore','ignore','pipe']});
 let spawnError;processChrome.on('error',e=>{spawnError=e;});
 processChrome.stderr.on('data',b=>{chromeLogs=(chromeLogs+b).slice(-2500);});
 const portFile=join(temp,'profile','DevToolsActivePort');
 let port;
 for(let i=0;i<100;i++){
  if(spawnError)throw spawnError;
  if(existsSync(portFile)){port=readFileSync(portFile,'utf8').split('\n')[0];break;}
  if(processChrome.exitCode!==null)break;
  await pause(100);
 }
 assert.ok(port,'Chromium did not start: '+chromeLogs);
 let page;
 for(let i=0;i<100;i++){
  const list=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).catch(()=>[]);
  page=list.find(x=>x.type==='page'&&x.url.includes('/telegram-pos.html'));
  if(page)break;
  await pause(100);
 }
 assert.ok(page?.webSocketDebuggerUrl,'Fixture tab missing');
 ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 let id=0;const pending=new Map();
 ws.addEventListener('message',event=>{
  const message=JSON.parse(event.data);const done=pending.get(message.id);
  if(done){pending.delete(message.id);message.error?done.reject(Error(message.error.message)):done.resolve(message.result);}
 });
 const call=(method,params={})=>new Promise((resolve,reject)=>{
  const next=++id;pending.set(next,{resolve,reject});ws.send(JSON.stringify({id:next,method,params}));
 });
 const evaluate=async expression=>{
  const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
  return r.result.value;
 };
 await call('Page.enable');
 const first=async()=>{
  const el=id=>document.getElementById(id);
  const visible=id=>el(id)&&!el(id).classList.contains('hidden');
  const until=async(condition,label,ms=4000)=>{
   const start=performance.now();while(!condition()){
    if(performance.now()-start>ms)throw Error(label+' | '+el('status')?.textContent+' | '+window.__errors?.join(';'));
    await new Promise(r=>setTimeout(r,25));
   }
  };
  const input=(id,value)=>{el(id).value=value;el(id).dispatchEvent(new Event('input',{bubbles:true}));};
  const click=selector=>document.querySelector(selector).click();
  await until(()=>visible('launcherPanel'),'launcher did not open');
  click('[data-launch=invoice]');
  await until(()=>visible('cashier'),'cached invoice did not open',2000);
  input('itemSearch','Paper');await until(()=>document.querySelector('#results button'),'local item missing');
  click('#results button');el('saveButton').click();
  await until(()=>visible('success'),'invoice not locally saved',2000);
  if(!el('receiptNumber').textContent.includes('محفوظ محليًا'))throw Error('false official invoice');
  el('miniHomeButton').click();click('[data-launch=voucher]');
  await until(()=>visible('voucherPanel'),'voucher did not open during background reconnect',2000);
  input('vParty','Customer');await until(()=>document.querySelector('#vMatches button'),'customer missing');
  click('#vMatches button');input('vAmount','25');el('vSave').click();
  await until(()=>visible('vNew'),'receipt not durable',2000);
  if(visible('voucherPdf'))throw Error('official receipt PDF before server');
  el('vNew').click();el('vPayment').click();input('vParty','Supplier');
  await until(()=>document.querySelector('#vMatches button'),'supplier missing');
  click('#vMatches button');input('vAmount','15');el('vSave').click();
  await until(()=>visible('vNew'),'payment not durable',2000);
  el('miniHomeButton').click();click('[data-launch=invoice]');
  await until(()=>visible('cashier'),'cannot open new invoice after pending payment',2000);
  if(document.querySelector('#items .line'))throw Error('previous saved invoice reused');
  const db=await TelegramOutbox.openIndexedStore(indexedDB),outbox=TelegramOutbox.createOutbox(db,'42:fixture-owner');
  const records=await outbox.list();
  if(records.length!==3||records.some(r=>r.status!=='pending'))throw Error('wrong durable pending records');
  if(window.__calls.some(c=>c.method==='queued/commit'))throw Error('unverified posting attempt');
  if(window.__errors.length)throw Error(window.__errors.join(';'));
  sessionStorage.setItem('fixture-mode','online');
  return records.map(r=>({id:r.id,kind:r.kind,type:r.body.type}));
 };
 const offline=await evaluate('('+first.toString()+')()');
 assert.equal(offline.length,3);
 await call('Page.reload');
 // Reload with the same browser profile: IndexedDB records must survive and
 // be retried with the identical UUID after a deliberately incorrect ACK.
 await pause(600);
 const second=async()=>{
  const el=id=>document.getElementById(id);
  const until=async(condition,label)=>{
   const start=performance.now();while(!await condition()){
    if(performance.now()-start>8000)throw Error(label+' | '+el('status')?.textContent+' | '+window.__errors?.join(';'));
    await new Promise(r=>setTimeout(r,25));
   }
  };
  await until(()=>window.__calls?.some(c=>c.method==='queued/commit'),'queue did not resume after reload');
  const store=await TelegramOutbox.openIndexedStore(indexedDB),outbox=TelegramOutbox.createOutbox(store,'42:fixture-owner');
  // Wait for the wrong ACK to be rejected, then retry.
  await until(()=>el('status').textContent.includes('لم يُؤكد ترحيلها'),'wrong acknowledgment not rejected');
  const before=await outbox.list();
  if(before.length!==3||before.some(r=>r.status!=='pending'))throw Error('false confirmation');
  el('queueRetry').click();
  await until(async()=>(await outbox.list()).filter(r=>r.status==='confirmed').length===3,'queue did not confirm all records');
  const records=await outbox.list();
  const commits=window.__calls.filter(c=>c.method==='queued/commit').map(c=>c.body.draftId);
  if(commits.length!==4||commits[0]!==commits[1])throw Error('retry changed UUID or repeated posting: '+commits);
  if(window.__errors.length)throw Error(window.__errors.join(';'));
  sessionStorage.setItem('fixture-mode','denied');
  return records.map(r=>r.id);
 };
 const confirmed=await evaluate('('+second.toString()+')()');
 assert.deepEqual(new Set(confirmed),new Set(offline.map(r=>r.id)));
 await call('Page.navigate',{url:url.replace('mode=menu','mode=invoice')});
 await pause(600);
 const denied=await evaluate(`(async()=>{
  const start=performance.now();
  while(document.getElementById('notTelegram')?.classList.contains('hidden')){
   if(performance.now()-start>5000)throw Error('revoked account remained open');
   await new Promise(r=>setTimeout(r,25));
  }
  const store=await TelegramOutbox.openIndexedStore(indexedDB);
  const rows=await TelegramOutbox.createOutbox(store,'42:fixture-owner').list();
  return {count:rows.length,cache:localStorage.getItem('lobnan:tg:cache:v1:42'),queueHidden:document.getElementById('queueBar').classList.contains('hidden')};
 })()`);
 assert.deepEqual(denied,{count:3,cache:null,queueHidden:true});
 console.log('TELEGRAM_OFFLINE_BROWSER_VERIFIED: invoice, receipt, payment, reload, exact ack retry and revoked owner');
}finally{
 ws?.close();processChrome?.kill();await new Promise(r=>server.close(r));
 await pause(300);rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:150});
}
