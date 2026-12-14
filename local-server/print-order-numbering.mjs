import {InputError} from './sync-domain.mjs';
const fail=(code,status=409)=>{throw new InputError(code,status)};
const official=/^JOB-([0-9]{4})-([0-9]{4,12})$/;
const dateYear=value=>{
 const str=String(value||'').slice(0,10);
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(str)||
    !Number.isFinite(Date.parse(str+'T00:00:00Z'))||
    new Date(str+'T00:00:00Z').toISOString().slice(0,10)!==str)
   fail('PRINT_ORDER_CREATED_DATE_INVALID',422);
 return Number(str.slice(0,4));
};
const n=row=>{
 const result=Number(row?.n??row?.last_number??0);
 if(!Number.isSafeInteger(result)||result<0||result>999999999999)
   fail('PRINT_ORDER_SERIAL_BASELINE_INVALID');
 return result;
};
async function historicalPeak(client,workspace,year){
 const regex='^JOB-'+year+'-[0-9]{4,12}$';
 // One bounded-to-a-year, one-time legacy seed when a workspace first uses
 // the new central claim registry. Subsequent orders require only the one
 // locked sequence row, never a full database scan or bootstrap to a device.
 const [records,events]=await Promise.all([
  client.query(
   "SELECT COALESCE(MAX(CASE WHEN value->>'orderNumber' ~ $2 THEN substring(value->>'orderNumber' FROM 10)::bigint ELSE 0 END),0) AS n FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND value IS NOT NULL",
   [workspace,regex]),
  client.query(
   "SELECT COALESCE(MAX(CASE WHEN change->>'entity'='printOrders' AND change->'value'->>'orderNumber' ~ $2 THEN substring(change->'value'->>'orderNumber' FROM 10)::bigint ELSE 0 END),0) AS n FROM sync_events e CROSS JOIN LATERAL jsonb_array_elements(e.changes) change WHERE e.workspace=$1",
   [workspace,regex])
 ]);
 return Math.max(n(records.rows[0]),n(events.rows[0]));
}
/**
 * Called exclusively from SyncService.pushInTx under its serialized
 * workspace FOR UPDATE lock. A new online/offline workshop ticket proposes
 * TEMP-JOB-<immutable ID>; only the server can return JOB-YYYY-NNNN.
 * Older official-looking tickets keep their number but must claim it once.
 */
export async function claimPrintOrderNumber(client,workspace,orderId,raw){
 if(!raw||raw.id!==orderId)fail('PRINT_ORDER_RECORD_ID_MISMATCH',422);
 const tmp='TEMP-JOB-'+orderId;
 const isAuto=raw.orderNumber===tmp;
 const matched=String(raw.orderNumber||'').match(official);
 if(!isAuto&&!matched)fail('PRINT_ORDER_NUMBER_INVALID',422);
 const year=isAuto?dateYear(raw.createdAt):Number(matched[1]);
 if(year<2000||year>9999)fail('PRINT_ORDER_YEAR_INVALID');
 const prev=(await client.query(
  'SELECT last_number FROM print_order_sequences WHERE workspace=$1 AND year=$2 FOR UPDATE',
  [workspace,year])).rows;
 let last;
 if(prev.length===1)last=n(prev[0]);
 else {
  last=await historicalPeak(client,workspace,year);
  await client.query(
   'INSERT INTO print_order_sequences(workspace,year,last_number) VALUES($1,$2,$3) ON CONFLICT (workspace,year) DO NOTHING',
   [workspace,year,last]);
 }
 const proposed=isAuto?last+1:Number(matched[2]);
 if(!Number.isSafeInteger(proposed)||proposed<1||proposed>999999999999)
  fail('PRINT_ORDER_SERIAL_EXHAUSTED');
 const number=isAuto?'JOB-'+year+'-'+String(proposed).padStart(4,'0'):raw.orderNumber;
 const duplicate=(await client.query(
  "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND value->>'orderNumber'=$2 AND record_id<>$3 LIMIT 1",
  [workspace,number,orderId])).rows;
 if(duplicate.length)fail('PRINT_ORDER_NUMBER_CONFLICT_REVIEW_REQUIRED');
 const claim=await client.query(
  'INSERT INTO print_order_claims(workspace,order_number,order_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING order_id',
  [workspace,number,orderId]);
 if(claim.rowCount!==1)fail('PRINT_ORDER_NUMBER_ALREADY_RESERVED');
 if(proposed>last){
  const updated=await client.query(
   'UPDATE print_order_sequences SET last_number=$3 WHERE workspace=$1 AND year=$2',
   [workspace,year,proposed]);
  if(updated.rowCount!==1)fail('PRINT_ORDER_SERIAL_UPDATE_FAILED');
 }
 return isAuto?{...raw,orderNumber:number,
   tempOrderNumber:tmp,isOfficial:true}:raw;
}
