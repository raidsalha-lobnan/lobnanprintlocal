import React, {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {DeferredStatementPhotos} from './StatementPrintPhoto';
import {ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,ZoomIn,ZoomOut} from 'lucide-react';

const PAGE_WIDTH=210*96/25.4;
const PAGE_HEIGHT=297*96/25.4;

interface Props {reportKey:string;children:React.ReactNode;toolbarId?:string}

/** Local HTML pagination. The original React tree remains mounted for
 * interaction and print; no request, PDF creation or duplicate report DOM. */
export const ReportsLivePreview:React.FC<Props>=({reportKey,children,toolbarId='reports-pager-toolbar'})=>{
 const shellRef=useRef<HTMLDivElement>(null);
 const stageRef=useRef<HTMLDivElement>(null);
 const viewportRef=useRef<HTMLDivElement>(null);
 const contentRef=useRef<HTMLDivElement>(null);
 const latest=useRef({page:1,count:1,overflow:false});
 const [page,setPage]=useState(1);
 const [count,setCount]=useState(1);
 const [fit,setFit]=useState(.6);
 const [zoom,setZoom]=useState(1);
 const [fitWidth,setFitWidth]=useState(0);
 const [widthMode,setWidthMode]=useState(false);
 const [overflow,setOverflow]=useState(false);
 const [toolbar,setToolbar]=useState<HTMLElement|null>(null);
 const scale=(widthMode&&fitWidth>0?fitWidth:fit)*zoom;

 const goTo=useCallback((requested:number)=>{
  const viewport=viewportRef.current;
  if(!viewport)return;
  const next=Math.max(1,Math.min(latest.current.count,requested));
  latest.current.page=next;
  setPage(next);
  viewport.scrollLeft=(next-1)*viewport.clientWidth;
  viewport.scrollTop=0;
  const stage=stageRef.current;if(stage)stage.scrollTop=0;
 },[]);

 useLayoutEffect(()=>{setToolbar(document.getElementById(toolbarId));},[toolbarId]);
 useLayoutEffect(()=>{
  const shell=shellRef.current,stage=stageRef.current,viewport=viewportRef.current,content=contentRef.current;
  if(!shell||!stage||!viewport||!content)return;
  latest.current={page:1,count:1,overflow:false};
  setPage(1);setCount(1);setOverflow(false);
  viewport.scrollLeft=0;viewport.scrollTop=0;
  let frame=0;let active=true;
  const measure=()=>{
   frame=0;
   if(!active)return;
   const availableWidth=Math.max(1,stage.clientWidth-38);
   const availableHeight=Math.max(1,stage.clientHeight-16);
   const nextFit=Math.min(1,availableWidth/PAGE_WIDTH,availableHeight/PAGE_HEIGHT);
   setFit(old=>Math.abs(old-nextFit)>.002?nextFit:old);
   const nextWidth=Math.min(1.6,availableWidth/PAGE_WIDTH);
   setFitWidth(old=>Math.abs(old-nextWidth)>.002?nextWidth:old);
   // One fragment is an A4 content column plus its margins. Read the
   // unscaled flow itself (not the spacer used for the last page).
   const width=viewport.clientWidth||PAGE_WIDTH;
   const nextCount=Math.max(1,Math.ceil((content.scrollWidth-2)/width));
   const hasOverflow=content.scrollHeight>content.clientHeight+3;
   latest.current.count=nextCount;
   latest.current.overflow=hasOverflow;
   setCount(old=>old===nextCount?old:nextCount);
   setOverflow(old=>old===hasOverflow?old:hasOverflow);
   const next=Math.min(latest.current.page,nextCount);
   latest.current.page=next;setPage(old=>old===next?old:next);
   if(viewport.scrollLeft>(nextCount-1)*width+2)viewport.scrollLeft=(nextCount-1)*width;
  };
  const schedule=()=>{
   if(!active||frame)return;
   frame=requestAnimationFrame(measure);
  };
  const resize=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;
  resize?.observe(stage);resize?.observe(content);
  const mutation=typeof MutationObserver==='function'?new MutationObserver(schedule):null;
  mutation?.observe(content,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','src']});
  content.addEventListener('load',schedule,true);
  window.addEventListener('resize',schedule);
  document.fonts?.ready?.then(schedule).catch(()=>undefined);
  const scroll=()=>{
   const next=Math.min(latest.current.count,Math.max(1,Math.round(viewport.scrollLeft/(viewport.clientWidth||PAGE_WIDTH))+1));
   if(next!==latest.current.page){latest.current.page=next;setPage(next);}
  };
  // Wheel turns pages; Alt+wheel pans enlarged paper vertically.
  // Accumulate high-resolution trackpad events, and suppress inertial bursts.
  let wheelTotal=0,lastTurn=-Infinity,lastWheel=-Infinity;
  const wheel=(event:WheelEvent)=>{
   if(event.ctrlKey||event.metaKey||event.shiftKey||!event.deltaY)return;
   event.preventDefault();
   if(event.altKey){
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?stage.clientHeight:1);
    if(stage.scrollHeight>stage.clientHeight+2)stage.scrollTop+=delta;
    else if(latest.current.overflow)viewport.scrollTop+=delta;
    return;
   }
   const now=performance.now();
   if(now-lastWheel>220)wheelTotal=0;
   lastWheel=now;
   if(now-lastTurn<160)return;
   const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?PAGE_HEIGHT:1);
   if(Math.sign(wheelTotal)!==Math.sign(delta))wheelTotal=0;
   wheelTotal+=delta;
   if(Math.abs(wheelTotal)<35)return;
   const direction=wheelTotal>0?1:-1;
   wheelTotal=0;lastTurn=now;
   goTo(latest.current.page+direction);
  };
  const key=(event:KeyboardEvent)=>{
   if(event.target!==viewport&&event.target!==stage)return;
   if(!['PageDown','PageUp','Home','End'].includes(event.key))return;
   event.preventDefault();
   goTo(event.key==='Home'?1:event.key==='End'?latest.current.count:latest.current.page+(event.key==='PageDown'?1:-1));
  };
  shell.addEventListener('wheel',wheel,{passive:false});
  stage.addEventListener('keydown',key);
  viewport.addEventListener('scroll',scroll,{passive:true});
  schedule();
  return()=>{
   active=false;if(frame)cancelAnimationFrame(frame);
   resize?.disconnect();mutation?.disconnect();
   content.removeEventListener('load',schedule,true);
   shell.removeEventListener('wheel',wheel);
   stage.removeEventListener('keydown',key);
   viewport.removeEventListener('scroll',scroll);
   window.removeEventListener('resize',schedule);
  };
 },[reportKey,goTo]);

 return <div ref={shellRef} className="reports-paged-shell" title="عجلة الماوس للتنقل بين الصفحات، Alt مع العجلة للتمرير داخل الورقة">
  <div ref={stageRef} className="reports-live-stage reports-live-a4-stage print:block" data-report-source="live-react" aria-label="معاينة مباشرة لصفحات A4">
  {toolbar&&createPortal(<div className="report-pager-controls print:hidden" dir="rtl" aria-label="التنقل بين صفحات A4">
   <button type="button" title="الصفحة الأولى" aria-label="الصفحة الأولى" disabled={page<=1} onClick={()=>goTo(1)}><ChevronsRight className="h-4 w-4"/></button>
   <button type="button" title="الصفحة السابقة" aria-label="الصفحة السابقة" disabled={page<=1} onClick={()=>goTo(page-1)}><ChevronRight className="h-4 w-4"/></button>
   <span className="reports-page-label tabular-nums" title="صفحات A4 محسوبة من المحتوى مباشرة">صفحة {page} من {count}</span>
   <button type="button" title="الصفحة التالية" aria-label="الصفحة التالية" disabled={page>=count} onClick={()=>goTo(page+1)}><ChevronLeft className="h-4 w-4"/></button>
   <button type="button" title="الصفحة الأخيرة" aria-label="الصفحة الأخيرة" disabled={page>=count} onClick={()=>goTo(count)}><ChevronsLeft className="h-4 w-4"/></button>
   <button type="button" title="ملاءمة الصفحة" aria-label="ملاءمة الصفحة" onClick={()=>{setWidthMode(false);setZoom(1)}} className="reports-fit-button">{Math.round(scale*100)}%</button>
   <button type="button" title="ملاءمة عرض الورقة" aria-label="ملاءمة عرض الورقة" onClick={()=>{setWidthMode(true);setZoom(1)}} className="reports-width-button">عرض</button>
   <button type="button" title="تكبير المعاينة" aria-label="تكبير المعاينة" disabled={zoom>=4} onClick={()=>setZoom(x=>Math.min(4,+(x+.2).toFixed(2)))}><ZoomIn className="h-4 w-4"/></button>
   <button type="button" title="تصغير المعاينة" aria-label="تصغير المعاينة" disabled={zoom<=.6} onClick={()=>setZoom(x=>Math.max(.6,+(x-.2).toFixed(2)))}><ZoomOut className="h-4 w-4"/></button>
  </div>,toolbar)}
  {overflow&&<div className="reports-a4-overflow-notice print:hidden" role="status">يوجد عنصر أطول من مساحة A4؛ استخدم Alt مع عجلة الماوس للتمرير داخل الورقة.</div>}
  <div className="reports-live-paper-frame" style={{width:PAGE_WIDTH*scale,height:PAGE_HEIGHT*scale}}>
   <div className="reports-live-viewport reports-live-a4-viewport" ref={viewportRef} style={{transform:'scale('+scale+')',overflowY:overflow?'auto':'hidden'}} tabIndex={0} aria-label="ورقة التقرير">
    <div className="reports-live-content reports-live-a4-flow" ref={contentRef} dir="ltr">
     <DeferredStatementPhotos.Provider value={true}>{children}</DeferredStatementPhotos.Provider>
    </div>
    <span aria-hidden="true" className="reports-live-page-spacer print:hidden" style={{left:count*PAGE_WIDTH-1}}/>
   </div>
  </div>
 </div>
 {count>1&&<div className="reports-page-scroll-rail print:hidden" dir="ltr">
  <input type="range" min={1} max={count} step={1} value={page} onChange={e=>goTo(Number(e.target.value))} aria-label="شريط التمرير بين صفحات A4" aria-valuetext={'صفحة '+page+' من '+count} title={'صفحة '+page+' من '+count}/>
 </div>}
 </div>;
};
