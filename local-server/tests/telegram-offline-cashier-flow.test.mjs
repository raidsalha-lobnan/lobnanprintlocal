import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
const source=name=>readFileSync(new URL('../../public/'+name,import.meta.url),'utf8');
class Element {
 constructor(){this.value='';this.children=[];this.events={};this.parts=new Map();this.classes=new Set();this.style={};this.dataset={};this.classList={toggle:(k,v)=>{if(v===undefined)v=!this.classes.has(k);v?this.classes.add(k):this.classes.delete(k);return v},add:k=>this.classes.add(k),remove:k=>this.classes.delete(k),contains:k=>this.classes.has(k)};}
 get options(){return this.children}
 replaceChildren(...children){this.children=children;}
 appendChild(x){this.children.push(x);return x}
 append(...x){this.children.push(...x)}
 querySelectorAll(){return []}
 querySelector(s){if(!this.parts.has(s))this.parts.set(s,new Element());return this.parts.get(s)}
 setAttribute(){}
 addEventListener(event,cb){this.events[event]=cb}
 focus(){this.events.focus?.()}
 blur(){}
 select(){this.selected=true}
 fire(event){return this.events[event]?.({target:this,preventDefault(){}})}
}
class Opt extends Element{constructor(label,value){super();this.textContent=label;this.value=value}}
const wait=async check=>{for(let i=0;i<100;i++){if(await check())return;await new Promise(r=>setTimeout(r,10));}throw Error('test condition timed out')};
test('cached Telegram cashier opens during gateway failure, selects cash, saves locally, and synchronizes same UUID after reconnect',async()=>{
 const user='123',owner='123:app-user';
 const cash={id:'cash',code:'CUST-0001',name:'الزبون النقدي'},other={id:'other',code:'CUST-0002',name:'عميل آخر'};
 const item={id:'paper',name:'ورق',code:'PRI-00001',unit:'قطعة',sellingPrice:10,purchasePrice:5,stockQuantity:12};
 const data={ok:true,linked:true,telegramUserId:user,appUserId:'app-user',parties:[other,cash],suppliers:[],employees:[],subCustomers:[],treasuries:[],warehouses:[],expenseAccounts:[],drafts:[],canSalesReturns:true,canPurchaseReturns:true,canPurchases:true,defaultCustomerId:other.id,vatRate:0};
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 for(const id of ['cashier','success','notTelegram','pairPanel','sessionExpired','voucherPanel','launcherPanel'])get(id).classList.add('hidden');
 const storage=new Map([['lobnan:tg:cache:v1:'+user,JSON.stringify({data,items:[item],savedAt:Date.now()-29*24*3600000})],['telegram_pos_last_customer',other.id]]);
 const records=new Map(),store={read:async k=>records.get(k)||null,list:async o=>[...records.values()].filter(r=>r.owner===o),mutate:async(k,fn)=>{const row=fn(records.get(k)||null);records.set(k,row);return row}};
 let connected=false,commitCalls=0,pdfCalls=0,failPdf=true,scanCallback,stopCalls=0;
 const env={console,URL,URLSearchParams,AbortController,crypto:{randomUUID},Option:Opt,location:{search:''},navigator:{storage:{persist:async()=>true}},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},document:{getElementById:get,createElement:()=>new Element(),body:new Element(),hidden:false,addEventListener(){}},Telegram:{WebApp:{initData:new URLSearchParams({user:JSON.stringify({id:user}),hash:'test-only'}).toString(),ready(){},expand(){}}},setTimeout,clearTimeout,setInterval:()=>0,addEventListener(){},confirm:()=>true,fetch:async(url,options)=>{
  if(!connected)return {ok:false,status:404,json:async()=>{throw Error('gateway HTML')}};
  const body=JSON.parse(options.body);
  if(url.endsWith('/bootstrap'))return {ok:true,status:200,json:async()=>data};
  if(url.endsWith('/catalog'))return {ok:true,status:200,json:async()=>({ok:true,items:[item],nextCursor:null})};
  if(url.endsWith('/return/sources'))return {ok:true,status:200,json:async()=>({ok:true,sources:[{id:'source-1',number:'INV-00000001',partyName:'Customer',date:'2026-01-01',items:[{itemId:'paper',itemName:'Paper',quantity:4,remaining:4,net:40,tax:0}]}]})};
  if(url.endsWith('/queued/commit')&&['saleReturn','purchaseReturn'].includes(body.body.documentType)){commitCalls++;assert.equal(body.body.sourceId,'source-1');assert.equal(body.body.items[0].quantity,2);assert.equal(body.body.expectedTotal,20);return {ok:true,status:200,json:async()=>({ok:true,draftId:body.draftId,invoiceId:(body.body.documentType==='saleReturn'?'srn-mini-':'prn-mini-')+body.draftId,invoiceNumber:(body.body.documentType==='saleReturn'?'SRN-':'PRN-')+'00000001',customerName:'Customer',totalAmount:20})};}
  if(url.endsWith('/queued/commit')){commitCalls++;assert.equal(body.expectedOwner,owner);assert.equal(body.body.customerId,cash.id);assert.equal(body.body.paymentMethod,'credit');assert.equal(body.body.paidAmount,0);assert.equal(body.body.cashPaidAmount,0);assert.equal(body.body.bankPaidAmount,0);assert.equal(body.body._localPdf,undefined);return {ok:true,status:200,json:async()=>({ok:true,draftId:body.draftId,invoiceId:'inv-pos-'+body.draftId,invoiceNumber:'INV-00000999',customerName:cash.name,totalAmount:10})};}
  if(url.endsWith('/document/pdf')){pdfCalls++;assert.equal(records.get(owner+':'+body.draftId)?.status,'confirmed');return failPdf?{ok:false,status:500,json:async()=>({code:'SERVER_ERROR'})}:{ok:true,status:200,json:async()=>({ok:true})};}
  throw Error('unexpected request '+url);
 }};
 env.Html5QrcodeSupportedFormats={};env.navigator.mediaDevices={getUserMedia(){}};
 env.Html5Qrcode=class {async start(_camera,_config,cb){scanCallback=cb;this.isScanning=true}async stop(){stopCalls++;this.isScanning=false}async clear(){}};
 // The actual Telegram HTML loads the generated public server-location script
 // BEFORE its cashier bundle. The isolated test must preload that same
 // authoritative (credential-free) origin instead of inventing another URL.
 env.window=env;
 env.LOBNAN_ACTIVE_SERVER=Object.freeze(JSON.parse(readFileSync(
  new URL('../../config/active-server.json',import.meta.url),'utf8'
 )));
 vm.createContext(env);
 vm.runInContext(source('telegram-outbox.js'),env);
 env.TelegramOutbox.openIndexedStore=async()=>store;
 vm.runInContext(source('telegram-offline.js'),env);
 vm.runInContext(source('telegram-barcode.js'),env);
 vm.runInContext(source('telegram-pos.js'),env);
 await wait(()=>!get('cashier').classList.contains('hidden'));
 assert.equal(get('customer').value,cash.id);assert.equal(get('customerSearch').value,cash.name);
 get('customerSearch').fire('focus');assert.equal(get('customerSearch').selected,true);
 get('itemSearch').value='PRI';get('itemSearch').fire('input');
 await wait(()=>get('results').children.length===1);
 assert.equal(get('itemPicker').classList.contains('hidden'),false);
 get('addItemButton').fire('click');await wait(()=>!!scanCallback);
 await scanCallback('PRI-00001');await scanCallback('PRI-00001');
 assert.equal(get('items').children.length,1);assert.equal(get('barcodePanel').classList.contains('hidden'),false);
 get('stopBarcode').fire('click');await wait(()=>stopCalls===1);
 await scanCallback('PRI-00001');assert.equal(get('items').children.length,1);
 assert.equal(get('paymentState').textContent,'آجل');
 assert.equal(get('cashPaid').value,'');assert.equal(get('bankPaid').value,'');
 assert.match(get('items').children[0].innerHTML,/class="line-notes" hidden/);
 await get('savePdfButton').fire('click');
 await wait(()=>[...records.values()].some(r=>r.status==='pending'));
 assert.equal(commitCalls,0);assert.equal(pdfCalls,0);assert.equal(get('receiptNumber').textContent,'محفوظ محليًا');
 const pending=[...records.values()][0];assert.equal(pending.body.customerId,cash.id);assert.equal(pending.body._localPdf,true);assert.equal(pending.body.paymentMethod,'credit');assert.equal(pending.body.items[0].itemId,item.id);
 await new Promise(r=>setTimeout(r,20));connected=true;get('queueRetry').onclick();
 await wait(()=>records.get(pending.key)?.status==='confirmed');
 assert.equal(commitCalls,1);assert.equal(records.get(pending.key).receipt.invoiceNumber,'INV-00000999');
 await wait(()=>records.get(pending.key)?.pdfDelivery?.status==='failed');assert.equal(pdfCalls,1);
 await get('queueRetry').onclick();await new Promise(r=>setTimeout(r,30));assert.equal(pdfCalls,1);
 failPdf=false;await get('invoicePdf').onclick();await wait(()=>records.get(pending.key)?.pdfDelivery?.status==='sent');assert.equal(pdfCalls,2);assert.equal(commitCalls,1);
 get('customer').value=other.id;get('newButton').fire('click');
 assert.equal(get('customer').value,cash.id);
 for(const kind of ['saleReturn','purchaseReturn']){
  await get('invoiceTypeButton').fire('click');
  if(kind==='purchaseReturn'){assert.equal(get('invoiceTypeButton').dataset.operation,'saleReturn');await get('invoiceTypeButton').fire('click');assert.equal(get('invoiceTypeButton').dataset.operation,'purchase');await get('invoiceTypeButton').fire('click');}
  assert.equal(get('invoiceTypeButton').dataset.operation,kind);
  await wait(()=>get('returnSource').children.length>1);get('returnSource').value='source-1';get('returnSource').fire('change');
  assert.equal(get('normalInvoiceFields').classList.contains('hidden'),false);
  assert.equal(get('items').children.length,1);assert.match(get('items').children[0].innerHTML,/readonly/);
  const input={dataset:{index:'0',prop:'quantity'},value:'2',closest(selector){return selector==='[data-prop]'?this:null;}};
  get('items').events.input({target:input});
  await get('savePdfButton').fire('click');
  await wait(()=>[...records.values()].some(r=>r.body.documentType===kind&&r.status==='confirmed'&&r.pdfDelivery?.status==='sent'));
  get('newButton').fire('click');assert.equal(get('invoiceTypeButton').dataset.operation,'sale');
 }
 assert.equal(commitCalls,3);assert.equal(pdfCalls,4);
});
