import type {Invoice} from '../types';
import type {UnifiedRepository} from '../sync-next/repository';
import {invoiceEditSignature} from '../utils/invoiceEditSignature';

/**
 * An approved invoice is editable only from its CONFIRMED local snapshot,
 * checked against its authoritative PostgreSQL record whenever online.
 * In particular, a newly posted draft may still have its temporary number;
 * opening that optimistic React object would generate a false concurrency conflict.
 *
 * This is a targeted read-only check, not an implicit server update or a retry
 * of any financial operation. Revision version checks remain in the save path.
 */
export async function verifiedPosInvoiceEditBaseline(
  repository:Pick<UnifiedRepository,'getLocalDb'|'getAuthoritativeInvoiceBaseline'>,
  invoiceId:string,
  isOnline:boolean,
  verificationTimeoutMs=8000
):Promise<Invoice>{
  if(!invoiceId)throw Error('POS_EDIT_INVOICE_ID_REQUIRED');
  const local=repository.getLocalDb();
  const readSnapshot=async()=>{
    if(typeof local.invoiceEditSnapshot==='function')return local.invoiceEditSnapshot(invoiceId);
    const [record,commands]=await Promise.all([local.confirmedInvoice(invoiceId),local.pending()]);
    return {record,pending:commands.some(cmd=>cmd.changes.some(c=>c.entity==='invoices'&&c.id===invoiceId))};
  };
  const {record:first,pending}=await readSnapshot();
  if(pending)throw Error('POS_EDIT_PENDING_INVOICE_SYNC');
  if(!first?.value||!Number.isSafeInteger(first.version)||first.version<1)
    throw Error('POS_EDIT_AWAITING_OFFICIAL_INVOICE');
  if(isOnline){
    // A stalled network request must not leave the cashier stuck forever
    // with a disabled retry button. Timeout is a read-only failure: the local
    // confirmed snapshot is NOT silently treated as a verified server edit.
    let deadline:ReturnType<typeof setTimeout>|undefined;
    const official=await Promise.race([
      repository.getAuthoritativeInvoiceBaseline(invoiceId),
      new Promise<never>((_,reject)=>{
        deadline=setTimeout(()=>reject(Error('POS_EDIT_VERIFICATION_TIMEOUT')),
          verificationTimeoutMs);
      })
    ]).finally(()=>{if(deadline)clearTimeout(deadline);});
    if(official.version!==first.version ||
       invoiceEditSignature(official.value as unknown as Invoice)!==
         invoiceEditSignature(first.value as unknown as Invoice))
      throw Error('POS_EDIT_WAIT_FOR_AUTHORITATIVE_SNAPSHOT');
  }
  // Recheck after the network call: an ACK could have changed the local
  // invoice while we were awaiting PostgreSQL.
  const {record:latest,pending:nowPending}=await readSnapshot();
  if(!latest?.value||latest.version!==first.version ||
     invoiceEditSignature(latest.value as unknown as Invoice)!==
       invoiceEditSignature(first.value as unknown as Invoice))
    throw Error('POS_EDIT_BASELINE_CHANGED_DURING_OPEN');
  if(nowPending)
    throw Error('POS_EDIT_PENDING_INVOICE_SYNC');
  return latest.value as unknown as Invoice;
}

export function posInvoiceEditOpeningMessage(error:unknown):string{
  const reason=String(error instanceof Error?error.message:error);
  if(/POS_EDIT_PENDING_INVOICE_SYNC|INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST/.test(reason))
    return 'الفاتورة معتمدة محلياً لكن مزامنة إنشائها أو تعديلها لم تكتمل بعد. لا يمكن تحريرها قبل تأكيد PostgreSQL. لن ننشئ فاتورة ثانية؛ اضغط إعادة التحقق بعد اكتمال المزامنة.';
  if(/POS_EDIT_AWAITING_OFFICIAL_INVOICE|INVOICE_NOT_VISIBLE_IN_POSTGRES_SNAPSHOT/.test(reason))
    return 'الفاتورة لم تظهر بعد كسجل معتمد قابل للتحرير. احتفظ بمدخلاتك وتحقق من سجل الفواتير، ثم أعد التحقق من المزامنة.';
  if(/POS_EDIT_WAIT_FOR_AUTHORITATIVE_SNAPSHOT|POS_EDIT_BASELINE_CHANGED_DURING_OPEN/.test(reason))
    return 'وصل تحديث للفاتورة أو رقمها الرسمي أثناء فتحها. منعنا تحرير نسخة قديمة؛ أعد التحقق لفتح النسخة المعتمدة الجديدة دون استبدال بيانات خادم آخر.';
  if(/POS_EDIT_VERIFICATION_TIMEOUT/.test(reason))
    return 'انتهت مهلة التحقق من نسخة PostgreSQL. لم يُجر أي تعديل أو قيد مالي. افحص الاتصال واضغط «إعادة التحقق»، أو ألغِ فتح الفاتورة لتعود الكتابة في الكاشير.';
  if(/LOCAL_REPOSITORY_NOT_INITIALIZED/.test(reason))
    return 'مستودع المزامنة المحلي غير جاهز. لن نفتـح فاتورة معتمدة للتعديل قبل فحص سلامة البيانات.';
  return 'تعذّر التحقق من نسخة الفاتورة المعتمدة في PostgreSQL. لم يُنفّذ أي تعديل أو إعادة ترحيل. افحص الاتصال وصلاحية الوصول ثم أعد التحقق. '+reason.slice(0,200);
}

// Browsing consumes only one consistent local transaction. The later server
// check can report a conflict but must never reload a form the user is typing in.
export async function localPosInvoiceForEditor(
  repo:Pick<UnifiedRepository,'getLocalDb'>, id:string
){
  const {record,pending}=await repo.getLocalDb().invoiceEditSnapshot(id);
  if(pending)throw Error('POS_EDIT_PENDING_INVOICE_SYNC');
  const invoice=record?.value as unknown as Invoice;
  if(!id||!record||!Number.isSafeInteger(record.version)||record.version<1||
     !invoice||invoice.id!==id||!invoice.invoiceNumber||/^TEMP-/i.test(invoice.invoiceNumber))
    throw Error('POS_EDIT_AWAITING_OFFICIAL_INVOICE');
  return {invoice,version:record.version};
}

export function assertOpenedInvoice(invoice:Invoice,version:number,signature:string,openedVersion:number){
  if(version!==openedVersion||invoiceEditSignature(invoice)!==signature)
    throw Error('INVOICE_CONCURRENT_MODIFICATION_REOPEN');
}
