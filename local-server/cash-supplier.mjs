import {InputError} from './sync-domain.mjs';
export const CASH_SUPPLIER_ID='pt-cash-supplier';
export const CASH_SUPPLIER_NAME='مورد نقدي';
const fail=code=>{throw new InputError(code,409);};
const norm=v=>String(v||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/\s+/g,' ').trim();
export async function guardSupplierHierarchy(client,workspace,change,old,next,actorId,trustedSeed=false){
 if(change.entity==='parties'){
  if(change.id===CASH_SUPPLIER_ID){
   if(old)fail('CASH_SUPPLIER_IMMUTABLE');
   if(!trustedSeed||actorId!==null||!next||next.id!==CASH_SUPPLIER_ID||next.name!==CASH_SUPPLIER_NAME||next.type!=='supplier'||next.code!=='SUPP-0001'||next.isSubCustomer||next.parentPartyId||Number(next.balance)!==0||Number(next.openingBalance||0)!==0)fail('CASH_SUPPLIER_SERVER_ONLY');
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
