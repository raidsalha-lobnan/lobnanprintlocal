/* Telegram Mini App cashier. All accounting totals are recomputed on the server
   by the SAME shared POS builder used by the main application. */
(()=>{
'use strict';
const telegram=window.Telegram?.WebApp;
const initData=telegram?.initData||'';
// Direct Telegram shortcuts always select the matching entry form. Keep the
// old /telegram-pos URL as an invoice shortcut for existing chat messages;
// only an explicit mode=menu opens the separate management launcher.
const requestedMode=new URLSearchParams(location.search).get('mode');
const launchMode=['invoice','voucher','menu'].includes(requestedMode)?requestedMode:'invoice';
let voucherMode=launchMode==='voucher';
if(voucherMode)document.body.classList.add('voucher-mode');
const API_ORIGIN=window.LOBNAN_ACTIVE_SERVER?.apiOrigin;
let approvedApi;
try { approvedApi=new URL(API_ORIGIN); }
catch { throw new Error('TELEGRAM_SYNC_API_CONFIGURATION_MISSING'); }
if(approvedApi.protocol!=='https:'||approvedApi.origin!==API_ORIGIN||
   approvedApi.username||approvedApi.password||
   approvedApi.pathname!=='/'||approvedApi.search||approvedApi.hash)
  throw new Error('TELEGRAM_SYNC_API_CONFIGURATION_MISSING');
const API=API_ORIGIN+'/api/v1/telegram/mini/';
const el=id=>document.getElementById(id);
const defaultMiniCurrency={code:'ILS',name:'شيكل',symbol:'₪',rateAgainstBase:1};
let entryCurrencies=[defaultMiniCurrency],entryContractAvailable=false;
const formatCurrency=(v,code='ILS')=>(entryCurrencies.find(c=>c.code===code)?.symbol||code)+' '+Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const format=v=>formatCurrency(v,revisionTarget?(el('revisionCurrency')?.value||revisionTarget.currency||'ILS'):isReturnKind(state.kind)?miniReturnSource?.currency||'ILS':state.kind==='print'?'ILS':el('invoiceCurrency').value||'ILS');
const fxRate=id=>Number(el(id).value);
function populateCurrencyFields(result){
 entryContractAvailable=Array.isArray(result.currencies);
 entryCurrencies=result.currencies?.length?result.currencies:[defaultMiniCurrency];
 for(const id of ['invoiceCurrency','cashCurrency','bankCurrency','vCurrency']){
  const old=el(id).value;el(id).replaceChildren(...entryCurrencies.map(c=>new Option(c.name+' — '+c.code,c.code)));el(id).value=entryCurrencies.some(c=>c.code===old)?old:'ILS';
 }
}
function currencyRate(select,rate,code){
 el(select).value=code||'ILS';el(rate).value=entryCurrencies.find(c=>c.code===code)?.rateAgainstBase||1;el(rate).readOnly=code==='ILS';
}
function restoreEntryFinance(b={}){
 for(const [field,rate,currKey,rateKey] of [['invoiceCurrency','invoiceRate','currency','exchangeRate'],['cashCurrency','cashRate','cashCurrency','cashExchangeRate'],['bankCurrency','bankRate','bankCurrency','bankExchangeRate']]){
  const code=b[currKey]||'ILS';
  if(!entryCurrencies.some(c=>c.code===code))throw Error('العملة المحفوظة غير متاحة: '+code);
  currencyRate(field,rate,code);if(b[rateKey])el(rate).value=b[rateKey];
 }
 el('entryWarehouse').value=b.warehouseId||(state.warehouses.length===1?state.warehouses[0].id:'');
}
function entryBankCurrency(){
 const t=state.treasuries.find(t=>t.accountCode===el('bankTreasury').value);
 if(t)currencyRate('bankCurrency','bankRate',t.currency||'ILS');
}
function getEntryFinance(){
 const currency=el('invoiceCurrency').value,exchangeRate=fxRate('invoiceRate'),cashCurrency=el('cashCurrency').value,cashExchangeRate=fxRate('cashRate'),bankCurrency=el('bankCurrency').value,bankExchangeRate=fxRate('bankRate'),warehouseId=el('entryWarehouse').value;
 for(const [c,r] of [[currency,exchangeRate],[cashCurrency,cashExchangeRate],[bankCurrency,bankExchangeRate]])if(!entryCurrencies.some(x=>x.code===c)||!Number.isFinite(r)||r<=0||r>1e6||c==='ILS'&&r!==1)throw Error('راجع العملة وسعر الصرف.');
 if(!entryContractAvailable&&!warehouseId&&currency==='ILS'&&cashCurrency==='ILS'&&bankCurrency==='ILS')return {};
 if(['sale','purchase'].includes(state.kind)&&!warehouseId)throw Error('اختر المستودع.');
 if(paidValue('bankPaid')>0&&(state.treasuries.find(t=>t.accountCode===el('bankTreasury').value)?.currency||'ILS')!==bankCurrency)throw Error('عملة السداد البنكي يجب أن تطابق عملة الحساب.');
 return {financialContract:2,currency,exchangeRate,cashCurrency,cashExchangeRate,bankCurrency,bankExchangeRate,warehouseId};
}
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
const todayLocal=()=>{
 const d=new Date();
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
const setInvoiceDate=value=>{el('invoiceDate').value=value;syncInvoiceDate();};
 const syncInvoiceDate=()=>{const value=el('invoiceDate').value;el('invoiceDateText').textContent=/^\d{4}-\d{2}-\d{2}$/.test(value)?value.split('-').reverse().join('/'):'اختر التاريخ';};
 const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={people:[],partyType:'customer',customers:[],suppliers:[],employees:[],expenseAccounts:[],expenseTypeOptions:[],warehouses:[],
  subCustomers:[],treasuries:[],vatRate:0,lines:[],draftId:crypto.randomUUID(),
  busy:false,saved:false,lastReceipt:null,quickDone:false,kind:'sale',subOpen:false,
  canPrint:false,canPurchases:false,canExpenses:false,canSalesReturns:false,canPurchaseReturns:false};
let searchTimer=0,searchEpoch=0;
let revisionTarget=null,revisionPending=null,revisionKinds=[],revisionEpoch=0,revisionReceipt=null;
const msg=(text,kind='')=>{
 const x=el('status');x.textContent=text;x.className='status '+kind;
};
 const show=(name)=>{
  if(name!=='cashier')void stopBarcodeCamera();
 for(const id of ['notTelegram','pairPanel','sessionExpired','cashier','success','voucherPanel','launcherPanel','financePanel'])
  el(id).classList.toggle('hidden',name!==id);
 // Stay in the same Telegram webview. The native Back button returns to the
 // embedded management center instead of closing the Mini App.
 const canReturn=!!initData&&['cashier','success','voucherPanel','financePanel','notTelegram','pairPanel','sessionExpired'].includes(name);
 el('miniHomeButton')?.classList.toggle('hidden',!canReturn);
 if(canReturn)telegram?.BackButton?.show?.();
 else telegram?.BackButton?.hide?.();
};
const api=async(path,payload={},timeout)=>{
 if(!initData)throw Error('TELEGRAM_MINI_AUTH_REQUIRED');
 const controller=new AbortController();
 const abort=setTimeout(()=>controller.abort(),timeout??(path==='document/pdf'?150000: (['commit','voucher/commit','queued/commit','revision/commit'].includes(path))?90000:22000));
 try{
  const response=await fetch(API+path,{
   method:'POST',headers:{'Content-Type':'application/json','skip_zrok_interstitial':'1'},
   body:JSON.stringify({initData,...payload}),signal:controller.signal,cache:'no-store'
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result||typeof result!=='object'){const error=Error(result?.code||'SERVER_HTTP_'+response.status);error.httpStatus=response.status;error.applicationCode=Boolean(result?.code);error.gateway=!result?.code&&[200,404,408,502,503,504].includes(response.status);throw error;}
   return result;
 }finally{clearTimeout(abort);}
};

let outbox=null,queueOwner='',queueRunning=false,serverConnected=false,localCatalog=[],catalogRunning=false,authorizationBlocked=false,verifiedAt=0,sessionPreparing=null;
 const offline=window.TelegramOffline;
const telegramUserId=(()=>{
 try{return String(JSON.parse(new URLSearchParams(initData).get('user')||'null')?.id||'');}catch{return '';}
})();
const cacheKey='lobnan:tg:cache:v1:'+telegramUserId;
function readCache(){
 if(!/^\d+$/.test(telegramUserId))return null;
 try{const c=JSON.parse(localStorage.getItem(cacheKey)||'null');
 return offline.validCache(c,telegramUserId,Date.now())?c:null;}catch{return null;}
}
function saveCache(data,items=localCatalog,verified=false){
 // Cache only authorized lookup data; never store signed Telegram credentials.
 const previous=readCache();
  const same=previous?.data?.appUserId===data.appUserId;
  if(!verified&&!same)return;
  const safe=offline.safeBootstrap(verified?data:previous.data);
  if(verified)verifiedAt=Date.now();
  try{localStorage.setItem(cacheKey,JSON.stringify({data:safe,items,savedAt:verified?Date.now():previous.savedAt}));}catch{ /* Cache failure must not touch the outbox. */ }
}
async function refreshCatalog(data){
 if(catalogRunning||!serverConnected||!outbox||authorizationBlocked)return;
 catalogRunning=true;const owner=queueOwner;
 try{
  let cursor='';const items=[];
  do{
   const page=await api('catalog',{cursor,expectedOwner:owner});
   if(authorizationBlocked||queueOwner!==owner||page?.ok!==true||!Array.isArray(page.items))return;
   items.push(...page.items);
   if(page.nextCursor!==null&&(typeof page.nextCursor!=='string'||page.nextCursor===cursor))throw Error('CATALOG_CURSOR_INVALID');
   cursor=page.nextCursor;
  }while(cursor!==null);
  localCatalog=items;saveCache(data);
 }catch{/* Existing local catalog stays intact on interruption. */}
 finally{catalogRunning=false;}
}
async function useQueue(data){
 if(String(data.telegramUserId)!==telegramUserId||!data.appUserId)throw Error('OUTBOX_OWNER_UNVERIFIED');
 const owner=telegramUserId+':'+data.appUserId;
 if(queueOwner&&queueOwner!==owner)throw Error('MINI_QUEUE_OWNER_CHANGED');
 if(outbox)return;
 const store=await window.TelegramOutbox.openIndexedStore(window.indexedDB);
 const candidate=window.TelegramOutbox.createOutbox(store,owner);
 // Fail closed if existing data cannot be read. Never reset corrupt storage.
 await candidate.list();
 queueOwner=owner;outbox=candidate;
 navigator.storage?.persist?.().catch(()=>{});
 refreshQueue();
}
function blockLocalAuthorization(error){
 authorizationBlocked=true;serverConnected=false;
 // A server-confirmed expired launch is not an unlinked account. Reopening
 // Telegram gives a fresh launch; other auth/owner failures revoke this cache.
 const expired=String(error?.message||error).includes('TELEGRAM_MINI_SESSION_EXPIRED');
 if(!expired)try{localStorage.removeItem(cacheKey)}catch{}
 el('queueBar').classList.add('hidden');el('queueList').classList.add('hidden');
 el('userBadge').textContent='الحساب غير متحقق';
 show(expired?'sessionExpired':'notTelegram');
 msg('تعذر التحقق من الحساب؛ أعد فتح التطبيق عند الاتصال. العمليات المحلية محفوظة.','error');
}
function localSessionUsable(){
 return !authorizationBlocked&&verifiedAt>0&&Date.now()>=verifiedAt&&Date.now()-verifiedAt<offline.MAX_CACHE_AGE;
}
function prepareSession(){
 if(sessionPreparing)return sessionPreparing;
 sessionPreparing=(async()=>{
  if(authorizationBlocked)throw Error('OUTBOX_OWNER_UNVERIFIED');
  const cached=readCache();
  const result=await offline.startup(cached,telegramUserId,Date.now(),async()=>{
   try{return await api('bootstrap',{},12000);}
   catch(error){if(offline.isUnavailable(error))throw Error('OFFLINE_CACHE_REQUIRED');throw error;}
  });
  await useQueue(result.data);
  if(authorizationBlocked)throw Error('OUTBOX_OWNER_UNVERIFIED');
  if(result.verified){
   serverConnected=true;localCatalog=result.items;saveCache(result.data,localCatalog,true);
  }else{
   // The cached identity was verified on a previous online visit. Use it
   // immediately; a fresh server bootstrap will run independently of input.
   verifiedAt=Math.max(verifiedAt,result.savedAt);localCatalog=result.items;saveCache(result.data,localCatalog);
  }
  if(serverConnected)void refreshCatalog(result.data);
  refreshQueue();
  return result.data;
 })().finally(()=>{sessionPreparing=null;});
 return sessionPreparing;
}
let queueRenderVersion=0;
async function refreshQueue(){
 if(!outbox||authorizationBlocked)return;
 el('queueBar').classList.remove('hidden');
 try{
  const version=++queueRenderVersion;
  const allRecords=await outbox.list();
  const records=allRecords.filter(x=>x.status!=='confirmed');
  if(version!==queueRenderVersion||authorizationBlocked)return;
  const pending=records.filter(x=>x.status==='pending');
  el('queueConnection').textContent=serverConnected?'● السيرفر متصل':'● غير متصل / لم يؤكد السيرفر';
  el('queueListButton').textContent='معلقة: '+pending.length+' | مسودات: '+(records.length-pending.length);
  const rows=el('queueRows');rows.replaceChildren();
  for(const r of records){
   const row=document.createElement('div');row.style.cssText='border-top:1px solid #dce5e8;padding:4px;overflow-wrap:anywhere';
   const b=r.body;row.textContent=(r.kind==='cheque'?'شيك':r.kind==='employee'?'رواتب / سلف':r.kind==='treasury'?'حركة خزينة':r.kind==='clearing'?'مقاصة':r.kind==='voucher'?(b.type==='receipt'?'قبض':'صرف'):({sale:'مبيعات',purchase:'مشتريات',expense:'مصروفات',print:'أمر طباعة'}[b.documentType]||'فاتورة'))+' | '+(b.date||'')+' | '+(b.customerName||b.partyId||'')+' | '+(r.status==='draft'?'مسودة غير معتمدة':'بانتظار الترحيل')+(r.body._localPdf?' • PDF':'');
   if(r.status==='draft'&&r.kind==='invoice'&&!voucherMode){
    const button=document.createElement('button');button.type='button';button.textContent='استكمال';button.style.cssText='min-height:26px;padding:2px 5px';
    button.onclick=()=>{if(state.busy)return;if(state.lines.length&&!confirm('استكمال المسودة بدل المدخلات الحالية غير المحفوظة؟'))return;void restoreInvoiceDraft(r.id,b);el('queueList').classList.add('hidden');};
    row.append(button);
   }
   rows.append(row);
  }
  if(!records.length)rows.textContent='لا توجد عمليات معلقة.';
  const financeConfirmed=allRecords.filter(x=>x.status==='confirmed'&&['cheque','employee','treasury'].includes(x.kind));
   for(const r of financeConfirmed.slice(-10).reverse()){
    const row=document.createElement('div');row.textContent='معتمد: '+r.receipt.number+' | '+r.receipt.status;row.style.cssText='padding:4px;border-top:1px solid #dce5e8';rows.append(row);
    const k=r.kind==='cheque'?'cheque':r.kind==='employee'&&/Payroll$/.test(r.body.action)&&r.receipt.status!=='deleted'?'payroll':r.kind==='treasury'&&r.receipt.voucherId?'treasuryVoucher':null;
    const version=k==='treasuryVoucher'?r.receipt.voucherVersion:r.receipt.version;
    if(k&&Number.isSafeInteger(version)&&version>0){const b=document.createElement('button');b.type='button';b.textContent='PDF';b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{const result=await api('finance/pdf',{kind:k,recordId:k==='treasuryVoucher'?r.receipt.voucherId:r.receipt.recordId,expectedVersion:version},150000);if(result?.ok!==true)throw Error('PDF_NOT_SENT');msg('تم إرسال PDF إلى المحادثة.','success');}catch(e){msg('تعذر PDF؛ إذا عُدّل المستند افتحه من السجلات الحالية. '+e.message,'error');}finally{b.disabled=false;}};row.append(b);}
   }
   const pdfEligible=allRecords.filter(x=>x.status==='confirmed'&&(['voucher','clearing'].includes(x.kind)||x.kind==='invoice'&&pdfKind(x.body.documentType)));
   const recent=new Set(pdfEligible.slice(-10).map(x=>x.id));
   for(const r of pdfEligible.filter(x=>recent.has(x.id)||x.body._localPdf&&x.pdfDelivery?.status!=='sent').reverse()){
   const row=document.createElement('div');row.style.cssText='border-top:1px solid #dce5e8;padding:4px;display:flex;align-items:center;gap:4px';
   const label=document.createElement('span');label.textContent='معتمد: '+(r.receipt.voucherNumber||r.receipt.invoiceNumber)+(r.body._localPdf&&r.pdfDelivery?.status!=='sent'?' • PDF بانتظار الإرسال':'');row.append(label);
   const button=document.createElement('button');button.type='button';button.textContent='PDF';button.style.cssText='min-height:26px;padding:2px 6px;margin-inline-start:auto';button.onclick=()=>sendConfirmedPdf(r.id,button);row.append(button);rows.append(row);
  }
 }catch(error){msg('تعذر قراءة الحفظ المحلي. لا تمسح بيانات التطبيق: '+error.message,'error');}
}
async function flushQueue(){
 if(!outbox||queueRunning||authorizationBlocked||sessionPreparing)return;
  queueRunning=true;
  try{
   if(!serverConnected){
    try{
     const data=await api('bootstrap',{},5000);
     if(!data?.ok||String(data.telegramUserId)+':'+data.appUserId!==queueOwner)throw Error('MINI_QUEUE_OWNER_CHANGED');
     serverConnected=true;saveCache(data,localCatalog,true);el('userBadge').textContent='🔒 '+(data.displayName||'مستخدم مرتبط')+' • تم التحقق';void refreshCatalog(data);
    }catch(error){
     if(!offline.isUnavailable(error))blockLocalAuthorization(error);
     return;
    }
   }
  for(const r of (await outbox.list()).filter(x=>x.status==='pending')){
   try{
    const receipt=await api('queued/commit',{draftId:r.id,kind:r.kind,body:Object.fromEntries(Object.entries(r.body).filter(([key])=>key!=='_localItems'&&key!=='_localPdf'&&key!=='_localReturnSource')),expectedOwner:queueOwner});
    // No success message and no removal without exact positive server receipt.
    await outbox.confirm(r.id,receipt);
    serverConnected=true;
    if(['cheque','employee','treasury'].includes(r.kind)){miniFinance?.confirmed(receipt);msg('تم الاعتماد المركزي: '+receipt.number,'success');}
    if(r.kind==='invoice'&&state.draftId===r.id&&state.saved){
     state.lastReceipt=receipt;el('receiptNumber').textContent=receipt.invoiceNumber;
     el('receiptDetails').textContent=receipt.customerName+' • '+formatCurrency(receipt.totalAmount,receipt.currency||r.body.currency||r.body._localReturnSource?.currency||'ILS');
     el('success').querySelector('h2').textContent='تم الحفظ في PostgreSQL';
     el('success').querySelector('.hint').textContent='تم استلام الرقم الرسمي من السيرفر.';
    }
    if(r.kind==='invoice'&&state.draftId===r.id&&state.saved&&pdfKind(r.body.documentType))el('invoicePdf').classList.remove('hidden');
    if(r.kind==='voucher'&&vId===r.id)el('voucherPdf').classList.remove('hidden');
    if(r.kind==='clearing'&&cId===r.id)el('clearingPdf').classList.remove('hidden');
    if(r.kind==='clearing'&&cId===r.id)msg('تم اعتماد المقاصة '+receipt.voucherNumber,'success');
    if(r.kind==='voucher'&&vId===r.id)msg('تم اعتماد '+receipt.voucherNumber+' — '+receipt.partyName,'success');
   }catch(error){
    serverConnected=!offline.isUnavailable(error);
     if(error.httpStatus===401||error.httpStatus===403||String(error.message).includes('MINI_QUEUE_OWNER_CHANGED'))blockLocalAuthorization(error);
    msg('العملية محفوظة محليًا ولم يُؤكد ترحيلها: '+String(error.message||error),'error');
    break; // Preserve original order; do not bypass a rejected financial operation.
   }
  }
 }catch(error){msg('تعذر قراءة طابور المزامنة؛ لا تمسح بيانات التطبيق: '+error.message,'error');}
 finally{queueRunning=false;refreshQueue();if(serverConnected&&!authorizationBlocked)void deliverRequestedPdfs();}
}
let pdfRunning=false;
async function deliverRequestedPdfs(){
 if(pdfRunning||!outbox||!serverConnected||authorizationBlocked)return;
 pdfRunning=true;
 try{
  for(const r of await outbox.list()){
   if(!serverConnected||authorizationBlocked)break;
   if(r.status==='confirmed'&&r.body._localPdf&&!r.pdfDelivery)await sendConfirmedPdf(r.id,null);
  }
 }catch(error){msg('تعذر متابعة ملفات PDF؛ الفواتير محفوظة: '+String(error.message||error),'error');}
 finally{pdfRunning=false;void refreshQueue();}
}
async function sendConfirmedPdf(id,button){
 if(!id||!outbox||authorizationBlocked||button?.disabled)return;
 if(button)button.disabled=true;
 const attempt=crypto.randomUUID();let claimed=false;
 try{
  const record=await outbox.read(id);
  if(record?.status!=='confirmed')throw Error('انتظر تأكيد الترحيل المركزي أولًا.');
  if(!['invoice','voucher','clearing'].includes(record.kind)||record.kind==='invoice'&&!pdfKind(record.body.documentType))throw Error('قالب هذا النوع غير متاح بعد.');
  const claim=await outbox.claimPdf(id,attempt,Boolean(button));
  if(claim.pdfDelivery?.attempt!==attempt)return;
  claimed=true;
  msg('جارٍ إنشاء PDF من المستند المعتمد...');
  const result=await api('document/pdf',{kind:record.kind==='invoice'?({purchase:'purchase',saleReturn:'saleReturn',purchaseReturn:'purchaseReturn'}[record.body.documentType]||'invoice'):record.kind,draftId:id});
  if(result?.ok!==true)throw Error('لم يؤكد Telegram إرسال الملف.');
  await outbox.finishPdf(id,attempt,true);
  msg('تم إرسال PDF إلى المحادثة.','success');
 }catch(error){
  if(claimed)await outbox.finishPdf(id,attempt,false).catch(()=>{});
  msg('تعذر إرسال PDF؛ المستند المالي محفوظ ولم يتغير. أعد المحاولة من زر PDF: '+String(error.message||error),'error');
 }
 finally{if(button)button.disabled=false;}
}
async function enqueue(id,kind,body,approved=true){
 if(!outbox||!localSessionUsable())throw Error('الحفظ المحلي غير جاهز أو انتهت صلاحية البيانات المحلية؛ اتصل بالسيرفر وأعد المحاولة. لا تغلق الشاشة.');
 if(['cheque','employee'].includes(kind)&&(body.chequeId||body.recordId)){
  const root=body.chequeId||body.recordId;
  if((await outbox.list()).some(r=>r.status==='pending'&&r.kind===kind&&r.id!==id&&(r.body.chequeId||r.body.recordId)===root))throw Error('توجد عملية سابقة على المستند نفسه بانتظار التأكيد المركزي.');
 }
 const record=await outbox.put(id,kind,body,approved);
 refreshQueue();return record;
}
el('queueListButton').onclick=()=>el('queueList').classList.toggle('hidden');
el('queueHide').onclick=()=>el('queueList').classList.add('hidden');
el('queueRetry').onclick=()=>void flushQueue();
window.addEventListener('online',()=>void flushQueue());
window.addEventListener('offline',()=>{serverConnected=false;refreshQueue();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void flushQueue();});
setInterval(()=>{if(!document.hidden)void flushQueue();},15000);

const persistUi=()=>{
 try{localStorage.setItem('telegram_pos_last_cash',el('cashTreasury').value);
 localStorage.setItem('telegram_pos_last_bank',el('bankTreasury').value);}catch{}
};
// A single searchable party field. The hidden select retains the original ID
// for formBody, drafts and all accounting links; never save unselected text.
const syncPartyText=()=>{
 const person=state.people.find(p=>p.id===el('customer').value);
 el('customerSearch').value=person?.name||'';
};
const hidePartyResults=()=>{el('partyResults').classList.add('hidden');el('customerSearch').setAttribute('aria-expanded','false');};
const selectParty=(id)=>{
 const person=state.people.find(p=>p.id===id);
 if(!person)return;
 el('customer').value=person.id;
 syncPartyText();hidePartyResults();renderSubCustomers();persistUi();
};
const renderPartyMatches=(filter='')=>{
 const people=offline.matchParties(state.people,filter);
 const list=el('partyResults');list.replaceChildren();
 for(const person of people){
  const b=document.createElement('button');b.type='button';b.className='party-option';b.setAttribute('role','option');
  b.innerHTML='<span>'+escapeHtml(person.name)+'</span><small>'+escapeHtml(person.code||'')+'</small>';
  b.addEventListener("click",()=>selectParty(person.id));list.appendChild(b);
 }
 if(!people.length){const empty=document.createElement('div');empty.className='party-no-match';empty.textContent='لا توجد نتائج مطابقة';list.appendChild(empty);}
 list.classList.remove('hidden');el('customerSearch').setAttribute('aria-expanded','true');
};
const customerOptions=(_filter='')=>{
 const sel=el('customer');
 const chosen=sel.value;
 sel.replaceChildren(new Option('',''));
 for(const person of state.people)sel.appendChild(new Option(person.name,person.id));
 const fallback=state.partyType==='customer'&&['sale','print'].includes(state.kind)?offline.cashCustomerId(state.people):state.kind==='purchase'&&state.partyType==='supplier'?'pt-cash-supplier':'';
 sel.value=state.people.some(p=>p.id===chosen)?chosen:(fallback||"");
 syncPartyText();hidePartyResults();
};
const customer=()=>state.people.find(x=>x.id===el('customer').value);
 const resetCashCustomer=()=>{applyPartyType('customer');el('customer').value=offline.cashCustomerId(state.people);syncPartyText();renderSubCustomers();};
const renderSubCustomers=(wanted='',newName='')=>{
 const parentId=el('customer').value;
 const children=state.subCustomers.filter(s=>s.parentPartyId===parentId);
 const select=el('subCustomer');
 select.replaceChildren(new Option('بدون عميل فرعي',''));
 for(const sub of children)select.appendChild(new Option(sub.name+' · '+(sub.code||''),sub.id));
 select.appendChild(new Option('＋ إدخال اسم عميل فرعي جديد','__new__'));
 select.value=children.some(s=>s.id===wanted)?wanted:
  wanted==='__new__'||(newName&&!children.some(s=>s.id===wanted))?'__new__':'';
 const creating=state.subOpen&&select.value==='__new__';
 el('subCustomerNewPanel').classList.toggle('hidden',!creating);
 el('subCustomerNewName').value=creating?newName:'';
};

const account=()=>state.treasuries.find(x=>x.accountCode===el('treasury').value);
const lineQty=l=>l.hasDimensions?Number(((Number(l.length)||0)*
 (l.unitCalculationType==='linear'?1:(Number(l.width)||0))*(Number(l.count)||0)).toFixed(3)):(Number(l.quantity)||0);
const paidValue=id=>{const v=el(id).value.trim();return v===''?0:Number(v);};
const totals=()=>{
 if(revisionTarget&&state.kind==='purchase')return revisionPurchaseTotals();
 if(isReturnKind(state.kind)){
  const t=miniReturnTotals(),cash=paidValue('cashPaid'),bank=paidValue('bankPaid'),paid=round(cash+bank),remaining=round(t.total-paid);
  el('subtotal').textContent=format(t.subtotal);el('discountSummary').textContent=format(0);el('vatSummary').textContent=format(t.vat);el('grand').textContent=format(t.total);el('paidSummary').textContent=format(paid);el('remainingSummary').textContent=format(remaining);
  el('paymentState').textContent=paid<=0?'آجل':remaining===0?(bank>0?'بنكي':'نقدي'):'تسوية غير مكتملة';
  el('saveButton').disabled=state.busy||!returnEnabled(state.kind)||!t.valid||!!revisionPending||!!revisionTarget?.paymentUnproven;el('savePdfButton').disabled=el('saveButton').disabled;el('draftButton').disabled=!!revisionTarget||el('saveButton').disabled;
  return {...t,discount:0,cash,bank,paid,remaining};
 }
 const subtotal=round(state.lines.reduce((sum,l)=>sum+round(lineQty(l)*Number(l.unitPrice||0)),0));
 const discount=Number(el('discount').value||0);
 const base=Math.max(0,round(subtotal-discount));
 const vat=round(base*state.vatRate/100);
 const total=round(base+vat);
 const cash=paidValue('cashPaid'),bank=paidValue('bankPaid');
 const paid=state.kind==='print'?0:round((round(cash*fxRate('cashRate'))+round(bank*fxRate('bankRate')))/fxRate('invoiceRate')),remaining=round(total-paid);
 el('subtotal').textContent=format(subtotal);
 el('discountSummary').textContent=format(discount);
 el('vatSummary').textContent=format(vat);
 el('grand').textContent=format(total);
 el('paidSummary').textContent=format(paid);
 el('remainingSummary').textContent=format(remaining);
 el('paymentState').textContent=paid<=0?'آجل':remaining>0?'سداد جزئي':cash>0&&bank>0?'نقدي + بنكي':bank>0?'بنكي':'نقدي';
 return {subtotal,discount,vat,total,cash,bank,paid,remaining};
};
const renderLines=()=>{
 const container=el('items');container.replaceChildren();
 el('emptyItems').classList.add('hidden');
 if(!state.lines.length)el('itemPicker').classList.remove('hidden');
 el('lineCount').textContent=state.lines.length+' / 25';
 state.lines.forEach((line,index)=>{
  const panel=document.createElement('div');panel.className='line';
  const field=(label,prop,val,opts='')=>'<div class="line-field"><label>'+label+'</label><input data-index="'+index+'" data-prop="'+prop+'" type="number" value="'+escapeHtml(val)+'" '+opts+'/></div>';

  const qty=lineQty(line);
  panel.innerHTML=
   '<div class="line-head"><div class="line-name-wrap"><strong class="line-title">'+escapeHtml(line.name)+'</strong> <span class="line-subtitle">'+escapeHtml(line.code)+'</span>'+
   '<label class="line-dimension-inline" title="استخدام الأبعاد لهذا الصنف"><input data-prop="hasDimensions" data-index="'+index+'" type="checkbox" '+(line.hasDimensions?'checked':'')+(isReturnKind(state.kind)?' disabled':'')+'/> أبعاد</label></div>'+
   '<div class="line-tools"><button type="button" class="line-note-toggle '+(line.notes?'has-note':'')+'" data-note="'+index+'" aria-expanded="'+Boolean(line.notesOpen)+'" aria-label="ملاحظات الصنف" title="ملاحظات الصنف">▤</button><button type="button" class="line-remove" data-remove="'+index+'" aria-label="حذف الصنف">🗑</button>'+
   (index===state.lines.length-1?'<button type="button" class="line-add" data-add-line="true" aria-label="إضافة بند بعد الأخير">+</button>':'')+'</div></div>'+
   '<input class="line-notes" '+(line.notesOpen?'':'hidden')+' data-index="'+index+'" data-prop="notes" type="text" maxlength="300" aria-label="ملاحظات هذا الصنف" placeholder="📝 ملاحظة الصنف (اختياري)" value="'+escapeHtml(line.notes||'')+'"/>'+
   '<div class="line-columns '+(line.hasDimensions?'with-dimensions':'simple-line')+'">'+
   (line.hasDimensions?field('الطول','length',line.length||1,'min=".001" step=".001"'):'')+
   (line.hasDimensions?field('العرض','width',line.width||1,'min=".001" step=".001"'):'')+
   (line.hasDimensions?field('العدد','count',line.count||1,'min="1" step="1"'):'')+
   (line.hasDimensions?'<div class="line-field"><label>الكمية</label><div class="line-value line-quantity">'+qty+'</div></div>':field('الكمية','quantity',line.quantity,isReturnKind(state.kind)?'min="0" step=".000001" max="'+escapeHtml(line.returnMax)+'"':'min=".001" step=".001"'))+
   field('السعر','unitPrice',line.unitPrice,'min="0" step=".01"'+(isReturnKind(state.kind)?' readonly':''))+
   (revisionTarget&&state.kind==='purchase'?field('خصم البند','discount',line.discount||0,'min="0" step=".01"'):'')+
   '<div class="line-field"><label>الإجمالي</label><div class="line-value line-row-total">'+format(round(qty*Number(line.unitPrice)))+'</div></div></div>'+
   '';
  container.appendChild(panel);
 });
 totals();
};
const closeItemPicker=()=>{
 el('itemPicker').classList.toggle('hidden',state.lines.length>0);
 el('itemSearch').value='';el('results').replaceChildren();
 clearTimeout(searchTimer);searchEpoch++;
};
const openItemPicker=()=>{
 if(!isReturnKind(state.kind)&&state.lines.length>=25){msg('الحد الأقصى 25 بندًا للفاتورة','error');return;}
 el('itemPicker').classList.remove('hidden');
 el('itemSearch').focus();
};
const addItem=item=>{
 if(isReturnKind(state.kind)){
  const row=miniReturnSource?.items.find(r=>r.itemId===item.id);if(!row){msg('الصنف غير موجود في الفاتورة الأصلية.','error');return false;}
  const line=state.lines.find(l=>l.itemId===row.itemId),q=Number(line?.quantity||0)+1;if(q>row.remaining){msg('الكمية تتجاوز المتاح للإرجاع.','error');return false;}
  miniReturnQty[row.itemId]=q;if(line)line.quantity=q;else renderReturnLines();renderLines();return true;
 }
 if(!isReturnKind(state.kind)&&state.lines.length>=25){msg('الحد الأقصى 25 بندًا في الفاتورة الواحدة','error');return;}
 clearTimeout(searchTimer);
 searchEpoch++; // Invalidate slow search replies before they can repopulate an old list.
 state.lines.push({itemId:item.id,name:item.name,code:item.code,unit:item.unit,
  unitPrice:round(Number((['purchase','expense'].includes(state.kind)?item.purchasePrice:item.sellingPrice)||0)/(revisionTarget?Number(el('revisionRate').value||1):state.kind==='print'?1:fxRate('invoiceRate')||1)),
  unitCalculationType:item.unitCalculationType||'unit',quantity:1,
  hasDimensions:/(م²|م2|m²|m2|sqm|متر مربع)/i.test(String(item.unit||'')),
  length:1,width:1,count:1,notes:''});
 closeItemPicker();
 renderLines();
 msg('تمت إضافة الصنف '+item.name+'. يمكنك إضافة صنف آخر إلى الفاتورة نفسها.','success');
};
let barcodeCamera=null,photoEpoch=0,photoBusy=false;
function stopBarcodeCamera(){photoEpoch++;el('barcodePanel').classList.add('hidden');return barcodeCamera?.stop();}
function cameraStatus(text,kind=''){
 const status=el('barcodeStatus');status.textContent=text;status.className=kind;
 if(kind==='error'&&!barcodeCamera?.active())el('barcodePhotoLabel').classList.remove('hidden');
}
async function scanItem(code,isCurrent){
 if(!isCurrent()||state.busy||state.saved)return;
 if(!isReturnKind(state.kind)&&state.lines.length>=25){cameraStatus('الحد الأقصى 25 بندًا.','error');void stopBarcodeCamera();return;}
 cameraStatus('جارٍ مطابقة الباركود...');
 let items;
 try{
  if(!serverConnected)throw Object.assign(Error('LOCAL_SEARCH'),{unavailable:true});
  const result=await api('search',{query:code},5000);
  if(!isCurrent())return;
  const map=new Map(localCatalog.map(x=>[x.id,x]));for(const x of result.items||[])map.set(x.id,x);
  localCatalog=[...map.values()];const c=readCache();if(c)saveCache(c.data);
  // When connected, use server results, not stale cached items, for insertion.
  items=result.items||[];
 }catch(error){
  if(!isCurrent())return;
  if(!offline.isUnavailable(error)){cameraStatus('تعذر البحث عن الباركود.','error');return;}
  serverConnected=false;items=localCatalog;void refreshQueue();
 }
 if(!isCurrent()||state.busy||state.saved)return;
 const matches=window.TelegramBarcode.exactMatches(items,code);
 if(matches.length!==1){cameraStatus(matches.length?'الباركود مرتبط بأكثر من صنف؛ اختر الصنف يدويًا.':'لم يُعثر على باركود مطابق: '+code,'error');return;}
 if(addItem(matches[0])===false){cameraStatus('الصنف غير متاح للإرجاع.','error');return;}
 cameraStatus('✓ '+matches[0].name+' — أبعد الباركود واقرأ التالي.','success');
 try{telegram?.HapticFeedback?.notificationOccurred?.('success');}catch{}
 if(!isReturnKind(state.kind)&&state.lines.length>=25)void stopBarcodeCamera();
}
function startBarcodeCamera(){
 if(state.busy||state.saved||photoBusy||!isReturnKind(state.kind)&&state.lines.length>=25)return;
 if(!window.TelegramBarcode){msg('ماسح الباركود غير متاح، اكتب الكود مباشرة.','error');return;}
 if(barcodeCamera?.active())return;
 el('itemSearch').blur();clearTimeout(searchTimer);searchEpoch++;el('results').replaceChildren();
 el('barcodePhotoLabel').classList.add('hidden');el('barcodePanel').classList.remove('hidden');el('addItemButton').setAttribute('aria-expanded','true');cameraStatus('جارٍ تشغيل الكاميرا...');
 barcodeCamera=window.TelegramBarcode.createCamera({readerId:'barcodeReader',onCode:scanItem,onStatus:cameraStatus,onFailure:()=>el('barcodePhotoLabel').classList.remove('hidden'),onClosed:()=>{el('barcodePanel').classList.add('hidden');el('addItemButton').setAttribute('aria-expanded','false');}});
 void barcodeCamera.start();
}
const searchItems=async query=>{
 const current=++searchEpoch;
 if(!query.trim()&&isReturnKind(state.kind)){el('results').replaceChildren();return;}
 const render=(items,verified,waiting=false)=>{
  if(current!==searchEpoch||authorizationBlocked)return;
  const list=el('results');list.replaceChildren();
  if(!items.length){list.textContent=waiting?'جارٍ البحث على السيرفر…':verified?'لم يُعثر على صنف مطابق.':'الصنف غير موجود في النسخة المحلية؛ يلزم الاتصال لتحديث الأصناف.';return;}
  for(const item of items){
   const b=document.createElement('button');b.type='button';b.className='result';
   b.innerHTML='<span><strong>'+escapeHtml(item.name)+'</strong><small>'+
    escapeHtml(item.code)+(verified?' • الرصيد: ':' • آخر رصيد محلي: ')+escapeHtml(item.stockQuantity)+'</small></span>'+
    '<span class="price">'+format(round(Number((['purchase','expense'].includes(state.kind)?item.purchasePrice:item.sellingPrice)||0)/(revisionTarget?Number(el('revisionRate').value||1):state.kind==='print'?1:fxRate('invoiceRate')||1)))+'</span>';
   b.addEventListener('click',()=>addItem(item));list.appendChild(b);
  }
 };
 // Render prior verified matches immediately, even if a connection has
 // silently gone away. A live search updates the list, not the chosen lines.
 const local=offline.searchCatalog(localCatalog,query);
 render(local,false,serverConnected);
 if(!serverConnected||authorizationBlocked)return;
 try{
  const result=await api('search',{query:query.trim()},5000);
  if(authorizationBlocked)return;
  const map=new Map(localCatalog.map(x=>[x.id,x]));
  for(const x of result.items||[])map.set(x.id,x);
  localCatalog=[...map.values()];const c=readCache();if(c)saveCache(c.data);
  render(offline.orderCatalogMatches(result.items||[],query),true);
 }catch(error){
  if(offline.isUnavailable(error)){serverConnected=false;render(local,false);}
  else if(error.httpStatus===401||error.httpStatus===403)blockLocalAuthorization(error);
  else if(current===searchEpoch)msg('تعذر البحث: '+String(error.message||error),'error');
 }finally{refreshQueue();}
};
const formBody=()=>{
 if(!['sale','print','purchase','expense'].includes(state.kind))throw Error('نوع المستند غير معروف.');
 const person=customer();
 if(!person)throw Error(state.kind==='purchase'||state.kind==='expense'?'اختر المورد أو المستفيد':'اختر العميل الرئيسي');
 if(!state.lines.length)throw Error('أضف صنفًا واحدًا على الأقل');
 const {total,cash,bank,paid}=totals();
 const finance=state.kind==='print'?{}:getEntryFinance();
 if(state.kind!=='print'&&total<=0)throw Error('إجمالي الفاتورة يجب أن يكون أكبر من صفر');
 if(state.kind!=='print'&&(!Number.isFinite(cash)||!Number.isFinite(bank)||cash<0||bank<0))throw Error('أدخل مبالغ سداد صحيحة');
 if(state.kind!=='print'&&(paid>total+.005||round(cash*(finance.cashExchangeRate||1))+round(bank*(finance.bankExchangeRate||1))>round(total*(finance.exchangeRate||1))+.005))throw Error('المدفوع لا يمكن أن يتجاوز الإجمالي');
 if(state.kind!=='print'&&bank>0&&!el('bankTreasury').value)throw Error('اختر حساب البنك');
 if(state.kind!=='print'&&state.partyType==='supplier'&&person.id==='pt-cash-supplier'&&paid<total-.005)
  throw Error('المورد النقدي العام يتطلب سداد كامل الفاتورة. اختر المورد الفعلي أو المورد الفرعي لتسجيل المديونية.');
 if(['purchase','expense'].includes(state.kind)&&state.partyType==='customer'&&(person.code==='CUST-0001'||['pt-cust-1','cust-0001','c-0001','1'].includes(person.id.toLowerCase())))
  throw Error('اختر حساب عميل فعليًا وليس حساب الكاشير النقدي العام.');
 if(state.kind==='expense'&&!el('expenseAccount').value)
  throw Error('اختر حساب المصروف المعتمد.');
 if(state.kind==='expense'&&customExpenseType(el('expenseCategory').value)){
  const selected=state.expenseTypeOptions.find(c=>c.id===el('expenseCategory').value);
  if(!selected||selected.code!==el('expenseAccount').value)throw Error('نوع المصروف أو حسابه تغير. أعد اختيار النوع المعتمد؛ المسودة محفوظة.');
 }
 const subChoice=state.subOpen&&state.partyType==='customer'&&['sale','print'].includes(state.kind)?el('subCustomer').value:'';
 const sub=state.subCustomers.find(x=>x.id===subChoice&&x.parentPartyId===person.id);
 if(subChoice&&subChoice!=='__new__'&&!sub)throw Error('العميل الفرعي لا يتبع العميل الرئيسي');
 const newSubName=subChoice==='__new__'?el('subCustomerNewName').value.trim():'';
 if(subChoice==='__new__'&&newSubName.length<2)throw Error('اكتب اسم العميل الفرعي');
 const date=el('invoiceDate').value;
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date))throw Error('اختر تاريخ الفاتورة');
 const cashLeg=state.kind==='print'?0:cash,bankLeg=state.kind==='print'?0:bank;
 const paymentMethod=bankLeg>0?'bank_transfer':cashLeg>0?'cash':'credit';
 const body={
  documentType:state.kind,date,customerId:person.id,customerName:person.name,
  counterpartyKind:state.partyType,
  supplierInvoiceNumber:el('supplierInvoiceNumber').value.trim(),
  expenseAccountCode:el('expenseAccount').value,expenseCategory:el('expenseCategory').value,
  subCustomerId:sub?.id||'',subCustomerName:sub?.name||newSubName,
  paymentMethod,paidAmount:state.kind==='print'?0:paid,...finance,
  cashPaidAmount:cashLeg,bankPaidAmount:bankLeg,
  cashTreasuryCode:'',
  bankTreasuryCode:bankLeg>0?el('bankTreasury').value:'',
  treasuryCode:bankLeg>0?el('bankTreasury').value:'',
  overallDiscount:Number(el('discount').value||0),
  notes:el('notes').value,paymentNotes:el('paymentNotes').value,
  items:state.lines.map(l=>({
   itemId:l.itemId,quantity:Number(l.quantity),unitPrice:Number(l.unitPrice),
   hasDimensions:!!l.hasDimensions,length:Number(l.length),width:Number(l.width),
   count:Number(l.count),notes:l.notes
  }))
 };
 if(body.items.some(l=>l.quantity<=0||l.unitPrice<0||(l.hasDimensions&&
   (l.length<=0||l.width<=0||l.count<=0))))
  throw Error('راجع الكمية والأبعاد والأسعار قبل الحفظ');
 persistUi();
 return body;
};
const setBusy=on=>{
 state.busy=on;
 const enabled=state.kind==='sale'||state.kind==='print'&&state.canPrint||state.kind==='purchase'&&state.canPurchases||state.kind==='expense'&&state.canExpenses&&state.expenseAccounts.length>0;
 el('saveButton').disabled=on||!enabled;el('draftButton').disabled=on||!enabled;el('savePdfButton').disabled=on||!pdfKind(state.kind);
 el('saveButton').textContent=on?'جاري الحفظ...':!enabled?'الاعتماد غير متاح':state.kind==='print'?'✓ حفظ أمر الطباعة':state.kind==='purchase'?'✓ اعتماد الشراء':state.kind==='expense'?'✓ اعتماد المصروف':'✓ اعتماد البيع';
};
const draft=async (commit,withPdf=false)=>{
 if(state.busy||state.saved)return;
 if(revisionTarget){if(!commit){msg('استخدم زر اعتماد التعديل أو حفظ الملاحظات فقط.','error');return;}return saveRevision(false,false,withPdf);}
 if(isReturnKind(state.kind))return saveMiniReturn(commit,withPdf);
 try{
  if(withPdf&&!pdfKind(state.kind))throw Error('حفظ PDF متاح لفاتورة المبيعات فقط.');
  const body=formBody();
  if(commit&&!window.confirm('اعتماد المستند بقيمة '+format(totals().total)+' للجهة '+customer().name+'؟'))return;
  setBusy(true);
  void stopBarcodeCamera();
  const id=state.draftId;
  // Include presentation-only line metadata in the local draft so it can
  // be restored even if the separate catalog cache is unavailable.
  await enqueue(id,'invoice',{...body,...(withPdf?{_localPdf:true}:{}),_localItems:state.lines.map(l=>({id:l.itemId,name:l.name,code:l.code,unit:l.unit,unitCalculationType:l.unitCalculationType}))},commit);
  if(!commit){msg('المسودة محفوظة على هذا الجهاز، ولم تُرحّل ماليًا.','success');return true;}
  // A verified local write is sufficient to allow the next document, but
  // never call this a centrally saved invoice before the official receipt.
  state.saved=true;
  el('receiptNumber').textContent='محفوظ محليًا';
  el('receiptDetails').textContent=body.customerName+' — بانتظار الترحيل';
  el('success').querySelector('h2').textContent='حفظ محلي آمن';
  el('success').querySelector('.hint').textContent='الرقم الرسمي يصدر بعد تأكيد السيرفر. لا تمسح بيانات Telegram قبل المزامنة.';
  show('success');msg(withPdf?'حُفظت الفاتورة محليًا؛ سيُرسل PDF بعد اعتمادها على السيرفر.':'حُفظت العملية على الجهاز وستُرسل عند الاتصال.');
  void flushQueue();
 }catch(error){msg('لم يتم تأكيد الحفظ المحلي: '+String(error.message||error)+'؛ لا تغلق الشاشة.','error');}
 finally{setBusy(false);}
};
const startNew=()=>{
 if(state.busy)return;
 resetRevision();revisionReceipt=null;
 void stopBarcodeCamera();
 el('invoicePdf').classList.add('hidden');
 state.lines=[];miniReturnQty={};miniReturnSource=null;state.draftId=crypto.randomUUID();state.saved=false;state.lastReceipt=null;
 el('discount').value='0';el('paid').value='';el('notes').value='';
 el('cashPaid').value='';el('bankPaid').value='';el('paymentNotes').value='';
 setInvoiceDate(todayLocal());
 restoreEntryFinance();entryBankCurrency();state.subOpen=false;state.kind='sale';selectKind('sale');resetCashCustomer();updateSubVisibility();closeItemPicker();
  renderSubCustomers();renderLines();show('cashier');msg('ابدأ بإضافة الأصناف.','success');
};
const initQuick=async()=>{
 const raw=new URLSearchParams(location.search).get('quick')||'';
 if(!raw||state.quickDone)return;
 state.quickDone=true;
 const digits=s=>s.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x0660))
  .replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x06F0));
 const normalized=digits(raw).trim();
 const match=normalized.match(/^(?:بيع|فاتورة)\s+(.+?)\s+عدد\s+([\d.]+)(?:\s+سعر\s+([\d.]+))?(?:\s+(نقدي|آجل|بنكي))?$/u);
 if(!match){msg('افتح صنفًا من البحث لإكمال الفاتورة.','success');return;}
 try{
  const cachedItems=offline.searchCatalog(localCatalog,match[1]);
  const result=!cachedItems.length&&serverConnected?await api('search',{query:match[1]},5000):{items:cachedItems};
  const exact=(result.items||[]).filter(x=>
   x.code===match[1]||x.name.trim()===match[1].trim());
  if(exact.length!==1){
   el('itemSearch').value=match[1];await searchItems(match[1]);
   msg('اختر الصنف الصحيح من نتائج البحث لإكمال الإدخال السريع.');return;
  }
  const addedIndex=state.lines.length;
  addItem(exact[0]);state.lines[addedIndex].quantity=Number(match[2]);
  if(match[3]!==undefined)state.lines[addedIndex].unitPrice=Number(match[3]);
  if(match[4]==='آجل'){el('cashPaid').value='';el('bankPaid').value='';}
  else if(match[4]==='نقدي'){el('cashPaid').value=String(round(totals().total*fxRate('invoiceRate')/fxRate('cashRate')));el('bankPaid').value='';}
  else if(match[4]==='بنكي'){el('bankPaid').value=String(round(totals().total*fxRate('invoiceRate')/fxRate('bankRate')));el('cashPaid').value='';}
  renderLines();msg('تم تجهيز الفاتورة السريعة. راجع التفاصيل واضغط حفظ واعتماد.','success');
 }catch(error){el('itemSearch').value=match[1];if(offline.isUnavailable(error)){serverConnected=false;await searchItems(match[1]);}}
};
const customExpenseType=id=>String(id||'').startsWith('expense-type-');
function syncExpenseTypeAccount(){
 const id=el('expenseCategory').value,selected=state.expenseTypeOptions.find(c=>c.id===id);
 if(selected)el('expenseAccount').value=selected.code;
 el('expenseAccount').disabled=!!selected;
}
function restoreExpenseType(id){
 const select=el('expenseCategory');
 if(customExpenseType(id)&&!Array.from(select.options).some(o=>o.value===id)){
  const option=new Option('نوع مصروف غير متاح — اختر نوعًا معتمدًا',id);option.dataset.unavailable='true';select.appendChild(option);
 }
 select.value=id||'other';
 // Preserve the saved account in a draft when a type was renamed or reconfigured.
 // A mismatch is explicitly rejected at submission rather than silently rewritten.
 el('expenseAccount').disabled=false;
}
el('expenseCategory').addEventListener('change',syncExpenseTypeAccount);
const bootstrap=async()=>{
 try{
  const result=await prepareSession();
  if(!localSessionUsable())throw Error('OFFLINE_CACHE_REQUIRED');
  populateCurrencyFields(result);
  if(voucherMode){openVoucher(result);el('userBadge').textContent='🔒 '+(result.displayName||'مستخدم مرتبط')+(serverConnected?' • تم التحقق':' • بيانات محلية');if(!serverConnected)msg('غير متصل: البيانات المخزنة مؤقتًا، والحفظ محلي حتى المزامنة.');void flushQueue();return;}
  setInvoiceDate(todayLocal());
  state.customers=result.parties||[];
  state.suppliers=result.suppliers||[];
  state.employees=result.employees||[];
  state.expenseAccounts=result.expenseAccounts||[];
  state.expenseTypeOptions=(result.expenseTypeOptions||[]).filter(c=>c.active===true&&customExpenseType(c.id)&&state.expenseAccounts.some(a=>a.code===c.code));
  state.warehouses=result.warehouses||[];
  el('entryWarehouse').replaceChildren(new Option('اختر المستودع',''),...state.warehouses.map(w=>new Option(w.name,w.id)));
  restoreEntryFinance();
  state.people=state.customers;
  state.subCustomers=result.subCustomers||[];
  state.treasuries=result.treasuries||[];
  state.canPrint=result.canPrintOrders===true;
  state.canPurchases=result.canPurchases===true;
  revisionKinds=Array.isArray(result.revisionKinds)?result.revisionKinds.filter(k=>['purchase','saleReturn','purchaseReturn'].includes(k)):[];
  el('revisionLauncher').hidden=!revisionKinds.length;el('revisionKind').replaceChildren(...revisionKinds.map(k=>new Option(kindLabels[k][1],k)));
  state.canExpenses=result.canExpenses===true;state.canSalesReturns=result.canSalesReturns===true;state.canPurchaseReturns=result.canPurchaseReturns===true;
  state.vatRate=Number(result.vatRate||0);
  const expenseSelect=el('expenseAccount');
  expenseSelect.replaceChildren(new Option('اختر حساب المصروف',''));
  for(const account of state.expenseAccounts)
   expenseSelect.appendChild(new Option(account.code+' - '+account.name,account.code));
  if(state.expenseAccounts.length===1)expenseSelect.value=state.expenseAccounts[0].code;
  const typeSelect=el('expenseCategory');
  for(const o of [...typeSelect.options])if(customExpenseType(o.value))o.remove();
  for(const c of state.expenseTypeOptions)typeSelect.appendChild(new Option(c.label,c.id));
  if(!typeSelect.value)typeSelect.value='other';syncExpenseTypeAccount();
  customerOptions('');
  const sel=el('customer');
  sel.value=offline.cashCustomerId(state.people);
   syncPartyText();renderSubCustomers();updateSubVisibility();
  const cashBox=el('cashTreasury'),bankBox=el('bankTreasury');
  // The server resolves cash to the authorized default cash-box at commit.
  cashBox.value='';
  bankBox.replaceChildren();
  // Display only real active noncash treasuries. Never list CASH-1101.
  const nonCashOptions=state.treasuries.filter(t=>t.type!=='cash_box'&&
    t.status==='active'&&t.accountCode!=='CASH-1101'&&
    /^CASH-\d{4,}$/.test(t.accountCode||''));
  for(const t of nonCashOptions)bankBox.appendChild(new Option(t.name,t.accountCode));
  let previousBank='';
  try{previousBank=localStorage.getItem('telegram_pos_last_bank')||'';}catch{}
  if(nonCashOptions.length){
    const selected=nonCashOptions.find(t=>t.accountCode===previousBank)||nonCashOptions[0];
    bankBox.value=selected.accountCode;
  }
  bankBox.disabled=nonCashOptions.length===0;
  entryBankCurrency();
  el('userBadge').textContent='🔒 '+(result.displayName||'مستخدم مرتبط')+(serverConnected?' • تم التحقق':' • بيانات محلية');
  if(state.saved)startNew();
  closeItemPicker();renderLines();show('cashier');if(serverConnected)msg('حساب تلجرام مرتبط بحساب البرنامج. لا يلزم إعادة الربط عند انتهاء الرمز المؤقت.','success');
  const localIds=new Set((await outbox.list()).map(x=>x.id));
  const draftToResume=(result.drafts||[]).find(x=>x.status==='draft'&&!x.body?._queueSealed&&!localIds.has(x.draftId));
  if(draftToResume&&window.confirm('توجد مسودة سابقة. هل تريد استكمالها؟')){
   state.draftId=draftToResume.draftId;const b=draftToResume.body;
   restoreEntryFinance(b);
   if(['print','purchase','expense'].includes(b.documentType))
    selectKind(b.documentType);
   if(['customer','supplier','employee'].includes(b.counterpartyKind))
    applyPartyType(b.counterpartyKind);
   el('supplierInvoiceNumber').value=b.supplierInvoiceNumber||'';
   if(b.expenseAccountCode)el('expenseAccount').value=b.expenseAccountCode;
   if(b.expenseCategory)restoreExpenseType(b.expenseCategory);
   if(b.customerId)sel.value=b.customerId;
   syncPartyText();
   state.subOpen=!!(b.subCustomerId||b.subCustomerName);
   updateSubVisibility();
   renderSubCustomers(b.subCustomerId|| (b.subCustomerName?'__new__':''),b.subCustomerName||'');
   setInvoiceDate(b.date||todayLocal());
   el('discount').value=b.overallDiscount||0;el('payment').value=b.paymentMethod||'credit';
   el('notes').value=b.notes||'';el('paymentNotes').value=b.paymentNotes||'';
   const legacyPaid=Number(b.paidAmount||0);
   const restoredCash=b.hasPaymentSplit?Number(b.cashPaidAmount||0):
     ['cash','card'].includes(b.paymentMethod)?legacyPaid:0;
   const restoredBank=b.hasPaymentSplit?Number(b.bankPaidAmount||0):
     b.paymentMethod==='bank_transfer'?legacyPaid:0;
   el('cashPaid').value=restoredCash>0?String(restoredCash):'';
   el('bankPaid').value=restoredBank>0?String(restoredBank):'';
   el('cashTreasury').value='';
   const draftBank=b.bankTreasuryCode||(restoredBank>0?b.treasuryCode:'')||'';
   if(draftBank&&Array.from(el('bankTreasury').options).some(o=>o.value===draftBank))
    el('bankTreasury').value=draftBank;
   state.lines=[];
   for(const l of b.items||[]){
    const r=await api('search',{query:l.itemId});
    const item=(r.items||[]).find(x=>x.id===l.itemId);
    if(item)state.lines.push({...item,itemId:item.id,unitPrice:l.unitPrice,
      quantity:l.quantity,hasDimensions:l.hasDimensions,
      length:l.length,width:l.width,count:l.count,notes:l.notes||''});
   }
   renderLines();
  }
  if(!serverConnected)msg(localCatalog.length?'غير متصل: البيانات المخزنة مؤقتًا، والحفظ محلي حتى المزامنة.':'غير متصل: لم تُحمّل الأصناف بعد؛ يلزم فتح الكاشير أثناء الاتصال مرة لتحميلها.');
  await initQuick();
  void flushQueue();
 }catch(error){
  const code=String(error.message||error);
  if(error.httpStatus===401||error.httpStatus===403){try{if(!code.includes('TELEGRAM_MINI_SESSION_EXPIRED'))localStorage.removeItem(cacheKey)}catch{}}
  if(code.includes('TELEGRAM_MINI_PAIR_REQUIRED')){
   show('pairPanel');msg('هذا الحساب غير مرتبط بعد. رمز الربط مطلوب مرة واحدة فقط.');
  }else if(code.includes('TELEGRAM_MINI_SESSION_EXPIRED')){
   show('sessionExpired');msg('انتهت جلسة فتح تلجرام فقط. أعد فتح التطبيق من زر القائمة الرئيسية دون ربط.','error');
  }else if(code.includes('TELEGRAM_MINI_LINKED_USER_UNAVAILABLE')||code.includes('TELEGRAM_POS_PERMISSION_DENIED')){
   show('notTelegram');msg('الربط موجود لكن صلاحية المستخدم غير متاحة. لا تحاول تجاوز الإيقاف بإعادة الربط.','error');
  }else if(code==='OFFLINE_CACHE_REQUIRED'){show('notTelegram');msg('لا يوجد اتصال بالسيرفر ولا توجد بيانات محلية صالحة على هذا الجهاز. افتح الكاشير مرة أثناء الاتصال لتحميل العملاء والأصناف.','error');}
   else{if(error.httpStatus===401||error.httpStatus===403||code==='MINI_QUEUE_OWNER_CHANGED')blockLocalAuthorization(error);else{show('notTelegram');msg('تعذر فتح الكاشير: '+code,'error');}}
 }
};
const updateSubVisibility=()=>{
 const eligible=state.partyType==='customer'&&['sale','print'].includes(state.kind);
 const open=eligible&&state.subOpen;
 el('subCustomerToggle').classList.toggle('hidden',!eligible);
 el('subCustomerToggle').setAttribute('aria-expanded',String(open));
 el('subCustomerToggle').textContent=open?'فرعي −':'فرعي +';
 el('subCustomerArea').classList.toggle('hidden',!open);
 el('subCustomerNewPanel').classList.toggle('hidden',!open||el('subCustomer').value!=='__new__');
 if(!open){el('subCustomer').value='';el('subCustomerNewName').value='';}
};

const isReturnKind=k=>k==='saleReturn'||k==='purchaseReturn';
const pdfKind=k=>['sale','purchase','saleReturn','purchaseReturn'].includes(k||'sale');
let miniReturnSources=[],miniReturnSource=null,miniReturnQty={},returnEpoch=0;
const returnEnabled=k=>revisionTarget?.kind===k|| (k==='saleReturn'?state.canSalesReturns:state.canPurchaseReturns);
const returnCacheKey=k=>'lobnan:tg:return:v1:'+queueOwner+':'+k;
function miniReturnTotals(){
 if(!miniReturnSource)return {items:[],subtotal:0,vat:0,total:0,valid:false};
 const requested=new Map(),items=[];let subtotal=0,vat=0,valid=true;
 for(const l of state.lines){
  const q=Number(l.quantity||0);
  if(!Number.isFinite(q)||q<0||l.hasDimensions){valid=false;continue;}
  if(q>0)requested.set(l.itemId,Math.round(((requested.get(l.itemId)||0)+q)*1e6)/1e6);
 }
 for(const [id,q] of requested){
  const row=miniReturnSource.items.find(r=>r.itemId===id);
  if(!row||q>row.remaining+0.0000001){valid=false;continue;}
  const prior=row.quantity-row.remaining,delta=v=>round(round(v*(prior+q)/row.quantity)-round(v*prior/row.quantity));
  subtotal=round(subtotal+delta(row.net));vat=round(vat+delta(row.tax));items.push({itemId:id,quantity:q});
 }
 const total=round(subtotal+vat);
 return {items,subtotal,vat,total,valid:valid&&items.length>0&&total>0};
}
function paintReturnTotals(){totals();}
function renderReturnSources(){
 const q=el('returnSearch').value.trim().toLowerCase();
 const select=el('returnSource');const old=miniReturnSource?.id||'';
 const rows=miniReturnSources.filter(s=>s.id===old||[s.number,s.partyName].some(v=>String(v||'').toLowerCase().includes(q)));
 select.replaceChildren(new Option('اختر الفاتورة الأصلية',''),...rows.map(s=>new Option(s.number+' — '+s.partyName,s.id)));select.value=old;
}
function renderReturnLines(){
 const source=miniReturnSource;
 state.lines=source?source.items.map(row=>{
  const item=localCatalog.find(x=>x.id===row.itemId)||{};
  return {itemId:row.itemId,name:row.itemName,code:item.code||row.itemId,unit:item.unit||'',quantity:Number(miniReturnQty[row.itemId]||0),unitPrice:row.net/row.quantity,hasDimensions:false,length:1,width:1,count:1,notes:'',returnMax:row.remaining};
 }):[];
 el('customerSearch').value=source?.partyName||'';renderLines();
}
async function loadReturnSources(kind){
 const epoch=++returnEpoch;miniReturnSources=[];miniReturnSource=null;miniReturnQty={};renderReturnSources();renderReturnLines();
 if(!returnEnabled(kind)){msg('لا توجد صلاحية لاعتماد هذا المرتجع.','error');return;}
 try{
  if(!serverConnected)throw new TypeError('Failed to fetch');
  const r=await api('return/sources',{documentType:kind});
  if(epoch!==returnEpoch||state.kind!==kind)return;
  miniReturnSources=r.sources||[];
  try{localStorage.setItem(returnCacheKey(kind),JSON.stringify({owner:queueOwner,at:Date.now(),sources:miniReturnSources}));}catch{}
 }catch(e){
  if(epoch!==returnEpoch||state.kind!==kind)return;
  if(!offline.isUnavailable(e)){msg('تعذر تحميل الفواتير: '+e.message,'error');return;}
  try{const c=JSON.parse(localStorage.getItem(returnCacheKey(kind))||'null');if(c?.owner===queueOwner&&readCache()&&Date.now()-c.at<30*86400000)miniReturnSources=c.sources||[];}catch{}
  msg(miniReturnSources.length?'تم فتح الفواتير المرجعية المحفوظة على الجهاز.':'لا توجد فواتير مرجعية مخزنة لهذا النوع، افتحه أثناء الاتصال.');
 }
 renderReturnSources();
}
function selectReturnKind(kind){
 el('partyType').value=kind==='saleReturn'?'customer':'supplier';
 el('returnSourceField').classList.remove('hidden');
 el('returnSearch').value='';el('customerSearch').value='';el('customerSearch').readOnly=true;el('partyType').disabled=true;el('addCustomerButton').disabled=true;el('subCustomerToggle').disabled=true;
 el('discount').value='0';el('discount').disabled=true;el('purchaseMetaPanel').classList.add('hidden');el('expenseMetaPanel').classList.add('hidden');
 el('financialFields').classList.add('hidden');el('settlementPanel').dataset.flow=kind==='saleReturn'?'payment':'receipt';el('settlementPanel').classList.remove('hidden');
 el('cashPaid').setAttribute('aria-label',kind==='saleReturn'?'مبلغ الصرف النقدي':'مبلغ القبض النقدي');el('bankPaid').setAttribute('aria-label',kind==='saleReturn'?'مبلغ الصرف البنكي':'مبلغ القبض البنكي');
 el('modeNotice').classList.add('hidden');el('saveButton').textContent='✓ اعتماد المرتجع';el('savePdfButton').classList.remove('hidden');if(!revisionTarget)void loadReturnSources(kind);
}
async function saveMiniReturn(commit,withPdf=false){
 if(state.busy||state.saved||!returnEnabled(state.kind))return;
 const t=miniReturnTotals(),source=miniReturnSource;if(!source||!t.valid){msg('حدد الفاتورة الأصلية والكمية الصحيحة.','error');return;}
 const cash=paidValue('cashPaid'),bank=paidValue('bankPaid');
 if(!Number.isFinite(cash)||!Number.isFinite(bank)||cash<0||bank<0||cash>0&&bank>0||cash+bank>0&&round(cash+bank)!==t.total){msg('المرتجع إما آجل أو تسوية كامل المبلغ نقدًا أو بنكيًا.','error');return;}
 const settlementType=cash>0?'cash_refund':bank>0?'bank_refund':'credit_balance',treasuryAccountCode=cash>0?'CASH-1101':bank>0?el('bankTreasury').value:'';
 if(bank>0&&!treasuryAccountCode){msg('اختر الحساب البنكي.','error');return;}
 const date=el('invoiceDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<source.date){msg('تاريخ المرتجع غير صالح.','error');return;}
 if(commit&&!window.confirm('اعتماد المرتجع بقيمة '+format(t.total)+'؟'))return;
 state.busy=true;paintReturnTotals();void stopBarcodeCamera();
 try{
  const body={documentType:state.kind,sourceId:source.id,date,items:t.items,expectedTotal:t.total,settlementType,treasuryAccountCode,notes:[el('notes').value,el('paymentNotes').value].filter(Boolean).join(' — '),customerName:source.partyName,_localReturnSource:source,...(withPdf?{_localPdf:true}:{})};
  await enqueue(state.draftId,'invoice',body,commit);
  if(!commit){msg('مسودة المرتجع محفوظة محليًا دون قيود.','success');return true;}
  state.saved=true;el('receiptNumber').textContent='محفوظ محليًا';el('receiptDetails').textContent=source.partyName+' — بانتظار الترحيل';el('success').querySelector('h2').textContent='حفظ محلي آمن';el('success').querySelector('.hint').textContent='الرقم الرسمي يصدر بعد تأكيد السيرفر.';show('success');void flushQueue();
 }catch(e){msg('تعذر حفظ المرتجع: '+e.message,'error');}
 finally{state.busy=false;paintReturnTotals();}
}
function restoreReturnDraft(id,b){
 state.lines=[];state.saved=false;state.draftId=id;state.kind=b.documentType;selectKind(b.documentType);
 returnEpoch++;miniReturnSource=b._localReturnSource||null;
 if(!miniReturnSource)throw Error('RETURN_SOURCE_CACHE_REQUIRED');
 miniReturnSources=[miniReturnSource];miniReturnQty=Object.fromEntries(b.items.map(i=>[i.itemId,String(i.quantity)]));
 setInvoiceDate(b.date);el('cashPaid').value=b.settlementType==='cash_refund'?String(b.expectedTotal):'';el('bankPaid').value=b.settlementType==='bank_refund'?String(b.expectedTotal):'';el('bankTreasury').value=b.treasuryAccountCode||'';el('notes').value=b.notes||'';renderReturnSources();renderReturnLines();show('cashier');msg('تم استكمال مسودة المرتجع.');
}
el('returnSearch').addEventListener('input',renderReturnSources);
el('returnSource').addEventListener('change',()=>{
 if(state.busy||revisionTarget)return;
 if(state.lines.some(l=>Number(l.quantity)>0)&&!window.confirm('تغيير الفاتورة الأصلية وإلغاء الكميات المدخلة؟')){el('returnSource').value=miniReturnSource?.id||'';return;}
 miniReturnSource=miniReturnSources.find(s=>s.id===el('returnSource').value)||null;miniReturnQty={};state.draftId=crypto.randomUUID();el('cashPaid').value='';el('bankPaid').value='';renderReturnLines();
});

const kindLabels={sale:['🛒','مبيعات'],saleReturn:['↩','مرتجع مبيعات'],purchaseReturn:['↪','مرتجع مشتريات'],print:['🖨️','أمر طباعة'],
 purchase:['📦','مشتريات'],expense:['🧾','مصروفات']};
const applyPartyType=(kind=el('partyType').value)=>{
 if(!['customer','supplier','employee'].includes(kind))return;
 state.partyType=kind;el('partyType').value=kind;
 state.people=kind==='employee'?state.employees:
  kind==='supplier'?state.suppliers:state.customers;
 customerOptions('');
 const label={customer:'العميل',supplier:'المورد',employee:'الموظف'}[kind];
 el('customerSearch').placeholder='ابحث عن '+label+' بالاسم أو الرمز...';
 el('customerSearch').setAttribute('aria-label','بحث عن '+label);
 el('customer').setAttribute('aria-label','اختيار '+label);
 if(kind!=='customer'||!['sale','print'].includes(state.kind))state.subOpen=false;
 updateSubVisibility();
 el('subCustomerNewPanel').classList.add('hidden');
 renderSubCustomers();
 el('addCustomerButton').disabled=kind==='employee'||
  (state.kind==='print'&&!state.canPrint)||
  (state.kind==='purchase'&&!state.canPurchases)||
  (state.kind==='expense'&&!state.canExpenses);
 el('addCustomerButton').title=kind==='employee'
  ?'إضافة موظف جديد من دليل الموظفين في البرنامج'
  :'إضافة '+label;
 el('newCustomerPanel').classList.add('hidden');
};
const selectKind=kind=>{
 if(revisionTarget&&kind!==revisionTarget.kind){msg('ألغِ التعديل أو احفظه أولًا.','error');return;}
 if(!Object.hasOwn(kindLabels,kind))return;
 const changed=state.kind!==kind;
 if(changed&&((isReturnKind(state.kind)?state.lines.some(l=>Number(l.quantity)>0):state.lines.length)||el('notes').value.trim()||el('paymentNotes').value.trim()||Number(el('cashPaid').value||0)||Number(el('bankPaid').value||0))&&!state.saved){msg('احفظ أو علّق العملية الحالية أولًا قبل التبديل.','error');return;}
 if(changed){returnEpoch++;miniReturnQty={};miniReturnSource=null;state.lines=[];state.draftId=crypto.randomUUID();}
if(changed)void stopBarcodeCamera();
  state.kind=kind;
  el('invoiceTypeButton').dataset.operation=kind;
  const info=kindLabels[kind];
 el('currentInvoiceType').textContent=info[1];
 el('invoiceTypeButton').querySelector('.kind-icon').textContent=info[0];
 el('invoiceTypeMenu').classList.add('hidden');
 el('invoiceTypeButton').setAttribute('aria-expanded','false');
 for(const button of el('invoiceTypeMenu').querySelectorAll('[data-kind]'))
  button.setAttribute('aria-current',button.dataset.kind===kind?'true':'false');
 if(isReturnKind(kind)){selectReturnKind(kind);return;}
 el('returnSourceField').classList.add('hidden');el('customerSearch').readOnly=false;el('partyType').disabled=false;el('subCustomerToggle').disabled=false;el('discount').disabled=false;
 const sale=kind==='sale',print=kind==='print',
  purchase=kind==='purchase',expense=kind==='expense';
 const enabled=sale||(print&&state.canPrint)||
  (purchase&&(state.canPurchases||revisionTarget?.kind==='purchase'))||(expense&&state.canExpenses&&state.expenseAccounts.length>0);
 el('purchaseMetaPanel').classList.toggle('hidden',!purchase&&!expense);
 el('purchaseWarehouseInfo').classList.add('hidden');
 el('financialFields').classList.toggle('hidden',print||!!revisionTarget);el('entryWarehouseRow').classList.toggle('hidden',expense);
 el('expenseMetaPanel').classList.toggle('hidden',!expense);
 el('settlementPanel').classList.remove('hidden');
 el('settlementPanel').dataset.flow=sale?'receipt':print?'none':'payment';
 el('cashPaid').setAttribute('aria-label',sale?'مبلغ القبض النقدي':'مبلغ الصرف النقدي');
 el('bankPaid').setAttribute('aria-label',sale?'مبلغ القبض البنكي':'مبلغ الصرف البنكي');
 el('totalLabel').textContent=print?'تقديري':'إجمالي';
 el('modeNotice').classList.toggle('hidden',sale||purchase&&enabled||expense&&enabled);
 if(print)el('modeNotice').textContent=enabled
  ?'أمر طباعة غير محاسبي؛ لا يُرحّل إلى المبيعات أو المخزون.'
  :'ليست لديك صلاحية إضافة أوامر الطباعة.';
 else if(!enabled)el('modeNotice').textContent=purchase&&state.warehouses.length===0
  ?'المشتريات تتطلب مستودعًا مصرحًا به.':expense&&state.expenseAccounts.length===0
  ?'يجب إعداد حساب مصروف مسموح به في دليل الحسابات أولًا.'
  :'لا توجد صلاحية كافية لاعتماد هذه العملية من الحساب الحالي.';
 el('saveButton').disabled=!enabled;
 el('draftButton').disabled=!enabled;
 el('savePdfButton').disabled=!pdfKind(kind)||!enabled;
 el('savePdfButton').classList.toggle('hidden',!pdfKind(kind));
 el('saveButton').textContent=!enabled?'الاعتماد غير متاح':
  sale?'✓ اعتماد البيع':print?'✓ حفظ أمر الطباعة':
  purchase?'✓ اعتماد فاتورة الشراء':'✓ اعتماد فاتورة المصروف';
 el('draftButton').textContent='▤ مسودة';
 if(changed)applyPartyType(sale||print?'customer':'supplier');
 else applyPartyType(state.partyType);
 renderLines();
};

function resetRevision(){
 revisionEpoch++;revisionTarget=null;revisionPending=null;
 for(const id of ['revisionBanner','revisionFields','revisionPicker','revisionRetry'])el(id).classList.add('hidden');
 el('revisionListButton').disabled=false;el('returnSource').disabled=false;el('returnSearch').disabled=false;
 el('normalInvoiceFields').inert=false;el('revisionFields').inert=false;el('invoiceDate').disabled=false;
 el('revisionCancel').disabled=false;el('revisionNotes').disabled=false;el('savePdfButton').classList.remove('hidden');
}
const revisionDirty=()=>state.lines.some(l=>!isReturnKind(state.kind)||Number(l.quantity)>0)||['notes','paymentNotes','cashPaid','bankPaid'].some(id=>el(id).value.trim())||Number(el('discount').value||0)!==0;
const revNum=id=>Number(el(id).value||0);
const revCurrency=id=>el(id).value.trim().toUpperCase();
function revisionPurchaseTotals(){
 let valid=true,gross=0,net=0,vat=0,total=0;
 const tax=revNum('revisionTax'),extra=revNum('revisionExtra'),discount=revNum('discount');
 const lines=state.lines.map(l=>{const g=round(lineQty(l)*Number(l.unitPrice)),d=Number(l.discount||0);if(!Number.isFinite(g)||!Number.isFinite(d)||d<0||d>g||lineQty(l)<=0||Number(l.unitPrice)<0)valid=false;gross=round(gross+g);net=round(net+round(g-d));return round(g-d);});
 if(![tax,extra,discount].every(Number.isFinite)||tax<0||tax>100||extra<0||discount<0||discount>net)valid=false;
 let allocated=0;
 lines.forEach((n,i)=>{const share=i===lines.length-1?round(discount-allocated):net?round(discount*n/net):0;allocated=round(allocated+share);const lineNet=round(n-share);vat=round(vat+round(lineNet*tax/100));});
 const subtotal=round(net-discount+extra);total=round(subtotal+vat);
 const cash=paidValue('cashPaid'),bank=paidValue('bankPaid'),rate=revNum('revisionRate'),cr=revNum('revisionCashRate'),br=revNum('revisionBankRate');
 const basePaid=round(round(cash*cr)+round(bank*br)),baseTotal=round(total*rate),paid=rate>0?round(basePaid/rate):0,remaining=rate>0?round((baseTotal-basePaid)/rate):0;
 valid=valid&&state.lines.length>0&&total>0&&[cash,bank,rate,cr,br].every(Number.isFinite)&&rate>0&&cr>0&&br>0&&cash>=0&&bank>=0&&basePaid<=baseTotal&&(!bank||!!el('bankTreasury').value);
 for(const [id,value] of Object.entries({subtotal,discountSummary:round(gross-net+discount),vatSummary:vat,grand:total,paidSummary:paid,remainingSummary:remaining}))el(id).textContent=format(value);
 el('paymentState').textContent=basePaid<=0?'آجل':remaining>0?'سداد جزئي':cash>0&&bank>0?'نقدي + بنكي':bank>0?'بنكي':'نقدي';
 el('saveButton').disabled=state.busy||!!revisionPending||!!revisionTarget?.paymentUnproven||!valid;el('savePdfButton').disabled=el('saveButton').disabled;return {subtotal,total,cash,bank,paid,remaining,valid};
}
async function searchRevisions(){
 if(revisionTarget||state.busy)return;
 const kind=el('revisionKind').value,epoch=++revisionEpoch;
 const box=el('revisionResults');box.textContent='جارٍ البحث في المستندات المعتمدة...';
 try{const r=await api('revision/list',{kind,query:el('revisionQuery').value});if(epoch!==revisionEpoch||revisionTarget)return;
 box.replaceChildren();for(const d of r.documents||[]){const b=document.createElement('button');b.type='button';b.className='result';b.textContent=d.number+' — '+d.partyName+' — '+d.date+' — '+d.totalAmount+' '+d.currency;b.addEventListener('click',()=>openRevision(kind,d.id));box.appendChild(b);}
 if(!box.children.length)box.textContent='لا توجد مستندات متاحة مطابقة.';
 }catch(e){if(epoch===revisionEpoch)box.textContent='تعذر جلب المستندات: '+e.message;}
}
async function openRevision(kind,id){
 if(state.busy||revisionTarget)return;
 if(!state.saved&&revisionDirty()){msg('احفظ أو علّق الإدخال الحالي قبل فتح مستند للتعديل.','error');return;}
 state.busy=true;el('normalInvoiceFields').inert=true;el('revisionListButton').disabled=true;
 try{
  const r=await api('revision/open',{kind,documentId:id});
  if(!r.ok||r.id!==id||!Number.isSafeInteger(r.version)||!r.document)throw Error('REVISION_BASELINE_INVALID');
  const d=r.document;
  // Build the original snapshot before changing the shared cashier controls.
  const purchase=kind==='purchase';
  const oldLines=purchase?d.items.map(i=>({...i,name:i.itemName||i.itemId,code:i.itemCode||i.itemId,unit:i.unit||'',discount:Number(i.discount||0),hasDimensions:false,originalDimensions:!!i.hasDimensions?{hasDimensions:true,length:i.length,width:i.width,count:i.count,quantity:i.quantity}:null,quantity:i.quantity,notes:i.notes||''})):[];
  if(!purchase&&!r.source)throw Error('RETURN_SOURCE_NOT_AVAILABLE');
  revisionTarget={...r,kind,commandId:'tg-rev-'+crypto.randomUUID(),owner:queueOwner};
  returnEpoch++;searchEpoch++;state.draftId=crypto.randomUUID();state.lines=[];miniReturnQty={};miniReturnSource=null;state.saved=false;state.lastReceipt=null;
  for(const f of ['notes','paymentNotes','cashPaid','bankPaid'])el(f).value='';
  el('discount').value='0';selectKind(kind);setInvoiceDate(d.date);
  el('financialFields').classList.add('hidden');el('revisionCurrency').value=d.currency||'ILS';el('revisionRate').value=d.exchangeRate||1;
  el('revisionCurrency').readOnly=!purchase;el('revisionRate').readOnly=!purchase;
  el('revisionPurchaseFields').classList.toggle('hidden',!purchase);
  if(purchase){
   applyPartyType(d.counterpartyType||'supplier');const partyId=d.counterpartyId||d.supplierId||d.customerId;
   el('customer').value=partyId||'';syncPartyText();state.lines=oldLines;
   el('revisionWarehouse').replaceChildren(new Option('اختر المخزن',''),...state.warehouses.map(w=>new Option(w.name,w.id)));el('revisionWarehouse').value=d.warehouseId||'';
   el('revisionTax').value=d.taxRate||0;el('revisionExtra').value=d.additionalCharges||0;
   el('supplierInvoiceNumber').value=d.supplierInvoiceNumber||'';el('paymentNotes').value=d.paymentReceiptNote||'';
   const cash=d.cashPaidAmount??(d.paymentMethod==='cash'?d.paidAmount:0),bank=d.bankPaidAmount??(d.paymentMethod==='bank_transfer'?d.paidAmount:0);
   el('cashPaid').value=cash||'';el('bankPaid').value=bank||'';
   el('revisionCashCurrency').value=d.cashPaymentCurrency||d.currency||'ILS';el('revisionBankCurrency').value=d.bankPaymentCurrency||d.currency||'ILS';
   el('revisionCashRate').value=d.cashPaymentExchangeRate||d.exchangeRate||1;el('revisionBankRate').value=d.bankPaymentExchangeRate||d.exchangeRate||1;
   el('bankTreasury').value=d.bankTreasuryAccountCode||(bank?d.treasuryAccountCode:'')||'';
   const reconstructed=round(round(Number(cash||0)*revNum('revisionCashRate'))+round(Number(bank||0)*revNum('revisionBankRate')));
   revisionTarget.paymentUnproven=Math.abs(reconstructed-Number(d.basePaidAmount??round(Number(d.paidAmount||0)*Number(d.exchangeRate||1))))>.005||!!cash&&!!d.cashTreasuryAccountCode&&d.cashTreasuryAccountCode!=='CASH-1101'||!!bank&&!el('bankTreasury').value;
  }else{
   returnEpoch++;miniReturnSource=r.source;miniReturnSources=[r.source];miniReturnQty=Object.fromEntries(d.items.map(i=>[i.itemId,i.quantity]));
   renderReturnSources();renderReturnLines();el('returnSource').disabled=true;el('returnSearch').disabled=true;
   el('cashPaid').value=d.settlementType==='cash_refund'?d.totalAmount:'';
   el('bankPaid').value=d.settlementType==='bank_refund'?d.totalAmount:'';
   el('bankTreasury').value=d.treasuryAccountCode||'';
   revisionTarget.paymentUnproven=d.settlementType==='bank_refund'&&!el('bankTreasury').value;
  }
  el('notes').value=d.notes||'';el('revisionTitle').textContent='تعديل '+kindLabels[kind][1]+' — '+r.number+' — '+r.partyName+(r.source?' | الأصل: '+r.source.number:'');
  el('revisionBanner').classList.remove('hidden');el('revisionFields').classList.remove('hidden');el('revisionPicker').classList.add('hidden');
  el('saveButton').textContent='✓ اعتماد التعديل';el('savePdfButton').classList.remove('hidden');el('draftButton').disabled=true;
  show('cashier');renderLines();msg(revisionTarget.paymentUnproven?'تعذر إثبات بعض تفاصيل السداد السابقة؛ يمكنك حفظ الملاحظات فقط.':'تم فتح المستند المعتمد للتعديل.','success');
 }catch(e){if(revisionTarget){state.busy=false;startNew();}msg('تعذر فتح التعديل: '+e.message,'error');}
 finally{state.busy=false;el('normalInvoiceFields').inert=false;if(revisionTarget){totals();el('saveButton').textContent='✓ اعتماد التعديل';el('draftButton').disabled=true;el('savePdfButton').classList.remove('hidden');el('savePdfButton').disabled=el('saveButton').disabled;if(revisionTarget.paymentUnproven)el('saveButton').disabled=true;}else el('revisionListButton').disabled=false;}
}
function revisionProposal(notesOnly){
 if(notesOnly)return {mode:'notes',notes:el('notes').value,...(state.kind==='purchase'?{paymentNotes:el('paymentNotes').value,supplierInvoiceNumber:el('supplierInvoiceNumber').value}:{})};
 if(revisionTarget.paymentUnproven)throw Error('بيانات السداد الأصلية تحتاج مراجعة؛ حفظ الملاحظات فقط متاح.');
 const date=el('invoiceDate').value;if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('حدد التاريخ الصحيح.');
 if(state.kind==='purchase'){
  const t=revisionPurchaseTotals(),person=customer();if(!t.valid||!person||!el('revisionWarehouse').value)throw Error('راجع الأصناف والمورد والمخزن والمبالغ.');
  const currency=revCurrency('revisionCurrency'),cc=revCurrency('revisionCashCurrency'),bc=revCurrency('revisionBankCurrency');
  if(![currency,cc,bc].every(c=>/^[A-Z]{3}$/.test(c)))throw Error('أدخل رمز عملة صحيحًا.');
  return {date,counterpartyType:state.partyType,counterpartyId:person.id,warehouseId:el('revisionWarehouse').value,currency,exchangeRate:revNum('revisionRate'),taxRate:revNum('revisionTax'),overallDiscount:revNum('discount'),discountType:'amount',additionalCharges:revNum('revisionExtra'),items:state.lines.map(l=>({itemId:l.itemId,quantity:lineQty(l),unitPrice:Number(l.unitPrice),discount:Number(l.discount||0),notes:l.notes||'',...(l.hasDimensions?{hasDimensions:true,length:l.length,width:l.width,count:l.count}:l.originalDimensions&&l.quantity===l.originalDimensions.quantity?l.originalDimensions:{})})),cash:{amount:t.cash,currency:cc,rate:revNum('revisionCashRate'),code:'CASH-1101'},bank:{amount:t.bank,currency:bc,rate:revNum('revisionBankRate'),code:el('bankTreasury').value},notes:el('notes').value,paymentNotes:el('paymentNotes').value,supplierInvoiceNumber:el('supplierInvoiceNumber').value,expectedTotal:t.total};
 }
 const t=miniReturnTotals(),cash=paidValue('cashPaid'),bank=paidValue('bankPaid');if(!t.valid||date<miniReturnSource.date||![cash,bank].every(Number.isFinite)||cash<0||bank<0||cash&&bank||cash+bank>0&&round(cash+bank)!==t.total||bank&&!el('bankTreasury').value)throw Error('راجع كمية المرتجع والتسوية.');
 return {date,items:t.items,settlementType:cash?'cash_refund':bank?'bank_refund':'credit_balance',treasuryAccountCode:cash?'CASH-1101':bank?el('bankTreasury').value:undefined,notes:[el('notes').value,el('paymentNotes').value].filter(Boolean).join(' — '),expectedTotal:t.total};
}
function freezeRevision(on){el('normalInvoiceFields').inert=on;el('revisionFields').inert=on;el('invoiceDate').disabled=on;el('revisionCancel').disabled=on;el('revisionNotes').disabled=on;}
async function saveRevision(notesOnly,retry=false,withPdf=false){
 if(state.busy||!revisionTarget||(!retry&&revisionPending))return;
 try{
  if(!retry){const proposed=revisionProposal(notesOnly);if(!window.confirm((notesOnly?'حفظ الملاحظات فقط':'اعتماد تعديل المستند بنفس الرقم')+' '+revisionTarget.number+(notesOnly?'؟':' — الإجمالي '+format(proposed.expectedTotal)+'؟')))return;
   revisionPending={kind:revisionTarget.kind,documentId:revisionTarget.id,commandId:revisionTarget.commandId,expectedVersion:revisionTarget.version,expectedOwner:revisionTarget.owner,confirmed:true,proposed};
  }
  state.busy=true;freezeRevision(true);el('revisionRetry').classList.add('hidden');
  const r=await api('revision/commit',revisionPending);
  if(!r.ok||r.commandId!==revisionPending.commandId||r.documentId!==revisionTarget.id||r.version!==revisionTarget.version+1||r.number!==revisionTarget.number)throw Error('REVISION_RECEIPT_MISMATCH');
  revisionReceipt={commandId:r.commandId,documentId:r.documentId,kind:revisionTarget.kind,version:r.version};resetRevision();state.saved=true;state.lines=[];el('receiptNumber').textContent=r.number;el('receiptDetails').textContent=r.partyName+' — '+r.totalAmount+' '+r.currency;
  el('success').querySelector('h2').textContent='تم اعتماد التعديل في PostgreSQL';el('success').querySelector('.hint').textContent='تم حفظ المستند بنفس رقمه، ومزامنة التصحيح مركزيًا.';el('invoicePdf').classList.remove('hidden');show('success');msg('تم اعتماد التعديل.','success');if(withPdf)void sendRevisionPdf();
 }catch(e){
  if(revisionPending&&(!e.applicationCode||e.httpStatus>=500)){el('revisionRetry').classList.remove('hidden');msg('لم يصل تأكيد نهائي. أعد تأكيد الطلب نفسه دون تغييره؛ لن يتكرر القيد.','error');}
  else{revisionPending=null;freezeRevision(false);msg('لم يعتمد التعديل: '+e.message+' — إذا تغير إصدار المستند، افتحه من جديد.','error');}
 }finally{state.busy=false;if(revisionTarget&&!revisionPending){freezeRevision(false);totals();el('saveButton').textContent='✓ اعتماد التعديل';el('draftButton').disabled=true;el('savePdfButton').classList.remove('hidden');el('savePdfButton').disabled=el('saveButton').disabled;if(revisionTarget.paymentUnproven)el('saveButton').disabled=true;}}
}
el('revisionListButton').addEventListener('click',()=>{if(state.busy||revisionTarget)return;el('revisionPicker').classList.toggle('hidden');if(!el('revisionPicker').classList.contains('hidden'))void searchRevisions();});
el('revisionSearchButton').addEventListener('click',searchRevisions);
el('revisionKind').addEventListener('change',searchRevisions);
el('revisionQuery').addEventListener('keydown',e=>{if(e.key==='Enter')void searchRevisions();});
el('revisionCancel').addEventListener('click',()=>{if(!state.busy&&!revisionPending&&window.confirm('إلغاء التعديل دون اعتماد؟'))startNew();});
el('revisionNotes').addEventListener('click',()=>saveRevision(true));
el('revisionRetry').addEventListener('click',()=>saveRevision(false,true));
for(const id of ['revisionCurrency','revisionRate','revisionTax','revisionExtra','revisionCashCurrency','revisionCashRate','revisionBankCurrency','revisionBankRate'])el(id).addEventListener('input',()=>{if(revisionTarget)totals();});

el('partyType').addEventListener('change',event=>{
 applyPartyType(event.target.value);persistUi();
});
el('invoiceTypeButton').addEventListener('click',async()=>{
 if(state.busy||state.saved||revisionTarget)return;
 const dirty=isReturnKind(state.kind)?state.lines.some(l=>Number(l.quantity)>0)||!!el('notes').value.trim()||!!el('paymentNotes').value.trim()||Number(el('cashPaid').value||0)||Number(el('bankPaid').value||0):state.lines.length||!!el('notes').value.trim()||!!el('paymentNotes').value.trim()||Number(el('cashPaid').value||0)||Number(el('bankPaid').value||0);
 if(dirty){if(!window.confirm('حفظ العملية الحالية كمسودة قبل التبديل؟'))return;const ok=isReturnKind(state.kind)?await saveMiniReturn(false):await draft(false);if(ok!==true)return;state.lines=[];miniReturnQty={};miniReturnSource=null;for(const id of ['notes','paymentNotes','cashPaid','bankPaid'])el(id).value='';el('discount').value='0';renderLines();}
 const order=['sale','saleReturn','purchase','purchaseReturn'],allowed=k=>k==='sale'||k==='purchase'&&state.canPurchases||isReturnKind(k)&&returnEnabled(k);
 for(let step=1;step<=order.length;step++){const next=order[(order.indexOf(state.kind)+step)%order.length];if(allowed(next)){selectKind(next);break;}}
});
 el('invoiceTypeButton').addEventListener('contextmenu',event=>{event.preventDefault();const menu=el('invoiceTypeMenu');menu.classList.toggle('hidden');});
for(const button of el('invoiceTypeMenu').querySelectorAll('[data-kind]'))
 button.addEventListener('click',()=>selectKind(button.dataset.kind));
document.addEventListener('click',event=>{
 if(!event.target.closest('.kind-wrap')){
  el('invoiceTypeMenu').classList.add('hidden');
  el('invoiceTypeButton').setAttribute('aria-expanded','false');
 }
});
el('sessionClose').addEventListener('click',()=>telegram?.close?.());
el('pairButton').addEventListener('click',async()=>{
 el('pairButton').disabled=true;
 try{
  await api('pair',{code:el('pairCode').value.trim().toUpperCase()});
  msg('تم الربط بنجاح.','success');await bootstrap();
 }catch(error){msg('تعذر الربط: '+String(error.message||error),'error');}
 finally{el('pairButton').disabled=false;}
});
el('customerSearch').addEventListener('focus',()=>{if(isReturnKind(state.kind))return;offline.selectCustomerText(el('customerSearch'));renderPartyMatches('');});
 el('customerSearch').addEventListener('click',()=>offline.selectCustomerText(el('customerSearch')));
el('customerSearch').addEventListener('input',event=>{
 el('customer').value='';renderSubCustomers();
 renderPartyMatches(event.target.value);
});
el('customerSearch').addEventListener('keydown',event=>{
 if(event.key==='Escape'){hidePartyResults();el('customerSearch').blur();}
 if(event.key==='Enter'){
  const first=el('partyResults').querySelector('.party-option');
  if(first){event.preventDefault();first.click();}
 }
});
document.addEventListener('click',event=>{
 if(!event.target.closest('.party-picker'))hidePartyResults();
});
el('subCustomerToggle').addEventListener('click',()=>{
 state.subOpen=!state.subOpen;
 updateSubVisibility();
 if(state.subOpen){renderSubCustomers();el('subCustomer').focus();}
});
el('addCustomerButton').addEventListener('click',()=>{
 el('newCustomerPanel').classList.toggle('hidden');
});
el('createCustomerButton').addEventListener('click',async()=>{
 const name=el('newCustomerName').value.trim();
 if(name.length<2){msg('أدخل اسم العميل أولًا.','error');return;}
 el('createCustomerButton').disabled=true;
 try{
  const partyType=state.partyType;
  const result=await api('customer/create',{customer:{
   name,phone:el('newCustomerPhone').value.trim(),type:partyType
  }});
  state.people.push(result.customer);
   customerOptions('');
  selectParty(result.customer.id);
  el('newCustomerPanel').classList.add('hidden');
  el('newCustomerName').value='';el('newCustomerPhone').value='';
  msg('تم إنشاء العميل '+result.customer.code+' واختياره.','success');
 }catch(error){msg('تعذر إضافة العميل: '+String(error.message||error),'error');}
 finally{el('createCustomerButton').disabled=false;}
});
el('customer').addEventListener('change',()=>{syncPartyText();persistUi();renderSubCustomers();});
el('subCustomer').addEventListener('change',()=>{
 const isNew=el('subCustomer').value==='__new__';
 el('subCustomerNewPanel').classList.toggle('hidden',!isNew);
 if(!isNew)el('subCustomerNewName').value='';
 else el('subCustomerNewName').focus();
});
el('itemSearch').addEventListener('focus',()=>{if(!el('itemSearch').value.trim()&&!isReturnKind(state.kind))void searchItems('');});
el('itemSearch').addEventListener('input',event=>{
 clearTimeout(searchTimer);searchTimer=setTimeout(()=>searchItems(event.target.value),180);
});
el('emptyItemAdd').addEventListener('click',openItemPicker);
el('closeItemPicker').addEventListener('click',()=>{void stopBarcodeCamera();closeItemPicker();});
el('addItemButton').addEventListener('click',()=>{if(barcodeCamera?.active())void stopBarcodeCamera();else startBarcodeCamera();});
 el('stopBarcode').addEventListener('click',()=>void stopBarcodeCamera());
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&barcodeCamera?.active())void stopBarcodeCamera();});
 el('barcodePhoto').addEventListener('change',async event=>{
  const file=event.target.files?.[0];event.target.value='';if(!file||photoBusy||state.busy||state.saved||barcodeCamera?.active())return;
  const session=++photoEpoch,id=state.draftId;photoBusy=true;
  const valid=()=>session===photoEpoch&&state.draftId===id&&!state.busy&&!state.saved;
  try{cameraStatus('جارٍ قراءة الصورة...');const code=await window.TelegramBarcode.decodePhoto('barcodePhotoReader',file);if(valid())await scanItem(code,valid);}
  catch{if(valid())cameraStatus('لم يتم التعرف على الباركود في الصورة؛ صوّره بوضوح وحاول مرة أخرى.','error');}
  finally{photoBusy=false;}
 });
 window.addEventListener('pagehide',()=>void stopBarcodeCamera());
el('items').addEventListener('click',event=>{
 const add=event.target.closest('[data-add-line]');
 if(add){openItemPicker();return;}
 const note=event.target.closest('[data-note]');
 if(note){const index=Number(note.dataset.note),line=state.lines[index];if(line){line.notesOpen=!line.notesOpen;renderLines();if(line.notesOpen)el('items').querySelector('[data-index="'+index+'"][data-prop="notes"]')?.focus();}return;}
 const button=event.target.closest('[data-remove]');
 if(button){const removed=state.lines.splice(Number(button.dataset.remove),1)[0];if(isReturnKind(state.kind)&&removed)delete miniReturnQty[removed.itemId];renderLines();}
});
el('items').addEventListener('input',event=>{
 const input=event.target.closest('[data-prop]');
 if(!input)return;
 const line=state.lines[Number(input.dataset.index)];if(!line)return;
 const prop=input.dataset.prop;
 if(isReturnKind(state.kind)&&prop!=='quantity'&&prop!=='notes')return;
 if(prop==='hasDimensions'){line.hasDimensions=input.checked;renderLines();return;}
 line[prop]=prop==='notes'?input.value:Number(input.value);
 if(isReturnKind(state.kind)&&prop==='quantity')miniReturnQty[line.itemId]=line.quantity;
 if(prop==='notes')input.closest('.line')?.querySelector('[data-note]')?.classList.toggle('has-note',Boolean(line.notes.trim()));
 totals();
 const row=input.closest('.line');
 const total=row?.querySelector('.line-row-total');
 if(total)total.textContent=format(round(lineQty(line)*line.unitPrice));
 const qty=row?.querySelector('.line-quantity');
 if(qty)qty.textContent=String(lineQty(line));
});
for(const name of ['discount','cashPaid','bankPaid'])el(name).addEventListener('input',totals);
for(const name of ['cashTreasury','bankTreasury'])el(name).addEventListener('change',persistUi);
let previousInvoiceCurrency='ILS',previousInvoiceRate=1;
el('invoiceCurrency').addEventListener('focus',()=>{previousInvoiceCurrency=el('invoiceCurrency').value;previousInvoiceRate=fxRate('invoiceRate');});
el('invoiceCurrency').addEventListener('change',()=>{
 const code=el('invoiceCurrency').value;
 if(state.lines.length&&!window.confirm('تغيير عملة الفاتورة؟ ستُحوّل أسعار البنود والخصم وفق سعر الصرف المحدد.')){el('invoiceCurrency').value=previousInvoiceCurrency;return;}
 const old=previousInvoiceRate||1;currencyRate('invoiceCurrency','invoiceRate',code);const rate=fxRate('invoiceRate');
 for(const line of state.lines)line.unitPrice=round(line.unitPrice*old/rate);
 el('discount').value=round(Number(el('discount').value||0)*old/rate);previousInvoiceCurrency=code;previousInvoiceRate=rate;
 renderLines();
});
for(const [select,rate] of [['cashCurrency','cashRate'],['bankCurrency','bankRate']])el(select).addEventListener('change',()=>{currencyRate(select,rate,el(select).value);totals();});
for(const rate of ['invoiceRate','cashRate','bankRate'])el(rate).addEventListener('input',totals);
el('bankTreasury').addEventListener('change',()=>{if(!revisionTarget&&!isReturnKind(state.kind)){entryBankCurrency();totals();}});
el('draftButton').addEventListener('click',()=>draft(false));
el('saveButton').addEventListener('click',()=>draft(true));
 el('savePdfButton').addEventListener('click',()=>draft(true,true));
 el('invoiceDate').addEventListener('input',syncInvoiceDate);el('invoiceDate').addEventListener('change',syncInvoiceDate);
el('newButton').addEventListener('click',startNew);
el('closeButton').addEventListener('click',()=>miniGoHome());
// Voucher mode shares the exact existing signed Telegram session and pairing.
let vData=null,vKind='receipt',vMethod='cash',vPartyType='customer',vPartyId='',vId='',vBusy=false,vPending=null;
const vfields=['vReceipt','vPayment','vClearing','vDate','vPartyType','vParty','vSub','vAmount','vDiscount','vCurrency','vRate','vCash','vBank','vTreasury','vReference','vNote'];
function vParties(){return vPartyType==='customer'?vData?.parties||[]:vPartyType==='supplier'?vData?.suppliers||[]:vData?.employees||[];}
function vSummary(){
 const party=vParties().find(p=>p.id===vPartyId);
 const amount=Number(el('vAmount').value)||0,discount=(vKind==='receipt'||vPartyType==='supplier')?(Number(el('vDiscount').value)||0):0;
 el('vSummary').textContent=(party&&serverConnected&&Number.isFinite(party.balance)?'الرصيد المسجل عند فتح الشاشة: '+formatCurrency(party.balance,'ILS')+' · ':'')+'التسوية: '+formatCurrency(amount+discount,el('vCurrency').value)+' ≈ '+formatCurrency(round((amount+discount)*fxRate('vRate')),'ILS')+(vMethod==='cash'?' · الصندوق الرئيسي':'');
}
function vSetMethod(method){
 vMethod=method;
 el('vCash').setAttribute('aria-pressed',String(method==='cash'));
 el('vBank').setAttribute('aria-pressed',String(method!=='cash'));
 el('vTreasuryRow').classList.toggle('hidden',method==='cash');
 el('vReference').placeholder=method==='cash'?'ملاحظة الدفع النقدي (اختياري)':'رقم الإيصال أو تفاصيل التحويل (اختياري)';
 el('vTreasury').value='';vSummary();
}
function vSetKind(kind){
 el('vStandard').classList.remove('hidden');el('cForm').classList.add('hidden');el('vClearing').setAttribute('aria-pressed','false');
 vKind=kind;vPartyId='';el('vParty').value='';el('vMatches').classList.add('hidden');
 el('vReceipt').setAttribute('aria-pressed',String(kind==='receipt'));
 el('vPayment').setAttribute('aria-pressed',String(kind==='payment'));
 el('vPartyType').value=kind==='receipt'?'customer':'supplier';
 for(const option of el('vPartyType').options)option.disabled=kind==='receipt'&&option.value!=='customer';
 vSetPartyType(el('vPartyType').value);
 el('vNoteLabel').textContent=kind==='receipt'?'ملاحظة القبض':'ملاحظة الصرف';
 el('vNote').placeholder=kind==='receipt'?'دفعة على الحساب':'سداد دفعة للمورد';
 el('vDiscountField').classList.toggle('hidden',kind==='payment'&&vPartyType!=='supplier');el('vDiscount').value='0';vSubOptions();vSummary();
}
async function restoreInvoiceDraft(id,b){
  if(revisionTarget){msg('أغلق التعديل الحالي قبل استعادة مسودة.','error');return;}
  void stopBarcodeCamera();
  try{
  if(state.busy)return;
  if(!state.saved&&(state.lines.length||Object.values(miniReturnQty).some(q=>Number(q)>0)||el('notes').value.trim())&&!window.confirm('استبدال الإدخال الحالي بالمسودة المحفوظة؟'))return;
  if(isReturnKind(b.documentType)){if(!b._localReturnSource)throw Error('RETURN_SOURCE_CACHE_REQUIRED');restoreReturnDraft(id,b);return;}
  const items=(b.items||[]).map(line=>{const item=localCatalog.find(x=>x.id===line.itemId)||(b._localItems||[]).find(x=>x.id===line.itemId);if(!item)throw Error('الصنف غير متاح في الذاكرة المحلية: '+line.itemId);return {...item,...line,name:item.name,code:item.code,unit:item.unit,unitCalculationType:item.unitCalculationType};});
  state.lines=[];miniReturnQty={};miniReturnSource=null;for(const field of ['notes','paymentNotes','cashPaid','bankPaid'])el(field).value='';state.saved=false;state.lastReceipt=null;el('invoicePdf').classList.add('hidden');selectKind(b.documentType||'sale');applyPartyType(b.counterpartyKind||'customer');state.draftId=id;
  restoreEntryFinance(b);
  el('customer').value=b.customerId;syncPartyText();state.subOpen=!!(b.subCustomerId||b.subCustomerName);updateSubVisibility();renderSubCustomers(b.subCustomerId||(b.subCustomerName?'__new__':''),b.subCustomerName||'');
  setInvoiceDate(b.date);el('discount').value=b.overallDiscount||0;el('notes').value=b.notes||'';el('paymentNotes').value=b.paymentNotes||'';
  el('cashPaid').value=b.cashPaidAmount||'';el('bankPaid').value=b.bankPaidAmount||'';el('bankTreasury').value=b.bankTreasuryCode||'';
  el('supplierInvoiceNumber').value=b.supplierInvoiceNumber||'';el('expenseAccount').value=b.expenseAccountCode||'';restoreExpenseType(b.expenseCategory||'other');
  state.lines=items;
  renderLines();show('cashier');msg('تم استكمال المسودة المحلية.');
 }catch(error){msg('المسودة ما زالت محفوظة؛ تعذر استكمال العرض: '+error.message,'error');}
}
function vSetPartyType(type){
 vPartyType=type;vPartyId='';el('vParty').value='';el('vMatches').classList.add('hidden');
 el('vPartyLabel').textContent=type==='employee'?'الموظف':type==='supplier'?'المورد':'العميل';
 el('vParty').placeholder='اسم '+el('vPartyLabel').textContent+' أو الكود';
 vSubOptions();vSummary();
 el('vDiscountField').classList.toggle('hidden',vKind==='payment'&&vPartyType!=='supplier');if(vKind==='payment'&&vPartyType!=='supplier')el('vDiscount').value='0';vSummary();
}
function vSubOptions(){
 const children=vPartyType==='customer'?(vData?.subCustomers||[]).filter(p=>p.parentPartyId===vPartyId):[];
 el('vSub').replaceChildren(new Option('بدون فرعي',''),...children.map(p=>new Option(p.name,p.id)));
 el('vSubRow').classList.toggle('hidden',!children.length);
}
function vSearch(){
 if(vPending)return;
 const q=el('vParty').value.trim().toLowerCase();
 const list=vParties();
 const matches=list.filter(p=>p.code!=='CUST-0001'&&(!q||String(p.name).toLowerCase().includes(q)||String(p.code).toLowerCase().includes(q))).slice(0,15);
 const root=el('vMatches');root.replaceChildren();
 for(const p of matches){const b=document.createElement('button');b.type='button';b.textContent=p.name+' — '+p.code;b.onclick=()=>{vPartyId=p.id;el('vParty').value=p.name;root.classList.add('hidden');vSubOptions();vSummary();};root.append(b);}
 root.classList.toggle('hidden',!matches.length);
}
function openVoucher(result){
 el('voucherPdf').classList.add('hidden');
 populateCurrencyFields(result);currencyRate('vCurrency','vRate','ILS');vData=result;vId=crypto.randomUUID();vPending=null;vBusy=false;
 if(!result.canReceipts&&!result.canPayments&&!result.canClearings){show('notTelegram');msg('لا توجد صلاحية لإدخال السندات.','error');return;}
 show('voucherPanel');msg('السندات المالية');
 for(const id of vfields)el(id).disabled=false;
 el('vReceipt').disabled=!result.canReceipts;el('vPayment').disabled=!result.canPayments;el('vClearing').disabled=!result.canClearings;
 el('vDate').value=todayLocal();el('vAmount').value='';el('vNote').value='';el('vReference').value='';
 el('vTreasury').replaceChildren(new Option('اختر الصندوق',''),...(result.treasuries||[]).filter(t=>t.type!=='cash_box'&&t.accountCode!=='CASH-1101').map(t=>new Option(t.name,t.accountCode)));
 vSetKind(result.canReceipts?'receipt':'payment');vSetMethod('cash');
 if(!result.canReceipts&&!result.canPayments&&result.canClearings)openClearing();
 el('vNew').classList.add('hidden');el('vSave').classList.remove('hidden');el('vSave').disabled=false;
}
async function vSave(){
 if(vBusy)return;
 if(!vPending){
  const amount=Number(el('vAmount').value),discount=(vKind==='receipt'||vPartyType==='supplier')?Number(el('vDiscount').value||0):0;
  if(!vPartyId||!el('vDate').value||!Number.isFinite(amount)||amount<=0||!Number.isFinite(discount)||discount<0||(vMethod!=='cash'&&!el('vTreasury').value)){msg('أكمل بيانات السند واختر الجهة والصندوق.','error');return;}
  const currency=el('vCurrency').value,exchangeRate=fxRate('vRate');
  if(!Number.isFinite(exchangeRate)||exchangeRate<=0||exchangeRate>1e6||currency==='ILS'&&exchangeRate!==1||vMethod!=='cash'&&(vData.treasuries.find(t=>t.accountCode===el('vTreasury').value)?.currency||'ILS')!==currency){msg('راجع العملة وسعر الصرف وعملة الحساب.','error');return;}
  vPending={financialContract:2,currency,exchangeRate,type:vKind,date:el('vDate').value,partyId:vPartyId,partyType:vPartyType,...(vPartyType==='customer'&&el('vSub').value?{subCustomerId:el('vSub').value}:{}),amount,discount,method:vMethod,treasuryCode:el('vTreasury').value,description:el('vNote').value,paymentNotes:el('vReference').value};
 }
 vBusy=true;for(const id of vfields)el(id).disabled=true;el('vSave').disabled=true;
 msg('جارٍ الحفظ المحلي...');
 try{
  const id=vId;
  await enqueue(id,'voucher',vPending,true);
  msg('السند محفوظ محليًا — بانتظار الترحيل.');
  el('vSave').classList.add('hidden');el('vNew').classList.remove('hidden');
  void flushQueue();
 }catch(error){
  // An interrupted acknowledgement must retry exactly the same UUID and values.
  msg('لم يتم تأكيد الحفظ المحلي. أعد محاولة نفس السند ولا تغلق الشاشة: '+String(error.message||error),'error');
  el('vSave').textContent='إعادة محاولة التأكيد';
 }finally{vBusy=false;el('vSave').disabled=false;}
}
el('vReceipt').onclick=()=>vSetKind('receipt');el('vPayment').onclick=()=>vSetKind('payment');
el('vCash').onclick=()=>vSetMethod('cash');el('vBank').onclick=()=>vSetMethod('bank_transfer');
el('vPartyType').onchange=()=>vSetPartyType(el('vPartyType').value);
el('vParty').onfocus=vSearch;el('vParty').oninput=()=>{vPartyId='';vSubOptions();vSearch();vSummary();};
for(const id of ['vAmount','vDiscount','vRate'])el(id).oninput=vSummary;
el('vCurrency').onchange=()=>{currencyRate('vCurrency','vRate',el('vCurrency').value);vSummary();};
el('vTreasury').onchange=()=>{const t=vData?.treasuries?.find(t=>t.accountCode===el('vTreasury').value);if(t)currencyRate('vCurrency','vRate',t.currency||'ILS');vSummary();};
el('vSave').onclick=vSave;el('vNew').onclick=()=>{if(vBusy)return;el('vSave').textContent='اعتماد السند';openVoucher(vData);};
el('vClose').onclick=()=>miniGoHome();
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.vparty'))el('vMatches').classList.add('hidden');});
let cId='',cPending=null,cBusy=false;
const cFields=['cSourceType','cSourceQuery','cSource','cSourceSub','cTargetType','cTargetQuery','cTarget','cTargetSub','cSide','cSwap','cAmount','cSourceDiscount','cTargetDiscount','cDate','cReason','cNotes'];
function cList(kind){return kind==='customer'?vData?.parties||[]:kind==='supplier'?vData?.suppliers||[]:vData?.employees||[];}
function cOptions(side,selected='',sub=''){
 const type=el('c'+side+'Type').value,query=el('c'+side+'Query').value.trim().toLowerCase(),list=cList(type);
 const matches=list.filter(p=>p.code!=='CUST-0001'&&p.id!=='pt-cash-supplier'&&(!query||String(p.name).toLowerCase().includes(query)||String(p.code).toLowerCase().includes(query)||p.id===selected));
 el('c'+side).replaceChildren(new Option('اختر الحساب',''),...matches.map(p=>new Option(p.name+' — '+p.code,p.id)));
 if(matches.some(p=>p.id===selected))el('c'+side).value=selected;
 cSubs(side,sub);
}
function cSubs(side,selected=''){
 const type=el('c'+side+'Type').value,id=el('c'+side).value;
 const children=type==='customer'?(vData?.subCustomers||[]).filter(p=>p.parentPartyId===id):[];
 el('c'+side+'Sub').replaceChildren(new Option('بدون فرعي',''),...children.map(p=>new Option(p.name,p.id)));
 if(children.some(p=>p.id===selected))el('c'+side+'Sub').value=selected;
 el('c'+side+'SubRow').classList.toggle('hidden',!children.length);cSummary();
}
function cEndpoint(side){const type=el('c'+side+'Type').value,id=el('c'+side).value,subCustomerId=el('c'+side+'Sub').value;return {type,id,...(subCustomerId?{subCustomerId}:{})};}
function cSummary(){
 const a=cEndpoint('Source'),b=cEndpoint('Target'),credit=el('cSide').value==='credit',amount=Number(el('cAmount').value)||0;
 const describe=p=>{const row=cList(p.type).find(r=>r.id===p.id);return row?.name||'—';};
 for(const side of ['Source','Target']){const input=el('c'+side+'Discount');const employee=el('c'+side+'Type').value==='employee';if(employee)input.value='';input.disabled=employee||cBusy;}
 const sd=Number(el('cSourceDiscount').value)||0,td=Number(el('cTargetDiscount').value)||0;
 el('cSummary').textContent='مدين: '+describe(credit?a:b)+' '+formatCurrency(amount+(credit?sd:td),'ILS')+' | دائن: '+describe(credit?b:a)+' '+formatCurrency(amount+(credit?td:sd),'ILS')+' · دون حركة نقدية';
}
function openClearing(){
 el('clearingPdf').classList.add('hidden');
 if(!vData?.canClearings||vBusy||cBusy)return;
 cId=crypto.randomUUID();cPending=null;el('vStandard').classList.add('hidden');el('cForm').classList.remove('hidden');
 for(const id of ['vReceipt','vPayment'])el(id).setAttribute('aria-pressed','false');
 el('vClearing').setAttribute('aria-pressed','true');
 for(const id of cFields)el(id).disabled=false;
 el('cSourceType').value='customer';el('cTargetType').value='supplier';
 el('cSourceQuery').value='';el('cTargetQuery').value='';el('cSide').value='debit';
 el('cAmount').value='';el('cSourceDiscount').value='';el('cTargetDiscount').value='';el('cDate').value=todayLocal();el('cReason').value='';el('cNotes').value='';
 cOptions('Source');cOptions('Target');cSummary();
 el('cSave').textContent='اعتماد المقاصة';el('cSave').classList.remove('hidden');el('cNew').classList.add('hidden');msg('سند مقاصة وتحويل حسابات');
}
for(const side of ['Source','Target']){
 el('c'+side+'Type').onchange=()=>{el('c'+side+'Query').value='';cOptions(side);};
 el('c'+side+'Query').oninput=()=>cOptions(side,el('c'+side).value,el('c'+side+'Sub').value);
 el('c'+side).onchange=()=>cSubs(side);
}
el('cSide').onchange=cSummary;for(const id of ['cAmount','cSourceDiscount','cTargetDiscount'])el(id).oninput=cSummary;
el('cSwap').onclick=()=>{
 const a=cEndpoint('Source'),b=cEndpoint('Target');
 const sd=el('cSourceDiscount').value,td=el('cTargetDiscount').value;
 for(const [side,p] of [['Source',b],['Target',a]]){el('c'+side+'Type').value=p.type;el('c'+side+'Query').value='';cOptions(side,p.id,p.subCustomerId);}
 el('cSourceDiscount').value=td;el('cTargetDiscount').value=sd;cSummary();
};
async function cSave(){
 if(cBusy)return;
 if(!cPending){
  const source=cEndpoint('Source'),target=cEndpoint('Target'),amount=Number(el('cAmount').value),reason=el('cReason').value.trim();
  const sourceDiscount=Number(el('cSourceDiscount').value||0),targetDiscount=Number(el('cTargetDiscount').value||0);
  if(![sourceDiscount,targetDiscount].every(n=>Number.isFinite(n)&&n>=0&&Math.abs(n*100-Math.round(n*100))<.00001)){msg('أدخل خصمًا صحيحًا لكل طرف.','error');return;}
  if(!source.id||!target.id||!Number.isFinite(amount)||amount<=0||!reason||!el('cDate').value){msg('اختر الطرفين وأدخل المبلغ والتاريخ والبيان.','error');return;}
  if(source.id===target.id&&String(source.subCustomerId||'')===String(target.subCustomerId||'')){msg('لا يمكن المقاصة مع نفس الحساب.','error');return;}
  if(!confirm('تأكيد اتجاه التحويل والمبلغ؟ سيُحفظ قيد متوازن دون حركة نقدية.'))return;
  cPending={source,target,amount,...(sourceDiscount||targetDiscount?{discountContract:1,sourceDiscount,targetDiscount}:{}),date:el('cDate').value,balanceSide:el('cSide').value,reason,notes:el('cNotes').value};
 }
 cBusy=true;for(const id of cFields)el(id).disabled=true;el('cSave').disabled=true;
 for(const id of ['vReceipt','vPayment','vClearing'])el(id).disabled=true;
 try{
  await enqueue(cId,'clearing',cPending,true);
  msg('المقاصة محفوظة محليًا — بانتظار الترحيل.');el('cSave').classList.add('hidden');el('cNew').classList.remove('hidden');void flushQueue();
  el('vReceipt').disabled=!vData.canReceipts;el('vPayment').disabled=!vData.canPayments;el('vClearing').disabled=!vData.canClearings;
 }catch(error){msg('تعذر تأكيد الحفظ المحلي؛ أعد المحاولة ولا تغلق الشاشة: '+error.message,'error');}
 finally{cBusy=false;el('cSave').disabled=false;}
}
el('vClearing').onclick=()=>{if(!vBusy&&(!vPending||!el('vNew').classList.contains('hidden')))openClearing();};
el('cSave').onclick=cSave;el('cNew').onclick=openClearing;el('cClose').onclick=()=>{if(!cBusy)miniGoHome();};
async function sendRevisionPdf(){
 if(!revisionReceipt||el('invoicePdf').disabled)return;el('invoicePdf').disabled=true;
 try{const r=await api('revision/pdf',revisionReceipt,150000);if(!r.ok)throw Error('PDF_NOT_CONFIRMED');msg('تم إرسال PDF المستند المعدل إلى تلجرام.','success');}catch(e){msg('التعديل معتمد، لكن إرسال PDF لم يتأكد: '+e.message,'error');}finally{el('invoicePdf').disabled=false;}
}
el('invoicePdf').onclick=()=>revisionReceipt?sendRevisionPdf():sendConfirmedPdf(state.draftId,el('invoicePdf'));
el('voucherPdf').onclick=()=>sendConfirmedPdf(vId,el('voucherPdf'));
el('clearingPdf').onclick=()=>sendConfirmedPdf(cId,el('clearingPdf'));
// Telegram management stays in the SAME Mini App window. Financial values
// come only from a newly authenticated PostgreSQL read. No cached totals.
let miniDashboardVersion=0;
let miniCurrentMode='';
let miniHubView='overview';
let miniDashboardLastRead=0;

function miniHubRow(label,value='',note=''){
 const row=document.createElement('div');row.className='mini-hub-row';
 const name=document.createElement('strong');name.textContent=label;
 const right=document.createElement('span');right.textContent=String(value);
 row.append(name,right);
 if(note){const extra=document.createElement('small');extra.textContent=note;row.append(extra);}
 return row;
}
function miniHubStat(label,value){
 const row=document.createElement('div');row.className='mini-hub-stat';
 const number=document.createElement('strong');number.textContent=String(value);
 const caption=document.createElement('span');caption.textContent=label;
 row.append(number,caption);return row;
}
const moneyDisplay=value=>Number(value||0).toLocaleString('en-US',{
 minimumFractionDigits:2,maximumFractionDigits:2
});
function miniRenderCenter(data){
 const count=data?.sales?.invoiceCount;
 const stocks=data?.stock?.lowStockCount;
 const numbers=el('miniDashboardNumbers');
 numbers.replaceChildren(
  miniHubStat('حالة القراءة','PostgreSQL ✓'),
  miniHubStat('فواتير بيع معتمدة',count??'غير مخوّل'),
  miniHubStat('أصناف منخفضة المخزون',stocks??'غير مخوّل'),
  miniHubStat('مسودات تلجرام',data?.notices?.drafts??0)
 );
 const warnings=el('miniDashboardTopAlerts');
 warnings.replaceChildren();
 for(const alert of data?.alerts||[]){
  const item=document.createElement('div');item.className='mini-hub-warning';
  item.textContent=alert.label+' ('+alert.count+')';warnings.append(item);
 }
 if(!(data?.alerts||[]).length)warnings.append(miniHubRow('لا توجد تنبيهات ضمن الفحوصات المتاحة','✓'));
 const sales=el('miniDashboardSales');sales.replaceChildren();
 if(!data.permissions?.sales)sales.append(miniHubRow('لا توجد صلاحية لعرض المبيعات'));
 else if(!data.sales?.currencies?.length)sales.append(miniHubRow('لا توجد فواتير معتمدة في هذه الفترة'));
 else for(const group of data.sales.currencies){
  sales.append(miniHubRow(group.currency+' — '+group.invoices+' فاتورة',moneyDisplay(group.total)+' '+group.currency,
   group.cash===null?'تفاصيل النقد والبنك غير مكتملة لهذه المجموعة':
   'نقدي '+moneyDisplay(group.cash)+' | بنكي '+moneyDisplay(group.bank)+' | متبقٍ '+moneyDisplay(group.remaining)));
 }
 const inventory=el('miniDashboardStock');inventory.replaceChildren();
 if(!data.permissions?.inventory)inventory.append(miniHubRow('لا توجد صلاحية لعرض المخزون'));
 else if(!data.stock?.items?.length)inventory.append(miniHubRow('لا توجد أصناف وصلت حد التنبيه'));
 else{
  for(const item of data.stock.items){
   inventory.append(miniHubRow(item.name,Number(item.available).toLocaleString('en-US'),
    'حد التنبيه: '+item.minimum+(item.code?' | '+item.code:'')));
  }
  if(data.stock.lowStockCount>data.stock.items.length)
   inventory.append(miniHubRow('أصناف أخرى',data.stock.lowStockCount-data.stock.items.length));
 }
 const alerts=el('miniDashboardAlertRows');alerts.replaceChildren();
 alerts.append(miniHubRow('PostgreSQL','تمت قراءة البيانات الآن'),
  miniHubRow('مسودات تلجرام غير معتمدة',data.notices.drafts),
  miniHubRow('إشعارات تلجرام بانتظار التسليم',data.notices.deliveryPending),
  miniHubRow('طلبات تقارير لم تكتمل خلال 7 أيام',data.notices.failedReports),
  miniHubRow('أصناف منخفضة المخزون',data.stock?.lowStockCount??'غير مخوّل'));
 el('miniDashboardVerifiedAt').textContent='آخر قراءة مباشرة: '+
  new Date(data.asOf).toLocaleString('ar-EG',{dateStyle:'short',timeStyle:'short'})+
  ' — حسب صلاحية المستخدم، ولا تشمل الحركات المحفوظة محليًا فقط.';
}
async function miniRefreshCenter(){
 if(el('launcherPanel').classList.contains('hidden'))return;
 const req=++miniDashboardVersion;
 el('miniDashboardState').textContent='جارٍ التحقق من الخادم وقراءة البيانات المعتمدة…';
 try{
  const data=await api('control-center',{period:el('miniDashboardPeriod').value},12000);
  if(req!==miniDashboardVersion)return;
  if(!data?.ok||data.source!=='PostgreSQL')throw Error('TELEGRAM_DASHBOARD_RESPONSE_UNVERIFIED');
  miniDashboardLastRead=Date.now();
  miniRenderCenter(data);
  el('miniDashboardState').textContent='بيانات مباشرة ومؤكدة القراءة من PostgreSQL • '+data.range.label;
 }catch(error){
  if(req!==miniDashboardVersion)return;
  // Critical: don't leave stale financial totals on screen after a lost link.
  for(const id of ['miniDashboardNumbers','miniDashboardTopAlerts','miniDashboardSales',
    'miniDashboardStock','miniDashboardAlertRows'])el(id).replaceChildren();
  el('miniDashboardVerifiedAt').textContent='';
  el('miniDashboardState').textContent='تعذّر جلب بيانات حديثة. لا تظهر أرقام قديمة على أنها معتمدة. ('+
   String(error.message||error).slice(0,75)+')';
 }
}
function miniOpenHub(section='overview'){
 miniHubView=['overview','reports','alerts'].includes(section)?section:'overview';
 show('launcherPanel');
 el('miniDashboardOverview').classList.toggle('hidden',miniHubView!=='overview');
 el('miniDashboardReports').classList.toggle('hidden',miniHubView!=='reports');
 el('miniDashboardAlerts').classList.toggle('hidden',miniHubView!=='alerts');
 msg('مركز إدارة لبنان داخل تلجرام — لا حاجة لفتح نافذة جديدة.','success');
 if(Date.now()-miniDashboardLastRead>30000)void miniRefreshCenter();
}
function miniGoHome(){
 if(state.busy||vBusy||cBusy||miniFinance?.busy()){
  msg('توجد عملية قيد التنفيذ. أكمل حفظها أو إلغاءها قبل الرجوع.','error');return;
 }
 // Hiding the form does not clear its invoice items or voucher fields.
 miniOpenHub('overview');
}
el('miniHomeButton').onclick=miniGoHome;
telegram?.BackButton?.onClick?.(miniGoHome);
el('miniDashboardRefresh').onclick=()=>void miniRefreshCenter();
el('miniDashboardPeriod').onchange=()=>void miniRefreshCenter();
el('miniSendReportOptions').onclick=async()=>{
 const button=el('miniSendReportOptions');button.disabled=true;
 try{
  const result=await api('menu/navigate',{action:'reports'});
  if(!result?.ok)throw Error('REPORT_MENU_NOT_DELIVERED');
  msg('أُرسلت خيارات الكشوف التفصيلية إلى محادثتك. ستبقى شاشة تلجرام هذه مفتوحة.','success');
 }catch(error){msg('تعذر إرسال القائمة: '+String(error.message||error),'error');}
 finally{button.disabled=false;}
};
// Refresh only while the management panel is visible; all reads are on demand
// or when resumed, never a perpetual background scheduler.
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden && !el('launcherPanel').classList.contains('hidden') &&
   Date.now()-miniDashboardLastRead>30000)void miniRefreshCenter();
});
async function prepareFinanceSession(){
 const cached=await prepareSession();
 if(cached.financeCapabilities&&cached.standaloneTreasuryAccounts)return cached;
 if(cached.financeCapabilities&&!serverConnected)return cached;
 // Existing installations may still have a pre-finance bootstrap in storage.
 // Obtain only this user's current capability directory; never bypass pairing.
 const data=await api('bootstrap',{},10000);
 if(!data?.ok||String(data.telegramUserId)+':'+data.appUserId!==queueOwner){const error=Error('MINI_QUEUE_OWNER_CHANGED');blockLocalAuthorization(error);throw error;}
 serverConnected=true;saveCache(data,localCatalog,true);return data;
}
const miniFinance=window.TelegramFinance?.create({el,api,enqueue,flushQueue,prepareSession:prepareFinanceSession,show,msg,localSessionUsable,blockLocalAuthorization,isUnavailable:offline.isUnavailable});
let launchBusy=false;
for(const button of el('launcherPanel').querySelectorAll('[data-launch]'))button.onclick=async()=>{
 if(launchBusy)return;
 launchBusy=true;
 for(const b of el('launcherPanel').querySelectorAll('button'))b.disabled=true;
 try{
  const action=button.dataset.launch;
  if(['main','reports','alerts'].includes(action)){
   miniOpenHub(action==='main'?'overview':action);
  }else if(['cheques','employees','treasury'].includes(action)){
   if(authorizationBlocked){msg('أعد فتح التطبيق من تلجرام للتحقق من الحساب؛ العمليات المحلية محفوظة.','error');return;}
   await miniFinance?.open(action);
  }else if(action==='invoice'||action==='voucher'){
   if(action==='voucher'&&miniCurrentMode==='invoice'&&state.lines.length&&!state.saved){
    msg('هناك فاتورة غير محفوظة. احفظها كمسودة قبل الانتقال إلى السندات.','error');
    return;
   }
   if(action==='invoice'&&miniCurrentMode==='voucher'&&(
     !el('vStandard').classList.contains('hidden')&&!el('vSave').classList.contains('hidden')&&(vPending||Number(el('vAmount').value)>0)||
     !el('cForm').classList.contains('hidden')&&!el('cSave').classList.contains('hidden')&&(cPending||Number(el('cAmount').value)>0))){
    msg('هناك سند غير مكتمل. أكمله أو ألغِه قبل الانتقال إلى الفواتير.','error');
    return;
   }
   if(authorizationBlocked){msg('أعد فتح التطبيق من تلجرام للتحقق من الحساب؛ العمليات المحلية محفوظة.','error');return;}
   voucherMode=action==='voucher';
   document.body.classList.toggle('voucher-mode',voucherMode);
   telegram?.expand?.();
   if(miniCurrentMode===action&&localSessionUsable()){
    if(action==='invoice'&&state.saved)el('newButton').click();
    else show(action==='invoice'?'cashier':'voucherPanel');
    msg('تم الرجوع إلى الشاشة نفسها دون فقدان الإدخال.','success');
   }else{
    msg('جارٍ فتح الشاشة داخل تلجرام...');
    await bootstrap();
    if(!el(action==='invoice'?'cashier':'voucherPanel').classList.contains('hidden'))
     miniCurrentMode=action;
   }
  }
 }catch(error){msg('تعذر فتح القائمة: '+String(error.message||error),'error');}
 finally{launchBusy=false;for(const b of el('launcherPanel').querySelectorAll('button'))b.disabled=false;}
};
if(!initData){
 show('notTelegram');msg('يجب فتح الكاشير من داخل بوت تلجرام.','error');
}else{
 telegram?.ready?.();
 telegram?.expand?.();
 if(launchMode==='menu'){miniOpenHub('overview');void prepareSession().then(()=>{void flushQueue();}).catch(()=>{/* Entry form explains first-time setup. */});}
 else{
  msg(launchMode==='voucher'?'جارٍ فتح شاشة إدخال السند مباشرة…':'جارٍ فتح شاشة الكاشير مباشرة…');
  void bootstrap().then(()=>{
  if(!el('cashier').classList.contains('hidden'))miniCurrentMode='invoice';
  if(!el('voucherPanel').classList.contains('hidden'))miniCurrentMode='voucher';
  });
 }
}
})();