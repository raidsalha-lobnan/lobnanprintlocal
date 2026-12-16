export type MarginBox={top:number;right:number;bottom:number;left:number};
export type PrintMargins=Partial<Record<'reports'|'registers'|'invoices'|'vouchers',Record<'first'|'next',MarginBox>>>;
export type PrintFamily=keyof PrintMargins;
const box=(top:number,side:number,bottom:number):MarginBox=>({top,right:side,bottom,left:side});
export const defaultMargins:Required<PrintMargins>={
 reports:{first:box(0,6,6),next:box(8,6,6)},
 registers:{first:box(8,8,8),next:box(8,8,8)},
 invoices:{first:box(0,6,10),next:box(8,6,10)},
 vouchers:{first:box(3,6,2),next:box(3,6,2)}
};
export const marginLimit=(family:PrintFamily)=>family==='vouchers'?8:30;
export function readMargins(input:PrintMargins|undefined,family:PrintFamily,which:'first'|'next'){
 const defaults=defaultMargins[family][which];
 const result={...defaults};
 for(const edge of Object.keys(result) as (keyof MarginBox)[]){
  const n=input?.[family]?.[which]?.[edge];
  if(typeof n==='number'&&Number.isFinite(n))result[edge]=Math.min(marginLimit(family),Math.max(0,Math.round(n*10)/10));
 }
 return result;
}
export function marginCss(m:MarginBox){return [m.top,m.right,m.bottom,m.left].map(n=>n+'mm').join(' ');}
export function marginVars(input:PrintMargins|undefined,family:PrintFamily){
 if(!input?.[family])return {};
 const vars:Record<string,string>={};
 for(const which of ['first','next'] as const){
  const m=readMargins(input,family,which);
  vars['--paper-'+which]=marginCss(m);
  for(const [edge,value] of Object.entries(m))vars['--paper-'+which+'-'+edge]=value+'mm';
 }
 return vars;
}
export function flowMargins(input:PrintMargins|undefined,family:PrintFamily,page=''){
 if(!input?.[family])return '';
 return '@page '+page+'{margin:'+marginCss(readMargins(input,family,'next'))+'}@page '+page+':first{margin:'+marginCss(readMargins(input,family,'first'))+'}';
}
