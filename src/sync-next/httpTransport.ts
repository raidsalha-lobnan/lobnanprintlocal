import {isVoucherAmendmentIntent,voucherAmendmentRequest,completeVoucherAmendmentReceipt} from './voucherAmendmentIntent';
import {downloadVerifiedAccountSnapshot,type AccountBootstrapProgress,type BootstrapManifest,type BootstrapPage} from './accountBootstrapPages';
import {validateAuditReply,type AuditEntity,type AuditRef,type AuditReply} from './documentAudit';
import {matchesCommittedAtomicPosReceipt} from './atomicReceiptProof';
import {isNewAtomicPosSale} from './atomicRecoveryPolicy';
import type {RecoveryInspection} from './documentRecovery';
import type {VersionedChange} from './types';
import {VersionConflict, PermanentSyncError, type ServerCursor, type ServerEvent, type SyncCommand, type CommitReceipt, type StoredRecord, type RecordVersion} from './types';
import type {Invoice} from '../types';
import {verifyPosEditReceipt} from '../utils/posEditReceiptVerification';
import type {SyncTransport} from './coordinator';
import type {ManualJournalLedgerReadinessReport} from './manualJournalLedgerReadiness';
import type {SubledgerAuditCountReport} from './subledgerAuditCounts';
import type {SettingsReceiptProof,VerifiedSettingsReceipt} from './settingsPatch';
import {secureLoginEnabled,getCurrentSessionActorId,getCurrentSessionToken,authHeaders,invalidateSession,waitForLoginCheck} from '../services/secureAuth';
import {fetchWithSyncDeadline,deadlineForSyncPath} from './requestDeadline';
import {isSyncTrafficMeasurementActive,recordSyncTraffic} from './syncTrafficMeter';
import {headPollDelayMs} from './headPollBudget';

/**
 * In-memory server capability negotiated through the EXISTING lightweight
 * /head check. No extra probe and no persisted flags. Older SQL servers keep
 * the current receipt/bootstrap code path with identical network requests.
 */
const receiptContextCapabilities=new Map<string,boolean>();

/** Compatibility export: runtime config is managed centrally by data/activeDataSource. */
export {URL_KEY,TOKEN_KEY,WORKSPACE_KEY,getLocalSyncConfig} from '../data/activeDataSource';
export class LocalHttpSyncTransport implements SyncTransport {
  private stopped=false;
  private gzipPushCapability:Promise<boolean>|null=null;
  constructor(private url:string, private token:string, readonly workspaceId:string,private readonly ownerActorId?:string){}
  private async request<T>(path:string, options:RequestInit={}):Promise<T> {
    // In-memory measurement is OFF until explicitly started in the sync audit
    // screen. No extra request, full-database download, device storage, queue
    // or customer-identifying payload is created by this observer.
    const measuring=isSyncTrafficMeasurementActive();
    const uploadBytes=measuring&&typeof options.body==='string'
      ?new TextEncoder().encode(options.body).byteLength:0;
    const measure=(status:number,data?:unknown,responseHeaders?:Headers)=>{
      if(!measuring)return;
      let downloadedJsonBytes=0;
      if(data!==undefined){
        try{downloadedJsonBytes=new TextEncoder().encode(JSON.stringify(data)).byteLength;}
        catch{/* Malformed response is counted as an error without payload bytes. */}
      }
      // Content-Length is CORS-safelisted when supplied. Fetch has ALREADY
      // decoded gzip, so decoded JSON bytes and reported HTTP body bytes
      // are deliberately separate counters. Missing headers are NOT guessed.
      const declared=responseHeaders?.get('content-length');
      const size=declared!==null&&declared!==undefined&&
        /^(0|[1-9][0-9]*)$/.test(declared)?Number(declared):NaN;
      const hasBodyLength=Number.isSafeInteger(size)&&size>=0;
      const isGzip=String(responseHeaders?.get('content-encoding')||'')
        .trim().toLowerCase()==='gzip';
      recordSyncTraffic({path,status,uploadedJsonBytes:uploadBytes,
        downloadedJsonBytes,
        ...(hasBodyLength?{reportedHttpBodyBytes:size,gzipEncoded:isGzip}:{})});
    };
    const initialActor=secureLoginEnabled()?getCurrentSessionActorId():'';
    if(this.ownerActorId&&initialActor!==this.ownerActorId)throw Error('SESSION_LOGIN_REQUIRED');
    if(secureLoginEnabled())await waitForLoginCheck();
    if(secureLoginEnabled()&&initialActor!==getCurrentSessionActorId())throw Error('SESSION_LOGIN_REQUIRED');
    const sentToken=secureLoginEnabled()?getCurrentSessionToken():this.token;
    let response:Response;
    try{
      response=await fetchWithSyncDeadline(`${this.url}/api/v1/${path}`,{
        ...options, headers:{...authHeaders(this.url,sentToken),'Content-Type':'application/json',...options.headers},cache:'no-store'
      },deadlineForSyncPath(path));
    }catch(error){measure(0);throw error;}
    if(secureLoginEnabled()&&(response.status===401||
       (response.status===403&&path.startsWith('auth/directory?')))){
      invalidateSession(sentToken);
      throw Error('SESSION_LOGIN_REQUIRED');
    }
    // A tunnel/proxy can return HTML instead of JSON for HTTP 413.
    // Preserve that exact status so push() can choose chunked transport
    // rather than mislabeling the error as INVALID_SERVER_REPLY.
    if(!response.ok&&response.status===413){measure(413,undefined,response.headers);throw new Error('LOCAL_SYNC_HTTP_413');}
    let data:any;
    try {data=await response.json();} catch {measure(response.status,undefined,response.headers);throw new Error('INVALID_SERVER_REPLY');}
    measure(response.status,data,response.headers);
    if(!response.ok){
      if(response.status===409 && data.code==='VERSION_CONFLICT' && data.detail){
        const d=data.detail;
        throw new VersionConflict(d.entity,d.id,d.expectedVersion,d.actualVersion);
      }
      if(response.status===401){
        // Token expiry requires re-login, NOT permanent rejection of offline work.
        throw new Error('SESSION_LOGIN_REQUIRED');
      }
      if(response.status===409&&data.code==='INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION'){
        const audit=data.detail?.diagnosis||{};
        const number=String(data.detail?.invoiceNumber||'الفاتورة المحددة');
        const hasCounts=Number.isSafeInteger(audit.salesJournalCount)&&Number.isSafeInteger(audit.cogsJournalCount);
        const sales=hasCounts?audit.salesJournalCount:0;
        const costs=hasCounts?audit.cogsJournalCount:0;
        const suspicious=Number(audit.stockMovementsWithUnverifiedDateOrOwner??0);
        const reason=hasCounts&&sales===0
          ?'لا يوجد قيد مبيعات مربوط بالمعرّف الداخلي لهذه الفاتورة'
          :'السجل المحاسبي التاريخي غير متطابق مع الفاتورة المعتمدة';
        const counts=hasCounts?' (قيود المبيعات: '+sales+'، قيود التكلفة: '+costs+').':'.';
        const stock=suspicious>0
          ?' وتوجد '+suspicious+' حركة مخزون لا يمكن إثبات تبعيتها للفاتورة بسبب تاريخها أو معرّفها.'
          :'';
        throw new PermanentSyncError(
          'هذه الفاتورة ('+number+') تحتاج مطابقة محاسبية قبل السماح بتعديل مالي. '+
          reason+counts+stock+
          ' لم يعتمد الخادم هذا التعديل ولم ينشئ قيدًا جديدًا. '+
          'الرجاء مراجعة القيود وحركات المخزون المرتبطة بمعرّف الفاتورة واعتماد تسوية موثّقة. '+
          'لا تكرر الحفظ ولا تعِد إنشاء الفاتورة.'
        );
      }
      // These errors describe different problems. In particular, a posted
      // invoice's accounting safeguard is not an employee permission problem.
      if(data.code==='ENTITY_PERMISSION_DENIED'){
        const d=data.detail||{};
        const section=String(d.entity||'السجل');
        const operation=d.operation==='add'?'الإضافة':'التعديل';
        const role=String(d.roleId||'غير محدد');
        const needed=String(d.requiredPermission||'غير معروف');
        throw new PermanentSyncError(
          'ENTITY_PERMISSION_DENIED: رفض خادم PostgreSQL '+operation+
          ' في '+section+'. حساب المستخدم الحالي لا يملك الصلاحية المطلوبة ('+
          needed+') ضمن الدور '+role+
          '. يجب أن يحدّث مدير النظام صلاحيات هذا الحساب أو القسم من شاشة الإدارة؛ لا تُكرّر العملية بحساب آخر.'
        );
      }
      if(data.code==='OFFICIAL_INVOICE_REQUIRES_FINANCIAL_REVISION'){
        throw new PermanentSyncError(
          'OFFICIAL_INVOICE_REQUIRES_FINANCIAL_REVISION: هذه فاتورة معتمدة، '+
          'وتعديل مبلغها أو أصنافها يحتاج أمر تصحيح محاسبي مركزي بدلاً من حفظ نسخة فاتورة مباشرة. '+
          'لم يُكتب أي قيد جديد، ولا يجب إعادة إنشاء الفاتورة.'
        );
      }
      if(data.code==='ENTITY_SERIAL_ALREADY_USED'){
        const d=data.detail||{};
        throw new PermanentSyncError(
          'ENTITY_SERIAL_ALREADY_USED: كود السجل ('+String(d.field||'code')+
          ') مستخدم بالفعل في PostgreSQL للسجل '+String(d.existingId||'آخر')+
          '. إذا كان الكود مقترحًا تلقائيًا، يجب أن يخصص الخادم كودًا جديدًا، '+
          'ولا تُغيّر المعرّف الداخلي للسجل أو ترسل نسخة أخرى قبل مراجعة طابور الجهاز.'
        );
      }
      if(data.code==='ENTITY_SERIAL_IMMUTABLE'){
        throw new PermanentSyncError(
          'ENTITY_SERIAL_IMMUTABLE: معرّف أو كود أو فئة السجل المعتمد لا يمكن تغييرها '+
          'أثناء التعديل العادي. يجب الاحتفاظ برقم السجل الداخلي ومطابقة النسخة المعتمدة مع طابور الجهاز.'
        );
      }
      if(path.startsWith('push/chunks')&&response.status===409&&data.code==='SYNC_PARTS_INCOMPLETE')
        throw new Error('SYNC_PARTS_INCOMPLETE: ستتم إعادة المحاولة بنفس معرّف العملية.');
      if(response.status===403||response.status===422||response.status===409){
        const reviewDetail=data.detail?.manualReviewRequired
          ?'مراجعة مطلوبة للفاتورة '+String(data.detail?.invoiceNumber||'')+
           ' — القيود: '+(data.detail?.linkedJournalIds||[]).slice(0,12).join(', ')+
           ' — حركات المخزون: '+(data.detail?.linkedStockMovementIds||[]).slice(0,12).join(', ')
          :'';
        const detail=[reviewDetail,data.detail?.reason,data.detail?.legacyReason,
          data.detail?.field,data.detail?.itemId,data.detail?.id]
          .filter((value):value is string=>typeof value==='string'&&value.length>0)
          .slice(0,3).map(value=>value.slice(0,180)).join(' | ');
        throw new PermanentSyncError(`${data.code || 'REJECTED'}: ${response.status}${detail?' — '+detail:''}`);
      }
      throw new Error(`LOCAL_SYNC_HTTP_${response.status}`);
    }
    if(this.ownerActorId&&getCurrentSessionActorId()!==this.ownerActorId)throw Error('SESSION_LOGIN_REQUIRED');
    return data as T;
  }
  async supportsLegacyInvoiceDeleteRecovery():Promise<boolean>{
    const state=await this.request<{ok?:boolean;features?:{legacyInvoiceDeleteRecoveryV1?:boolean}}>('health');
    return state.ok===true && state.features?.legacyInvoiceDeleteRecoveryV1===true;
  }
  async supportsPartyOpeningRebase():Promise<boolean>{
    const state=await this.request<{ok?:boolean;features?:{partyOpeningRebaseV1?:boolean}}>('health');
    return state.ok===true&&state.features?.partyOpeningRebaseV1===true;
  }
  async supportsAtomicPosRebase():Promise<boolean>{
    const state=await this.request<{ok?:boolean;features?:{atomicPosRebaseV1?:boolean}}>('health');
    return state.ok===true && state.features?.atomicPosRebaseV1===true;
  }
  async checkSettingsReceipts(proofs:SettingsReceiptProof[]):Promise<VerifiedSettingsReceipt[]> {
    if(!proofs.length)return [];
    const result=await this.request<{receipts:VerifiedSettingsReceipt[]}>(
      'receipts/check?workspace='+encodeURIComponent(this.workspaceId),
      {method:'POST',body:JSON.stringify({proofs})}
    );
    return Array.isArray(result.receipts)?result.receipts:[];
  }
  async checkAtomicPosReceipts(proofs:SettingsReceiptProof[]):Promise<CommitReceipt[]> {
    if(!proofs.length)return [];
    const result=await this.request<{receipts:CommitReceipt[]}>(
      'pos/receipts/check?workspace='+encodeURIComponent(this.workspaceId),
      {method:'POST',body:JSON.stringify({proofs})}
    );
    return Array.isArray(result.receipts)?result.receipts:[];
  }
  private async chunkedPushVersion():Promise<0|1|2>{
    const state=await this.request<{ok?:boolean;features?:{pushChunksV1?:boolean;pushChunksV2?:boolean}}>('health');
    return state.ok!==true?0:state.features?.pushChunksV2===true?2:state.features?.pushChunksV1===true?1:0;
  }
  private supportsGzipPush():Promise<boolean>{
    // Negotiation is per transport instance, not persisted across server changes.
    if(!this.gzipPushCapability){
      this.gzipPushCapability=this.request<{ok?:boolean;features?:{gzipPushV1?:boolean}}>('health')
        .then(state=>state.ok===true&&state.features?.gzipPushV1===true)
        .catch(()=>false);
    }
    return this.gzipPushCapability;
  }
  private async gzipPushBody(raw:string):Promise<Blob|null>{
    if(typeof CompressionStream!=='function')return null;
    if(!(await this.supportsGzipPush()))return null;
    try{
      const compressed=await new Response(
        new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))
      ).blob();
      // Leave small or incompressible bodies on the original proven path.
      if(compressed.size>=new TextEncoder().encode(raw).length*0.9)return null;
      return compressed;
    }catch{return null;}
  }
  private async pushChunked(commandId:string,raw:string,version:1|2):Promise<CommitReceipt>{
    const bytes=new TextEncoder().encode(raw);
    const partBytes=192*1024;
    const totalParts=Math.ceil(bytes.length/partBytes);
    if(bytes.length>24_000_000||totalParts<1||totalParts>128)
      throw new Error('SYNC_CHUNKED_TRANSACTION_EXCEEDS_SAFE_LIMIT: تجاوزت العملية الحد الآمن لنقل البيانات (24 MB). راجع حجم الصور دون حذف أو تقسيم القيود.');
    const actor=secureLoginEnabled()?getCurrentSessionActorId():'';
    if(!crypto?.subtle)throw new Error('SYNC_CHUNKED_CRYPTO_UNAVAILABLE');
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const sha256=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
    const workspace=encodeURIComponent(this.workspaceId);
    // V2 isolates each immutable payload by digest, including older V1 partial
    // uploads. The actual accounting request ID is preserved inside the body.
    const stagingId=version===2?'v2-'+sha256:commandId;
    const assertActor=()=>{
      if(secureLoginEnabled()&&(!actor||getCurrentSessionActorId()!==actor))
        throw Error('SESSION_LOGIN_REQUIRED');
    };
    const manifest={commandId:stagingId,sha256,totalParts};
    const received=new Set<number>();
    if(version===2){
      assertActor();
      const state=await this.request<{received:number[]}>('push/chunks/v2/status?workspace='+workspace,{
        method:'POST',body:JSON.stringify(manifest)
      });
      if(!Array.isArray(state?.received)||state.received.some(i=>!Number.isSafeInteger(i)||i<0||i>=totalParts))
        throw Error('SYNC_PART_STATUS_INVALID');
      for(const index of state.received)received.add(index);
    }
    for(let index=0;index<totalParts;index++){
      if(received.has(index))continue;
      const slice=bytes.subarray(index*partBytes,Math.min(bytes.length,(index+1)*partBytes));
      // btoa requires a binary string; process in small blocks to avoid
      // stack limits on mobile browsers. No data is altered or removed.
      let binary='';
      for(let offset=0;offset<slice.length;offset+=0x8000)
        binary+=String.fromCharCode(...slice.subarray(offset,offset+0x8000));
      assertActor();
      await this.request('push/chunks?workspace='+workspace,{
        method:'POST',body:JSON.stringify({
          commandId:stagingId,sha256,totalParts,index,dataBase64:btoa(binary)
        })
      });
    }
    assertActor();
    return this.request<CommitReceipt>((version===2?'push/chunks/v2/commit':'push/chunks/commit')+'?workspace='+workspace,{
      method:'POST',body:JSON.stringify(manifest)
    });
  }
  async inspectDocumentRecovery(commandId:string,original:VersionedChange):Promise<RecoveryInspection>{
    const result=await this.request<RecoveryInspection>('documents/recovery/inspect?workspace='+encodeURIComponent(this.workspaceId),{
      method:'POST',body:JSON.stringify({commandId,original})
    });
    if(typeof result?.committed!=='boolean'||(result.record&&(
      result.record.id!==original.id||result.record.entity!==original.entity||
      !Number.isSafeInteger(result.record.version)||result.record.version<1)))
      throw Error('INVALID_DOCUMENT_RECOVERY_INSPECTION');
    return result;
  }
  async push(cmd:SyncCommand):Promise<CommitReceipt>{
    const assertOwner=()=>{
      if(secureLoginEnabled()&&cmd.actorId&&getCurrentSessionActorId()!==cmd.actorId)
        throw Error('SESSION_LOGIN_REQUIRED');
    };
    assertOwner();
    if(isVoucherAmendmentIntent(cmd)){
      const request=voucherAmendmentRequest(cmd);
      if(!request||!cmd.actorId||!secureLoginEnabled()||cmd.documentRecovery||cmd.invoiceRevision||cmd.atomicInvoiceId||cmd.settlementDateCorrection)throw new PermanentSyncError('INVALID_VOUCHER_AMENDMENT_INTENT');
      const state=await this.request<{features?:{voucherAmendmentsV1?:boolean}}>('health');
      if(!state.features?.voucherAmendmentsV1)throw Error('VOUCHER_AMENDMENT_SERVER_UPDATE_REQUIRED: بقي التصحيح محفوظًا محليًا دون تغيير الأرصدة.');
      assertOwner();
      const receipt=await this.request<CommitReceipt>('vouchers/amend?workspace='+encodeURIComponent(this.workspaceId),{method:'POST',body:JSON.stringify(request)});
      if(receipt.commandId!==cmd.id||!await completeVoucherAmendmentReceipt(cmd,receipt.changes))throw new PermanentSyncError('VOUCHER_AMENDMENT_RECEIPT_INCOMPLETE');
      return receipt;
    }
    if(cmd.documentRecovery){
      // Never downgrade a corrected request into unguarded ordinary push.
      const state=await this.request<{features?:{documentRecoveryV1?:boolean}}>('health');
      if(!state.features?.documentRecoveryV1)throw Error('DOCUMENT_RECOVERY_SERVER_UPDATE_REQUIRED: يلزم تحديث خادم PostgreSQL. بقي التصحيح محفوظًا محليًا.');
      assertOwner();
      if(!cmd.invoiceRevision){
        const wire={id:cmd.id,workspaceId:cmd.workspaceId,changes:cmd.changes,...(cmd.atomicInvoiceId?{atomicInvoiceId:cmd.atomicInvoiceId}:{})};
        const body=JSON.stringify({original:cmd.documentRecovery.original,command:wire});
        if(new TextEncoder().encode(body).length>6_000_000)throw new PermanentSyncError('DOCUMENT_RECOVERY_PAYLOAD_TOO_LARGE_REVIEW_REQUIRED');
        const receipt=await this.request<CommitReceipt>('documents/recover?workspace='+encodeURIComponent(this.workspaceId),{method:'POST',body});
        const original=cmd.documentRecovery.original;
        if(receipt.commandId!==cmd.id||!receipt.changes?.some(c=>c.entity===original.entity&&c.id===original.id&&c.value&&c.version>0)||
           (isNewAtomicPosSale(cmd)&&!matchesCommittedAtomicPosReceipt(cmd,receipt)))
          throw new PermanentSyncError('DOCUMENT_RECOVERY_RECEIPT_MISMATCH');
        return receipt;
      }
    }
    if(cmd.settlementDateCorrection){
      // An older server must NOT receive a corrected request through normal
      // push: only the new transactional evidence check may post it.
      try{
        return await this.request<CommitReceipt>('vouchers/recover-date?workspace='+encodeURIComponent(this.workspaceId),{
          method:'POST',body:JSON.stringify({
            originalDate:cmd.settlementDateCorrection.originalDate,
            command:{id:cmd.id,workspaceId:cmd.workspaceId,changes:cmd.changes}
          })
        });
      }catch(error){
        if(error instanceof Error&&error.message==='LOCAL_SYNC_HTTP_404')
          throw Error('SETTLEMENT_DATE_CORRECTION_SERVER_UPDATE_REQUIRED: يلزم تحديث خدمة PostgreSQL قبل ترحيل السند المصحح. بقي محفوظًا محليًا.');
        throw error;
      }
    }
    // Capabilities share one authenticated response inside this push only.
    type Capabilities={productionCostPostingVersion?:number;posTenderCurrencyVersion?:number;invoiceInitialPostingVersion?:number};
    let probe:Promise<Capabilities>|undefined;
    const capabilities=()=>probe??=this.request<Capabilities>('head?workspace='+encodeURIComponent(this.workspaceId));
    if(cmd.changes.some(c=>c.value&&((c.entity==='inventory'&&Array.isArray(c.value.productionCostVersions)&&c.value.productionCostVersions.length>0)||(c.entity==='invoices'&&c.value.productionCostBasis)||(c.entity==='salesReturns'&&c.value.consumedProductionCost!==undefined)))){
      const head=await capabilities();
      if(head.productionCostPostingVersion!==1)throw Error('PRODUCTION_POSTING_SERVER_UPDATE_REQUIRED: العملية محفوظة محليًا وتحتاج تحديث خادم المزامنة قبل الترحيل.');
    }
    // New tender currency metadata must never be committed by an older server
    // that attributes all receipts to the invoice currency. A retryable error
    // leaves the immutable command in the durable local outbox.
    if(cmd.changes.some(c=>{
      if(c.entity!=='invoices'||!c.value)return false;
      const v=c.value as unknown as Invoice, currency=v.currency||'ILS';
      return (cmd.atomicInvoiceId&&currency!=='ILS'&&v.baseRemainingAmount!==undefined)||
             (Number(v.cashPaidAmount||0)>0&&!!v.cashCurrency&&v.cashCurrency!==currency)||
             (Number(v.bankPaidAmount||0)>0&&!!v.bankCurrency&&v.bankCurrency!==currency);
    })){
      const head=await capabilities();
      if(head.posTenderCurrencyVersion!==1)throw Error('POS_TENDER_CURRENCY_SERVER_UPDATE_REQUIRED: بقيت الفاتورة محفوظة محليًا، ويلزم تحديث الخادم قبل ترحيل دفعات العملات المختلفة.');
    }

    if (cmd.invoiceRevision) {
      const [change] = cmd.changes;
      // Old PostgreSQL gateways cannot atomically post a PREVIOUSLY saved
      // unposted invoice. Do NOT let them reject the durable command as a
      // permanent financial error; retry the SAME original ID after upgrade.
      // One lightweight capability read is needed only for this rare transition.
      if(change?.entity==='invoices'&&change.value?.isAccountingPosted===false&&
         ['ready','delivered'].includes(String(change.value.workflowStatus||''))){
        const head=await capabilities();
        if(head.invoiceInitialPostingVersion!==1)
          throw new Error('INVOICE_INITIAL_POSTING_SERVER_UPDATE_REQUIRED: بقي طلب الاعتماد محفوظًا محليًا بنفس معرّفه. يلزم تحديث خادم PostgreSQL دون إنشاء فاتورة جديدة أو حذف الأمر المعلّق.');
      }
      if (cmd.changes.length !== 1 || change.entity !== 'invoices' || !change.value ||
          change.value.id !== change.id || change.expectedVersion < 1) {
        throw new PermanentSyncError('INVALID_INVOICE_REVISION_REQUEST');
      }
      const proposed = change.value as unknown as Invoice;
      assertOwner();
      const receipt = await this.reviseInvoice({commandId: cmd.id, invoiceId: change.id,
        expectedVersion: change.expectedVersion, proposed: change.value,...(cmd.documentRecovery?{documentRecovery:true as const}:{})});
      const row = receipt.changes?.find(entry => entry.entity === 'invoices' && entry.id === change.id);
      if (receipt.commandId !== cmd.id || !row?.value || !(row.version >= change.expectedVersion) ||
          verifyPosEditReceipt(row.value as unknown as Invoice, change.id,
            proposed.items.map(item => ({...item, inventoryItemId: item.itemId})),
            proposed.notes || '', proposed.paymentNotes || '', proposed.date, proposed)) {
        throw new PermanentSyncError('INVOICE_REVISION_RECEIPT_MISMATCH');
      }
      return receipt;
    }
    // The server fingerprint only covers these immutable business fields.
    // Keep baseRecords and retry counters on-device; they may duplicate all
    // invoice images and change after a failed network attempt.
    const wire={id:cmd.id,workspaceId:cmd.workspaceId,
      ...(cmd.atomicInvoiceId?{atomicInvoiceId:cmd.atomicInvoiceId}:{}),
      changes:cmd.changes};
    const raw=JSON.stringify(wire);
    const length=new TextEncoder().encode(raw).length;
    let chunkProbe:Promise<0|1|2>|undefined;
    const version=()=>chunkProbe??=this.chunkedPushVersion();
    const useChunks=async():Promise<CommitReceipt>=>{
      const supported=await version();
      if(!supported)
        throw new Error('SYNC_HTTP_413_CHUNKED_SERVER_UPDATE_REQUIRED: يحتاج خادم PostgreSQL المحلي إلى تحديث خدمة المزامنة وإعادة تشغيلها. بقي الأمر الأصلي محفوظًا في IndexedDB دون تعديل.');
      // V1 is retained for older servers. V2 payloads contain a route so the
      // same secure chunk ingestion also supports version-checked revisions.
      assertOwner();
      try{
        return await this.pushChunked(cmd.id,supported===2?JSON.stringify({
          workspaceId:this.workspaceId,kind:'push',request:wire
        }):raw,supported);
      }catch(error){
        if(supported===1&&error instanceof Error&&/SYNC_PART_MISMATCH/.test(error.message))
          throw Error('SYNC_HTTP_413_CHUNKED_SERVER_UPDATE_REQUIRED: توجد أجزاء رفع قديمة؛ حدّث الخادم لاستكمال العملية المحفوظة دون تكرارها.');
        throw error;
      }
    };
    // Guard decoded bytes too: gzip must not bypass the server's 6MB parser.
    const compressed=length>=32_768&&length<=6_000_000?await this.gzipPushBody(raw):null;
    if(length>800_000&&(!compressed||compressed.size>800_000)){
      if(await version())return useChunks();
      if(length>6_000_000)return useChunks();
    }
    const path='push?workspace='+encodeURIComponent(this.workspaceId);
    assertOwner();
    try{
      return await this.request(path,{
        method:'POST',
        body:compressed||raw,
        ...(compressed?{headers:{'Content-Encoding':'gzip'}}:{})
      });
    }catch(error){
      // The same server may disable gzip during a rolling restart.
      // HTTP 415 occurs before parsing/committing and permits a safe retry
      // of the EXACT same immutable command without content encoding.
      if(compressed&&error instanceof Error&&error.message==='LOCAL_SYNC_HTTP_415'){
        this.gzipPushCapability=Promise.resolve(false);
        assertOwner();
        try{return await this.request(path,{method:'POST',body:raw});}
        catch(retryError){
          if(retryError instanceof Error&&/LOCAL_SYNC_HTTP_413|PAYLOAD_TOO_LARGE: 413/.test(retryError.message))
            return useChunks();
          throw retryError;
        }
      }
      if(error instanceof Error && /LOCAL_SYNC_HTTP_413|PAYLOAD_TOO_LARGE: 413/.test(error.message))
        return useChunks();
      throw error;
    }
  }
  /** A posted invoice revision is calculated, validated and committed by PostgreSQL.
   * This method is deliberately separate from the ordinary local invoice put.
   */
  async reviseInvoice(request:{commandId:string;invoiceId:string;expectedVersion:number;proposed:Record<string,unknown>;documentRecovery?:true}):Promise<CommitReceipt>{
    return this.pushRevision('invoices/revise',request);
  }
  private async pushRevision(path:'invoices/revise'|'cashier/revise',
    request:{commandId:string}):Promise<CommitReceipt>{
    const actor=secureLoginEnabled()?getCurrentSessionActorId():'';
    const assertActor=()=>{
      if(secureLoginEnabled()&&(!actor||getCurrentSessionActorId()!==actor))
        throw Error('SESSION_LOGIN_REQUIRED');
    };
    const body=JSON.stringify(request);
    const bytes=new TextEncoder().encode(body).length;
    let probe:Promise<0|1|2>|undefined;
    const supportsV2=async()=>await (probe??=this.chunkedPushVersion())===2;
    const chunks=()=>{assertActor();return this.pushChunked(request.commandId,JSON.stringify({
      workspaceId:this.workspaceId,kind:path,request
    }),2);};
    const upgrade=()=>new Error('SYNC_HTTP_413_CHUNKED_SERVER_UPDATE_REQUIRED: يلزم تحديث خادم PostgreSQL لنقل تعديل الفاتورة الكبير بنفس معرّف الطلب.');
    if(bytes>800_000){
      if(await supportsV2())return chunks();
      if(bytes>3_000_000)throw upgrade();
    }
    assertActor();
    try{
      return await this.request(path+'?workspace='+encodeURIComponent(this.workspaceId),{method:'POST',body});
    }catch(error){
      if(error instanceof Error&&/LOCAL_SYNC_HTTP_413|PAYLOAD_TOO_LARGE: 413/.test(error.message)){
        if(await supportsV2())return chunks();
        throw upgrade();
      }
      throw error;
    }
  }
  /** A voucher reversal is an authenticated, ONLINE-ONLY PostgreSQL
   * transaction. It does not erase the original voucher/journal/treasury
   * history or forge a local financial approval while offline. */
  async reviseVoucherTreasury(request:{voucherId:string;expectedVersion:number;
    commandId:string;treasuryAccountCode:string;confirmed:true}):Promise<CommitReceipt>{
    return this.request('vouchers/revise-treasury?workspace='+encodeURIComponent(this.workspaceId),{
      method:'POST',body:JSON.stringify(request)
    });
  }
  async reverseVoucher(request:{voucherId:string;expectedVersion:number;
    confirmed:true;reason:string}):Promise<CommitReceipt>{
    return this.request('vouchers/reverse?workspace='+encodeURIComponent(this.workspaceId),{
      method:'POST',body:JSON.stringify(request)
    });
  }
  async pull(cursor:ServerCursor|null,pageSize=100):Promise<ServerEvent[]> {
    const after=cursor?.sequence??0;
    if(!Number.isSafeInteger(after) || after<0)throw new Error('INVALID_LOCAL_SERVER_CURSOR');
    const r=await this.request<{events:ServerEvent[]}>(`events?workspace=${encodeURIComponent(this.workspaceId)}&after=${after}&limit=${pageSize}`);
    return r.events;
  }
  async reviseCashierDocument(request:{entity:'purchases'|'salesReturns'|'purchaseReturns';documentId:string;expectedVersion:number;commandId:string;confirmed:true;proposed:object}):Promise<CommitReceipt>{
    return this.pushRevision('cashier/revise',request);
  }
  async deleteConfirmedInvoice(request:{commandId:string;invoiceId:string;expectedVersion:number;confirmed:true;recoverLegacy?:true},entity:'invoices'|'purchases'='invoices'):Promise<CommitReceipt>{
    return this.request(entity+'/delete?workspace='+encodeURIComponent(this.workspaceId),{method:'POST',body:JSON.stringify(request)});
  }
  /** Read the single versioned invoice before an edit; no full ledger snapshot. */
  async fetchAuthoritativeInvoiceRecord(invoiceId:string):Promise<StoredRecord>{
    const data=await this.request<{record:StoredRecord}>(
      'invoices/record?workspace='+encodeURIComponent(this.workspaceId)+'&id='+encodeURIComponent(invoiceId)
    );
    if(!data.record||data.record.entity!=='invoices'||data.record.id!==invoiceId)
      throw new Error('INVALID_AUTHORITATIVE_INVOICE_REPLY');
    return data.record;
  }
  /** Small conditional workspace-identity check: no repeated images unless the SQL version changed. */
  async fetchCurrentWorkspaceSettings(known:{id:string;version:number}|null):Promise<{
    id:string|null;version:number;unchanged?:true;record?:StoredRecord|null
  }>{
    const params=new URLSearchParams({workspace:this.workspaceId});
    if(known){params.set('knownId',known.id);params.set('knownVersion',String(known.version));}
    const data=await this.request<{
      id:string|null;version:number;unchanged?:true;record?:StoredRecord|null
    }>('settings/current?'+params.toString());
    if(data?.id===null && data.version===0 && !data.record)return data;
    if(!data || !['global','workspace-settings'].includes(String(data.id))||
       !Number.isSafeInteger(data.version)||data.version<1)
      throw new Error('INVALID_CURRENT_SETTINGS_REPLY');
    if(data.unchanged===true){
      if(!known || known.id!==data.id || known.version!==data.version || data.record)
        throw new Error('INVALID_SETTINGS_UNCHANGED_MARKER');
    }else{
      const row=data.record;
      if(!row || row.entity!=='settings'||row.id!==data.id ||
         row.version!==data.version || row.key!==('settings\u001f'+data.id) ||
         !row.value||typeof row.value!=='object'||Array.isArray(row.value))
        throw new Error('INVALID_CURRENT_SETTINGS_RECORD');
    }
    return data;
  }
  /** Admin-only counts. One explicit HTTP read, not a full sync bootstrap. */
  async fetchManualJournalLedgerReadiness():Promise<ManualJournalLedgerReadinessReport>{
    return this.request<ManualJournalLedgerReadinessReport>(
      'admin/manual-journal-ledger-readiness?workspace='+encodeURIComponent(this.workspaceId)
    );
  }
  /** Explicit admin-only, counts-only diagnostic; never a background bootstrap. */
  async fetchSubledgerAuditCounts():Promise<SubledgerAuditCountReport>{
    return this.request<SubledgerAuditCountReport>(
      'admin/subledger-audit-counts?workspace='+encodeURIComponent(this.workspaceId)
    );
  }

  async fetchAuthoritativeBootstrap():Promise<{records:StoredRecord[];cursor:ServerCursor}> {
    return this.request(`bootstrap?workspace=${encodeURIComponent(this.workspaceId)}`);
  }
  /** Secure first activation only. A valid same-user local cache never
   * reaches this method. Older servers retain their existing snapshot API. */
  async fetchAccountBootstrap(progress?:(value:AccountBootstrapProgress)=>void):Promise<{records:StoredRecord[];cursor:ServerCursor}>{
    const health=await this.request<{ok?:boolean;features?:{accountBootstrapPagesV1?:boolean}}>('health');
    if(health?.ok!==true)throw Error('ACCOUNT_BOOTSTRAP_SERVER_NOT_READY');
    if(health.features?.accountBootstrapPagesV1!==true)return this.fetchAuthoritativeBootstrap();
    const workspace=encodeURIComponent(this.workspaceId);
    return downloadVerifiedAccountSnapshot({
      manifest:()=>this.request<BootstrapManifest>('bootstrap/manifest?workspace='+workspace),
      page:(scope,keys)=>this.request<BootstrapPage>('bootstrap/records?workspace='+workspace,{
        method:'POST',body:JSON.stringify({scope,keys})}),
      scope:()=>this.request<{scope:string}>('bootstrap/scope?workspace='+workspace)
    },progress);
  }
  /** Identity/version catalogue only: a missing local record is recovered by
   * exact ID, not by re-downloading every invoice or financial movement.
   */
  async fetchRecordManifest():Promise<{records:RecordVersion[];cursor:ServerCursor}>{
    const data=await this.request<{records:RecordVersion[];cursor:ServerCursor}>(
      'records/manifest?workspace='+encodeURIComponent(this.workspaceId));
    if(!Array.isArray(data?.records)||!data.cursor||
      data.records.some(r=>!r||typeof r.entity!=='string'||typeof r.id!=='string'||
        !Number.isSafeInteger(r.version)||r.version<1))
      throw new Error('INVALID_POSTGRES_RECORD_MANIFEST');
    return data;
  }
  async fetchDocumentAudit(query:string,entities:readonly AuditEntity[],keys:readonly AuditRef[]):Promise<AuditReply>{
    const data=await this.request<unknown>('documents/audit?workspace='+encodeURIComponent(this.workspaceId),
      {method:'POST',body:JSON.stringify({query,entities,keys})});
    return validateAuditReply(data,entities);
  }
  async fetchRecordsById(keys:readonly RecordVersion[]):Promise<StoredRecord[]>{
    const data=await this.request<{records:StoredRecord[]}>(
      'records/resolve?workspace='+encodeURIComponent(this.workspaceId),
      {method:'POST',body:JSON.stringify({keys:keys.map(({entity,id})=>({entity,id}))})}
    );
    if(!Array.isArray(data?.records)||data.records.some(r=>
      !r||typeof r.entity!=='string'||typeof r.id!=='string'||
      !Number.isSafeInteger(r.version)||r.version<1||
      r.key!==r.entity+'\u001f'+r.id))
      throw new Error('INVALID_POSTGRES_TARGETED_RECORDS');
    return data.records;
  }
  /**
   * Read-only, bounded dependency projection for existing receipt amendments.
   * Until the active server explicitly advertises support in its normal /head,
   * preserve exactly the old full-bootstrap flow (zero extra HTTP requests).
   * An error from an advertised endpoint fails closed: never silently retry a
   * financial revision against a differently scoped/stale response.
   */
  async fetchReceiptAmendmentContext(
    voucherId:string,partyId:string,treasuryAccountCode:string
  ):Promise<{records:StoredRecord[];linkedJournal?:boolean}>{
    if(receiptContextCapabilities.get(this.url+'|'+this.workspaceId)!==true)
      return this.fetchAuthoritativeBootstrap();
    const data=await this.request<{records:StoredRecord[];linkedJournal:boolean}>(
      'receipts/amendment-context?workspace='+encodeURIComponent(this.workspaceId),{
        method:'POST',
        body:JSON.stringify({voucherId,partyId,treasuryAccountCode})
      }
    );
    if(!Array.isArray(data?.records)||
       data.records.length<3||data.records.length>5||
       typeof data.linkedJournal!=='boolean'||
       !data.records.some(row=>row.entity==='vouchers'&&row.id===voucherId)||
       !data.records.some(row=>row.entity==='parties'&&row.id===partyId)||
       !data.records.some(row=>row.entity==='treasuries'&&
         row.value?.accountCode===treasuryAccountCode)){
      throw new Error('INVALID_RECEIPT_AMENDMENT_CONTEXT');
    }
    const unique=new Set<string>();
    for(const row of data.records){
      if(!['vouchers','parties','treasuries'].includes(row.entity)||
         typeof row.id!=='string'||!row.id||
         !Number.isSafeInteger(row.version)||row.version<1||
         row.key!==row.entity+'\u001f'+row.id||
         !row.value||typeof row.value!=='object'||Array.isArray(row.value)||
         unique.has(row.key))throw new Error('INVALID_RECEIPT_AMENDMENT_CONTEXT');
      unique.add(row.key);
    }
    return data;
  }
  /** Lightweight permission-filtered directory: no complete accounting download. */
  async fetchAuthorizedDirectory():Promise<{records:StoredRecord[]}>{
    const payload=await this.request<{records:StoredRecord[]}>(
      'auth/directory?workspace='+encodeURIComponent(this.workspaceId));
    if(!Array.isArray(payload?.records))throw new Error('INVALID_POSTGRES_DIRECTORY');
    return payload;
  }
  async fetchCloudSnapshot():Promise<Record<string,any[]>>{
    const data=await this.fetchAuthoritativeBootstrap();
    const grouped:Record<string,any[]>={};
    for(const row of data.records){ if(row.value===null)continue;(grouped[row.entity]??=[]).push(row.value); }
    return grouped;
  }
  async head():Promise<number>{
    const head=await this.request<{sequence:number;receiptAmendmentContextVersion?:number}>(
      `head?workspace=${encodeURIComponent(this.workspaceId)}`);
    if(Number.isSafeInteger(head.sequence)&&head.sequence>=0)
      receiptContextCapabilities.set(this.url+'|'+this.workspaceId,
        head.receiptAmendmentContextVersion===1);
    return head.sequence;
  }
  watchLatest(onChanged:()=>void,onError:(error:unknown)=>void,onRecovered?:()=>void):()=>void{
    this.stopped=false;
    let lastSeen=-1;
    let busy=false;
    let lastChangedAt=Date.now();
    let lastProbeFailed=false;
    let timer:ReturnType<typeof setTimeout>|null=null;
    const hidden=()=>typeof document!=='undefined'&&document.visibilityState==='hidden';
    const schedule=()=>{
      if(this.stopped)return;
      const delay=headPollDelayMs(Date.now()-lastChangedAt,hidden(),lastProbeFailed);
      timer=setTimeout(()=>{timer=null;void probe();},delay);
    };
    const probe=async()=>{
      // Only the elected SyncCoordinator leader starts this watcher. No
      // screen is allowed to open its own remote head loop.
      if(busy||this.stopped)return;
      busy=true;
      try{
        const head=await this.head();
        const recovered=lastProbeFailed;
        lastProbeFailed=false;
        if(this.stopped)return;
        // The gateway can recover without an OS online event or a new
        // server event. Wake the outbox even for the first successful head.
        if(recovered){
          lastSeen=head;
          lastChangedAt=Date.now();
          (onRecovered??onChanged)();
          return;
        }
        if(lastSeen<0){
          // Initial head is a baseline, not a new event to re-download.
          lastSeen=head;
          return;
        }
        if(head!==lastSeen){
          lastSeen=head;
          lastChangedAt=Date.now();
          onChanged();
        }
      }catch(error){lastProbeFailed=true;onError(error);}
      finally{busy=false;schedule();}
    };
    const onVisibilityChange=()=>{
      if(this.stopped||hidden())return;
      // A tab returning after absence needs immediate catch-up regardless
      // of the idle budget. No cursor/outbox change is made here.
      lastChangedAt=Date.now();
      if(timer!==null){clearTimeout(timer);timer=null;}
      void probe();
    };
    if(typeof document!=='undefined')
      document.addEventListener('visibilitychange',onVisibilityChange);
    void probe();
    return ()=>{
      this.stopped=true;
      if(timer!==null)clearTimeout(timer);
      if(typeof document!=='undefined')
        document.removeEventListener('visibilitychange',onVisibilityChange);
    };
  }
}
