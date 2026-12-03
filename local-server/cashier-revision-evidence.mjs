import {InputError} from './sync-domain.mjs';
export async function readEffectiveCashierPosting(client,workspace,entity,id){
 const rows=(await client.query("SELECT receipt->'cashierRevisionAudit' AS audit FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2 AND receipt->'cashierRevisionAudit'->>'entity'=$3 AND receipt->'cashierRevisionAudit'->'effectivePosting' IS NOT NULL ORDER BY approved_at DESC LIMIT 1",[workspace,id,entity])).rows;
 const e=rows[0]?.audit?.effectivePosting;if(!e)return undefined;
 if(typeof e.journalId!=='string'||!['movementIds','transactionIds','voucherIds'].every(k=>Array.isArray(e[k])&&e[k].every(x=>typeof x==='string')&&new Set(e[k]).size===e[k].length))throw new InputError('CASHIER_REVISION_EVIDENCE_INVALID',409);
 return e;
}
