import {InputError} from './sync-domain.mjs';
import {formatVoucherSequence} from './voucher-numbering.compiled.mjs';
// Called with the workspace row locked. Reserve old numbers from vouchers AND
// immutable journal entries, even after a voucher is cancelled or tombstoned.
export async function allocateVoucherNumber(client,workspace,prefix){
 if(!['RCT','PAY'].includes(prefix))throw new InputError('VOUCHER_SERIAL_PREFIX_INVALID',422);
 const result=await client.query("SELECT COALESCE(MAX(CAST(substring(serial FROM $3) AS bigint)),0) AS max_seq FROM (SELECT value->>'voucherNumber' AS serial FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'voucherNumber' LIKE $2 UNION ALL SELECT substring(value->>'entryNumber' FROM 4) AS serial FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'entryNumber' LIKE 'JE-'||$2) serials",[workspace,prefix+'-%','^'+prefix+'-(?:[0-9]{4}-)?([0-9]+)$']);
 const n=Number(result.rows[0]?.max_seq??0)+1;
 try{return formatVoucherSequence(prefix,n)}catch{throw new InputError('VOUCHER_SERIAL_EXHAUSTED',409)}
}
