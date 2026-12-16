export type MarginBox={top:number;right:number;bottom:number;left:number};
type PageMargins=Record<'first'|'next',MarginBox>;
// Older synced records may contain four profiles. All consumers resolve one pair.
export type PrintMargins=Partial<Record<'reports'|'registers'|'invoices'|'vouchers',PageMargins>>;
export const defaultMargins:PageMargins={
 first:{top:0,right:6,bottom:6,left:6},
 next:{top:8,right:6,bottom:6,left:6}
};
export const marginLimit=30;
export function readMargins(input:PrintMargins|undefined,which:keyof PageMargins){
 const shared=input?.reports??input?.registers??input?.invoices??input?.vouchers;
 const result={...defaultMargins[which]};
 for(const edge of Object.keys(result) as (keyof MarginBox)[]){
  const n=shared?.[which]?.[edge];
  if(typeof n==='number'&&Number.isFinite(n))result[edge]=Math.min(marginLimit,Math.max(0,Math.round(n*10)/10));
 }
 return result;
}
export function sharedMargins(input?:PrintMargins){
 return {reports:{first:readMargins(input,'first'),next:readMargins(input,'next')}};
}
export function marginCss(m:MarginBox){return [m.top,m.right,m.bottom,m.left].map(n=>n+'mm').join(' ');}
export function marginVars(input?:PrintMargins){
 const vars:Record<string,string>={};
 for(const which of ['first','next'] as const){
  const m=readMargins(input,which);
  vars['--paper-'+which]=marginCss(m);
  for(const [edge,value] of Object.entries(m))vars['--paper-'+which+'-'+edge]=value+'mm';
 }
 return vars;
}
export function flowMargins(input:PrintMargins|undefined,page=''){
 return '@page '+page+'{margin:'+marginCss(readMargins(input,'next'))+'}@page '+page+':first{margin:'+marginCss(readMargins(input,'first'))+'}';
}
