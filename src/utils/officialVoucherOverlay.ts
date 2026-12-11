/** Open the existing official receipt/payment editor without navigating away
 * from the working screen. These events contain no financial posting command,
 * invoice contents, account credentials, or saved draft.
 */
export type QuickOfficialVoucherKind = 'receipt'|'payment';
export const OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT='lobnan:open-official-voucher-overlay';
export const QUERY_POS_VOUCHER_CUSTOMER_EVENT='lobnan:query-pos-voucher-customer';

export type PosVoucherCustomerSelection={
  ownerId:string;
  targetType:'customer'|'supplier'|'employee';
  partyId:string;
  subCustomerId?:string;
};
export type PosVoucherCustomerQuery={
  ownerId:string;
  respond:(value:unknown)=>void;
};

export const isQuickOfficialVoucherKind=(value:unknown):value is QuickOfficialVoucherKind=>
  value==='receipt'||value==='payment';

export const isPosVoucherCustomerSelection=(value:unknown,ownerId:string):value is PosVoucherCustomerSelection=>{
  if(!ownerId||!value||typeof value!=='object'||Array.isArray(value))return false;
  const s=value as Record<string,unknown>;
  return s.ownerId===ownerId &&
    (s.targetType==='customer'||s.targetType==='supplier'||s.targetType==='employee') &&
    typeof s.partyId==='string'&&s.partyId.length<=256 &&
    (s.subCustomerId===undefined||typeof s.subCustomerId==='string'&&s.subCustomerId.length<=256);
};

export function openOfficialVoucherOverlay(kind:QuickOfficialVoucherKind):void{
  window.dispatchEvent(new CustomEvent(OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,{detail:{kind}}));
}

/** Synchronous query returns the currently mounted POS selection, not a
 * possibly stale localStorage draft. Outside POS the answer is null.
 */
export function queryPosVoucherCustomer(ownerId:string):PosVoucherCustomerSelection|null{
  if(!ownerId||typeof window==='undefined')return null;
  let chosen:PosVoucherCustomerSelection|null=null;
  const request:PosVoucherCustomerQuery={
    ownerId,
    respond(value:unknown){
      if(isPosVoucherCustomerSelection(value,ownerId))chosen=value;
    }
  };
  window.dispatchEvent(new CustomEvent(QUERY_POS_VOUCHER_CUSTOMER_EVENT,{detail:request}));
  return chosen;
}
