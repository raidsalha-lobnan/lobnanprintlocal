import type {ExpenseItem} from '../types';
export const expenseCategories={
 maintenance:{label:'صيانة وقطع غيار',code:'5203'},
 rent:{label:'إيجارات ومقرات',code:'5202'},
 utilities:{label:'كهرباء ومياه وإنترنت ووقود',code:'5204'},
 marketing:{label:'تسويق ودعاية',code:'5205'},
 hospitality:{label:'ضيافة وبوفيه',code:'5205'},
 supplies:{label:'أدوات ومهمات مكتبية',code:'5205'},
 other:{label:'مصروفات متنوعة',code:'5205'}
} as const satisfies Record<ExpenseItem['category'],{label:string;code:string}>;
export type ExpenseDetail={description:string;quantity:number;unitPrice:number;total:number;notes?:string};
export function normalizeExpenseDetails(lines:readonly {description:string;quantity:number;unitPrice:number;notes?:string}[]):ExpenseDetail[]{
 if(!Array.isArray(lines)||lines.length>200)throw Error('EXPENSE_DETAILS_INVALID');
 return lines.map(l=>{
  const description=String(l.description||'').trim(),q=l.quantity,p=l.unitPrice;
  if(!description||description.length>300||!Number.isFinite(q)||q<=0||!Number.isFinite(p)||p<0||Math.abs(p*100-Math.round(p*100))>1e-5||!Number.isSafeInteger(Math.round(q*p*100)))throw Error('EXPENSE_DETAIL_INVALID');
  if(l.notes!==undefined&&(typeof l.notes!=='string'||l.notes.length>2000))throw Error('EXPENSE_DETAIL_NOTES_INVALID');
  const notes=l.notes?.trim();
  return {description,quantity:q,unitPrice:p,total:Math.round(q*p*100)/100,...(notes?{notes}:{})};
 });
}
export const expenseDetailsTotal=(lines:readonly ExpenseDetail[])=>lines.reduce((n,l)=>n+Math.round(l.total*100),0)/100;
