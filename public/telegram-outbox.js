/* Financial outbox. A transaction must complete before UI reports local
 * success. Pending payloads are immutable; only matching central receipts
 * can change their status. No expiry, eviction or delete operation exists. */
(function(root){
 'use strict';
 const clone=value=>JSON.parse(JSON.stringify(value));
 const idOk=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
 function createOutbox(store,owner){
  if(!owner||!/^[0-9]+:[a-zA-Z0-9_-]+$/.test(owner))throw Error('OUTBOX_OWNER_REQUIRED');
  const key=id=>owner+':'+id;
  const read=async id=>{const rec=await store.read(key(id));if(rec&&(rec.owner!==owner||rec.id!==id))throw Error('OUTBOX_RECORD_INVALID');return rec;};
  async function list(){
   const result=await store.list(owner);
   if(result.some(r=>r.owner!==owner||r.key!==key(r.id)))throw Error('OUTBOX_RECORD_INVALID');
   return result.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
  }
  async function put(id,kind,body,approved=true){
   if(!idOk(id)||!['invoice','voucher','clearing','cheque','employee','treasury'].includes(kind))throw Error('OUTBOX_ID_INVALID');
   const serialized=JSON.stringify(body);
   return store.mutate(key(id),existing=>{
    if(existing&&(existing.owner!==owner||existing.id!==id||existing.kind!==kind))throw Error('OUTBOX_KIND_MISMATCH');
    if(existing&&existing.status!=='draft'){
     if(existing.status==='pending'&&JSON.stringify(existing.body)===serialized&&approved)return existing;
     throw Error('OUTBOX_ALREADY_LOCKED');
    }
    return {key:key(id),id,owner,kind,body:JSON.parse(serialized),status:approved?'pending':'draft',createdAt:existing?.createdAt??Date.now()};
   });
  }
  async function confirm(id,receipt){
   return store.mutate(key(id),rec=>{
    if(!rec||rec.owner!==owner||rec.id!==id)throw Error('OUTBOX_NOT_PENDING');
    if(['cheque','employee','treasury'].includes(rec.kind)){
     const action=rec.body.action;
     const expected=rec.kind==='cheque'?(['receive','receive_transfer','issue'].includes(action)?'chq-tg-'+id:rec.body.chequeId):
      rec.kind==='treasury'?'je-trf-'+id:({createAdvance:'adv-',createPayroll:'prs-',createDeduction:'ded-',createIncentive:'inc-'}[action]?({createAdvance:'adv-',createPayroll:'prs-',createDeduction:'ded-',createIncentive:'inc-'}[action])+id:rec.body.recordId);
     const command=rec.kind==='cheque'?'cheque-cmd-cact-tg-'+id:rec.kind==='treasury'?(['standaloneDeposit','standaloneWithdrawal'].includes(action)?'treasury-standalone-trf-'+id:'treasury-transfer-trf-'+id):
      ['createPayroll','editPayroll','deletePayroll','createDeduction','createIncentive','cancelDeduction','cancelIncentive'].includes(action)?'mini-employee-'+id:null;
     const good=receipt?.ok===true&&receipt.draftId===id&&receipt.kind===rec.kind&&receipt.recordId===expected&&typeof receipt.number==='string'&&!!receipt.number.trim()&&typeof receipt.status==='string'&&!!receipt.status&&typeof receipt.commandId==='string'&&(command?receipt.commandId===command:receipt.commandId.startsWith('employee-posting-'+action+'-'+expected+'-'));
     if(!good||rec.kind==='treasury'&&['standaloneDeposit','standaloneWithdrawal'].includes(action)&&(receipt.voucherId!=='vch-trf-'+id||typeof receipt.voucherNumber!=='string'||!receipt.voucherNumber||!Number.isSafeInteger(receipt.voucherVersion)||receipt.voucherVersion<1||!Number.isSafeInteger(receipt.version)||receipt.version<1))throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
     if(rec.status==='confirmed'){
      if(rec.receipt.commandId===receipt.commandId&&rec.receipt.recordId===receipt.recordId&&rec.receipt.number===receipt.number&&rec.receipt.status===receipt.status&&rec.receipt.voucherId===receipt.voucherId&&rec.receipt.voucherNumber===receipt.voucherNumber&&rec.receipt.voucherVersion===receipt.voucherVersion&&rec.receipt.version===receipt.version)return rec;
      throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
     }
     if(rec.status!=='pending')throw Error('OUTBOX_NOT_APPROVED');
     return {...rec,status:'confirmed',confirmedAt:Date.now(),receipt:clone(receipt)};
    }
    if(rec.status==='confirmed'){
     if(rec.receipt?.draftId===receipt?.draftId&&rec.receipt?.invoiceId===receipt?.invoiceId&&rec.receipt?.voucherId===receipt?.voucherId&&rec.receipt?.invoiceNumber===receipt?.invoiceNumber&&rec.receipt?.voucherNumber===receipt?.voucherNumber&&receipt?.ok===true)return rec;
     throw Error('OUTBOX_CONFIRMATION_MISMATCH');
    }
    if(rec.status!=='pending')throw Error('OUTBOX_NOT_PENDING');
    const expected=rec.kind==='clearing'?'clr-transfer-'+id:rec.kind==='voucher'?'vch-tg-'+id:({sale:'inv-pos-',purchase:'pur-mini-',saleReturn:'srn-mini-',purchaseReturn:'prn-mini-',expense:'exp-mini-',print:'job-mini-'}[rec.body.documentType||'sale']||'invalid-')+id;
    const number=rec.kind!=='invoice'?receipt?.voucherNumber:receipt?.invoiceNumber;
    const officialId=rec.kind!=='invoice'?receipt?.voucherId:receipt?.invoiceId;
    if(receipt?.ok!==true||receipt?.draftId!==id||officialId!==expected||typeof number!=='string'||!number.trim()||number==='AUTO-RECEIPT')throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
    // Keep payload and acknowledgement together for audit and recovery.
    return {...rec,status:'confirmed',confirmedAt:Date.now(),receipt:clone(receipt)};
   });
  }
  // PDF delivery is separate from immutable financial posting and its receipt.
  async function claimPdf(id,attempt,manual=false){
   return store.mutate(key(id),rec=>{
    if(!rec||rec.owner!==owner||rec.id!==id||rec.status!=='confirmed')throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
    const previous=rec.pdfDelivery;
    if(!manual&&(!rec.body._localPdf||previous))return rec;
    if(previous?.status==='sending'&&Date.now()-previous.startedAt<180000)return rec;
    return {...rec,pdfDelivery:{status:'sending',attempt,startedAt:Date.now()}};
   });
  }
  async function finishPdf(id,attempt,success){
   return store.mutate(key(id),rec=>{
    if(!rec||rec.owner!==owner||rec.id!==id||rec.status!=='confirmed')throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
    if(rec.pdfDelivery?.attempt!==attempt||rec.pdfDelivery.status!=='sending')return rec;
    return {...rec,pdfDelivery:{...rec.pdfDelivery,status:success?'sent':'failed',finishedAt:Date.now()}};
   });
  }
  return {read,list,put,confirm,claimPdf,finishPdf};
 }
 function openIndexedStore(indexedDB){
  return new Promise((resolve,reject)=>{
   const req=indexedDB.open('lobnan-telegram-financial-outbox',1);
   req.onerror=()=>reject(req.error||Error('OUTBOX_DATABASE_OPEN_FAILED'));
   req.onblocked=()=>reject(Error('OUTBOX_DATABASE_BLOCKED'));
   req.onupgradeneeded=()=>{
    const db=req.result;
    if(!db.objectStoreNames.contains('documents')){
     const records=db.createObjectStore('documents',{keyPath:'key'});
     records.createIndex('owner','owner',{unique:false});
    }
   };
   req.onsuccess=()=>{
    const db=req.result;
    db.onversionchange=()=>db.close();
    const tx=(mode,run)=>new Promise((resolve,reject)=>{
     let transaction;
     try{
      // Request strict durability where supported; fallback still awaits the
      // transaction's commit event, never merely a successful put request.
      try{transaction=db.transaction('documents',mode,{durability:'strict'});}
      catch{transaction=db.transaction('documents',mode);}
     }catch(error){reject(error);return;}
     let result,reason;
     transaction.oncomplete=()=>resolve(result);
     transaction.onabort=()=>reject(reason||transaction.error||Error('OUTBOX_TRANSACTION_ABORTED'));
     transaction.onerror=()=>{reason=reason||transaction.error||Error('OUTBOX_TRANSACTION_FAILED');};
     const fail=error=>{reason=error;try{transaction.abort();}catch{reject(error);}};
     try{run(transaction.objectStore('documents'),value=>{result=value;},fail);}
     catch(error){fail(error);}
    });
    resolve({
     read:key=>tx('readonly',(s,done,fail)=>{const r=s.get(key);r.onsuccess=()=>done(r.result||null);r.onerror=()=>fail(r.error);}),
     list:owner=>tx('readonly',(s,done,fail)=>{const r=s.index('owner').getAll(owner);r.onsuccess=()=>done(r.result);r.onerror=()=>fail(r.error);}),
     mutate:(key,change)=>tx('readwrite',(s,done,fail)=>{
      const r=s.get(key);r.onerror=()=>fail(r.error);
      r.onsuccess=()=>{
       try{const next=change(r.result||null);if(next.key!==key)throw Error('OUTBOX_KEY_CHANGED');const put=s.put(next);put.onsuccess=()=>done(next);put.onerror=()=>fail(put.error);}
       catch(error){fail(error);}
      };
     })
    });
   };
  });
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={createOutbox,openIndexedStore};
 else root.TelegramOutbox={createOutbox,openIndexedStore};
})(typeof globalThis!=='undefined'?globalThis:this);
