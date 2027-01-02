import {isVoucherAmendmentIntent} from './voucherAmendmentIntent';
import {recordKey,type StoredRecord,type SyncCommand} from './types';
function equal(a:unknown,b:unknown):boolean{
 if(a===b)return true;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>equal(x,b[i]));
 if(a&&b&&typeof a==='object'&&typeof b==='object'){
  const x=a as Record<string,unknown>,y=b as Record<string,unknown>;
  return Object.keys(x).length===Object.keys(y).length&&Object.keys(x).every(k=>Object.prototype.hasOwnProperty.call(y,k)&&equal(x[k],y[k]));
 }
 return false;
}
export function isLegacyInvoiceDelete(cmd:SyncCommand,actor:string):boolean{
 const c=cmd.changes[0];
 return !!actor&&cmd.actorId===actor&&cmd.status==='rejected'&&!cmd.atomicInvoiceId&&!cmd.invoiceRevision&&cmd.changes.length===1&&c?.entity==='invoices'&&c.value===null&&c.expectedVersion>0&&
 /ENTITY_PERMISSION_DENIED|FINANCIAL_RECORD_REQUIRES_REVERSAL|OFFICIAL_INVOICE_REQUIRES_FINANCIAL_REVISION/i.test(cmd.error||'')&&!String(cmd.error).startsWith('LEGACY_DELETE_RECOVERY_REVIEW:');
}
export function planExactReceiptReplay(cmd:SyncCommand,rows:readonly StoredRecord[],actor:string,dependent:boolean):StoredRecord[]|null{
 if(isVoucherAmendmentIntent(cmd)||!actor||cmd.actorId!==actor||dependent||cmd.status!=='pending'||!cmd.error||cmd.invoiceRevision||cmd.atomicInvoiceId||!cmd.changes.length||cmd.changes.length!==rows.length)return null;
 const map=new Map(rows.map(r=>[r.key,r]));
 if(map.size!==rows.length)return null;
 const result:StoredRecord[]=[];
 for(const c of cmd.changes){
  if(c.entity!=='vouchers'||!c.value||c.expectedVersion<1)return null;
  const r=map.get(recordKey(c.entity,c.id));
  if(!r||r.entity!==c.entity||r.id!==c.id||r.version!==c.expectedVersion||!r.value||!equal(r.value,c.value))return null;
  result.push(r);
 }
 return result;
}
