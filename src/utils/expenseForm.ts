import type {BuiltInExpenseCategory} from '../types';
export const expenseCategories={
 maintenance:{label:'صيانة وقطع غيار',code:'5203'},
 rent:{label:'إيجارات ومقرات',code:'5202'},
 utilities:{label:'كهرباء ومياه وإنترنت ووقود',code:'5204'},
 marketing:{label:'تسويق ودعاية',code:'5205'},
 hospitality:{label:'ضيافة وبوفيه',code:'5205'},
 supplies:{label:'أدوات ومهمات مكتبية',code:'5205'},
 other:{label:'مصروفات متنوعة',code:'5205'}
} as const satisfies Record<BuiltInExpenseCategory,{label:string;code:string}>;
export type ExpenseDetail={description:string;quantity:number;unitPrice:number;total:number;notes?:string;discount?:number;gross?:number};
export function normalizeExpenseDetails(lines:readonly {description:string;quantity:number;unitPrice:number;notes?:string;discount?:number}[]):ExpenseDetail[]{
 if(!Array.isArray(lines)||lines.length>200)throw Error('EXPENSE_DETAILS_INVALID');
 return lines.map(l=>{
  const description=String(l.description||'').trim(),q=l.quantity,p=l.unitPrice;
  if(!description||description.length>300||!Number.isFinite(q)||q<=0||!Number.isFinite(p)||p<0||Math.abs(p*100-Math.round(p*100))>1e-5||!Number.isSafeInteger(Math.round(q*p*100)))throw Error('EXPENSE_DETAIL_INVALID');
  if(l.notes!==undefined&&(typeof l.notes!=='string'||l.notes.length>2000))throw Error('EXPENSE_DETAIL_NOTES_INVALID');
  const notes=l.notes?.trim();
  const gross=Math.round(q*p*100)/100,discount=l.discount;
  if(discount!==undefined&&(!Number.isFinite(discount)||discount<0||discount>gross||Math.abs(discount*100-Math.round(discount*100))>1e-5))throw Error('EXPENSE_LINE_DISCOUNT_INVALID');
  return {description,quantity:q,unitPrice:p,total:Math.round((gross-(discount||0))*100)/100,...(discount!==undefined?{discount,gross}:{}),...(notes?{notes}:{})};
 });
}
export const expenseDetailsTotal=(lines:readonly ExpenseDetail[])=>lines.reduce((n,l)=>n+Math.round(l.total*100),0)/100;

export function expenseInvoiceTotals(lines:readonly ExpenseDetail[],discount:number){
 const subtotal=lines.reduce((n,l)=>n+Math.round((l.gross??l.total)*100),0)/100;
 const afterLines=expenseDetailsTotal(lines);
 if(!Number.isFinite(discount)||discount<0||discount>afterLines||Math.abs(discount*100-Math.round(discount*100))>1e-5)throw Error('EXPENSE_INVOICE_DISCOUNT_INVALID');
 return {subtotal,lineDiscount:Math.round((subtotal-afterLines)*100)/100,discount,net:Math.round((afterLines-discount)*100)/100};
}
