// Shared, UI-independent contract. Never translate a document by merely changing its label.
export const CASHIER_OPERATION_ORDER=['sale','saleReturn','purchase','purchaseReturn'] as const;
export type CashierOperation=typeof CASHIER_OPERATION_ORDER[number];
export const CASHIER_OPERATION_META={
 sale:{label:'مبيعات',prefix:'INV',party:'customer',stock:'out',settlement:'receipt',price:'sale',color:'#2563ab',linked:false},
 saleReturn:{label:'مرتجع مبيعات',prefix:'SRN',party:'customer',stock:'in',settlement:'payment',price:'originalSale',color:'#bd7b16',linked:true},
 purchase:{label:'مشتريات',prefix:'PUR',party:'supplier',stock:'in',settlement:'payment',price:'purchase',color:'#16825d',linked:false},
 purchaseReturn:{label:'مرتجع مشتريات',prefix:'PRN',party:'supplier',stock:'out',settlement:'receipt',price:'originalPurchase',color:'#b33c49',linked:true},
} as const satisfies Record<CashierOperation,{label:string;prefix:string;party:'customer'|'supplier';stock:'in'|'out';settlement:'receipt'|'payment';price:string;color:string;linked:boolean}>;

export function nextCashierOperation(current:CashierOperation,allowed:ReadonlySet<CashierOperation>):CashierOperation{
 const start=CASHIER_OPERATION_ORDER.indexOf(current);
 if(start<0)throw Error('CASHIER_OPERATION_INVALID');
 for(let step=1;step<=CASHIER_OPERATION_ORDER.length;step++){
  const next=CASHIER_OPERATION_ORDER[(start+step)%CASHIER_OPERATION_ORDER.length];
  if(allowed.has(next))return next;
 }
 return current;
}
export type CashierSwitchState={saving:boolean;editingPosted:boolean;hasUnsavedInput:boolean;heldConfirmed:boolean};
export function cashierSwitchGuard(state:CashierSwitchState):'blocked'|'hold-required'|'allowed'{
 if(state.saving||state.editingPosted)return 'blocked';
 if(state.hasUnsavedInput&&!state.heldConfirmed)return 'hold-required';
 return 'allowed';
}
export function cashierSettlement(cash:number,bank:number,total:number){
 if(![cash,bank,total].every(Number.isFinite)||cash<0||bank<0||total<0)throw Error('CASHIER_SETTLEMENT_INVALID');
 const cents=(v:number)=>Math.round((v+Number.EPSILON)*100);
 const paid=cents(cash)+cents(bank),amount=cents(total);
 if(paid>amount)throw Error('CASHIER_SETTLEMENT_EXCEEDS_TOTAL');
 return {paymentMethod:bank>0?'bank_transfer':cash>0?'cash':'credit',paidAmount:paid/100,remainingAmount:(amount-paid)/100};
}
