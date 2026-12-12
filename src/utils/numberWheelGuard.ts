/**
 * Chromium changes a focused <input type="number"> on mouse-wheel events.
 * Blur before the native default action so normal scrolling still works.
 * Apply once at document capture level to React portals and all app screens.
 * Users can still edit numeric fields with their keyboard or direct typing.
 */
export function releaseWheelFocusedNumberInput(active:
 {tagName?:string;type?:string;disabled?:boolean;blur?:()=>void}|null):boolean{
 if(!active||active.tagName?.toUpperCase()!=='INPUT'||
   active.type?.toLowerCase()!=='number'||active.disabled||
   typeof active.blur!=='function')return false;
 active.blur();
 return true;
}

let installed=false;
export function installGlobalNumberWheelGuard(doc:Document=document):void{
 if(installed)return;
 installed=true;
 doc.addEventListener('wheel',()=>{
  releaseWheelFocusedNumberInput(doc.activeElement as HTMLInputElement|null);
 },{capture:true,passive:true});
}
