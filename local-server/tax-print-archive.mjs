import {createHash} from 'node:crypto';
import {InputError} from './sync-domain.mjs';
const fail=(code,status=422)=>{throw new InputError(code,status);};
const idOk=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{12,100}$/.test(v);
const serialOk=v=>typeof v==='string'&&/^\d{1,12}$/.test(v);
const png=v=>typeof v==='string'&&v.length<=12_000_000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v);
export function nextSerial(serial){
 if(!serial)return '';
 return Number(serial)>=999999999999?'':String(Number(serial)+1).padStart(serial.length,'0');
}
export function validateTaxRecord(r){
 if(!r||!idOk(r.id)||!serialOk(r.serial)||r.data?.serial!==r.serial||!(png(r.renderedPng)||(r.templateVersion==='tax-v1'&&r.renderedPng===''))||!Number.isSafeInteger(r.totalCents)||r.totalCents<0||r.totalCents>9999999999)fail('TAX_INVALID_RECORD');
 if(typeof r.data.customer!=='string'||!r.data.customer.trim()||r.data.customer.length>1000||typeof r.data.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.data.date)||!Array.isArray(r.data.lines)||r.data.lines.length>15||JSON.stringify(r.data).length>100000)fail('TAX_INVALID_DATA');
 if(r.data.currency!==undefined&&!['ILS','USD','JOD'].includes(r.data.currency))fail('TAX_INVALID_CURRENCY');
 if(r.data.applyStamp?!png(r.stampData):r.stampData!=='')fail('TAX_INVALID_STAMP');
 for(const k of ['createdAt','updatedAt'])if(typeof r[k]!=='string'||!Number.isFinite(Date.parse(r[k]))||r[k].length>40)fail('TAX_INVALID_DATE');
 return {id:r.id,serial:r.serial,data:r.data,stampData:r.stampData,totalCents:r.totalCents,renderedPng:r.renderedPng,createdAt:r.createdAt,updatedAt:r.updatedAt,...(r.templateVersion==='tax-v1'?{templateVersion:r.templateVersion}:{})};
}
export function taxAccess(access,write){
 if(!access?.can('view')||!access.can('view_invoices')||(write&&!access.can(write)))fail('TAX_ARCHIVE_PERMISSION_DENIED',403);
}
async function currentNext(client,workspace){
 const row=(await client.query('SELECT serial FROM tax_print_archive WHERE workspace=$1 ORDER BY serial_num DESC LIMIT 1',[workspace])).rows[0];
 return nextSerial(row?.serial);
}
export async function taxList(pool,workspace,access){
 taxAccess(access);
 const rows=(await pool.query("SELECT id,serial,payload->>'createdAt' AS \"createdAt\",payload->>'updatedAt' AS \"updatedAt\",payload->'data'->>'customer' AS customer,payload->'data'->>'date' AS date,payload->'data'->>'currency' AS currency,(payload->>'totalCents')::bigint AS total,payment_tracking AS payment FROM tax_print_archive WHERE workspace=$1 ORDER BY serial_num DESC",[workspace])).rows;
 return {records:rows.map(({total,currency,payment,...r})=>({...r,totalCents:Number(total),...(currency?{currency}:{}),payment:publicTaxPayment(payment)})),next:nextSerial(rows[0]?.serial),dataOnlyVersion:'tax-v1',paymentTrackingVersion:1};
}
export async function taxGet(pool,workspace,id,access,fieldsOnly=false){
 taxAccess(access);if(!idOk(id))fail('TAX_INVALID_ID');
 const sql=fieldsOnly?"SELECT (payload - 'renderedPng') || jsonb_build_object('renderedPng','','fieldsOnly',true) AS payload FROM tax_print_archive WHERE workspace=$1 AND id=$2":"SELECT payload FROM tax_print_archive WHERE workspace=$1 AND id=$2";
 const row=(await pool.query(sql,[workspace,id])).rows[0];
 if(!row)fail('TAX_NOT_FOUND',404);return row.payload;
}
// Opt-in compact acknowledgement: old clients still receive the full archived image.
function taxSaveReply(record,next,compact){
 if(!compact)return {record,next};
 return {record:{id:record.id,serial:record.serial,updatedAt:record.updatedAt},next};
}
export async function taxSave(pool,workspace,body,actor,access){
 taxAccess(access);if(!actor||!idOk(body?.requestId))fail('TAX_INVALID_REQUEST');
 const r=validateTaxRecord(body.record),expected=body.expectedUpdatedAt??null,legacy=body.legacy===true;
 if(expected!==null&&typeof expected!=='string')fail('TAX_INVALID_REQUEST');
 const fingerprint=createHash('sha256').update(JSON.stringify({r,expected,legacy})).digest('hex');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('tax-print:'||$1::text,0))",[workspace]);
  const receipt=(await client.query('SELECT actor_id,fingerprint FROM tax_print_requests WHERE workspace=$1 AND request_id=$2',[workspace,body.requestId])).rows[0];
  if(receipt){
   if(receipt.actor_id!==actor||receipt.fingerprint!==fingerprint)fail('TAX_REQUEST_REUSED',409);
   const prior=(await client.query('SELECT payload FROM tax_print_archive WHERE workspace=$1 AND id=$2',[workspace,r.id])).rows[0]?.payload;
   if(!prior||prior.updatedAt!==r.updatedAt)fail('TAX_RECORD_CHANGED',409);
   const next=await currentNext(client,workspace);await client.query('COMMIT');return taxSaveReply(prior,next,body.compactReceipt===true);
  }
  const prior=(await client.query('SELECT payload FROM tax_print_archive WHERE workspace=$1 AND id=$2',[workspace,r.id])).rows[0]?.payload;
  if(legacy&&prior){
   // Repeated migration after a lost response is safe only for exactly identical content.
   const equal=(await client.query('SELECT payload=$3::jsonb AS same FROM tax_print_archive WHERE workspace=$1 AND id=$2',[workspace,r.id,JSON.stringify(r)])).rows[0]?.same;
   if(!equal)fail('TAX_RECORD_CHANGED',409);
  }else{
   taxAccess(access,prior?'edit':'add');
   if((prior?.updatedAt??null)!==expected)fail('TAX_RECORD_CHANGED',409);
   if(prior&&prior.serial!==r.serial)fail('TAX_SERIAL_IMMUTABLE',409);
   if(prior&&(prior.createdAt!==r.createdAt||prior.updatedAt===r.updatedAt))fail('TAX_RECORD_CHANGED',409);
   if(!prior){
    const collision=(await client.query('SELECT id FROM tax_print_archive WHERE workspace=$1 AND serial_num=$2',[workspace,Number(r.serial)])).rows[0];
    if(collision)fail('TAX_SERIAL_EXISTS',409);
    const next=await currentNext(client,workspace);
    if(!legacy&&next&&r.serial!==next)fail('TAX_SEQUENCE_CHANGED',409);
    if(!legacy&&!next&&(await client.query('SELECT 1 FROM tax_print_archive WHERE workspace=$1 LIMIT 1',[workspace])).rowCount)fail('TAX_SEQUENCE_EXHAUSTED',409);
   }
   await client.query('INSERT INTO tax_print_archive(workspace,id,serial,serial_num,payload,actor_id) VALUES($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT(workspace,id) DO UPDATE SET payload=EXCLUDED.payload,actor_id=EXCLUDED.actor_id',[workspace,r.id,r.serial,Number(r.serial),JSON.stringify(r),actor]);
  }
  await client.query('INSERT INTO tax_print_requests(workspace,request_id,actor_id,fingerprint) VALUES($1,$2,$3,$4)',[workspace,body.requestId,actor,fingerprint]);
  const next=await currentNext(client,workspace);
  await client.query('COMMIT');return taxSaveReply(r,next,body.compactReceipt===true);
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}

// Administrative follow-up only. Never change the tax invoice payload, serial,
// invoice revision, accounting records, financial events, or the tax save queue.
const paymentMethods=new Set(['cash','bank','cheque','wallet','other']);
export function validateTaxPayment(body){
 if(!idOk(body?.id)||!idOk(body?.requestId)||!Number.isSafeInteger(body?.expectedRevision)||body.expectedRevision<0||body.expectedRevision>=Number.MAX_SAFE_INTEGER)fail('TAX_PAYMENT_INVALID');
 const fields=body.payment;
 if(!fields||!['paid','unpaid'].includes(fields.status))fail('TAX_PAYMENT_INVALID');
 if(fields.status==='unpaid')return {status:'unpaid',date:'',method:'',place:'',reference:'',notes:''};
 const date=fields.date;
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||!paymentMethods.has(fields.method))fail('TAX_PAYMENT_INVALID');
 const text=(key,max)=>{
  const v=fields[key]??'';
  if(typeof v!=='string'||v.length>max)fail('TAX_PAYMENT_INVALID');
  return v.trim();
 };
 return {status:'paid',date,method:fields.method,place:text('place',240),reference:text('reference',160),notes:text('notes',2000)};
}
function publicTaxPayment(value){
 if(!value)return null;
 const {requestId,...payment}=value;return payment;
}
export async function taxSavePayment(pool,workspace,body,actor,access){
 taxAccess(access,'edit');if(!actor)fail('TAX_LOGIN_REQUIRED',401);
 const payment=validateTaxPayment(body);
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const row=(await client.query('SELECT payment_tracking FROM tax_print_archive WHERE workspace=$1 AND id=$2 FOR UPDATE',[workspace,body.id])).rows[0];
  if(!row)fail('TAX_NOT_FOUND',404);
  const previous=row.payment_tracking;
  if(previous?.requestId===body.requestId){
   if(previous.updatedBy!==actor||previous.revision!==body.expectedRevision+1||Object.keys(payment).some(key=>previous[key]!==payment[key]))fail('TAX_PAYMENT_REQUEST_REUSED',409);
   await client.query('COMMIT');return {id:body.id,payment:publicTaxPayment(previous)};
  }
  if((previous?.revision??0)!==body.expectedRevision)fail('TAX_PAYMENT_CHANGED',409);
  const value={...payment,revision:body.expectedRevision+1,updatedBy:actor,updatedAt:new Date().toISOString(),requestId:body.requestId};
  await client.query('UPDATE tax_print_archive SET payment_tracking=$3::jsonb WHERE workspace=$1 AND id=$2',[workspace,body.id,JSON.stringify(value)]);
  await client.query('COMMIT');return {id:body.id,payment:publicTaxPayment(value)};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
