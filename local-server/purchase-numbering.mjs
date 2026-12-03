import {InputError} from './sync-domain.mjs';

// Called only while the workspace row is locked FOR UPDATE. The existing
// claims table provides durable number ownership and idempotent retries.
export function purchaseSerial(number){
 const m=/^PUR-(?:[0-9]{4}-)?([0-9]{1,12})$/.exec(String(number||''));
 if(!m)return null;
 const n=Number(m[1]);return Number.isSafeInteger(n)&&n>0?n:null;
}
export function nextPurchaseNumber(numbers){
 const max=numbers.reduce((n,s)=>Math.max(n,purchaseSerial(s)||0),0);
 if(max>=99999999)throw new InputError('PURCHASE_SERIAL_EXHAUSTED',409);
 return 'PUR-'+String(max+1).padStart(8,'0');
}
export async function peekPurchaseNumber(client,workspace){
 const records=await client.query(
  "SELECT value->>'invoiceNumber' AS code FROM sync_records WHERE workspace=$1 AND entity=$2 AND value->>'invoiceNumber' LIKE $3",
  [workspace,'purchases','PUR-%']);
 const claims=await client.query(
  "SELECT invoice_number AS code FROM invoice_claims WHERE workspace=$1 AND invoice_number LIKE $2",
  [workspace,'PUR-%']);
 return nextPurchaseNumber([...records.rows,...claims.rows].map(r=>r.code));
}
const replaceExact=(v,old,next)=>typeof v==='string'&&old&&old!==next?v.split(old).join(next):v;
const changeFields=(obj,fields,old,next)=>{
 const out={...obj};
 for(const field of fields)if(typeof out[field]==='string')out[field]=replaceExact(out[field],old,next);
 return out;
};
// Rewrite only records proven to belong to this new purchase, never scan or
// replace arbitrary historical descriptions or treasury transactions.
export function applyPurchaseClaim(change,val,claim){
 if(!claim||!val)return val;
 const {id,oldNumber,number}=claim;
 if(change.entity==='purchases'&&change.id===id)
  return {...val,inventoryLedgerAccountCode:'1301',invoiceNumber:number,tempInvoiceNumber:oldNumber,isOfficial:true};
 if(change.entity==='journalEntries'&&val.referenceType==='purchase'&&val.referenceId===id){
  const updated=changeFields(val,['entryNumber','description'],oldNumber,number);
  if(Array.isArray(val.lines))updated.lines=val.lines.map(l=>changeFields(l,['description'],oldNumber,number));
  return updated;
 }
 if(change.entity==='vouchers'&&val.relatedDocType==='purchase'&&val.relatedDocId===id)
  return changeFields(val,['voucherNumber','description'],oldNumber,number);
 if(change.entity==='stockMovements'&&val.referenceType==='purchase'&&
  (val.referenceId===id||val.sourcePurchaseId===id||
   change.id.startsWith('sm-'+id+'-')||
   (id.startsWith('pur-mini-')&&change.id.startsWith('sm-mini-'+id.slice(9)+'-'))))
  return {...val,referenceNumber:number,referenceId:id,sourcePurchaseId:id};
 if(change.entity==='treasuries'&&Array.isArray(val.transactions))
  return {...val,transactions:val.transactions.map(t=>
   t.referenceType==='purchase'&&t.referenceId===id?
   changeFields(t,['voucherNumber','description'],oldNumber,number):t)};
 return val;
}
export async function claimNewPurchase(client,workspace,command){
 const candidates=command.changes.filter(c=>c.entity==='purchases'&&c.expectedVersion===0&&c.value);
 if(!candidates.length)return null;
 if(candidates.length!==1)throw new InputError('PURCHASE_SINGLE_DOCUMENT_REQUIRED',422);
 const c=candidates[0],id=c.id,oldNumber=String(c.value.invoiceNumber||'');
 if(!oldNumber||!command.changes.some(j=>j.entity==='journalEntries'&&j.expectedVersion===0&&j.value?.referenceType==='purchase'&&j.value?.referenceId===id))
  throw new InputError('PURCHASE_NUMBER_REQUIRES_LINKED_POSTING',422);
 const journal=command.changes.filter(j=>j.entity==='journalEntries'&&j.expectedVersion===0&&j.value?.referenceType==='purchase'&&j.value?.referenceId===id);
 if(journal.length!==1)throw new InputError('PURCHASE_SINGLE_LINKED_JOURNAL_REQUIRED',422);
 const lines=journal[0].value.lines||[];
 if(lines.some(l=>l.accountCode==='1302')||c.value.inventoryLedgerAccountCode&&c.value.inventoryLedgerAccountCode!=='1301')
  throw new InputError('PURCHASE_INVENTORY_LEDGER_UPDATE_REQUIRED',409);
 if(!lines.some(l=>l.accountCode==='1301'&&Number(l.debit)>0&&Number(l.credit||0)===0))
  throw new InputError('PURCHASE_INVENTORY_DEBIT_REQUIRED',422);
 const number=await peekPurchaseNumber(client,workspace);
 await client.query('INSERT INTO invoice_claims(workspace,invoice_number,invoice_id) VALUES($1,$2,$3)',[workspace,number,id]);
 return {id,oldNumber,number};
}

// A later offline command may still include a previously confirmed purchase's
// temporary transaction metadata in a whole treasury snapshot. Preserve only
// those two number-bearing fields for an exact transaction identity match.
export function preserveConfirmedPurchaseTransactionNumbers(previous,next){
 if(!Array.isArray(previous?.transactions)||!Array.isArray(next?.transactions))return next;
 const prior=new Map(previous.transactions.filter(t=>t?.id&&t.referenceType==='purchase'&&t.referenceId).map(t=>[t.id,t]));
 return {...next,transactions:next.transactions.map(t=>{
  const old=prior.get(t.id);
  if(!old||t.referenceType!=='purchase'||old.referenceId!==t.referenceId)return t;
  const out={...t};for(const key of ['voucherNumber','description']){
   if(old[key]===undefined)delete out[key];else out[key]=old[key];
  }
  return out;
 })};
}
