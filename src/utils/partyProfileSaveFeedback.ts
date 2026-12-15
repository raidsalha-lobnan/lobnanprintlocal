/** Validation for visible customer financial form fields. Never coerce an
 * empty, malformed or high-precision opening balance to zero. */
export function parsePartyMoneyInput(value:string,fieldName:string):number{
  const digits=String(value??'').trim()
    .replace(/[٠-٩]/g,ch=>String(ch.charCodeAt(0)-0x660))
    .replace(/[۰-۹]/g,ch=>String(ch.charCodeAt(0)-0x6f0))
    .replace(/٫/g,'.');
  if(!/^\d+(?:\.\d{1,2})?$/.test(digits)){
    throw Error(fieldName+': أدخل مبلغاً صحيحاً غير سالب، بحد أقصى منزلتين عشريتين (مثال: 1500.25). لا تستخدم فواصل الآلاف.');
  }
  const amount=Number(digits),minor=Math.round(amount*100);
  if(!Number.isFinite(amount)||!Number.isSafeInteger(minor)||
     Math.abs(amount*100-minor)>0.00001){
    throw Error(fieldName+': المبلغ خارج الحدود المالية المسموحة.');
  }
  return minor/100;
}

/** Extract only the stable, documented rejection code; never surface raw
 * server responses or arbitrary data in the customer form. */
export function partySaveFailureCode(error:unknown):string|null{
  const value=String(error instanceof Error?error.message:error??'');
  const match=value.match(/\b(?:PARTY_OPENING|PARTY_PROFILE|LOCAL_SYNC|REVISION)_[A-Z0-9_]+\b/);
  return match?.[0]??null;
}

/** Translate a blocked durable/atomic accounting save into a specific Arabic
 * reason with its exact machine code, to distinguish unrelated ledger faults. */
export function describePartySaveFailure(error:unknown):string{
  const code=String(error instanceof Error?error.message:error??'');
  const reason=partySaveFailureCode(error);
  const display=(message:string)=>reason?message+' رمز السبب: '+reason:message;
  if(reason==='PARTY_OPENING_EQUITY_CONFLICT')
    return display('لم يُحفظ الرصيد: تعارض في حساب موازنة الأرصدة الافتتاحية 3190 أو في قيوده/رصيده/تعريفه. يلزم معرفة موضع التعارض؛ لم يتم تسجيل المبلغ.');
  if(reason==='PARTY_OPENING_LEDGER_BASELINE_REVIEW')
    return display('لم يُحفظ الرصيد: اكتشف النظام اختلافاً محاسبياً بين رصيد حساب الذمم 1201 أو 2101 ومجموع قيود الأستاذ المقابلة. قد تكون قيوداً سابقة غير مرتبطة بهذا العميل؛ لم يتم تعديل بياناته.');
  if(reason==='PARTY_OPENING_LEGACY_EVIDENCE_REVIEW')
    return display('لم يُحفظ الرصيد: توجد بيانات إثبات افتتاحية سابقة غير مكتملة أو متعارضة، ويجب تحديد السجل المقصود قبل أي تسجيل جديد.');
  if(reason==='PARTY_OPENING_POSTED_AMOUNT_CHANGED')
    return display('لم يُحفظ الرصيد: توجد قيمة افتتاحية سبق ترحيلها وتختلف عن القيمة المسجلة حالياً في بيانات حساب؛ لن يسمح البرنامج بتكرارها.');
  if(reason==='PARTY_OPENING_CONTROL_GAP_NOT_EXACT')
    return display('لم يُحفظ الرصيد: مجموع أرصدة العملاء أو الموردين لا يطابق حساب الذمم المقابل. الفروق السابقة تحتاج تشخيصاً مستقلاً؛ لم يُنفّذ هذا التعديل.');
  if(reason==='PARTY_OPENING_RECONCILE_FIRST')
    return display('لم يُحفظ الرصيد: يوجد رصيد افتتاحي سابق لم تتم مطابقته مع إثباته المحاسبي، وقد لا يخص هذا العميل.');
  if(reason==='PARTY_OPENING_ALREADY_POSTED')
    return display('تعذر تكرار عملية الرصيد: سبق تسجيل معرّف عملية افتتاحية مماثلة؛ راجع اعتمادها قبل إعادة الحفظ.');
  if(reason==='PARTY_OPENING_NOTHING_TO_POST')
    return display('لم تُسجل عملية جديدة لأن الرصيد الافتتاحي المطلوب يساوي الرصيد المسجل بالفعل.');
  if(/توجد عمليات محلية بانتظار المزامنة|PARTY_OPENING_WAIT_FOR_SYNC/.test(code))
    return display('تعذّر تعديل الرصيد الافتتاحي لوجود عمليات محلية غير متزامنة. افحص التعارضات وأكمل المزامنة قبل إعادة المحاولة.');
  if(/PARTY_OPENING_ADMIN_REQUIRED|تعديل الرصيد الافتتاحي يتطلب صلاحية/.test(code))
    return display('تعديل الرصيد الافتتاحي يتطلب صلاحية مدير النظام وصلاحيات المحاسبة والإضافة والتعديل.');
  if(/PARTY_OPENING_CORRECTION_DATE_OR_AMOUNT_INVALID|PARTY_OPENING_CORRECTION_INVALID|PARTY_OPENING_CLASSIFICATION_REQUIRED|PARTY_OPENING_REQUEST_INVALID/.test(code))
    return display('لم يُحفظ الرصيد الافتتاحي: راجع تاريخ الرصيد ونوع الحساب (مدين أو دائن)، وتأكد أن الحساب مؤهل للترحيل المحاسبي.');
  if(/PURCHASE_CONCURRENT_MODIFICATION_REOPEN|LOCAL_SYNC_CONFLICT|REVISION_CONFLICT/.test(code))
    return display('تغيرت بيانات هذا العميل في عملية أو جهاز آخر. لم نكتب فوق النسخة الأحدث؛ أعد فتح العميل وراجع بياناته.');
  if(/LOCAL_REPOSITORY_NOT_INITIALIZED|INDEXEDDB|QUOTA|STORAGE/.test(code))
    return display('تعذّر تأكيد الحفظ المحلي. أبقِ النافذة مفتوحة ولا تمسح بيانات المتصفح؛ تحقق من التخزين المحلي.');
  if(/PARTY_PROFILE_FIELD_NOT_ALLOWED|PARTY_PROFILE_INVALID|PARTY_PROFILE_NOT_EDITABLE|PARTY_TYPE_IMMUTABLE/.test(code))
    return display('لا يمكن حفظ تغييرات الحساب الحالية: يوجد حقل غير صالح أو نوع حساب محمي.');
  const detail=code.trim().slice(0,200);
  return display('تعذّر حفظ التعديلات ولم يتم تأكيد الحفظ المحلي. '+(detail?'التفاصيل: '+detail:'افحص الاتصال والمزامنة.'));
}
