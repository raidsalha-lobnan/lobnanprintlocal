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

/** Translate a blocked durable/atomic accounting save into an actionable
 * message displayed INSIDE the customer dialog, not behind its backdrop. */
export function describePartySaveFailure(error:unknown):string{
  const code=String(error instanceof Error?error.message:error??'');
  if(/PARTY_OPENING_RECONCILE_FIRST/.test(code))
    return 'لم يُعتمد تعديل الرصيد: توجد أرصدة افتتاحية سابقة تحتاج مطابقة وترحيل موثّق إلى الأستاذ أولاً. راجع مسؤول النظام؛ لم تتغير القيود أو البيانات.';
  if(/PARTY_OPENING_CONTROL_GAP_NOT_EXACT|PARTY_OPENING_LEDGER_BASELINE_REVIEW|PARTY_OPENING_EQUITY_CONFLICT|PARTY_OPENING_LEGACY_EVIDENCE_REVIEW|PARTY_OPENING_POSTED_AMOUNT_CHANGED/.test(code))
    return 'لم يُحفظ تعديل الرصيد: كشف النظام اختلافاً محاسبياً بين الأرصدة والقيود السابقة. يلزم مراجعة المطابقة المحاسبية، ولا ينبغي إعادة إنشاء الفاتورة أو تعديل الرصيد يدوياً.';
  if(/توجد عمليات محلية بانتظار المزامنة|PARTY_OPENING_WAIT_FOR_SYNC/.test(code))
    return 'تعذّر تعديل الرصيد الافتتاحي لوجود عمليات محلية غير متزامنة. أكمل المزامنة وافحص أي تعارضات قبل إعادة المحاولة؛ بيانات العميل لم تُعتمد بهذا الطلب.';
  if(/PARTY_OPENING_ADMIN_REQUIRED|تعديل الرصيد الافتتاحي يتطلب صلاحية/.test(code))
    return 'تعديل الرصيد الافتتاحي عملية محاسبية تتطلب صلاحية مدير النظام وصلاحيات المحاسبة والإضافة والتعديل. اطلب اعتمادها من المسؤول.';
  if(/PARTY_OPENING_CORRECTION_DATE_OR_AMOUNT_INVALID|PARTY_OPENING_CORRECTION_INVALID|PARTY_OPENING_CLASSIFICATION_REQUIRED|PARTY_OPENING_REQUEST_INVALID/.test(code))
    return 'لم يُحفظ الرصيد الافتتاحي: راجع تاريخ الرصيد ونوع الحساب (مدين أو دائن)، وتأكد أن الحساب مؤهل للترحيل المحاسبي.';
  if(/PURCHASE_CONCURRENT_MODIFICATION_REOPEN|LOCAL_SYNC_CONFLICT|REVISION_CONFLICT/.test(code))
    return 'تغيرت بيانات هذا العميل في عملية أو جهاز آخر. لم نكتب فوق النسخة الأحدث؛ أعد فتح ملف العميل وراجع القيم قبل الحفظ.';
  if(/LOCAL_REPOSITORY_NOT_INITIALIZED|INDEXEDDB|QUOTA|STORAGE/.test(code))
    return 'تعذّر تأكيد الحفظ المحلي على هذا الجهاز. أبقِ النافذة مفتوحة ولا تمسح بيانات المتصفح، وتحقق من التخزين المحلي واتصال المستودع.';
  if(/PARTY_PROFILE_FIELD_NOT_ALLOWED|PARTY_PROFILE_INVALID|PARTY_PROFILE_NOT_EDITABLE|PARTY_TYPE_IMMUTABLE/.test(code))
    return 'لا يمكن حفظ تغييرات الحساب الحالية: يوجد حقل غير صالح أو نوع حساب محمي. راجع بيانات العميل وحدد الحساب الصحيح.';
  const detail=code.trim().slice(0,300);
  return 'تعذّر حفظ التعديلات. لم يتم تأكيد الحفظ المحلي. '+(detail?'التفاصيل: '+detail:'يرجى مراجعة حالة قاعدة البيانات والمحاولة بعد حل السبب.');
}
