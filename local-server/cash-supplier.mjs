import {isDeepStrictEqual} from 'node:util';
import {InputError,validateJournal} from './sync-domain.mjs';
export const CASH_SUPPLIER_ID='pt-cash-supplier';
export const CASH_SUPPLIER_NAME='مورد نقدي';
const fail=code=>{throw new InputError(code,409);};
const norm=v=>String(v||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/\s+/g,' ').trim();
// Only the dedicated server transfer planner can supply the internal ID.
// An ordinary sync push cannot gain authority by forging a document or command
// name. Even a trusted transfer may change ONLY the exact signed card delta.
const cents=n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e12&&Math.abs(n*100-Math.round(n*100))<0.00001?Math.round(n*100):null;
function validCashSupplierClearing(change,old,next,actorId,authorizedId,command){
 if(!actorId||!authorizedId?.startsWith('clr-transfer-')||command?.id!=='account-transfer-'+authorizedId.slice('clr-transfer-'.length)||
  !Array.isArray(command.changes)||old.id!==CASH_SUPPLIER_ID||old.type!=='supplier'||old._deleted||old.isSubCustomer||old.parentPartyId||
  !next||!isDeepStrictEqual({...next,balance:old.balance},old)||!Number.isInteger(change.expectedVersion)||change.expectedVersion<1)return false;
 const records=command.changes.filter(c=>c.entity==='debtClearings'),journals=command.changes.filter(c=>c.entity==='journalEntries');
 if(records.length!==1||journals.length!==1||command.changes.filter(c=>c.entity==='parties'&&c.id===CASH_SUPPLIER_ID).length!==1||
   command.changes.some(c=>!['parties','accounts','debtClearings','journalEntries'].includes(c.entity)))return false;
 const r=records[0].value,j=journals[0].value;
 if(records[0].id!==authorizedId||records[0].expectedVersion!==0||r?.id!==authorizedId||![2,3].includes(r.transferVersion)||
  journals[0].id!=='entry-'+authorizedId||journals[0].expectedVersion!==0||j?.id!==journals[0].id||
  r.journalEntryId!==j.id||j.referenceId!==r.id||j.referenceType!=='clearance'||j.accountTransferVersion!==r.transferVersion||
  !['debit','credit'].includes(r.balanceSide)||!Array.isArray(j.lines))return false;
 const source=r.sourceId===CASH_SUPPLIER_ID,target=r.targetId===CASH_SUPPLIER_ID;
 if(source===target||(source?r.sourceType:r.targetType)!=='supplier')return false;
 const amount=cents(r.amount),discount=cents((source?r.sourceDiscount:r.targetDiscount)??0);
 const before=cents(old.balance),after=cents(next.balance);
 if(amount===null||amount<=0||discount===null||discount<0||before===null||after===null)return false;
 const debit=source?r.balanceSide==='credit':r.balanceSide==='debit',total=amount+discount;
 const legs=j.lines.filter(l=>l.counterpartyId===CASH_SUPPLIER_ID);
 if(legs.length!==1||legs[0].counterpartyType!=='supplier'||legs[0].accountCode!=='2101'||
  cents(legs[0].debit)!==(debit?total:0)||cents(legs[0].credit)!==(debit?0:total)||
  after-before!==(debit?total:-total))return false;
 try{validateJournal(j);}catch{return false;}
 return true;
}
export async function guardSupplierHierarchy(client,workspace,change,old,next,actorId,trustedSeed=false,authorizedId=null,command=null){
 if(change.entity==='parties'){
  if(change.id===CASH_SUPPLIER_ID){
   if(old){
    if(!validCashSupplierClearing(change,old,next,actorId,authorizedId,command))fail('CASH_SUPPLIER_IMMUTABLE');
   }else if(!trustedSeed||actorId!==null||!next||next.id!==CASH_SUPPLIER_ID||next.name!==CASH_SUPPLIER_NAME||next.type!=='supplier'||next.code!=='SUPP-0001'||next.isSubCustomer||next.parentPartyId||Number(next.balance)!==0||Number(next.openingBalance||0)!==0)fail('CASH_SUPPLIER_SERVER_ONLY');
  }else if(next?.type==='supplier'&&norm(next.name)===norm(CASH_SUPPLIER_NAME)&&!next.isSubCustomer)fail('CASH_SUPPLIER_NAME_RESERVED');
  if(old?.type==='supplier'&&old.isSubCustomer&&(next?.type!=='supplier'||next?.isSubCustomer!==true||next?.parentPartyId!==old.parentPartyId)&&!next?._deleted)fail('SUPPLIER_PARENT_IMMUTABLE');
  if(old&&['supplier','both'].includes(old.type)&&!old.isSubCustomer&&next&&(!['supplier','both'].includes(next.type)||next.isSubCustomer)){
   const children=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='parties' AND value->>'parentPartyId'=$2 AND value->>'type'='supplier' AND coalesce(value->>'_deleted','false')<>'true' LIMIT 1",[workspace,change.id])).rows;
   if(children.length)fail('SUPPLIER_PARENT_IMMUTABLE');
  }
  if(next?.type==='supplier'&&next.isSubCustomer&&!next._deleted){
   const parent=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",[workspace,next.parentPartyId])).rows[0]?.value;
   if(!parent||parent._deleted||parent.isSubCustomer||!['supplier','both'].includes(parent.type)||next.parentPartyId===change.id)fail('SUPPLIER_PARENT_INVALID');
   if(!old||norm(old.name)!==norm(next.name)){
    const rows=(await client.query("SELECT record_id,value->>'name' AS name FROM sync_records WHERE workspace=$1 AND entity='parties' AND value->>'parentPartyId'=$2 AND value->>'type'='supplier' AND value->>'isSubCustomer'='true' AND coalesce(value->>'_deleted','false')<>'true' AND record_id<>$3",[workspace,next.parentPartyId,change.id])).rows;
    if(!norm(next.name)||rows.some(r=>norm(r.name)===norm(next.name)))fail('SUB_SUPPLIER_ALREADY_EXISTS');
   }
  }
 }
 if(!next)return;
 const partyId=next.counterpartyId||next.supplierId||next.customerId||next.partyId;
 if(partyId!==CASH_SUPPLIER_ID&&next.customerId!==CASH_SUPPLIER_ID&&next.supplierId!==CASH_SUPPLIER_ID)return;
 if(['purchases','invoices'].includes(change.entity)){
  const total=Number(next.baseTotalAmount??Number(next.totalAmount)*Number(next.exchangeRate||1));
  const paid=Number(next.basePaidAmount??Number(next.paidAmount||0)*Number(next.exchangeRate||1));
  if(!Number.isFinite(total)||!Number.isFinite(paid)||Math.round(total*100)!==Math.round(paid*100)||next.paymentMethod==='credit')fail('CASH_SUPPLIER_REQUIRES_FULL_PAYMENT');
 }
 if(['purchaseReturns','salesReturns'].includes(change.entity)&&next.settlementType==='credit_balance')fail('CASH_SUPPLIER_REQUIRES_CASH_REFUND');
 if(change.entity==='vouchers'&&next.voucherNumber==='AUTO-PAYMENT'&&
    (next.paymentPurpose!=='settle_existing_payable'||next.partyType!=='supplier'||
     next.accountCode!=='2101'))fail('CASH_SUPPLIER_ONLY_EXISTING_PAYABLE');
}
