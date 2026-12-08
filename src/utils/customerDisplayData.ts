export interface CustomerDisplayLine {
  id: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}
export interface CustomerDisplaySnapshot {
  type: 'lobnan-customer-display-snapshot';
  items: {name:string;quantity:number;price:number;total:number}[];
  amount: number;
  currency: string;
  active: boolean;
}
const finite = (n:unknown) => typeof n==='number' && Number.isFinite(n) ? n : 0;
const money = (n:unknown) => Math.round(finite(n)*100)/100;

/** A strictly customer-facing snapshot: never export party, staff, payment,
 * warehouse, journal, auth token, notes, or invoice identity to the display. */
export function customerDisplaySnapshot(
  lines: readonly CustomerDisplayLine[], amount:number, currency:string, active:boolean
):CustomerDisplaySnapshot {
  return {
    type:'lobnan-customer-display-snapshot',
    active,
    items: active ? lines.filter(line=>line.itemName.trim()&&finite(line.quantity)>0)
      .slice(0,60).map(line=>({
        name:line.itemName.trim().slice(0,140),
        quantity:Math.max(0,finite(line.quantity)),
        price:money(line.unitPrice),
        total:money(line.total)
      })) : [],
    amount:active?money(amount):0,
    currency:typeof currency==='string'?currency.slice(0,12):''
  };
}
export function totalDigitsSize(amount:number):number {
  const text=money(amount).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  if(text.length<=6)return 72;
  if(text.length<=8)return 60;
  if(text.length<=10)return 48;
  if(text.length<=12)return 40;
  return 30;
}
/** Readable LED digits that fit naturally without enlarging its black backing. */
export function cashierLedTextSize(amount:number):number {
  const length=formatCustomerAmount(amount).length;
  return Math.max(16,Math.min(45,Math.floor(192/(length*0.56))));
}
export function formatCustomerAmount(value:number):string {
  return money(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}
