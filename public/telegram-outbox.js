/* Durable per-account outbox. Pending records are never removed or expired.
 * Store one record per UUID so a new document cannot overwrite an older one. */
(function(root){
 'use strict';
 function createOutbox(storage,owner){
  if(!owner||!/^[0-9]+:[a-zA-Z0-9_-]+$/.test(owner))throw Error('OUTBOX_OWNER_REQUIRED');
  const prefix='lobnan:tg:outbox:v1:'+owner+':';
  const key=id=>prefix+id;
  const read=id=>{const raw=storage.getItem(key(id));return raw===null?null:JSON.parse(raw);};
  function write(record){
   const raw=JSON.stringify(record);
   storage.setItem(key(record.id),raw);
   if(storage.getItem(key(record.id))!==raw)throw Error('OUTBOX_WRITE_NOT_VERIFIED');
   return record;
  }
  function list(){
   const result=[];
   for(let i=0;i<storage.length;i++){
    const k=storage.key(i);
    if(k?.startsWith(prefix)){
     const rec=JSON.parse(storage.getItem(k));
     if(rec.owner!==owner||k!==key(rec.id))throw Error('OUTBOX_RECORD_INVALID');
     result.push(rec);
    }
   }
   return result.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
  }
  function put(id,kind,body,approved=true){
   if(!/^[0-9a-f-]{36}$/i.test(id)||!['invoice','voucher'].includes(kind))throw Error('OUTBOX_ID_INVALID');
   const existing=read(id),serialized=JSON.stringify(body);
   if(existing&&existing.kind!==kind)throw Error('OUTBOX_KIND_MISMATCH');
   if(existing&&existing.status!=='draft'){
    if(existing.status==='pending'&&JSON.stringify(existing.body)===serialized&&approved)return existing;
    throw Error('OUTBOX_ALREADY_LOCKED');
   }
   return write({id,owner,kind,body:JSON.parse(serialized),status:approved?'pending':'draft',createdAt:existing?.createdAt??Date.now()});
  }
  function confirm(id,receipt){
   const rec=read(id);
   if(!rec||rec.status!=='pending')throw Error('OUTBOX_NOT_PENDING');
   const expected=rec.kind==='voucher'?'vch-tg-'+id:
    ({sale:'inv-pos-',purchase:'pur-mini-',expense:'exp-mini-',print:'job-mini-'}[rec.body.documentType||'sale']||'invalid-')+id;
   const number=rec.kind==='voucher'?receipt?.voucherNumber:receipt?.invoiceNumber;
   const officialId=rec.kind==='voucher'?receipt?.voucherId:receipt?.invoiceId;
   if(receipt?.ok!==true||receipt?.draftId!==id||officialId!==expected||typeof number!=='string'||!number.trim()||number==='AUTO-RECEIPT')throw Error('OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED');
   // Replace only after positive authoritative acknowledgement; keep a durable
   // receipt stub, never silently remove a pending or rejected document.
   return write({id,owner,kind:rec.kind,status:'confirmed',createdAt:rec.createdAt,confirmedAt:Date.now(),receipt});
  }
  return {read,list,put,confirm};
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={createOutbox};
 else root.TelegramOutbox={createOutbox};
})(typeof globalThis!=='undefined'?globalThis:this);
