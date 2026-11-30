import crypto from 'node:crypto';
import {resolveAccess} from './access-policy.mjs';
import {generateOfficialReportPdf} from './official-report-renderer.mjs';
import {rankApproximateParties} from './telegram-party-matcher.mjs';

const CATEGORIES={
 customer_statement:{name:'كشف حساب عميل',entity:'parties',render:'customer_statement',partyType:'customer'},
 supplier_statement:{name:'كشف حساب مورد',entity:'parties',render:'supplier_statement',partyType:'supplier'},
 customer_items:{name:'كشف أصناف عميل',entity:'parties',render:'customer_items',partyType:'customer'},
 employee_statement:{name:'كشف حساب موظف',entity:'employees',render:'employee_statement'},
 sales_report:{name:'كشف فواتير المبيعات',render:'sales_report'},
 purchases_report:{name:'كشف المشتريات',render:'purchases_report'},
 treasury_report:{name:'حركات الصندوق',render:'treasuries_movement'},
 inventory_report:{name:'كشف المخزون',render:'inventory_report'},
 expenses_report:{name:'كشف المصروفات',render:'expenses_report'}
};
const PERIODS={
 today:'اليوم',this_month:'هذا الشهر',last_month:'الشهر السابق',
 last_30_days:'آخر 30 يومًا',this_year:'هذه السنة',all:'كامل الفترة',custom:'فترة محددة'
};
const isPartyKind=(category)=>!!CATEGORIES[category]?.entity;
const statementKind=category=>['customer_statement','supplier_statement','employee_statement'].includes(category);
const photoKind=category=>['customer_statement','supplier_statement'].includes(category);
const selectionKey=(category,partyId,period,from,to,subPartyId='all')=>crypto.createHash('sha256').update(JSON.stringify([category,partyId||'',period,from,to,...(subPartyId&&subPartyId!=='all'?[subPartyId]:[])])).digest('hex').slice(0,12);
const dateCode=date=>date?date.replaceAll('-',''):'0';
const dateFromCode=code=>code==='0'?'':code.slice(0,4)+'-'+code.slice(4,6)+'-'+code.slice(6);
export function telegramStatementOptions(category,partyId,period,opts=reportPeriod(period)){
 if(!statementKind(category))return [];
 const from=dateCode(opts.fromDate),to=dateCode(opts.toDate);
 const key=selectionKey(category,partyId,period,from,to,opts.subPartyId);
 const button=(details,images)=>({text:images?'تفصيلي بصور':details?'تفصيلي':'مجمل',callback_data:'reportopt_'+period+'_'+Number(details)+Number(images)+'_'+from+'_'+to+'_'+key});
 return photoKind(category)?[[button(true,false),button(false,false)],[button(true,true)]]:[[button(true,false),button(false,false)]];
}
export function parseCustomReportPeriod(value){
 const input=String(value||'').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0));
 const dates=input.match(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}/g)||[];
 if(dates.length!==2)return null;
 const normalized=dates.map(v=>v.includes('/')?v.split('/').reverse().map((p,i)=>i===0?p:p.padStart(2,'0')).join('-'):v);
 for(const d of normalized){const t=Date.parse(d+'T00:00:00Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==d)return null;}
 if(normalized[0]>normalized[1])return null;
 return {fromDate:normalized[0],toDate:normalized[1],label:normalized.join(' إلى ')};
}
const safeText=v=>String(v??'').trim().slice(0,90);
export function safeReportErrorCode(error){
 const message=String(error?.message||error||'ERROR');
 if(/^[A-Z0-9_]{3,90}$/.test(message))return message;
 if(error instanceof TypeError)return 'REPORT_TEMPLATE_DATA_ERROR';
 if(error instanceof RangeError)return 'REPORT_TEMPLATE_RANGE_ERROR';
 return 'REPORT_GENERATION_FAILED';
}
const safeError=safeReportErrorCode;
const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),
 String(d.getDate()).padStart(2,'0')].join('-');
export function reportPeriod(key,now=new Date()){
 const date=new Date(now.getFullYear(),now.getMonth(),now.getDate());
 const start=new Date(date);
 if(key==='all')return {fromDate:'',toDate:'',label:PERIODS[key]};
 if(key==='today')return {fromDate:iso(date),toDate:iso(date),label:PERIODS[key]};
 if(key==='this_month')start.setDate(1);
 else if(key==='last_month'){start.setMonth(start.getMonth()-1,1);date.setDate(0);}
 else if(key==='last_30_days')start.setDate(start.getDate()-29);
 else if(key==='this_year')start.setMonth(0,1);
 else throw Error('REPORT_PERIOD_UNKNOWN');
 return {fromDate:iso(start),toDate:iso(date),label:PERIODS[key]};
}
export class TelegramServerReportWorker {
 constructor(pool,workspace,gateway,adminUserId='',driveStorage=null,generatePdf=generateOfficialReportPdf){
  this.pool=pool;this.workspace=workspace;this.gateway=gateway;
  this.adminUserId=adminUserId;this.driveStorage=driveStorage;this.generatePdf=generatePdf;this.busy=false;this.nextTry=0;
 }
 async pollOnce(){
  if(this.busy||Date.now()<this.nextTry)return 0;
  this.busy=true;
  try{
   const id=crypto.randomUUID();
   const q=await this.pool.query(
    `WITH next AS (SELECT update_id FROM sync_telegram_inbox
       WHERE workspace=$1 AND payload->>'processor'='server'
        AND processed_at IS NULL AND failed_at IS NULL
        AND (claimed_until IS NULL OR claimed_until<now())
       ORDER BY received_at,update_id FOR UPDATE SKIP LOCKED LIMIT 1)
      UPDATE sync_telegram_inbox i SET claim_token=$2,
       claimed_until=now()+interval '4 minutes',attempts=i.attempts+1
      FROM next WHERE i.workspace=$1 AND i.update_id=next.update_id
      RETURNING i.update_id,i.payload,i.attempts,i.document_delivered_at,i.progress_message_id`,
    [this.workspace,id]);
   if(!q.rows.length)return 0;
   const item=q.rows[0],payload=item.payload;
   try{
    await this.handle(payload,item);
    await this.pool.query(
     "UPDATE sync_telegram_inbox SET processed_at=now(),claim_token=NULL,claimed_until=NULL WHERE workspace=$1 AND update_id=$2 AND claim_token=$3",
     [this.workspace,item.update_id,id]);
   }catch(error){
    const code=safeError(error);
    console.error('telegram server report failed',item.update_id,code);
    const terminal=Number(item.attempts)>=2;
    await this.pool.query(
     `UPDATE sync_telegram_inbox SET failure_code=$4,
       failed_at=CASE WHEN $5 THEN now() ELSE NULL END,
       claimed_until=CASE WHEN $5 THEN NULL ELSE now()+interval '10 seconds' END,
       claim_token=NULL WHERE workspace=$1 AND update_id=$2 AND claim_token=$3`,
     [this.workspace,item.update_id,id,code,terminal]);
    // Never leave a Telegram user staring at "preparing" indefinitely.
    if(terminal){
     const config=await this.config().catch(()=>null);
     if(config){
      const message='تعذّر تجهيز الكشف بعد محاولتين. لم يُرسل ملف غير مكتمل. رمز الخطأ: '+code+
       '\nيمكنك إعادة الطلب من /menu أو مراسلة المسؤول.';
      let notified=false;
      if(item.progress_message_id){
       try{
        await this.gateway.progressStatus(payload.chatId,item.progress_message_id,message,config);
        notified=true;
       }catch{/* A failed status edit is followed by one ordinary message. */}
      }
      if(!notified)await this.send(config,payload.chatId,message,null).catch(()=>{});
     }
    }
   }
   return 1;
  }catch(error){
   console.error('telegram server report worker',safeError(error));
   this.nextTry=Date.now()+15000;return 0;
  }finally{this.busy=false;}
 }
 async config(){
  const r=await this.pool.query(
   "SELECT value->'telegramConfig' AS cfg FROM sync_records WHERE workspace=$1 AND entity='settings' AND record_id IN ('global','workspace-settings') ORDER BY CASE WHEN record_id='global' THEN 0 ELSE 1 END LIMIT 1",
   [this.workspace]);
  if(!r.rows[0]?.cfg?.enabled||!r.rows[0]?.cfg?.botToken)throw Error('REPORT_BOT_NOT_CONFIGURED');
  return r.rows[0].cfg.botToken;
 }
 async send(token,chatId,text,buttons=null){
  const data={chat_id:chatId,text,...(buttons?{reply_markup:{inline_keyboard:buttons}}:{})};
  return this.gateway.sendText(token,data);
 }
 async session(chatId,telegramUserId){
  if(!/^\d{1,20}$/.test(chatId)||chatId!==telegramUserId)
   throw Error('REPORT_PRIVATE_TELEGRAM_CHAT_REQUIRED');
  const r=await this.pool.query(
   `SELECT l.app_user_id,p.value AS profile FROM sync_telegram_pos_links l
    JOIN sync_auth_users a ON a.workspace=l.workspace AND a.user_id=l.app_user_id AND a.status='active'
    JOIN sync_records p ON p.workspace=l.workspace AND p.entity='users' AND p.record_id=l.app_user_id
    WHERE l.workspace=$1 AND l.telegram_user_id=$2`,[this.workspace,telegramUserId]);
  if(!r.rows.length)throw Error('REPORT_TELEGRAM_ACCOUNT_NOT_LINKED');
  const access=await resolveAccess(this.pool,this.workspace,r.rows[0].profile,this.adminUserId);
  if(!access.can('view')||!access.can('view_accounting'))throw Error('REPORT_PERMISSION_DENIED');
  return {access,user:r.rows[0].profile};
 }
 async saveSelection(chatId,telegramId,category,partyId='',stage='',subPartyId='all'){
  if(!CATEGORIES[category])throw Error('REPORT_UNKNOWN_CATEGORY');
  await this.pool.query(
   `INSERT INTO sync_telegram_report_sessions(workspace,chat_id,telegram_user_id,category,party_id,stage,sub_party_id)
    VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(workspace,chat_id) DO UPDATE SET telegram_user_id=EXCLUDED.telegram_user_id,
     category=EXCLUDED.category,party_id=EXCLUDED.party_id,stage=EXCLUDED.stage,sub_party_id=EXCLUDED.sub_party_id,updated_at=now()`,
   [this.workspace,chatId,telegramId,category,partyId,stage,subPartyId]);
 }
 async readSelection(chatId,telegramId){
  const r=await this.pool.query(
   "SELECT category,party_id,stage,sub_party_id FROM sync_telegram_report_sessions WHERE workspace=$1 AND chat_id=$2 AND telegram_user_id=$3 AND updated_at>now()-interval '24 hours'",
   [this.workspace,chatId,telegramId]);
  return r.rows[0]||null;
 }
 async showPeriod(token,chatId,category,partyId='',accountLabel=''){
  const categoryInfo=CATEGORIES[category];
  const buttons=[
   [{text:'اليوم',callback_data:'period_today'},{text:'هذا الشهر',callback_data:'period_this_month'}],
   [{text:'الشهر السابق',callback_data:'period_last_month'},{text:'آخر 30 يومًا',callback_data:'period_last_30_days'}],
   [{text:'هذه السنة',callback_data:'period_this_year'},{text:'كامل الفترة',callback_data:'period_all'}],
   [{text:'فترة محددة (من – إلى)',callback_data:'period_custom'}],
   [{text:'رجوع إلى القائمة',callback_data:'menu_main'}]
  ];
  await this.send(token,chatId,'اختر فترة '+categoryInfo.name+(accountLabel?' — '+accountLabel:'')+':',buttons);
 }
 async showCategory(token,chatId,telegramId,category){
  const c=CATEGORIES[category];
  await this.saveSelection(chatId,telegramId,category);
  if(c.entity){
   await this.send(token,chatId,'أرسل جزءًا من اسم أو رمز '+(c.entity==='employees'?'الموظف':c.partyType==='supplier'?'المورد':'العميل')+' المطلوب لإعداد '+c.name+'.',[[{text:'القائمة الرئيسية',callback_data:'menu_main'}]]);
  }else await this.showPeriod(token,chatId,category);
 }
 async searchEntity(token,chatId,telegramId,category,query,access){
  const c=CATEGORIES[category],entity=c.entity;
  const q=safeText(query);
  if(q.length<2){
   await this.send(token,chatId,'اكتب حرفين على الأقل من الاسم أو رمز السجل.');
   return;
  }
  // Normalize Arabic spelling variants without modifying stored names.
  const normalized=q.toLowerCase().replace(/[ً-ٰٟـ]/g,'')
   .replace(/[أإآٱىة]/g,ch=>({'أ':'ا','إ':'ا','آ':'ا','ٱ':'ا','ى':'ي','ة':'ه'})[ch])
   .trim().replace(/\s+/g,' ');
  const compact=normalized.replace(/\s+/g,'');
  if(compact.length<2){
   await this.send(token,chatId,'اكتب حرفين على الأقل من الاسم أو رمز السجل.');
   return;
  }
  // Starting a new lookup invalidates any older party selection/confirmation.
  await this.saveSelection(chatId,telegramId,category);
  const rows=await this.pool.query(
   `WITH candidates AS (
      SELECT record_id,value,
       regexp_replace(btrim(translate(regexp_replace(lower(coalesce(value->>'name','')),'[ً-ٰٟـ]','','g'),
        'أإآٱىة','اااايه')), '[[:space:]]+', ' ', 'g') AS name_key,
       lower(coalesce(value->>'code','')) AS code_key,
       lower(coalesce(value->>'phone','')) AS phone_key
      FROM sync_records WHERE workspace=$1 AND entity=$2
    ), ranked AS (
      SELECT record_id,value,CASE
       WHEN code_key=lower($3) THEN 0
       WHEN name_key=$4 THEN 1
       WHEN strpos(name_key,$4)=1 THEN 2
       WHEN strpos(name_key,$4)>0 THEN 3
       WHEN strpos(replace(name_key,' ',''),$5)>0 THEN 4
       WHEN strpos(code_key,lower($3))>0 OR strpos(phone_key,lower($3))>0 THEN 5
       WHEN NOT EXISTS (SELECT 1 FROM unnest(string_to_array($4,' ')) AS t(term)
        WHERE strpos(name_key,t.term)=0) THEN 6
       ELSE NULL END AS match_rank
      FROM candidates
    )
    SELECT record_id,value FROM ranked WHERE match_rank IS NOT NULL
    ORDER BY match_rank,record_id`,
   [this.workspace,entity,q,normalized,compact]);
  let permitted=rows.rows.filter(row=>{
   const value=row.value;
   if(!access.canRead(entity,value,row.record_id))return false;
   if(entity==='employees')return true;
   return c.partyType==='supplier'
    ?['supplier','both'].includes(value.type)
    :['customer','both'].includes(value.type);
  }).slice(0,7);
  // If a user misspells one or two letters, suggest close authorized names.
  // Do not expose inaccessible accounts or use unconfirmed candidates in PDFs.
  if(!permitted.length){
   const fallback=await this.pool.query(
    'SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity=$2 ORDER BY record_id LIMIT 5000',
    [this.workspace,entity]);
   permitted=rankApproximateParties(fallback.rows,q,{
    entity,partyType:c.partyType,canRead:(kind,value,id)=>access.canRead(kind,value,id)
   });
  }
  if(!permitted.length){
   await this.send(token,chatId,'لم أجد اسمًا قريبًا ضمن السجلات المسموح لك بعرضها. جرّب جزءًا آخر من الاسم أو رمز العميل.');
   return;
  }
  const buttons=[];
  for(const row of permitted.filter(row=>String(row.record_id).length<=47)){
   let name=String(row.value.name||'');
   if(row.value.isSubCustomer){
    if(c.partyType!=='customer')continue;
    const parentId=row.value.parentPartyId||row.value.parentCustomerId;
    if(!parentId)continue;
    const parent=(await this.pool.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[this.workspace,'parties',parentId])).rows[0]?.value;
    if(!parent||parent.isSubCustomer||!(access.canRead('parties',parent,parentId)&&['customer','both'].includes(parent.type)))continue;
    name=parent.name+' / '+name+' (فرعي)';
   }
   buttons.push([{text:('👤 '+name+(row.value.code?' — '+row.value.code:'')).slice(0,64),callback_data:'candidate_party_'+row.record_id}]);
  }
  buttons.push([{text:'🔎 إعادة البحث',callback_data:'retry_party'}]);
  await this.send(token,chatId,'هذه أقرب الأسماء. اختر الحساب الصحيح أو أعد البحث:',buttons);
 }
 async acknowledge(token,payload){
  if(!payload.callbackQueryId)return;
  try{
   await this.gateway.telegramRequest(token,'answerCallbackQuery',{callback_query_id:payload.callbackQueryId},8000);
  }catch(error){if(!String(error.message).includes('_HTTP_400'))console.warn('report callback acknowledge',safeError(error));}
 }
 async handle(payload,item){
  const token=await this.config();
  const chatId=String(payload.chatId||'');
  await this.acknowledge(token,payload);
  const telegramId=String(payload.telegramUserId||'');
  let auth;
  try{auth=await this.session(chatId,telegramId)}
  catch(error){
   await this.send(token,chatId,
    String(error.message).includes('NOT_LINKED')
     ?'للحصول على الكشوفات المالية، اربط تلجرام بحسابك في البرنامج مرة واحدة من إعدادات تلجرام.'
     :'لا توجد صلاحية حالية لإصدار الكشوفات عبر هذا الحساب. راجع مسؤول النظام.');
   return;
  }
  const command=safeText(payload.data||payload.text);
  const categoryMatch=command.match(/^menu_(customer_statement|supplier_statement|customer_items|employee_statement|sales_report|purchases_report|treasury_report|inventory_report|expenses_report)$/);
  if(categoryMatch){await this.showCategory(token,chatId,telegramId,categoryMatch[1]);return;}
  const selected=await this.readSelection(chatId,telegramId);
  if(command==='retry_party'){
   if(!selected||!isPartyKind(selected.category)){
    await this.send(token,chatId,'اختر نوع الكشف من /menu أولًا.');return;
   }
   await this.showCategory(token,chatId,telegramId,selected.category);
   return;
  }
  const candidate=command.match(/^candidate_party_(.+)$/);
  if(candidate){
   const category=selected?.category;
   if(!category||!isPartyKind(category)){
    await this.send(token,chatId,'اختر نوع الكشف من /menu أولًا.');return;
   }
   const id=candidate[1],kind=CATEGORIES[category];
   const check=await this.pool.query(
    'SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
    [this.workspace,kind.entity,id]);
   const value=check.rows[0]?.value;
   const correctType=kind.entity==='employees'||(kind.partyType==='supplier'
    ?['supplier','both'].includes(value?.type)
    :['customer','both'].includes(value?.type));
   if(!value||!correctType||!auth.access.canRead(kind.entity,value,id))
    throw Error('REPORT_PARTY_NOT_AUTHORIZED');
   // The selected search-result button confirms the account; access was rechecked.
   let mainId=id,subId='all',accountLabel=String(value.name||'');
   if(value.isSubCustomer){
    if(kind.partyType!=='customer')throw Error('REPORT_PARTY_NOT_AUTHORIZED');
    mainId=value.parentPartyId||value.parentCustomerId;
    const parent=(await this.pool.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[this.workspace,'parties',mainId])).rows[0]?.value;
    if(!parent||parent.isSubCustomer||!['customer','both'].includes(parent.type)||!auth.access.canRead('parties',parent,mainId))throw Error('REPORT_PARTY_NOT_AUTHORIZED');
    subId=id;accountLabel=parent.name+' / '+value.name;
   }
   await this.saveSelection(chatId,telegramId,category,mainId,'',subId);
   await this.showPeriod(token,chatId,category,mainId,accountLabel);
   return;
  }
  const confirmed=command.match(/^confirm_party_(.+)$/);
  if(confirmed){
   const category=selected?.category;
   const id=confirmed[1];
   if(!category||!isPartyKind(category)||selected?.party_id!=='pending:'+id){
    await this.send(token,chatId,'الاختيار السابق لم يعد نشطًا. أعد البحث ثم أكد العميل المطلوب.');return;
   }
   const kind=CATEGORIES[category];
   const check=await this.pool.query(
    'SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
    [this.workspace,kind.entity,id]);
   const value=check.rows[0]?.value;
   const correctType=kind.entity==='employees'||(kind.partyType==='supplier'
    ?['supplier','both'].includes(value?.type)
    :['customer','both'].includes(value?.type));
   if(!value||!correctType||!auth.access.canRead(kind.entity,value,id))
    throw Error('REPORT_PARTY_NOT_AUTHORIZED');
   await this.saveSelection(chatId,telegramId,category,id);
   await this.showPeriod(token,chatId,category,id);
   return;
  }
  if(command==='report_same'){
   if(!selected||!isPartyKind(selected.category)||!selected.party_id||selected.party_id.startsWith('pending:')){
    await this.send(token,chatId,'اختر الحساب من جديد.');return;
   }
   await this.saveSelection(chatId,telegramId,selected.category,selected.party_id,'',selected.sub_party_id||'all');
   await this.showPeriod(token,chatId,selected.category,selected.party_id);return;
  }
  if(command==='period_custom'){
   if(!selected||!CATEGORIES[selected.category]||(isPartyKind(selected.category)&&(!selected.party_id||selected.party_id.startsWith('pending:')))){
    await this.send(token,chatId,'اختر الحساب أو التقرير أولًا.');return;
   }
   await this.saveSelection(chatId,telegramId,selected.category,selected.party_id,'custom_dates',selected.sub_party_id||'all');
   await this.send(token,chatId,'أدخل تاريخ البداية والنهاية في رسالة واحدة، مثال: 01/11/2026 إلى 30/11/2026',[[{text:'اختيار فترة أخرى',callback_data:'report_period_back'}],[{text:'القائمة الرئيسية',callback_data:'menu_main'}]]);return;
  }
  if(command==='report_period_back'&&selected&&CATEGORIES[selected.category]){
   await this.saveSelection(chatId,telegramId,selected.category,selected.party_id,'',selected.sub_party_id||'all');
   await this.showPeriod(token,chatId,selected.category,selected.party_id);return;
  }
  let custom=null;
  if(selected?.stage==='custom_dates'&&payload.type==='message'){
   custom=parseCustomReportPeriod(command);
   if(!custom){await this.send(token,chatId,'الفترة غير صحيحة. اكتب تاريخين صالحين (من ثم إلى)، مثال: 01/11/2026 إلى 30/11/2026.');return;}
  }
  const legacy=command.match(/^period_(today|this_month|last_month|last_30_days|this_year|all)_(customer_statement|supplier_statement|customer_items|employee_statement|sales_report|purchases_report|treasury_report|inventory_report|expenses_report)_(.+)$/);
  const simple=command.match(/^period_(today|this_month|last_month|last_30_days|this_year|all)$/);
  const variation=command.match(/^reportopt_(today|this_month|last_month|last_30_days|this_year|all|custom)_([01])([01])_(0|[0-9]{8})_(0|[0-9]{8})_([a-f0-9]{12})$/);
  if(legacy||simple||variation||custom){
   const period=custom?'custom':variation?variation[1]:legacy?legacy[1]:simple[1];
   const category=legacy?legacy[2]:selected?.category;
   const partyId=legacy?(legacy[3]==='all'?'':legacy[3]):selected?.party_id;
   const subPartyId=selected?.sub_party_id||'all';
   if(!CATEGORIES[category])throw Error('REPORT_SELECTION_REQUIRED');
   if(isPartyKind(category)&&(!partyId||String(partyId).startsWith('pending:')||
     (legacy&&selected?.party_id!==partyId))){
    await this.send(token,chatId,'أكّد العميل من نتائج البحث أولًا قبل إصدار الكشف.');
    return;
   }
   if(variation&&(!statementKind(category)||variation[6]!==selectionKey(category,partyId,period,variation[4],variation[5],subPartyId)||(variation[3]==='1'&&(!photoKind(category)||variation[2]!=='1')))){
    await this.send(token,chatId,'هذا الاختيار لم يعد مطابقًا للكشف الحالي. اختر الحساب والفترة من جديد.');
    return;
   }
   const showItemDetails=variation?variation[2]==='1':true;
   const showImages=variation?variation[3]==='1':false;
   const modeLabel=showImages?'تفصيلي بصور':showItemDetails?'تفصيلي':'مجمل';
   const opts=custom|| (variation?{fromDate:dateFromCode(variation[4]),toDate:dateFromCode(variation[5]),label:PERIODS[period]}:reportPeriod(period));
   if(variation&&period==='custom'&&!parseCustomReportPeriod(opts.fromDate+' إلى '+opts.toDate)){await this.send(token,chatId,'الفترة غير صحيحة. اختر فترة جديدة.');return;}
   if(period==='custom')opts.label=opts.fromDate+' إلى '+opts.toDate;
   if(!variation&&statementKind(category)){
    await this.saveSelection(chatId,telegramId,category,partyId,'',subPartyId);
    await this.send(token,chatId,'اختر نوع الكشف للفترة: '+opts.label,[...telegramStatementOptions(category,partyId,period,{...opts,subPartyId}),[{text:'اختيار فترة أخرى',callback_data:'report_period_back'}],[{text:'القائمة الرئيسية',callback_data:'menu_main'}]]);return;
   }
   if(custom)await this.saveSelection(chatId,telegramId,category,partyId,'',subPartyId);
   if(!item.progress_message_id&&!item.document_delivered_at){
    const progress=await this.send(token,chatId,
      'جاري إعداد '+CATEGORIES[category].name+' ('+opts.label+') من سجلات البرنامج المعتمدة...');
    if(progress.messageId){
     await this.pool.query(
      'UPDATE sync_telegram_inbox SET progress_message_id=$3 WHERE workspace=$1 AND update_id=$2',
      [this.workspace,item.update_id,progress.messageId]);
     item.progress_message_id=progress.messageId;
    }
   }
   if(item.document_delivered_at)return;
   const {pdf,filename}=await this.generatePdf({
    pool:this.pool,workspace:this.workspace,access:auth.access,driveStorage:this.driveStorage,
    type:CATEGORIES[category].render,partyId:CATEGORIES[category].entity==='parties'?partyId:'',
    employeeId:CATEGORIES[category].entity==='employees'?partyId:'',subPartyId,
    fromDate:opts.fromDate,toDate:opts.toDate,showItemDetails,showImages
   });
   if(pdf.length>49_000_000)throw Error('REPORT_TELEGRAM_FILE_TOO_LARGE');
   const form=new FormData();
   form.append('chat_id',chatId);
   form.append('caption',CATEGORIES[category].name+' - '+opts.label+(statementKind(category)?' — '+modeLabel:''));
   form.append('document',new Blob([pdf],{type:'application/pdf'}),filename);
   const result=await this.gateway.telegramRequest(token,'sendDocument',form,75000);
   // Confirm delivery BEFORE acknowledging the bot update.
   await this.pool.query(
    'UPDATE sync_telegram_inbox SET document_delivered_at=now(),document_message_id=$3 WHERE workspace=$1 AND update_id=$2 AND document_delivered_at IS NULL',
    [this.workspace,item.update_id,result.messageId||null]);
   if(item.progress_message_id){
    await this.gateway.progressStatus(chatId,item.progress_message_id,'تم إرسال الكشف بنجاح.',token).catch(()=>{});
   }
   const partyLabel=CATEGORIES[category].entity==='employees'?'موظف':CATEGORIES[category].partyType==='supplier'?'مورد':'عميل';
   const choices=isPartyKind(category)?[[{text:'كشف '+partyLabel+' آخر',callback_data:'retry_party'}],[{text:'كشف آخر لنفس '+partyLabel,callback_data:'report_same'}]]:[[{text:'كشف آخر لفترة مختلفة',callback_data:'report_period_back'}]];
   await this.send(token,chatId,'تم إرسال الكشف. ماذا تريد الآن؟',[...choices,[{text:'القائمة الرئيسية',callback_data:'menu_main'}]]).catch(()=>{});
   return;
  }
  if(command==='/reports'||command==='/report'||command==='كشف'||command==='الكشوفات'){
   await this.send(token,chatId,'اختر نوع الكشف:',Object.entries(CATEGORIES).map(([key,c])=>
    [{text:c.name,callback_data:'menu_'+key}]));
   return;
  }
  if(selected&&isPartyKind(selected.category)&&payload.type==='message'){
   await this.searchEntity(token,chatId,telegramId,selected.category,command,auth.access);
   return;
  }
  await this.send(token,chatId,'اختر نوع الكشف من القائمة أو أرسل /reports.',Object.entries(CATEGORIES).map(([key,c])=>
   [{text:c.name,callback_data:'menu_'+key}]));
 }
}
