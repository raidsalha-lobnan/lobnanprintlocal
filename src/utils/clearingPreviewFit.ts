/** Screen fitting only. Never scale the physical print layout or change a record.
 * Keep the actual paper at its natural A4 width and transform its rendering
 * inside a clipped, explicitly sized slot. ResizeObserver therefore measures
 * natural content, not the result of the previous fit. */
export function clearingPreviewGeometry(viewportWidth:number,viewportHeight:number,
 paperWidth:number,paperHeight:number,fit:boolean,register:boolean){
 if(paperWidth<=0||paperHeight<=0||viewportWidth<=0||viewportHeight<=0)return null;
 // The viewport has 12px padding on each side; leave two additional pixels
 // for fractional CSS dimensions so a fitting page cannot toggle scrollbars.
 const widthFit=Math.max(.1,(viewportWidth-26)/paperWidth);
 const heightFit=register||viewportWidth<560?1:Math.max(.1,(viewportHeight-26)/paperHeight);
 const raw=fit?Math.min(1,widthFit,heightFit):1;
 const scale=Math.max(.1,Math.floor(raw*1000)/1000);
 // offsetWidth/Height are rounded CSS pixels. One spare natural pixel avoids
 // clipping a fractional final line, while the reserved margin above prevents
 // fitting near a scrollbar threshold.
 return {scale,width:Math.ceil((paperWidth+1)*scale),height:Math.ceil((paperHeight+1)*scale)};
}
export function attachClearingPreviewFit(viewport:HTMLElement,slot:HTMLElement,paper:HTMLElement,
 fit:boolean,register:boolean):()=>void{
 let frame:number|null=null;
 let last='';
 const measure=()=>{
  const geometry=clearingPreviewGeometry(viewport.clientWidth,viewport.clientHeight,
   paper.offsetWidth,paper.offsetHeight,fit,register);
  if(!geometry)return;
  const {scale,width,height}=geometry;
  const signature=scale+':'+width+':'+height;
  if(signature===last)return; // no style writes for identical measurements
  last=signature;
  slot.style.setProperty('--clearing-preview-scale',String(scale));
  slot.style.setProperty('--clearing-preview-width',width+'px');
  slot.style.setProperty('--clearing-preview-height',height+'px');
 };
 const schedule=()=>{
  if(frame!==null)return;
  frame=requestAnimationFrame(()=>{frame=null;measure();});
 };
 measure();
 const observer=new ResizeObserver(schedule);
 observer.observe(viewport);
 // CSS transform does not change this unscaled box; late fonts/images do.
 observer.observe(paper);
 window.addEventListener('resize',schedule);
 return ()=>{
  observer.disconnect();window.removeEventListener('resize',schedule);
  if(frame!==null)cancelAnimationFrame(frame);
 };
}
