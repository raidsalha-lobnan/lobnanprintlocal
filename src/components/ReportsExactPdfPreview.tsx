import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronLeft,ChevronRight,ChevronsLeft,ChevronsRight,ZoomIn,ZoomOut,LoaderCircle} from 'lucide-react';
import type {PDFDocumentProxy,PDFDocumentLoadingTask,RenderTask} from 'pdfjs-dist';
import {renderReportSurfacePdf} from '../utils/reportPdfEngine';
import {waitForStatementPrintPhotos} from '../utils/statementPrintReadiness';
import type {ReportPaperOrientation} from '../utils/reportPrintAppearance';

type Props = {
  reportKey: string;
  orientation?: ReportPaperOrientation;
  children: React.ReactNode;
  onReady: (reportKey: string, bytes: Uint8Array) => void;
  onFailure: (reportKey: string, message: string) => void;
};

/**
 * The mounted print document is rendered to PDF ONCE per report revision.
 * The PDF bytes drive the on-screen pages, the download and the print action.
 * Never paginate the HTML separately for the preview.
 */
export const ReportsExactPdfPreview: React.FC<Props> = ({reportKey,orientation='portrait',children,onReady,onFailure}) => {
  const sourceRef=useRef<HTMLDivElement>(null);
  const stageRef=useRef<HTMLDivElement>(null);
  const scrollRef=useRef<HTMLDivElement>(null);
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const callbacksRef=useRef({onReady,onFailure});
  callbacksRef.current={onReady,onFailure};
  const workQueue=useRef<Promise<void>>(Promise.resolve());
  const [pdf,setPdf]=useState<PDFDocumentProxy|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  const [page,setPage]=useState(1);
  const [zoom,setZoom]=useState(1);
  const [fitWidth,setFitWidth]=useState(false);
  const [toolbar,setToolbar]=useState<HTMLElement|null>(null);
  const [size,setSize]=useState({width:720,height:800});
  const [pageCount,setPageCount]=useState(1);
  // A page is visible only after PDF.js has finished painting every object.
  const [renderedPage,setRenderedPage]=useState(0);
  const pageRef=useRef(1),countRef=useRef(1),wheelRef=useRef(0);
  const loadingRef=useRef<PDFDocumentLoadingTask|null>(null);
  const activeDocumentRef=useRef<PDFDocumentProxy|null>(null);

  useLayoutEffect(()=>{
    setToolbar(document.getElementById('reports-pager-toolbar'));
    const stage=stageRef.current;
    if(!stage)return;
    const resize=new ResizeObserver(()=>setSize({width:Math.max(100,stage.clientWidth),height:Math.max(100,stage.clientHeight)}));
    resize.observe(stage);
    return ()=>resize.disconnect();
  },[]);

  useEffect(()=>{
    let active=true;
    setBusy(true);setError('');setPdf(null);setRenderedPage(0);
    setPage(1);setZoom(1);setPageCount(1);pageRef.current=1;countRef.current=1;
    const timer=window.setTimeout(()=>{
      workQueue.current=workQueue.current.catch(()=>undefined).then(async()=>{
        if(!active)return;
        let loaded:PDFDocumentProxy|undefined;
        let task:PDFDocumentLoadingTask|undefined;
        try{
          const root=sourceRef.current?.querySelector<HTMLElement>('.report-a4-container');
          if(!root||!root.isConnected)throw new Error('REPORT_SOURCE_NOT_MOUNTED');
          root.dataset.reportOrientation=orientation;
          const picturesReady=await waitForStatementPrintPhotos();
          if(!picturesReady)throw new Error('REPORT_PHOTOS_NOT_READY');
          if(!active)return;
          const blob=await renderReportSurfacePdf(root);
          const bytes=new Uint8Array(await blob.arrayBuffer());
          if(!active)return;
          const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
          // Resolve the worker as an asset URL, without an SSR-incompatible
          // static ?url import in the server-side report renderer.
          pdfjs.GlobalWorkerOptions.workerSrc=new URL('../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs',import.meta.url).href;
          // PDF.js transfers its input to a worker. Keep the original bytes
          // untouched for exact download and printing.
          task=pdfjs.getDocument({data:bytes.slice(),useSystemFonts:true});
          loaded=await task.promise;
          if(!active){await task.destroy();return;}
          loadingRef.current=task;
          activeDocumentRef.current=loaded;
          countRef.current=loaded.numPages;
          setPageCount(loaded.numPages);
          setPdf(loaded);
          setBusy(false);
          callbacksRef.current.onReady(reportKey,bytes);
        }catch(cause){
          if(!active)return;
          const message=cause instanceof Error?cause.message:String(cause);
          setError(message);setBusy(false);
          callbacksRef.current.onFailure(reportKey,message);
          if(task)void task.destroy();
        }
      });
    },400);
    return ()=>{
      active=false;window.clearTimeout(timer);
      if(loadingRef.current){void loadingRef.current.destroy();loadingRef.current=null;}
      activeDocumentRef.current=null;
    };
  },[reportKey,orientation]);

  useEffect(()=>{
    const canvas=canvasRef.current;
    if(!pdf||!canvas)return;
    setRenderedPage(0);
    let closed=false;
    let task:RenderTask|undefined;
    void (async()=>{
      try{
        const pdfPage=await pdf.getPage(page);
        if(closed)return;
        const natural=pdfPage.getViewport({scale:1});
        const fit=Math.min((size.width-24)/natural.width,(size.height-20)/natural.height);
        const fitX=(size.width-24)/natural.width;
        const ratio=Math.min(2,window.devicePixelRatio||1);
        const viewport=pdfPage.getViewport({scale:Math.max(.15,(fitWidth?fitX:fit)*zoom)*ratio});
        // Render offscreen. Never reveal partial pages or pixels from a previous page.
        const offscreen=document.createElement('canvas');
        offscreen.width=Math.ceil(viewport.width);
        offscreen.height=Math.ceil(viewport.height);
        const offscreenCtx=offscreen.getContext('2d',{alpha:false});
        if(!offscreenCtx)return;
        task=pdfPage.render({canvasContext:offscreenCtx,canvas:offscreen,viewport});
        await task.promise;
        if(closed)return;
        const ctx=canvas.getContext('2d',{alpha:false});
        if(!ctx)return;
        canvas.width=offscreen.width;
        canvas.height=offscreen.height;
        canvas.style.width=Math.ceil(viewport.width/ratio)+'px';
        canvas.style.height=Math.ceil(viewport.height/ratio)+'px';
        ctx.drawImage(offscreen,0,0);
        setRenderedPage(page);
      }catch(cause){
        if(!closed&&!(cause instanceof Error&&cause.name==='RenderingCancelledException'))
          setError(cause instanceof Error?cause.message:'تعذر عرض صفحة PDF');
      }
    })();
    return()=>{closed=true;task?.cancel();};
  },[pdf,page,size.width,size.height,zoom,fitWidth]);

  const goTo=useCallback((requested:number)=>{
    const next=Math.max(1,Math.min(countRef.current,requested));
    if(next!==pageRef.current)setRenderedPage(0);
    pageRef.current=next;setPage(next);
    if(scrollRef.current){scrollRef.current.scrollLeft=0;scrollRef.current.scrollTop=0;}
  },[]);
  useEffect(()=>{
    const stage=stageRef.current;
    if(!stage)return;
    const wheel=(event:WheelEvent)=>{
      if(event.ctrlKey||event.altKey||event.metaKey)return;
      event.preventDefault();
      if(Math.abs(event.deltaY)<5)return;
      const now=performance.now();
      if(now-wheelRef.current<180)return;
      wheelRef.current=now;
      goTo(pageRef.current+Math.sign(event.deltaY));
    };
    stage.addEventListener('wheel',wheel,{passive:false});
    return()=>stage.removeEventListener('wheel',wheel);
  },[goTo]);

  return <div className="reports-official-preview-stage" ref={stageRef} data-pdf-preview-key={reportKey}>
    {toolbar&&createPortal(<div className="report-pager-controls print:hidden" dir="rtl" aria-live="polite">
      <button type="button" disabled={!pdf||page<=1} title="الصفحة الأولى" onClick={()=>goTo(1)}><ChevronsRight className="h-4 w-4"/></button>
      <button type="button" disabled={!pdf||page<=1} title="الصفحة السابقة" onClick={()=>goTo(page-1)}><ChevronRight className="h-4 w-4"/></button>
      <span className="reports-page-label tabular-nums">صفحة {page} من {pageCount}</span>
      <button type="button" disabled={!pdf||page>=pageCount} title="الصفحة التالية" onClick={()=>goTo(page+1)}><ChevronLeft className="h-4 w-4"/></button>
      <button type="button" disabled={!pdf||page>=pageCount} title="الصفحة الأخيرة" onClick={()=>goTo(pageCount)}><ChevronsLeft className="h-4 w-4"/></button>
      <button type="button" title="احتواء الورقة" disabled={!pdf} onClick={()=>{setRenderedPage(0);setZoom(1);setFitWidth(false)}}>عرض</button>
      <button type="button" title="احتواء العرض" disabled={!pdf} onClick={()=>{setRenderedPage(0);setZoom(1);setFitWidth(true)}}>العرض</button>
      <button type="button" title="تكبير" disabled={!pdf||zoom>=3} onClick={()=>{setRenderedPage(0);setZoom(v=>Math.min(3,+(v+.25).toFixed(2)))}}><ZoomIn className="h-4 w-4"/></button>
      <button type="button" title="تصغير" disabled={!pdf||zoom<=.5} onClick={()=>{setRenderedPage(0);setZoom(v=>Math.max(.5,+(v-.25).toFixed(2)))}}><ZoomOut className="h-4 w-4"/></button>
    </div>,toolbar)}
    {error?<div className="reports-preview-notice" role="alert">تعذر إنشاء معاينة PDF المطابقة للطباعة: {error}</div>:null}
    <div ref={scrollRef} className="reports-official-canvas" style={{position:'relative'}} tabIndex={0} aria-label="معاينة صفحات PDF الفعلية">
      {pdf?<canvas ref={canvasRef} data-rendered-page={renderedPage} style={{visibility:renderedPage===page?'visible':'hidden'}} aria-label={'صفحة '+page+' من '+pageCount}/>:<div className="flex gap-2 items-center text-slate-600 text-sm" role="status">
        {busy?<LoaderCircle className="h-4 w-4 animate-spin"/>:null}{busy?'تجهيز صفحات PDF...':'لا تتوفر معاينة مطابقة حاليًا'}
      </div>}
      {pdf&&renderedPage!==page&&!error?<div style={{position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)'}} role="status">جارٍ عرض الصفحة...</div>:null}
    </div>
    <div ref={sourceRef} className="reports-original-print-document" aria-hidden="true">{children}</div>
  </div>;
};
