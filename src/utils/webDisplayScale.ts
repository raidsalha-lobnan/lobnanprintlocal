// Browser-only presentation scale. Does not touch accounting, print or shared settings.
// From v2 onward, the user-visible 100% is the former 80% visual size.
export const WEB_DISPLAY_SCALES=Array.from({length:16},(_,i)=>75+i*5);
export const PROGRAM_DISPLAY_BASE_FACTOR=0.8;
const KEY='lobnan_web_display_scale_v2';
const native=()=>Boolean((globalThis as unknown as {electronAPI?:{isElectron?:boolean}}).electronAPI?.isElectron);

export function physicalWebDisplayFactor(percent:number):number{
 return PROGRAM_DISPLAY_BASE_FACTOR*(percent/100);
}
export function readWebDisplayScale():number{
 try{
  const value=Number(localStorage.getItem(KEY));
  // Existing v1 preferences used absolute percentages. Do not interpret a
  // legacy 80 as 80% of the new baseline (64% physical). New baseline is 100.
  return WEB_DISPLAY_SCALES.includes(value)?value:100;
 }catch{return 100;}
}
export function applyWebDisplayScale(percent:number):void{
 if(native()||!WEB_DISPLAY_SCALES.includes(percent))return;
 const root=document.documentElement;
 const physical=physicalWebDisplayFactor(percent);
 // All selectable percentages have the same normalized meaning, including
 // 100% => original 80%. Even 100% must retain the CSS-zoom attribute.
 root.setAttribute('data-lobnan-web-display-scale','true');
 root.style.setProperty('--lobnan-web-display-scale',String(physical));
 // The zoomed 100dvh shell would otherwise leave a blank band below status.
 root.style.setProperty('--lobnan-web-display-inverse-scale',String(1/physical));
}
export function setWebDisplayScale(percent:number):void{
 if(native()||!WEB_DISPLAY_SCALES.includes(percent))return;
 applyWebDisplayScale(percent);
 try{localStorage.setItem(KEY,String(percent));}catch{}
}
