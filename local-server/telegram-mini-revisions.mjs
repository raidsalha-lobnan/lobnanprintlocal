import {InputError,validId} from './sync-domain.mjs';
import {reviseCashierDocument} from './cashier-document-revision.mjs';
import {quoteLinkedSalesReturn,calculateLinkedPurchaseReturn} from './atomic-return-builder.compiled.mjs';

const kinds={purchase:'purchases',saleReturn:'salesReturns',purchaseReturn:'purchaseReturns'};
const fail=(code,status=422)=>{throw new InputError('MINI_REVISION_'+code,status);};
const authorized=(a,k)=>!!kinds[k]&&a.can('view_pos')&&a.can('edit')&&a.can('view_accounting')&&a.can('view_inventory')&&(k!=='saleReturn'||a.can('view_invoices'));
const official=(v,k)=>v&&!v._deleted&&!v.deletedAt&&v.isOfficial===true&&!!(k==='purchase'?v.invoiceNumber:v.returnNumber);
const number=(v,k)=>k==='purchase'?v.invoiceNumber:v.returnNumber;
const party=v=>v.counterpartyName||v.supplierName||v.customerName||'';
const summary=(r,k)=>({id:r.record_id,version:Number(r.version),number:number(r.value,k),date:r.value.date,partyName:party(r.value),totalAmount:r.value.totalAmount,currency:r.value.currency||'ILS'});
const allow=(auth,k)=>{if(!authorized(auth.access,k))fail('PERMISSION_DENIED',403);};
const rowQuery="SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3";
const get=async(service,auth,k,id)=>{
 allow(auth,k);
 if(!validId(id))fail('DOCUMENT_INVALID');
 const r=(await service.pool.query(rowQuery,[service.workspace,kinds[k],id])).rows[0];
 if(!official(r?.value,k)||!auth.access.canRead(kinds[k],r.value,id))fail('DOCUMENT_NOT_AVAILABLE',404);
 return r;
};
export async function listMiniRevisions(service,auth,k,query=''){
 allow(auth,k);
 const q=String(query||'').trim().slice(0,120).toLocaleLowerCase();
 const rows=(await service.pool.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND value IS NOT NULL ORDER BY value->>'date' DESC, record_id DESC",[service.workspace,kinds[k]])).rows;
 const documents=rows.filter(r=>official(r.value,k)&&auth.access.canRead(kinds[k],r.value,r.record_id)&&(!q||[number(r.value,k),party(r.value)].some(x=>String(x||'').toLocaleLowerCase().includes(q)))).slice(0,100).map(r=>summary(r,k));
 return {ok:true,documents};
}
const pick=(v,keys)=>Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));
export async function openMiniRevision(service,auth,k,id){
 const r=await get(service,auth,k,id),d=r.value;
 const document={...pick(d,['id','date','currency','exchangeRate','totalAmount','paidAmount','basePaidAmount','taxRate','notes','paymentReceiptNote','supplierInvoiceNumber','counterpartyType','counterpartyId','supplierId','customerId','warehouseId','warehouseName','branchId','additionalCharges','overallDiscountAmount','cashPaidAmount','cashPaymentCurrency','cashPaymentExchangeRate','cashTreasuryAccountCode','bankPaidAmount','bankPaymentCurrency','bankPaymentExchangeRate','bankTreasuryAccountCode','paymentMethod','treasuryAccountCode','settlementType','invoiceId','purchaseInvoiceId']),items:d.items.map(i=>pick(i,['itemId','itemName','itemCode','unit','quantity','unitPrice','discount','notes','hasDimensions','length','width','count']))};
 if(k==='purchase')return {ok:true,...summary(r,k),document};
 const sale=k==='saleReturn',sourceEntity=sale?'invoices':'purchases',sourceId=sale?d.invoiceId:d.purchaseInvoiceId;
 const source=(await service.pool.query(rowQuery,[service.workspace,sourceEntity,sourceId])).rows[0]?.value;
 if(!source||source._deleted||!auth.access.canRead(sourceEntity,source,sourceId))fail('SOURCE_NOT_AVAILABLE',404);
 const related=(await service.pool.query("SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[service.workspace,[kinds[k],...(sale?['stockMovements']:[])]] )).rows;
 const previous=related.filter(x=>x.entity===kinds[k]&&x.record_id!==id&&!x.value._deleted).map(x=>x.value);
 const moves=related.filter(x=>x.entity==='stockMovements').map(x=>x.value);
 const calc=sale?quoteLinkedSalesReturn(source,previous,moves,[]):calculateLinkedPurchaseReturn(source,previous,[]);
 return {ok:true,...summary(r,k),document,source:{id:sourceId,number:source.invoiceNumber,date:source.date,partyName:party(source),items:calc.available.filter(i=>i.remaining>0).map(i=>pick(i,['itemId','itemName','quantity','remaining','net','tax']))}};
}
export async function commitMiniRevision(service,auth,body){
 const k=body?.kind;allow(auth,k);
 if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')fail('MAINTENANCE',503);
 if(body.expectedOwner!==auth.telegramUserId+':'+auth.user.id)fail('OWNER_CHANGED',403);
 if(!validId(body.documentId)||!/^tg-rev-[0-9a-f-]{36}$/i.test(body.commandId||'')||!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<1||body.confirmed!==true||!body.proposed||typeof body.proposed!=='object'||Array.isArray(body.proposed))fail('REQUEST_INVALID');
 if(body.proposed.mode!=='notes'&&(!Number.isFinite(body.proposed.expectedTotal)||body.proposed.expectedTotal<=0))fail('TOTAL_REQUIRED');
 // Re-use the central version-locked, idempotent revision transaction. No client journal data is accepted.
 const receipt=await reviseCashierDocument(service.syncService,service.workspace,{entity:kinds[k],documentId:body.documentId,commandId:body.commandId,expectedVersion:body.expectedVersion,confirmed:true,proposed:body.proposed},auth.user.id,auth.access);
 const saved=receipt.changes.find(c=>c.entity===kinds[k]&&c.id===body.documentId);
 if(!saved?.value||saved.version!==body.expectedVersion+1||!auth.access.canRead(kinds[k],saved.value,saved.id))fail('RECEIPT_INVALID',409);
 return {ok:true,commandId:receipt.commandId,documentId:saved.id,version:saved.version,number:number(saved.value,k),totalAmount:saved.value.totalAmount,currency:saved.value.currency||'ILS',partyName:party(saved.value)};
}
export function miniRevisionCapabilities(access){return Object.keys(kinds).filter(k=>authorized(access,k));}
