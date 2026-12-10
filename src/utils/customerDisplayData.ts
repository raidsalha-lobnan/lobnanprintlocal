export interface CustomerDisplayLine {
  id: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  count?: number;
  hasDimensions?: boolean;
}
export interface CustomerDisplaySnapshot {
  type: 'lobnan-customer-display-snapshot';
  items: {name:string;quantity:number;price:number;total:number}[];
  amount: number;
  currency: string;
  active: boolean;
  itemCount: number;
  pieceCount: number;
}
const finite = (n:unknown) => typeof n==='number' && Number.isFinite(n) ? n : 0;
const money = (n:unknown) => Math.round(finite(n)*100)/100;

/** A strictly customer-facing snapshot: never export party, staff, payment,
 * warehouse, journal, auth token, notes, or invoice identity to the display. */
export function customerDisplaySnapshot(
  lines: readonly CustomerDisplayLine[], amount:number, currency:string, active:boolean
):CustomerDisplaySnapshot {
  const soldLines=active?lines.filter(line=>line.itemName.trim()&&finite(line.quantity)>0):[];
  return {
    type:'lobnan-customer-display-snapshot',
    active,
    itemCount:soldLines.length,
    // Dimension-based goods have area as quantity; count physical pieces, not square meters.
    pieceCount:Math.round(soldLines.reduce((sum,line)=>sum+Math.max(0,
      finite(line.hasDimensions?(line.count??line.quantity):line.quantity)),0)*1000)/1000,
    items: soldLines.slice(0,60).map(line=>({
        name:line.itemName.trim().slice(0,140),
        quantity:Math.max(0,finite(line.quantity)),
        price:money(line.unitPrice),
        total:money(line.total)
      })),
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
/** The box belongs to the cashier layout, not to the number of digits.
 * Earlier versions saved {x,y,w,h}; preserve the user's last real box size.
 * Missing or corrupt dimensions fall back to the black panel in the reference
 * screenshot (176 × 108 pixels). A previous auto-sized 0.00 must NOT shrink it.
 */
export type CashierLedGeometry = {x:number;y:number;width:number;height:number};
export function cashierLedGeometry(
  stored:unknown, viewportWidth:number, viewportHeight:number
):CashierLedGeometry {
  const obj=(stored&&typeof stored==='object'?stored:{}) as Record<string,unknown>;
  const bound=(raw:unknown,lo:number,hi:number,otherwise:number)=>{
    const n=typeof raw==='number'?raw:NaN;
    return Number.isFinite(n)?Math.round(Math.min(hi,Math.max(lo,n))):otherwise;
  };
  const width=bound(obj.w ?? obj.width,164,Math.min(320,Math.max(164,viewportWidth)),176);
  const height=bound(obj.h ?? obj.height,96,Math.min(150,Math.max(96,viewportHeight)),108);
  return {
    x:bound(obj.x,0,Math.max(0,viewportWidth-width),0),
    y:bound(obj.y,0,Math.max(0,viewportHeight-height),0),
    width,height
  };
}

/** Use the real glyph width in the cashier's font, not a conservative
 * character-count estimate. The largest size that fits is chosen while the
 * black panel remains exactly the same size and in the same saved position.
 * Measured dimensions are for the full rendered amount at a 100px font size.
 */
export function cashierLedTextSize(
  amount:number,
  width=176,
  height=108,
  measuredAt100?:{width:number;height:number}
):number {
  const digits=formatCustomerAmount(amount).length;
  const fallback={width:digits*56,height:78};
  const measured=measuredAt100 &&
    Number.isFinite(measuredAt100.width) && measuredAt100.width>0 &&
    Number.isFinite(measuredAt100.height) && measuredAt100.height>0
      ?measuredAt100:fallback;
  const usableWidth=Math.max(50,width-12);
  const usableHeight=Math.max(35,height-12);
  // A small safety margin handles differences between canvas and DOM
  // rasterization and the red LED glow without wasting large blank borders.
  const factor=Math.min(usableWidth/measured.width,usableHeight/measured.height);
  return Math.max(14,Math.min(104,Math.floor(100*factor)));
}
/** Find the largest size that fits a measured amount inside a fixed price panel.
 * The caller measures the real DOM glyph box at each trial size. We do not
 * resize the black panel, ellipsize digits, or impose a fixed 30/90px font.
 */
export function fitPosPriceFontSize(
  availableWidth:number,
  availableHeight:number,
  measureAtSize:(fontSize:number)=>{width:number;height:number}
):number {
  if (!Number.isFinite(availableWidth) || !Number.isFinite(availableHeight) ||
      availableWidth<=0 || availableHeight<=0) return 0;
  let low=0;
  let high=Math.max(1,availableHeight*2);
  for (let i=0;i<22;i++) {
    const size=(low+high)/2;
    const measured=measureAtSize(size);
    if (Number.isFinite(measured.width) && Number.isFinite(measured.height) &&
        measured.width<=availableWidth && measured.height<=availableHeight) {
      low=size;
    } else {
      high=size;
    }
  }
  // Round downward, never up: the last pixel must not be cut off.
  return Math.floor(low*10)/10;
}

export function formatCustomerAmount(value:number):string {
  return money(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}
