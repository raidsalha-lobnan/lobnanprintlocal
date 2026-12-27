import {tafqeet} from './tafqeet';

// Only the three currencies actually printed on the original tax form.
export const taxPrintCurrencies = {
 ILS: {name:'شيكل', symbol:'', fraction:'أغورة', markerY:471},
 USD: {name:'دولار', symbol:'$', fraction:'سنت', markerY:486},
 JOD: {name:'دينار', symbol:'د.أ', fraction:'فلس', markerY:502},
} as const;
export type TaxPrintCurrency = keyof typeof taxPrintCurrencies;
export function taxPrintCurrency(value: unknown): TaxPrintCurrency | undefined {
 return typeof value==='string' && Object.hasOwn(taxPrintCurrencies,value) ? value as TaxPrintCurrency : undefined;
}
export function taxCurrencySymbol(value: unknown): string {
 const currency=taxPrintCurrency(value);
 return currency ? taxPrintCurrencies[currency].symbol : '';
}
export function formatTaxSummary(cents:number,currency:unknown):string {
 const symbol=taxCurrencySymbol(currency);
 return (cents/100).toFixed(2)+(symbol?' '+symbol:'');
}
export function taxWholeAmount(cents:number,currency:unknown,withSymbol=false):string {
 const symbol=withSymbol?taxCurrencySymbol(currency):'';
 return (symbol?symbol+' ':'')+Math.floor(Math.abs(cents)/100);
}
export function taxFractionAmount(cents:number,currency:unknown):string {
 const fraction=Math.abs(cents)%100;
 // The accounting/input amounts remain in hundredths; the form's dinar column
 // is explicitly labelled fils (thousandths), so 0.50 dinar is 500 fils.
 return currency==='JOD'?String(fraction*10).padStart(3,'0'):String(fraction).padStart(2,'0');
}
export function taxAmountWords(cents:number,currency:unknown):string {
 const code=taxPrintCurrency(currency)??'ILS';
 const {name,fraction}=taxPrintCurrencies[code];
 if(code!=='JOD'||cents%100===0)return tafqeet(cents/100,name,fraction);
 const whole=Math.floor(cents/100), fils=(cents%100)*10;
 const suffix=' لا غير.';
 const fractionalWords=tafqeet(fils,fraction,'').replace(/^فقط /,'').replace(/ لا غير\.$/,'');
 return (whole?tafqeet(whole,name,fraction).replace(/ لا غير\.$/,'')+' و':'فقط ')+fractionalWords+suffix;
}
type MarkContext=Pick<CanvasRenderingContext2D,'save'|'restore'|'strokeStyle'|'lineWidth'|'lineCap'|'lineJoin'|'beginPath'|'moveTo'|'lineTo'|'stroke'>;
/** Blue check beside the selected major currency in both original column headers. */
export function drawTaxCurrencyChecks(ctx:MarkContext,currency:unknown){
 const code=taxPrintCurrency(currency);
 if(!code)return; // historical records had no explicit currency; don't guess
 const y=taxPrintCurrencies[code].markerY;
 ctx.save();ctx.strokeStyle='#153b9e';ctx.lineWidth=1.8;ctx.lineCap='round';ctx.lineJoin='round';
 for(const x of [195,372]){
  ctx.beginPath();ctx.moveTo(x-5,y);ctx.lineTo(x-1,y+4);ctx.lineTo(x+6,y-5);ctx.stroke();
 }
 ctx.restore();
}
