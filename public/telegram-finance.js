/* Financial entry uses the existing owner-bound IndexedDB outbox. No client
 * computes or updates official balances; PostgreSQL executes shared posting. */
(function(root){
 'use strict';
 const labels={receive:'استلام شيك',receive_transfer:'استلام وتسليم مباشر',issue:'إنشاء شيك صادر',deposit:'إيداع للتحصيل',endorse:'تظهير',clear_incoming:'تحصيل وارد',clear_endorsed:'تحصيل مظهر',return_incoming:'إرجاع وارد',reaccept:'إعادة استلام',deliver:'تسليم صادر',clear_outgoing:'صرف صادر',return_outgoing:'إرجاع صادر',cancel_draft:'إلغاء المسودة',createAdvance:'سلفة جديدة',disburseAdvance:'صرف السلفة',cancelAdvance:'إلغاء السلفة',updatePlan:'تعديل خطة الاسترداد',repayAdvance:'تسديد السلفة',createPayroll:'مسير رواتب جديد',editPayroll:'تعديل مسير الرواتب',deletePayroll:'حذف المسودة',approvePayroll:'اعتماد وصرف الرواتب',reversePayroll:'عكس صرف الرواتب',createDeduction:'خصم جديد',createIncentive:'حافز جديد',cancelDeduction:'إلغاء الخصم',cancelIncentive:'إلغاء الحافز',standaloneDeposit:'إيداع مستقل',standaloneWithdrawal:'سحب مستقل',transfer:'تحويل بين الخزائن',exchange:'صرف عملات'};
 const statuses={held:'في الخزينة',deposited:'برسم التحصيل',endorsed:'مظهر',returned:'مرتجع',draft:'مسودة',delivered:'مسلم',cleared:'محصل / مصروف',collected:'محصل',endorsed_collected:'تم التحصيل لدى المستفيد',cancelled:'ملغى',pending:'معلق',deducted:'مقتطع',paid:'مدفوع',approved:'معتمد ومصروف',reversed:'معكوس'};
 const transitions={held:['deposit','endorse','return_incoming'],deposited:['clear_incoming','return_incoming'],endorsed:['clear_endorsed','return_incoming'],draft:['deliver','cancel_draft'],delivered:['clear_outgoing','return_outgoing']};
 const today=()=>new Date().toISOString().slice(0,10);
 const round=n=>Math.round((n+Number.EPSILON)*100)/100;
 function create({el,api,enqueue,flushQueue,prepareSession,show,msg,localSessionUsable,blockLocalAuthorization,isUnavailable}){
  let section='',bootstrap=null,records={},generation=0,formGeneration=0,saveBusy=false,loading=false,formOpen=false;
  const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
  const button=(text,fn,primary=false)=>{const e=node('button',text);e.type='button';e.className=primary?'primary':'secondary';e.onclick=fn;return e;};
  const line=(parent,text)=>parent.append(node('p',text));
  const wrap=(parent,label,field)=>{const l=node('label',label);l.style.cssText='display:block;margin:7px 0 2px;font-weight:600';parent.append(l,field);return field;};
  function field(parent,label,type,value='',required=true){
   const e=node('input');e.type=type;e.value=value;e.required=required;e.style.width=type==='checkbox'?'auto':'100%';
   if(type==='number'){e.step='0.01';e.min='0';e.inputMode='decimal';}return wrap(parent,label,e);
  }
  function select(parent,label,options,value='',required=true){
   const e=node('select');e.required=required;e.style.width='100%';const empty=node('option','اختر…');empty.value='';e.append(empty);
   for(const o of options){const opt=node('option',o.label);opt.value=o.value;e.append(opt);}
   e.value=value||(options.length===1?options[0].value:'');return wrap(parent,label,e);
  }
  const options=(list,key='id',label='name')=>(list||[]).map(x=>({value:x[key],label:String(x[label]||x[key])}));
  const caps=()=>bootstrap?.financeCapabilities||{};
  const canCheque=a=>a==='receive'?caps().receive:a==='receive_transfer'?caps().receive&&caps().issue:['issue','deliver','endorse'].includes(a)?caps().issue:caps().moveCheque;
  const bankOptions=()=>options((bootstrap.treasuries||[]).filter(t=>['bank_account','bank_app'].includes(t.type)&&t.accountCode!=='CASH-1101'),'accountCode');
  const salaryTreasuries=()=>options((bootstrap.treasuries||[]).filter(t=>(t.currency||'ILS')==='ILS'),'accountCode');
  const partyOptions=type=>type==='supplier'?options(bootstrap.suppliers):options(bootstrap.parties);
  const employeeOptions=()=>options(bootstrap.employees);
  const currencyOptions=()=>options(bootstrap.currencies||[{code:'ILS',name:'شيكل'}],'code');
  function clearForm(){formGeneration++;el('financeForm').replaceChildren();formOpen=false;}
  function form(title){
   if(saveBusy)return null;
   if(formOpen&&!root.confirm('إلغاء الإدخال غير المحفوظ وفتح عملية أخرى؟'))return null;
   clearForm();formOpen=true;
   const parent=el('financeForm'),f=node('form');f.style.cssText='padding:10px 0;border-bottom:1px solid #ccd6e1';
   f.append(node('h3',title));parent.append(f);return f;
  }
  function clickable(parent,text,fn){parent.append(button(text,fn));}
  function finish(f,kind,getBody){
   const requestId=crypto.randomUUID();const submit=node('button','حفظ محليًا وإرسال للمزامنة');submit.type='submit';submit.className='primary';
   f.append(submit,button('إلغاء الإدخال',()=>{if(!saveBusy)clearForm();}));
   f.onsubmit=async event=>{
    event.preventDefault();if(saveBusy)return;
    try{
     if(!localSessionUsable())throw Error('انتهت صلاحية التحقق المحلي. اتصل بالسيرفر دون مسح البيانات.');
     const body=getBody();if(!body)return;
     if(body.amount!==undefined&&(!Number.isFinite(body.amount)||body.amount<=0))throw Error('أدخل مبلغًا موجبًا.');
     if(body.exchangeRate!==undefined&&(!Number.isFinite(body.exchangeRate)||body.exchangeRate<=0))throw Error('أدخل سعر صرف صحيحًا.');
     if(kind==='treasury'&&body.action==='transfer'&&body.sourceTreasuryId===body.destTreasuryId)throw Error('اختر خزانتين مختلفتين.');
     if(kind==='treasury'&&body.action==='exchange'){
      if(body.currency===body.destinationCurrency||!(body.destinationAmount>0))throw Error('حدد عملتين مختلفتين والمبلغ المستلم.');
      const source=body.currency==='ILS'?body.amount:body.amount*body.exchangeRate;
      const target=body.destinationCurrency==='ILS'?body.destinationAmount:body.destinationAmount*(body.currency==='ILS'?body.exchangeRate:body.destinationExchangeRate);
      if(!Number.isFinite(target)||Math.abs(source-target)>0.011)throw Error('المبالغ وأسعار الصرف غير متطابقة.');
     }
     if(kind==='employee'&&body.items?.some(i=>i.basicSalary+i.allowances+i.incentives-i.deductions<i.advanceAllocations.reduce((n,a)=>n+a.amount,0)-0.001))throw Error('الخصومات والسلف تتجاوز استحقاق الراتب.');

     if(!root.confirm('تأكيد العملية؟ ستُحفظ محليًا ويُرحل القيد بعد تأكيد السيرفر.'))return;
     saveBusy=true;submit.disabled=true;
     await enqueue(requestId,kind,body,true);
     clearForm();msg('تم الحفظ محليًا؛ بانتظار التأكيد المركزي.','success');void flushQueue();
    }catch(error){msg('لم يتم تأكيد الحفظ المحلي: '+String(error.message||error),'error');}
    finally{saveBusy=false;submit.disabled=false;}
   };
  }
  function currencyInput(f,selected='ILS',initialRate){
   const currency=select(f,'العملة',currencyOptions(),selected),rate=field(f,'سعر الصرف مقابل الشيكل','number',initialRate||1);rate.step='any';
   const sync=()=>{const c=(bootstrap.currencies||[]).find(x=>x.code===currency.value);rate.value=c?.rateAgainstBase||1;rate.disabled=currency.value==='ILS';};
   currency.onchange=sync;if(initialRate===undefined)sync();else rate.disabled=selected==='ILS';
   return {currency,rate};
  }
  function chequeForm(action,r){
   const f=form(labels[action]);if(!f)return;
   const date=field(f,'تاريخ العملية','date',today()),notes=field(f,'ملاحظات / إثبات التسليم عند الحاجة','text','',['deliver','endorse','reaccept'].includes(action)),b={action};
   let read;
   if(!r){
    const branch=select(f,'الفرع',options(bootstrap.financeBranches?.length?bootstrap.financeBranches:records.branches)),number=field(f,'رقم الشيك','text'),drawer=field(f,'اسم الساحب','text'),bank=field(f,'اسم البنك','text'),due=field(f,'تاريخ الاستحقاق','date',today()),amount=field(f,'قيمة الشيك','number'),{currency,rate}=currencyInput(f);
    let fields=()=>({});
    if(action==='receive'){
     const customer=select(f,'العميل',partyOptions('customer')),non=field(f,'غير قابل للتظهير','checkbox','',false);
     fields=()=>({customerId:customer.value,nonTransferable:non.checked});
    }else if(action==='issue'){
     const supplier=select(f,'المورد',partyOptions('supplier')),treasury=select(f,'البنك',bankOptions());
     fields=()=>({supplierId:supplier.value,bankTreasuryCode:treasury.value});
    }else{
     const types=[{value:'customer',label:'عميل'},{value:'supplier',label:'مورد'}];
     const sourceType=select(f,'نوع الطرف الأول',types,'customer'),sourceId=select(f,'الطرف الأول',partyOptions('customer'));
     const targetType=select(f,'نوع المستفيد',[...types,{value:'employee',label:'موظف'},{value:'expense',label:'مصروف معتمد'}],'supplier'),targetId=select(f,'المستفيد',partyOptions('supplier'));
     const expense=select(f,'المصروف المعتمد (عند الموظف / المصروف)',options((records.expenses||[]).filter(x=>x.expensePostingVersion===1&&x.status!=='reversed'&&Number(x.remainingAmount)>0).map(x=>({...x,name:(x.expenseNumber||x.id)+' — '+(x.description||'')}))),'',false);
     const proof=field(f,'إثبات التسليم','text'),endorseRate=field(f,'سعر تسوية المستفيد','number',1);endorseRate.step='any';
     function repopulate(e,opts){e.replaceChildren();const blank=node('option','اختر…');blank.value='';e.append(blank);for(const o of opts){const opt=node('option',o.label);opt.value=o.value;e.append(opt);}}
     sourceType.onchange=()=>repopulate(sourceId,partyOptions(sourceType.value));
     const targetChanged=()=>{const t=targetType.value;repopulate(targetId,t==='employee'?employeeOptions():t==='expense'?options((records.expenses||[]).filter(x=>x.expensePostingVersion===1&&x.status!=='reversed'&&Number(x.remainingAmount)>0).map(x=>({...x,name:x.expenseNumber||x.id}))):partyOptions(t));expense.disabled=t!=='employee';expense.required=t==='employee';};
     targetType.onchange=targetChanged;targetChanged();
     fields=()=>({sourceType:sourceType.value,sourceId:sourceId.value,targetType:targetType.value,targetId:targetId.value,handOverProof:proof.value,endorsementExchangeRate:Number(endorseRate.value),...(['employee','expense'].includes(targetType.value)?{expenseId:targetType.value==='expense'?targetId.value:expense.value}:{})});
    }
    read=()=>({branchId:branch.value,chequeNumber:number.value,drawerName:drawer.value,bankName:bank.value,dueDate:due.value,amount:Number(amount.value),currency:currency.value,exchangeRate:Number(rate.value),...fields()});
   }else{
    line(f,r.serial+' • '+r.amount+' '+r.currency);
    const bank=action==='deposit'?select(f,'البنك للتحصيل',bankOptions()):null;
    const supplier=action==='endorse'?select(f,'المورد',partyOptions('supplier')):null;
    const proof=['clear_incoming','clear_outgoing','clear_endorsed','return_incoming','return_outgoing'].includes(action)?field(f,'مرجع البنك / إثبات الإرجاع','text'):null;
    const rate=['endorse','clear_incoming','clear_outgoing'].includes(action)?field(f,'سعر التسوية','number',r.exchangeRate||1):null;if(rate)rate.step='any';
    read=()=>({chequeId:r.id,expectedVersion:r.version,...(bank?{bankTreasuryCode:bank.value}:{}),...(supplier?{supplierId:supplier.value}:{}),...(proof?{bankReference:proof.value}:{}),...(rate?{exchangeRate:Number(rate.value)}:{})});
   }
   finish(f,'cheque',()=>({...b,date:date.value,notes:notes.value,...read()}));
  }
  function planFields(f,p={}){
   const mode=select(f,'طريقة استرداد السلفة',[{value:'flexible',label:'مرنة'},{value:'manual',label:'تسديد يدوي'},{value:'full',label:'كامل الرصيد'},{value:'fixed',label:'قسط ثابت'},{value:'count',label:'عدد الأقساط'},{value:'percent',label:'نسبة من الراتب'}],p.mode||'flexible');
   const period=select(f,'فترة الاسترداد',[{value:'any',label:'أي فترة'},{value:'daily',label:'يومي'},{value:'weekly',label:'أسبوعي'},{value:'monthly',label:'شهري'}],p.period||'any');
   const start=field(f,'بداية الاسترداد','date',p.startDate||today()),value=field(f,'القيمة / النسبة / عدد الأقساط','number',p.value||'',false),paused=field(f,'إيقاف مؤقت','checkbox','',false);paused.checked=!!p.paused;
   const changed=()=>{value.disabled=!['fixed','count','percent'].includes(mode.value);value.required=!value.disabled;};mode.onchange=changed;changed();
   return ()=>({mode:mode.value,period:period.value,startDate:start.value,paused:paused.checked,...(!value.disabled?{value:Number(value.value)}:{})});
  }
  function employeeForm(action,r){
   if(['createPayroll','editPayroll'].includes(action))return payrollForm(r);
   const f=form(labels[action]);if(!f)return;
   if(r)line(f,(r.sheetNumber||r.employeeName||r.id)+' • '+(r.amount??r.totalNet??'')+' ₪');
   const body=()=>({action,...(r?{recordId:r.id,expectedVersion:r.version}:{})});
   let read=()=>({});
   if(['createAdvance','createDeduction','createIncentive'].includes(action)){
    const employee=select(f,'الموظف',employeeOptions()),date=field(f,'التاريخ','date',today()),amount=field(f,'المبلغ بالشيكل','number'),reason=field(f,'السبب','text','',action!=='createAdvance');
    const extra=action==='createAdvance'?(()=>{const treasury=select(f,'الخزينة بالشيكل',salaryTreasuries()),disburse=field(f,'صرف السلفة فور الاعتماد','checkbox','',false);disburse.checked=!!caps().issue;disburse.disabled=!caps().issue;const plan=planFields(f);return ()=>({treasuryCode:treasury.value,disburse:disburse.checked,plan:plan()});})():()=>({});
    read=()=>({employeeId:employee.value,date:date.value,amount:Number(amount.value),reason:reason.value,...extra()});
   }else if(action==='updatePlan'){const plan=planFields(f,r.recoveryPlan);read=()=>({plan:plan()});}
   else if(['disburseAdvance','approvePayroll','repayAdvance'].includes(action)){
    const treasury=select(f,'الخزينة بالشيكل',salaryTreasuries(),r.treasuryAccountCode||'');
    const date=action==='repayAdvance'?field(f,'التاريخ','date',today()):null,amount=date?field(f,'المبلغ بالشيكل','number',r.remainingAmount||''):null;
    if(amount)amount.max=r.remainingAmount;
    read=()=>({treasuryCode:treasury.value,...(date?{date:date.value,amount:Number(amount.value)}:{})});
   }else line(f,'سيتم التحقق من حالة المستند الحالية قبل تنفيذ العملية.');
   finish(f,'employee',()=>({...body(),...read()}));
  }
  function payrollForm(r){
   const f=form(labels[r?'editPayroll':'createPayroll']);if(!f)return;
   const token=formGeneration,heading=field(f,'عنوان المسير','text',r?.title||'مسير رواتب'),start=field(f,'من تاريخ','date',r?.startDate||today()),end=field(f,'إلى تاريخ','date',r?.endDate||today());
   const system=select(f,'نظام الأجر',[{value:'all',label:'جميع الأنظمة (شهري)'},{value:'daily',label:'يومي'},{value:'weekly',label:'أسبوعي'},{value:'monthly',label:'شهري'}],r?.calculationSystem||r?.salaryType||'monthly');
   const days=field(f,'أيام العمل للأجر اليومي','number',26),weeks=field(f,'عدد الأسابيع في الفترة','number',1),treasury=select(f,'خزينة الصرف بالشيكل',salaryTreasuries(),r?.treasuryAccountCode||'');
   const employeeBox=node('div');f.append(employeeBox);
   const rowBox=node('div'),summary=node('p');let currentRows=[],checks=[],previewKey='';
   const key=()=>JSON.stringify([start.value,end.value,system.value,days.value,weeks.value,checks.filter(x=>x.check.checked).map(x=>x.id)]);
   const renderEmployees=()=>{employeeBox.replaceChildren();checks=[];for(const e of (records.employees||[]).filter(x=>!['inactive','terminated'].includes(x.status)&&(system.value==='all'||x.salaryType===system.value))){const l=node('label'),check=node('input');check.type='checkbox';check.checked=r?!!r.items?.some(i=>i.employeeId===e.id&&i.isIncluded):true;l.append(check,document.createTextNode(e.name+' • '+(e.code||'')));l.style.display='block';employeeBox.append(l);checks.push({id:e.id,check});}};
   renderEmployees();system.onchange=renderEmployees;
   const preview=button('احتساب الرواتب والسلف من PostgreSQL',async()=>{
    if(!start.value||!end.value||!checks.some(x=>x.check.checked)){msg('حدد الفترة والموظفين.','error');return;}
    preview.disabled=true;const before=key();
    try{const data=await api('finance/payroll-preview',{body:{startDate:start.value,endDate:end.value,calculationSystem:system.value,workDays:Number(days.value),weeks:Number(weeks.value),employeeIds:checks.filter(x=>x.check.checked).map(x=>x.id)}});
     if(token!==formGeneration||before!==key())return;
     const samePeriod=r&&r.startDate===start.value&&r.endDate===end.value&&(r.calculationSystem||r.salaryType)===system.value;
     const initial=data.items.map(i=>{const old=samePeriod?r.items?.find(x=>x.employeeId===i.employeeId&&x.isIncluded):null;return old?{...i,basicSalary:old.basicSalary,allowances:old.allowances,incentives:old.incentives,deductions:old.deductions,workDays:old.workDays??i.workDays,advanceAllocations:old.advanceAllocations||[]}:i;});
     renderRows(initial);previewKey=before;
    }catch(error){if(error.httpStatus===401||error.httpStatus===403)blockLocalAuthorization(error);else msg('تعذر احتساب الرواتب من السيرفر: '+error.message,'error');}
    finally{preview.disabled=false;}
   },true);f.append(preview,rowBox,summary);
   function renderRows(items){
    rowBox.replaceChildren();currentRows=[];
    for(const i of items){
     const box=node('div');box.style.cssText='border:1px solid #ccd6e1;padding:8px;margin:8px 0;border-radius:5px';
     box.append(node('strong',i.employeeName));
     const basic=field(box,'الراتب الأساسي','number',i.basicSalary),allowances=field(box,'البدلات','number',i.allowances),incentives=field(box,'الحوافز','number',i.incentives),deductions=field(box,'الخصومات','number',i.deductions);
     const allocations=(i.eligible||[]).map(a=>{const amount=field(box,'اقتطاع سلفة '+a.date+' — المتبقي '+a.remaining,'number',i.advanceAllocations?.find(x=>x.advanceId===a.id)?.amount||0);amount.max=a.remaining;return {id:a.id,amount};});
     const total=node('p');box.append(total);rowBox.append(box);
     const read=()=>({employeeId:i.employeeId,workDays:i.workDays,basicSalary:Number(basic.value),allowances:Number(allowances.value),incentives:Number(incentives.value),deductions:Number(deductions.value),advanceAllocations:allocations.filter(a=>Number(a.amount.value)>0).map(a=>({advanceId:a.id,amount:Number(a.amount.value)}))});
     currentRows.push({read,total});
     for(const e of [basic,allowances,incentives,deductions,...allocations.map(a=>a.amount)])e.oninput=totals;
    }
    totals();
   }
   function totals(){let sum=0;for(const row of currentRows){const i=row.read(),net=round(i.basicSalary+i.allowances+i.incentives-i.deductions-i.advanceAllocations.reduce((s,a)=>s+a.amount,0));row.total.textContent='الصافي '+net.toFixed(2)+' ₪';sum+=net;}summary.textContent='صافي المسير: '+round(sum).toFixed(2)+' ₪';}
   // Editing reloads current advances/adjustments; never silently re-use stale
   // inputs or clear already chosen deductions without showing the values.
   if(r)line(f,'أعد الاحتساب ثم راجع التعديلات قبل الحفظ. الاعتماد يتم من قائمة المسودات بعد المزامنة.');
   finish(f,'employee',()=>{
    if(!currentRows.length||previewKey!==key())throw Error('أعد احتساب المسير بعد تغيير الفترة أو الموظفين.');
    return {action:r?'editPayroll':'createPayroll',...(r?{recordId:r.id,expectedVersion:r.version}:{}),title:heading.value,startDate:start.value,endDate:end.value,calculationSystem:system.value,treasuryCode:treasury.value,items:currentRows.map(x=>x.read())};
   });
  }
  function treasuryForm(action){
   const f=form(labels[action]);if(!f)return;
   if(['standaloneDeposit','standaloneWithdrawal'].includes(action)){
    const incoming=action==='standaloneDeposit',kind=incoming?'deposit':'withdrawal';
    const treasury=select(f,'الخزينة',options(bootstrap.treasuries)),contra=select(f,'الحساب المحاسبي المقابل',options(bootstrap.standaloneTreasuryAccounts?.[kind]||[],'code'));
    const date=field(f,'التاريخ','date',today()),amount=field(f,'المبلغ','number'),{currency,rate}=currencyInput(f),party=field(f,incoming?'اسم المودع':'اسم المستفيد','text','',false),notes=field(f,'البيان','text','',false);
    line(f,'يُحفظ سند القبض أو الصرف والقيد وحركة الخزينة معًا. لا يغير هذا المستند ذمة عميل أو مورد.');
    return finish(f,'treasury',()=>({action,treasuryId:treasury.value,contraAccountCode:contra.value,date:date.value,amount:Number(amount.value),currency:currency.value,exchangeRate:Number(rate.value),partyName:party.value,notes:notes.value}));
   }

   const opts=options(bootstrap.treasuries),source=select(f,'من الخزينة',opts),dest=select(f,'إلى الخزينة',opts),date=field(f,'تاريخ العملية','date',today()),amount=field(f,'المبلغ الصادر','number'),{currency,rate}=currencyInput(f),notes=field(f,'البيان','text','',false);
   let get=()=>({});
   if(action==='exchange'){
    const target=select(f,'العملة المستلمة',currencyOptions()),targetAmount=field(f,'المبلغ المستلم','number'),targetRate=field(f,'سعر صرف العملة المستلمة مقابل الشيكل (للتحويل بين عملتين أجنبيتين)','number',1);targetRate.step='any';
    function update(){rate.disabled=false;targetRate.disabled=currency.value==='ILS'||target.value==='ILS';}
    const old=currency.onchange;currency.onchange=()=>{old();update();};target.onchange=update;update();
    get=()=>({destinationCurrency:target.value,destinationAmount:Number(targetAmount.value),...(!targetRate.disabled?{destinationExchangeRate:Number(targetRate.value)}:{})});
   }
   finish(f,'treasury',()=>({action,sourceTreasuryId:source.value,destTreasuryId:dest.value,date:date.value,amount:Number(amount.value),currency:currency.value,exchangeRate:Number(rate.value),notes:notes.value,...get()}));
  }
  function renderRecords(){
   const host=el('financeRecords');host.replaceChildren();
   const groups=section==='treasury'?['treasuryVouchers']:section==='cheques'?['cheques']:['payrollSheets','employeeAdvances','employeeDeductions','employeeIncentives'];
   const names={treasuryVouchers:'سندات الإيداع والسحب المستقلة',cheques:'الشيكات',payrollSheets:'مسيرات الرواتب',employeeAdvances:'السلف',employeeDeductions:'الخصومات',employeeIncentives:'الحوافز'};
   for(const group of groups){
    host.append(node('h3',names[group]));
    const list=records[group]||[];
    if(!list.length){line(host,loading?'جارٍ قراءة المستندات…':'لا توجد نتائج محملة.');continue;}
    const search=node('input');search.placeholder='بحث بالرقم أو الاسم';host.append(search);
    const listBox=node('div');host.append(listBox);
    function draw(){
     listBox.replaceChildren();
     const query=search.value.trim().toLowerCase(),matches=list.filter(r=>[r.id,r.serial,r.chequeNumber,r.sheetNumber,r.title,r.employeeName,r.status,r.drawerName,r.voucherNumber,r.partyName].some(v=>String(v||'').toLowerCase().includes(query)));
     for(const r of matches.slice(0,100)){
      const box=node('div');box.style.cssText='border:1px solid #cdd7e1;padding:8px;margin:6px 0;border-radius:5px';
      box.append(node('strong',(r.serial||r.sheetNumber||r.voucherNumber||r.employeeName||r.partyName||r.id)+(r.chequeNumber?' — '+r.chequeNumber:'')+(r.title?' — '+r.title:'')));
      line(box,(statuses[r.status]||r.status||(r.type==='receipt'?'إيداع':'سحب'))+' • '+(r.amount??r.totalNet??0)+' '+(r.currency||'₪')+' • '+(r.date||r.startDate||'')+(r.remainingAmount!==undefined?' • المتبقي '+r.remainingAmount:''));
      const pdfKind={cheques:'cheque',payrollSheets:'payroll',treasuryVouchers:'treasuryVoucher'}[group];
      if(pdfKind&&r.version>0){
       const pdf=node('button','إرسال PDF إلى Telegram');pdf.type='button';box.append(pdf);
       pdf.onclick=async()=>{if(pdf.disabled)return;pdf.disabled=true;
        try{const result=await api('finance/pdf',{kind:pdfKind,recordId:r.id,expectedVersion:r.version},150000);if(result?.ok!==true)throw Error('PDF_NOT_SENT');msg('تم إرسال الملف إلى المحادثة.','success');}
        catch(error){msg('تعذر إرسال PDF؛ حدّث السجلات وأعد المحاولة. البيانات المالية لم تتغير: '+error.message,'error');}
        finally{pdf.disabled=false;}
       };
      }
      if(group==='cheques'){
       const actions=r.status==='returned'&&r.direction==='incoming'?['reaccept']:(transitions[r.status]||[]);
       for(const a of actions.filter(canCheque))clickable(box,labels[a],()=>chequeForm(a,r));
      }else if(caps().edit){
       let actions=[];
       if(group==='payrollSheets'){if(r.status==='draft')actions=['editPayroll',...(caps().issue?['approvePayroll']:[]),...(caps().remove?['deletePayroll']:[])];else if(r.status==='approved'&&r.employeePostingVersion===3&&caps().receive)actions=['reversePayroll'];}
       else if(group==='employeeAdvances'&&r.status==='pending'&&r.employeePostingVersion===3)actions=r.disbursedImmediately?['updatePlan',...(caps().receive&&r.remainingAmount>0?['repayAdvance']:[])]:['updatePlan','cancelAdvance',...(caps().issue?['disburseAdvance']:[])];
       else if(group==='employeeDeductions'&&r.status==='pending')actions=['cancelDeduction'];
       else if(group==='employeeIncentives'&&r.status==='pending')actions=['cancelIncentive'];
       for(const a of actions)clickable(box,labels[a],()=>employeeForm(a,r));
      }
      listBox.append(box);
     }
     if(matches.length>100)line(listBox,'تظهر أول 100 نتيجة؛ استخدم البحث لتحديد المستند.');
    }
    search.oninput=draw;draw();
   }
  }
  async function refresh(){
   if(loading)return;
   const token=generation,selected=section;loading=true;el('financeHint').textContent='جاري قراءة السجلات المركزية… يمكنك إدخال عملية جديدة أثناء القراءة.';renderRecords();
   try{
    const result=await api('finance/list',{section:selected},10000);
    if(token!==generation)return;records=result.records||{};el('financeHint').textContent='البيانات من PostgreSQL. الحفظ محلي أولًا والترحيل في الخلفية.';
   }catch(error){
    if(token!==generation)return;
    if(error.httpStatus===401||error.httpStatus===403){clearForm();records={};blockLocalAuthorization(error);return;}
    el('financeHint').textContent=isUnavailable(error)?'السيرفر غير متاح. العمليات الجديدة متاحة من البيانات المحفوظة؛ مراجعة السجلات والحسابات تتطلب الاتصال.':'تعذر قراءة المستندات: '+error.message;
   }finally{if(token===generation){loading=false;renderRecords();}}
  }
  async function open(next){
   if(saveBusy)return;
   if(formOpen&&section!==next&&!root.confirm('إلغاء الإدخال غير المحفوظ والانتقال؟'))return;
   const data=await prepareSession();bootstrap=data;
   if(!caps()[next]){msg('هذه الوظيفة غير متاحة لصلاحيات الحساب الحالي، أو يلزم الاتصال لتحميل التحديث.','error');return;}
   generation++;loading=false;
   if(section!==next){section=next;records={};clearForm();}
   el('financeTitle').textContent={cheques:'إدارة الشيكات',employees:'الرواتب والسلف والخصومات',treasury:'الخزائن والإيداع والسحب والعملات'}[section];
   el('financeHint').textContent='الحفظ محلي أولًا. لا تعتبر العملية معتمدة حتى تأكيد PostgreSQL.';
   const buttons=el('financeActions');buttons.replaceChildren();
   if(section==='cheques')for(const a of ['receive','receive_transfer','issue'].filter(canCheque))clickable(buttons,labels[a],()=>chequeForm(a));
   if(section==='employees'&&caps().add)for(const a of ['createPayroll','createAdvance','createDeduction','createIncentive'])clickable(buttons,labels[a],()=>employeeForm(a));
   if(section==='treasury')for(const a of ['standaloneDeposit','standaloneWithdrawal','transfer','exchange'].filter(a=>!a.startsWith('standalone')||caps()[a]))clickable(buttons,labels[a],()=>treasuryForm(a));
   clickable(buttons,'تحديث السجلات',()=>void refresh());
   show('financePanel');renderRecords();void refresh();
  }
  function confirmed(){if(!el('financePanel').classList.contains('hidden')&&!formOpen)void refresh();}
  return {open,confirmed,busy:()=>saveBusy};
 }
 root.TelegramFinance={create};
})(window);
