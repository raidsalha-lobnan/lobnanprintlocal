import {InputError} from './sync-domain.mjs';
import {authorizeCommand} from './access-policy.mjs';
import {buildReturnEffectsFromSnapshot} from './atomic-return-validation.mjs';
import {quoteLinkedSalesReturn,calculateLinkedPurchaseReturn} from './atomic-return-builder.compiled.mjs';
const fail=(code,status=422)=>{throw new InputError(code,status);};
const idOk=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(s);
export const returnType=t=>['saleReturn','purchaseReturn'].includes(t);
export function normalizeMiniReturnBody(b){
 if(!returnType(b?.documentType)||!idOk(b.sourceId)||!/^\d{4}-\d{2}-\d{2}$/.test(b.date||'')||!Number.isFinite(Date.parse(b.date+'T00:00:00Z'))||new Date(b.date+'T00:00:00Z').toISOString().slice(0,10)!==b.date||!Array.isArray(b.items)||!b.items.length||b.items.length>25)fail('MINI_RETURN_INVALID');
 if(!['credit_balance','cash_refund','bank_refund'].includes(b.settlementType))fail('MINI_RETURN_SETTLEMENT_INVALID');
 if(b.settlementType==='bank_refund'&&(!/^CASH-\d{4,}$/.test(b.treasuryAccountCode)||b.treasuryAccountCode==='CASH-1101'))fail('MINI_RETURN_TREASURY_INVALID');
 if(typeof b.expectedTotal!=='number'||!Number.isFinite(b.expectedTotal)||b.expectedTotal<=0)fail('MINI_RETURN_TOTAL_INVALID');
 const seen=new Set(),items=b.items.map(x=>{if(!idOk(x.itemId)||seen.has(x.itemId)||typeof x.quantity!=='number'||!Number.isFinite(x.quantity)||x.quantity<=0||x.quantity>1e6)fail('MINI_RETURN_LINE_INVALID');seen.add(x.itemId);return {itemId:x.itemId,quantity:x.quantity};});
 return {documentType:b.documentType,sourceId:b.sourceId,date:b.date,items,settlementType:b.settlementType,treasuryAccountCode:b.settlementType==='cash_refund'?'CASH-1101':b.settlementType==='bank_refund'?b.treasuryAccountCode:undefined,expectedTotal:b.expectedTotal,notes:String(b.notes||'').slice(0,1200)};
}
const entityFor=t=>t==='saleReturn'?'salesReturns':'purchaseReturns';
const sourceFor=t=>t==='saleReturn'?'invoices':'purchases';
const authorized=(access,t)=>access.can('view')&&access.can('view_accounting')&&access.can('view_inventory')&&access.can('add')&&access.can('edit')&&(t!=='saleReturn'||access.can('view_invoices'));
export async function listMiniReturnSources(service,auth,type){
 if(!returnType(type)||!authorized(auth.access,type))fail('MINI_RETURN_PERMISSION_DENIED',403);
 const sale=type==='saleReturn',entity=sourceFor(type),returnEntity=entityFor(type),sourceKey=sale?'invoiceId':'purchaseInvoiceId';
 const rows=(await service.pool.query("SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[service.workspace,[entity,returnEntity,...(sale?['stockMovements']:[])]] )).rows;
 const docs=rows.filter(r=>r.entity===entity&&r.value&&!r.value.deletedAt&&!r.value._deleted&&r.value.workflowStatus!=='quotation'&&!String(r.value.invoiceNumber||'').startsWith('TEMP-')&&auth.access.canRead(entity,r.value,r.record_id)).sort((a,b)=>String(b.value.date).localeCompare(String(a.value.date)));
 const previous=rows.filter(r=>r.entity===returnEntity).map(r=>r.value),moves=rows.filter(r=>r.entity==='stockMovements').map(r=>r.value);
 const result=[];
 for(const r of docs){
  if(result.length>=100)break;
  try{
   const doc=r.value,calc=sale?quoteLinkedSalesReturn(doc,previous,moves,[]):calculateLinkedPurchaseReturn(doc,previous,[]);
   const items=calc.available.filter(x=>x.remaining>0).map(x=>({itemId:x.itemId,itemName:x.itemName,quantity:x.quantity,remaining:x.remaining,net:x.net,tax:x.tax}));
   if(!items.length||items.length>25)continue;
   // Only public financial selection data, never historical cost or customer balances.
   result.push({id:r.record_id,number:doc.invoiceNumber,date:doc.date,currency:doc.currency||'ILS',exchangeRate:doc.exchangeRate||1,partyName:doc.customerName||doc.counterpartyName||doc.supplierName,items,previous:previous.filter(p=>p[sourceKey]===doc.id).flatMap(p=>p.items.map(i=>({itemId:i.itemId,quantity:i.quantity})))});
  }catch{}
 }
 return {ok:true,sources:result};
}
export async function commitMiniReturn(service,client,auth,draftId,draft){
 const body=normalizeMiniReturnBody(draft.body),entity=entityFor(body.documentType),sale=entity==='salesReturns',id=(sale?'srn-mini-':'prn-mini-')+draftId;
 if(!authorized(auth.access,body.documentType))fail('MINI_RETURN_PERMISSION_DENIED',403);
 if(draft.status==='posted'){
  const record=(await client.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[service.workspace,entity,id])).rows[0]?.value;
  if(!record||!auth.access.canRead(entity,record,id))fail('MINI_RETURN_RECEIPT_NOT_FOUND',409);
  return {ok:true,alreadyPosted:true,invoiceId:id,invoiceNumber:record.returnNumber,customerName:record.customerName||record.supplierName,totalAmount:record.totalAmount,...(record.currency&&record.currency!=='ILS'?{currency:record.currency}:{})};
 }
 await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[service.workspace]);
 await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[service.workspace]);
 const sourceEntity=sourceFor(body.documentType);
 const source=(await client.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[service.workspace,sourceEntity,body.sourceId])).rows[0]?.value;
 if(!source||!auth.access.canRead(sourceEntity,source,body.sourceId))fail('MINI_RETURN_SOURCE_NOT_AUTHORIZED',403);
 const now=new Date().toISOString(),doc={id,postingVersion:2,date:body.date,createdAt:now,[sale?'invoiceId':'purchaseInvoiceId']:body.sourceId,items:body.items,settlementType:body.settlementType,treasuryAccountCode:body.treasuryAccountCode,notes:body.notes};
 const {expected,byKey}=await buildReturnEffectsFromSnapshot(client,service.workspace,{entity,id,value:doc});
 const record=expected.find(c=>c.entity===entity&&c.id===id)?.value;
 if(!record||Math.round(record.totalAmount*100)!==Math.round(body.expectedTotal*100))fail('MINI_RETURN_TOTAL_CHANGED',409);
 const command={id:'mini-return-'+draftId,workspaceId:service.workspace,changes:expected.map(c=>({...c,expectedVersion:Number(byKey.get(c.entity+'\u001f'+c.id)?.version||0)}))};
 await authorizeCommand(client,service.workspace,auth.access,command);
 const receipt=await service.syncService.pushInTx(service.workspace,command,auth.user.id,client);
 const saved=receipt.changes.find(c=>c.entity===entity&&c.id===id)?.value;
 if(!saved||!saved.isOfficial)fail('MINI_RETURN_CONFIRMATION_INVALID',409);
 await client.query("UPDATE sync_telegram_pos_drafts SET status='posted',invoice_id=$3,updated_at=now() WHERE workspace=$1 AND draft_id=$2",[service.workspace,draftId,id]);
 return {ok:true,invoiceId:id,invoiceNumber:saved.returnNumber,customerName:saved.customerName||saved.supplierName,totalAmount:saved.totalAmount,...(saved.currency&&saved.currency!=='ILS'?{currency:saved.currency}:{})};
}
