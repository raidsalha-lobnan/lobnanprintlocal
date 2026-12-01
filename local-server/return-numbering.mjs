import {InputError} from './sync-domain.mjs';
const types={salesReturns:{prefix:'SRN',legacy:['SR','SRN'],source:'invoiceId',sourceEntity:'invoices',reference:'sales_return'},purchaseReturns:{prefix:'PRN',legacy:['PRN'],source:'purchaseInvoiceId',sourceEntity:'purchases',reference:'purchase_return'}};
export function nextReturnNumber(entity,numbers){
 const t=types[entity];if(!t)throw new InputError('RETURN_ENTITY_INVALID',422);
 const prefixes=t.legacy.join('|');
 const re=new RegExp('^(?:'+prefixes+')-(?:[0-9]{4}-)?([0-9]{1,12})$');
 let max=0;
 for(const s of numbers){const m=re.exec(String(s||''));if(m){const v=Number(m[1]);if(Number.isSafeInteger(v)&&v>max)max=v;}}
 if(max>=99999999)throw new InputError('RETURN_SERIAL_EXHAUSTED',409);
 return t.prefix+'-'+String(max+1).padStart(8,'0');
}
const money=n=>Math.round(Number(n)*100);
const quantity=n=>Math.round(Number(n)*1e6);
const fail=(code,status=409)=>{throw new InputError(code,status);};
export function validateReturnQuantity(source,previous,proposed){
 if(!source||!Array.isArray(source.items)||!Array.isArray(proposed?.items)||!proposed.items.length)fail('RETURN_SOURCE_REQUIRED',422);
 const sold=new Map(),used=new Map(),requested=new Map();
 const collect=(rows,map)=>{
  for(const r of rows){
   if(!r.itemId||!Number.isFinite(r.quantity)||r.quantity<=0||!Number.isSafeInteger(quantity(r.quantity))||quantity(r.quantity)<=0)fail('RETURN_LINE_INVALID',422);
   map.set(r.itemId,(map.get(r.itemId)||0)+quantity(r.quantity));
  }
 };
 collect(source.items,sold);
 for(const r of previous)collect(r.items||[],used);
 collect(proposed.items,requested);
 for(const [id,q] of used)if(q>(sold.get(id)||0))fail('RETURN_HISTORY_EXCEEDS_SOURCE');
 for(const [id,q] of requested)if(q+(used.get(id)||0)>(sold.get(id)||0))fail('RETURN_QUANTITY_EXCEEDS_SOURCE');
}
export function validateReturnBundle(entity,doc,changes){
 const t=types[entity];if(!t||!doc||doc.postingVersion!==2||!doc[t.source])fail('RETURN_ATOMIC_SOURCE_REQUIRED',422);
 const journals=changes.filter(c=>c.entity==='journalEntries'&&c.expectedVersion===0&&c.value?.referenceType===t.reference&&c.value.referenceId===doc.id);
 if(journals.length!==1)fail('RETURN_ATOMIC_JOURNAL_REQUIRED',422);
 const lines=journals[0].value.lines;
 if(!Array.isArray(lines)||!lines.length||lines.some(l=>!l.accountCode||!Number.isFinite(l.debit)||!Number.isFinite(l.credit)||l.debit<0||l.credit<0||l.debit>0&&l.credit>0)||lines.reduce((s,l)=>s+money(l.debit)-money(l.credit),0)!==0)fail('RETURN_JOURNAL_UNBALANCED',422);
 const items=new Map();
 for(const l of doc.items||[])items.set(l.itemId,(items.get(l.itemId)||0)+quantity(l.quantity));
 const movements=changes.filter(c=>c.entity==='stockMovements'&&c.expectedVersion===0&&c.value?.referenceType==='return'&&(c.value.referenceId===doc.id||c.id.startsWith('sm-'+doc.id+'-')));
 if(movements.length!==items.size)fail('RETURN_ATOMIC_STOCK_REQUIRED',422);
 const seen=new Set();
 for(const m of movements){
  const v=m.value;
  if(seen.has(v.itemId)||quantity(v.quantity)!==items.get(v.itemId)||v.type!==(entity==='salesReturns'?'in_return':'out_return')||!changes.some(c=>c.entity==='inventory'&&c.id===v.itemId&&c.expectedVersion>0&&c.value))fail('RETURN_STOCK_DIRECTION_INVALID',422);
  seen.add(v.itemId);
 }
}
const rewrite=(v,old,number)=>typeof v==='string'?v.split(old).join(number):v;
export function applyReturnClaim(change,value,claim){
 if(!claim||!value)return value;
 const {entity,id,old,number}=claim,t=types[entity];
 const fields=(v,keys)=>{const out={...v};for(const k of keys)if(typeof out[k]==='string')out[k]=rewrite(out[k],old,number);return out;};
 if(change.entity===entity&&change.id===id)return {...value,returnNumber:number,tempReturnNumber:old,isOfficial:true};
 if(change.entity==='journalEntries'&&value.referenceId===id&&value.referenceType===t.reference)return {...fields(value,['entryNumber','description']),lines:value.lines.map(l=>fields(l,['description']))};
 if(change.entity==='stockMovements'&&value.referenceType==='return'&&(value.referenceId===id||change.id.startsWith('sm-'+id+'-')))return {...fields(value,['reason','notes']),referenceId:id,referenceNumber:number};
 if(change.entity==='treasuries'&&Array.isArray(value.transactions))return {...value,transactions:value.transactions.map(tx=>tx.referenceType===t.reference&&tx.referenceId===id?fields(tx,['voucherNumber','description']):tx)};
 return value;
}
// Must be called after the workspace lock and before applying any effects.
// Version 2 is deliberately opt-in until old clients and data are migrated.
export async function claimAtomicReturn(client,workspace,command){
 const candidates=command.changes.filter(c=>types[c.entity]&&c.expectedVersion===0&&c.value?.postingVersion===2);
 if(!candidates.length)return null;
 if(candidates.length!==1)fail('RETURN_SINGLE_DOCUMENT_REQUIRED',422);
 const c=candidates[0],doc=c.value,t=types[c.entity];
 validateReturnBundle(c.entity,doc,command.changes);
 const source=(await client.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,t.sourceEntity,doc[t.source]])).rows[0]?.value;
 if(!source||source._deleted||source.deletedAt||source.workflowStatus==='quotation'||String(source.invoiceNumber||'').startsWith('TEMP-')||(c.entity==='salesReturns'&&source.isAccountingPosted!==true))fail('RETURN_SOURCE_NOT_POSTED');
 const records=(await client.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND value IS NOT NULL',[workspace,c.entity])).rows.map(r=>r.value);
 validateReturnQuantity(source,records.filter(r=>r[t.source]===doc[t.source]),doc);
 const old=String(doc.returnNumber||'');if(!old.startsWith('TEMP-'+t.prefix+'-'))fail('RETURN_TEMP_ID_REQUIRED',422);
 const claims=(await client.query('SELECT invoice_number AS code FROM invoice_claims WHERE workspace=$1 AND invoice_number LIKE $2',[workspace,t.prefix+'-%'])).rows;
 const number=nextReturnNumber(c.entity,[...records.map(r=>r.returnNumber),...claims.map(r=>r.code)]);
 await client.query('INSERT INTO invoice_claims(workspace,invoice_number,invoice_id) VALUES($1,$2,$3)',[workspace,number,c.id]);
 return {entity:c.entity,id:c.id,old,number};
}
