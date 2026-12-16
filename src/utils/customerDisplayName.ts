import type {Party,PaymentVoucher} from '../types';

type CustomerReference={
  customerId?:string;counterpartyId?:string;customerName?:string;
  subCustomerId?:string;subCustomerName?:string;customCustomerText?:string;
};
const parentOf=(party:Party)=>party.parentPartyId||(party as Party & {parentCustomerId?:string}).parentCustomerId;

/** Punctuation belongs to the name. Only a linked party or an explicit
 * invoice subcustomer field identifies a child (including walk-ins). */
export function invoiceCustomerLabel(
  invoice:CustomerReference|null|undefined,parties:readonly Party[]=[],fallback='زبون نقدي'
):string{
  if(!invoice)return fallback;
  const snapshot=invoice.customerName?.trim()||'';
  const id=invoice.customerId||invoice.counterpartyId;
  const record=id?parties.find(p=>p.id===id):undefined;
  const child=invoice.subCustomerId?parties.find(p=>p.id===invoice.subCustomerId):
    record?.isSubCustomer?record:undefined;
  const parentId=child&&parentOf(child);
  const main=record?.name?.trim()||snapshot||fallback;
  let name=main;
  let sub=invoice.subCustomerName?.trim()||'';
  if(child){
    // Never join a different account's child, or an unrelated main party.
    if(!child.isSubCustomer||!parentId||parentId===child.id||
      (id&&id!==child.id&&id!==parentId))return main;
    const parent=parentId===record?.id?record:parties.find(p=>p.id===parentId);
    if(parent?.isSubCustomer)return main;
    if(!parent&&id===child.id)return main;
    name=parent?.name?.trim()||snapshot||fallback;
    sub=child.name?.trim()||sub;
  }
  // Older mobile invoices embedded this exact marker in their snapshot.
  // Strip only a confirmed duplicate, never parse a registered party name.
  const marker=' - [فرع/قسم: '+sub+']';
  if(!record&&!child&&sub&&name.endsWith(marker))name=name.slice(0,-marker.length);
  if(!sub||name===sub||name.endsWith(' / '+sub))return name;
  return name+' / '+sub;
}

export function voucherPartyLabel(v:Pick<PaymentVoucher,'partyId'|'partyName'|'partyType'|'subCustomerId'|'subCustomerName'>,
  parties:readonly Party[]=[],fallback='عميل عام'){
  return invoiceCustomerLabel({customerId:v.partyId,customerName:v.partyName,
    subCustomerId:v.subCustomerId,subCustomerName:v.subCustomerName},
    v.partyType==='employee'?[]:parties,fallback);
}
