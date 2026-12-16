import {marginVars} from '../utils/printMargins';
import {receiptCalculation,receiptMoney,receiptPayment} from '../utils/thermalReceipt';
import {buildInvoiceQrDownloadParts} from '../utils/invoiceQr';
import {InvoiceQrCode,InvoiceQrAppendix,InvoiceQrPaperCenter} from './common/InvoiceQrCode';
import {ItemNameWithNote} from './common/ItemNameWithNote';
import {documentPdfFilename} from '../../local-server/pdf-filename-policy.mjs';
import {displayDocumentNumber} from '../utils/documentNumberDisplay';
import {printReportSurface,renderReportSurfacePdf,requirePdfRoot,invoicePdfFilename} from '../utils/reportPdfEngine';
import {reserveInvoiceQrPdf} from '../services/invoiceQrDrivePublication';
import {enqueueInvoiceQrPdf,invoiceQrJobEvent} from '../services/invoiceQrPdfOutbox';
import {ReportPdfButton} from './common/ReportPdfButton';
﻿import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { fitInvoicePreview } from '../utils/fitInvoicePreview';
import { paginateSalesInvoice } from '../utils/paginateSalesInvoice';
import {calculateInvoicePrintPageAmounts,printedInvoicePartNumber,printedInvoicePageLabel} from '../utils/invoicePrintParts';
import { useAccounting } from '../context/AccountingContext';
import { Printer, X, FileText, Download, FileDown, Settings2, ZoomIn, ZoomOut, Maximize2, ChevronLeft, ChevronRight } from 'lucide-react';
import { SalesInvoicePrintPage } from './SalesInvoicePrintPage';
import { PrintHeader, ThermalReceiptHeader } from './common/PrintHeader';
import { ReportSignatures } from './common/ReportSignatures';
import { formatDateDisplay } from '../utils/dateUtils';
import { displayDimension, hasVisibleInvoiceDimensions } from '../utils/invoiceDimensions';
import { formatInvoiceCustomerDisplay } from '../utils/partyUtils';
import {getInvoicePrintTitle,getInvoiceWorkflowStatusMeta} from '../utils/invoiceStatusUtils';

const parseThumbnails = (val?: string): string[] => {
  if (!val) return [];
  const trimmed = val.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [val];
};

/** Stable vector cancellation, restricted to the unused table body. */
function EmptyInvoiceRowsMark({seedText}:{seedText:string}){
 let seed=2166136261;
 for(const char of seedText)seed=Math.imul(seed^char.charCodeAt(0),16777619)>>>0;
 const between=(lo:number,hi:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return lo+(hi-lo)*seed/4294967296;};
 const x1=between(12,25),x2=between(975,988),x3=between(12,25),x4=between(975,988);
 const y1=between(4,7),y2=between(4,7),y3=between(93,96),y4=between(93,96);
 const d=`M ${x1} ${y1} C 320 ${between(3,9)} 680 ${between(3,9)} ${x2} ${y2} C 720 ${between(25,39)} 310 ${between(62,76)} ${x3} ${y3} C 320 ${between(91,97)} 680 ${between(91,97)} ${x4} ${y4}`;
 return <svg className="invoice-empty-z" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={d} fill="none" stroke="#153b9e" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/></svg>;
}

export const InvoicePrintModal: React.FC = () => {
  const { selectedInvoiceForPrint, setSelectedInvoiceForPrint, directPrintOptions, setDirectPrintOptions, settings, parties, treasuries } = useAccounting();
  const [printFormat, setPrintFormat] = useState<'sales' | 'a4' | 'a4-custom' | 'thermal'>('sales');
  const [salesPageIndex, setSalesPageIndex] = useState(0);
  const [salesZoom, setSalesZoom] = useState(0); // 0 = fit entire page
  const [fittedZoom, setFittedZoom] = useState(100);
  const invoiceViewport = useRef<HTMLDivElement>(null);
  const [salesOrientation, setSalesOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [salesMargins, setSalesMargins] = useState<'normal' | 'compact'>('normal');
  const invoiceLayout=settings.printMargins?.invoices && salesMargins==='normal' ? {
    'data-print-margins':'invoices',
    style:marginVars(settings.printMargins,'invoices') as React.CSSProperties
  }:{};
  const [salesSettingsOpen, setSalesSettingsOpen] = useState(false);
  const [showQrAppendix,setShowQrAppendix]=useState(false);
  const [qrPublication,setQrPublication]=useState<null | {
    key:string;status:'reserving'|'publishing'|'queued'|'ready'|'error';
    url?:string;publicationId?:string;message?:string;
  }>(null);
  const paginationProbe = useRef<HTMLDivElement>(null);
  const printingInvoiceRef=useRef(false);
  const printedInvoiceKeyRef=useRef<string|null>(null);
  const closeAfterCaptureRef=useRef(false);
  const autoPrintStartedRef=useRef<string|null>(null);
  const captureInFlightRef=useRef<string|null>(null);
  const [printGenerationTrigger,setPrintGenerationTrigger]=useState(0);
  useEffect(()=>{
    if(selectedInvoiceForPrint)return;
    autoPrintStartedRef.current=null;
    printedInvoiceKeyRef.current=null;
    closeAfterCaptureRef.current=false;
  },[selectedInvoiceForPrint?.id]);
  const [salesPagination,setSalesPagination] = useState<{invoice:typeof selectedInvoiceForPrint; orientation:typeof salesOrientation; margins:typeof salesMargins; counts:number[]} | null>(null);
  useLayoutEffect(() => {
    const probe = paginationProbe.current;
    if (!selectedInvoiceForPrint || printFormat !== 'sales' || !probe) return;
    const page=probe.querySelector<HTMLElement>('.sales-invoice-page');
    const table=page?.querySelector<HTMLTableElement>('.sales-invoice-items');
    const body=table?.tBodies[0];
    if(!page || !table || !body) return;
    let alive=true,frame=0;
    const measure=()=>{
      if(!alive) return;
      const rect=page.getBoundingClientRect();
      if(!rect.width || !page.offsetWidth) return;
      // Convert the displayed geometry (including UI zoom) back to physical
      // A4 proportions. The off-screen sample has the same table and styles.
      const scale=rect.width/page.offsetWidth;
      const height=rect.width*(salesOrientation==='portrait'?297/210:210/297);
      const paddingBottom=parseFloat(getComputedStyle(page).paddingBottom)*scale;
      const bodyTop=body.getBoundingClientRect().top-rect.top;
      const rows=Array.from(body.rows as HTMLCollectionOf<HTMLTableRowElement>,row=>row.getBoundingClientRect().height);
      if(rows.length!==(selectedInvoiceForPrint.items||[]).length) return;
      const payment=page.querySelector<HTMLElement>('.sales-invoice-payment-area');
      const footerHeight=payment ? Math.max(0,payment.getBoundingClientRect().bottom-table.getBoundingClientRect().bottom) : 0;
      const signature=page.querySelector<HTMLElement>('.sales-invoice-signature');
      const signatureMin=signature?Number.parseFloat(getComputedStyle(signature).minHeight)||130:130;
      const pageNumber=page.querySelector<HTMLElement>('.sales-invoice-page-number');
      const numberHeight=pageNumber?.getBoundingClientRect().height||0;
      // Every part repeats the full totals, QR and stamp. Reserve this footer
      // on EVERY sheet (not just the last) and cap at 15 numbered items.
      const capacity=height-paddingBottom-bodyTop-numberHeight-16*scale;
      const bodyCapacity=Math.max(1,capacity-footerHeight-(signatureMin+45)*scale);
      // Measure the first page independently: its text may wrap differently.
      const first=probe.querySelector<HTMLElement>('.sales-invoice-page[data-sales-page="1"]');
      let firstCount=0;
      if(first&&first!==page){
        const firstTable=first.querySelector<HTMLTableElement>('.sales-invoice-items');
        const firstBody=firstTable?.tBodies[0];
        if(!firstTable||!firstBody||firstBody.rows.length!==rows.length)return;
        const bounds=first.getBoundingClientRect();
        const firstPayment=first.querySelector<HTMLElement>('.sales-invoice-payment-area');
        const firstFooter=firstPayment?Math.max(0,firstPayment.getBoundingClientRect().bottom-firstTable.getBoundingClientRect().bottom):0;
        let remaining=height-parseFloat(getComputedStyle(first).paddingBottom)*scale-
          (firstBody.getBoundingClientRect().top-bounds.top)-numberHeight-firstFooter-(signatureMin+61)*scale;
        for(const row of Array.from(firstBody.rows as HTMLCollectionOf<HTMLTableRowElement>)){
          remaining-=row.getBoundingClientRect().height;
          if(remaining<0||firstCount===15)break;
          firstCount++;
        }
        if(rows.length&&!firstCount)firstCount=1;
      }
      const fittedCounts=firstCount
        ?[firstCount,...(firstCount<rows.length?paginateSalesInvoice(rows.slice(firstCount),bodyCapacity,bodyCapacity):[])]
        :paginateSalesInvoice(rows,bodyCapacity,bodyCapacity);
      const counts=fittedCounts.flatMap(n=>n<=15?[n]:
        Array.from({length:Math.ceil(n/15)},(_,i)=>Math.min(15,n-i*15)));
      setSalesPagination(old=>old?.invoice===selectedInvoiceForPrint &&
        old.orientation===salesOrientation && old.margins===salesMargins &&
        old.counts.join(',')===counts.join(',') ? old :
        {invoice:selectedInvoiceForPrint,orientation:salesOrientation,margins:salesMargins,counts});
      setSalesPageIndex(i=>Math.min(i,counts.length-1));
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure);};
    measure();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(schedule);
    observer?.observe(page);observer?.observe(table);
    probe.querySelectorAll('.sales-invoice-page').forEach(el=>observer?.observe(el));
    const payment=page.querySelector<HTMLElement>('.sales-invoice-payment-area');
    if(payment)observer?.observe(payment);
    probe.addEventListener('load',schedule,true);
    window.addEventListener('resize',schedule);
    void document.fonts?.ready.then(()=>{if(alive)schedule();});
    return ()=>{alive=false;cancelAnimationFrame(frame);observer?.disconnect();probe.removeEventListener('load',schedule,true);window.removeEventListener('resize',schedule);};
  },[selectedInvoiceForPrint,printFormat,salesOrientation,salesMargins,settings]);
  useEffect(() => { setSalesPageIndex(0); setSalesZoom(0); setShowQrAppendix(false); }, [selectedInvoiceForPrint?.id,printFormat]);
  useLayoutEffect(() => {
    if (!selectedInvoiceForPrint) return;
    const viewport = invoiceViewport.current;
    const page = viewport?.querySelector<HTMLElement>('.invoice-preview-fit-page');
    if (!viewport || !page) return;
    let frame = 0;
    const measure = () => {
      if (!viewport.clientWidth || !viewport.clientHeight || !page.offsetWidth || !page.offsetHeight) return;
      setFittedZoom(fitInvoicePreview(viewport.clientWidth, viewport.clientHeight, page.offsetWidth, page.offsetHeight));
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    measure();
    const observer = typeof ResizeObserver==='undefined'?null:new ResizeObserver(schedule);
    observer?.observe(viewport); observer?.observe(page);
    let alive=true;
    page.addEventListener('load',schedule,true);
    window.addEventListener('resize', schedule);
    void document.fonts?.ready.then(()=>{if(alive)schedule();});
    return () => { alive=false;observer?.disconnect();page.removeEventListener('load',schedule,true);window.removeEventListener('resize', schedule);cancelAnimationFrame(frame); };
  }, [selectedInvoiceForPrint, printFormat, salesPageIndex, salesOrientation, salesMargins,salesPagination]);
  const actualSalesZoom = Math.min(salesZoom || fittedZoom,fittedZoom);

  const qrEligible=!!selectedInvoiceForPrint &&
    selectedInvoiceForPrint.id!=='draft-pos-preview' &&
    !selectedInvoiceForPrint.invoiceNumber?.includes('مسودة') &&
    selectedInvoiceForPrint.workflowStatus!=='quotation';
  const qrOrientation=printFormat==='thermal'?'portrait':salesOrientation;
  const qrKey=selectedInvoiceForPrint?.id+'|'+printFormat+'|'+qrOrientation+'|'+salesMargins;
  // The QR itself is printable as soon as its future Drive file ID is
  // reserved. The full PDF is added later without changing the link.
  const qrReady=!qrEligible||(
    qrPublication?.key===qrKey&&!!qrPublication.url&&
    ['publishing','queued','ready'].includes(qrPublication.status)
  );

  // The accounting save is independent. Start Drive publishing only when the
  // user opens this particular invoice + print template in the preview.
  useEffect(()=>{
    if(!qrEligible||!selectedInvoiceForPrint)return;
    const controller=new AbortController();
    let active=true;
    setQrPublication({key:qrKey,status:'reserving'});
    void (async()=>{
      for(let attempt=0;attempt<12;attempt++){
        try{
          const result=await reserveInvoiceQrPdf({
            invoiceId:selectedInvoiceForPrint.id,printFormat,
            orientation:qrOrientation,margins:salesMargins
          },controller.signal);
          if(active)setQrPublication({
            key:qrKey,publicationId:result.publicationId,url:result.url,
            status:result.ready?'ready':'publishing'
          });
          return;
        }catch(error){
          if(controller.signal.aborted)return;
          if(error instanceof Error&&
            ['INVOICE_QR_PREPARATION_IN_PROGRESS','INVOICE_QR_INVOICE_NOT_AVAILABLE'].includes(error.message)&&
            attempt<11){
            await new Promise(resolve=>setTimeout(resolve,1200));
            if(!active)return;
            continue;
          }
          if(active)setQrPublication({
            key:qrKey,status:'error',
            message:error instanceof Error?error.message:'INVOICE_QR_UNAVAILABLE'
          });
          return;
        }
      }
    })();
    return ()=>{active=false;controller.abort();};
  },[qrEligible,qrKey,selectedInvoiceForPrint?.id,printFormat,qrOrientation,salesMargins]);

  const qrParts=useMemo(()=>{
    if(!qrEligible||qrPublication?.key!==qrKey||!qrPublication.url)return [];
    try{return buildInvoiceQrDownloadParts(qrPublication.url);}catch{return [];}
  },[qrEligible,qrPublication?.key,qrPublication?.url,qrKey]);

  // Printing is independent of the upload. Once Google reserves an opaque
  // file ID, the QR is already printable. Capture the exact preview when idle,
  // persist its PDF bytes in IndexedDB, and retry the upload outside this modal.
  // A printed invoice is kept mounted until PDF capture is durably queued.
  useEffect(()=>{
    if(!qrEligible||!selectedInvoiceForPrint||
      qrPublication?.key!==qrKey||qrPublication.status!=='publishing'||
      !qrPublication.publicationId||!qrPublication.url)return;
    let active=true,started=false;
    const publicationId=qrPublication.publicationId;
    const timer=window.setTimeout(()=>{
      if(!active||captureInFlightRef.current===publicationId)return;
      started=true;
      captureInFlightRef.current=publicationId;
      void (async()=>{
        try{
          while(printingInvoiceRef.current){
            await new Promise(resolve=>setTimeout(resolve,250));
          }
          if(!active)return;
          await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
          let pdf:Blob|null=null;
          for(let attempt=0;attempt<30;attempt++){
            if(printingInvoiceRef.current){
              await new Promise(resolve=>setTimeout(resolve,250));continue;
            }
            try{
              pdf=await renderReportSurfacePdf(requirePdfRoot('[data-invoice-pdf]',document));
              break;
            }catch(error){
              const message=error instanceof Error?error.message:String(error);
              if(!message.includes('PRINT_DOCUMENT_BUSY')&&
                 !message.includes('هناك مستند قيد الحفظ'))throw error;
              await new Promise(resolve=>setTimeout(resolve,250));
            }
          }
          if(!pdf)throw Error('INVOICE_QR_CAPTURE_BUSY');
          // This completes quickly and survives closing the preview or browser.
          await enqueueInvoiceQrPdf(publicationId,pdf);
          setQrPublication(old=>old?.publicationId===publicationId?
            {...old,status:'queued'}:old);
        }catch(error){
          setQrPublication(old=>old?.publicationId===publicationId?{
            ...old,status:'error',
            message:error instanceof Error?error.message:'INVOICE_QR_PDF_FAILED'
          }:old);
        }finally{
          if(captureInFlightRef.current===publicationId)captureInFlightRef.current=null;
        }
      })();
    },printedInvoiceKeyRef.current===qrKey?0:4000);
    return ()=>{active=false;if(!started)window.clearTimeout(timer)};
  },[qrEligible,qrKey,selectedInvoiceForPrint?.id,qrPublication?.key,
     qrPublication?.status,qrPublication?.publicationId,qrPublication?.url,
     printGenerationTrigger]);

  useEffect(()=>{
    const onUpdate=(event:Event)=>{
      const update=(event as CustomEvent<{publicationId:string;status:string}>).detail;
      if(!update?.publicationId||update.publicationId!==qrPublication?.publicationId)return;
      if(update.status==='ready')setQrPublication(old=>old?.key===qrKey?
        {...old,status:'ready'}:old);
      if(update.status==='failed')setQrPublication(old=>old?.key===qrKey?
        {...old,status:'error',message:'تعذّر رفع PDF؛ النسخة محفوظة في طابور الاستعادة'}:old);
    };
    window.addEventListener(invoiceQrJobEvent,onUpdate);
    return()=>window.removeEventListener(invoiceQrJobEvent,onUpdate);
  },[qrKey,qrPublication?.publicationId]);

  useEffect(()=>{
    if(!closeAfterCaptureRef.current||qrPublication?.key!==qrKey||
      !['queued','ready'].includes(qrPublication.status))return;
    closeAfterCaptureRef.current=false;
    setSelectedInvoiceForPrint(null);
  },[qrKey,qrPublication?.key,qrPublication?.status,setSelectedInvoiceForPrint]);

  const performPrint=async()=>{
    printingInvoiceRef.current=true;
    try{
      for(let attempt=0;attempt<30;attempt++){
        try{
          await printReportSurface(requirePdfRoot('[data-invoice-pdf]',document));
          printedInvoiceKeyRef.current=qrKey;
          // Start PDF capture immediately after print rather than delaying
          // this physical print for file creation or Drive upload.
          setPrintGenerationTrigger(n=>n+1);
          return;
        }catch(error){
          const message=error instanceof Error?error.message:String(error);
          if(attempt===29||(!message.includes('هناك مستند قيد الحفظ')&&
             !message.includes('PRINT_DOCUMENT_BUSY')))throw error;
          await new Promise(resolve=>setTimeout(resolve,250));
        }
      }
    }finally{printingInvoiceRef.current=false;}
  };

  useEffect(()=>{
    if(!directPrintOptions)return;
    if(printFormat!==directPrintOptions.format){
      setPrintFormat(directPrintOptions.format);return;
    }
    if(!directPrintOptions.autoPrint||!selectedInvoiceForPrint)return;
    const expectedKey=selectedInvoiceForPrint.id+'|'+printFormat+'|'+
      (printFormat==='thermal'?'portrait':salesOrientation)+'|'+salesMargins;
    if(qrEligible&&!qrReady)return;
    if(autoPrintStartedRef.current===expectedKey)return;
    const timer=window.setTimeout(()=>{
      if(autoPrintStartedRef.current===expectedKey)return;
      autoPrintStartedRef.current=expectedKey;
      void performPrint().then(()=>{
        setDirectPrintOptions(null);
        if(qrEligible&&!['queued','ready'].includes(qrPublication?.status||'')){
          closeAfterCaptureRef.current=true;
        }else setSelectedInvoiceForPrint(null);
      }).catch(error=>{
        setDirectPrintOptions(null);
        autoPrintStartedRef.current=null;
        alert('تعذّرت الطباعة: '+(error instanceof Error?error.message:String(error)));
      });
    },250);
    return()=>window.clearTimeout(timer);
  },[directPrintOptions,printFormat,qrReady,qrEligible,qrKey,
     selectedInvoiceForPrint?.id,qrPublication?.status,salesOrientation,salesMargins,
     setDirectPrintOptions,setSelectedInvoiceForPrint]);

  if (!selectedInvoiceForPrint) return null;

  const inv = selectedInvoiceForPrint;
  const visibleInvoiceNumber=displayDocumentNumber(inv.invoiceNumber);
  const originalNumberNote=visibleInvoiceNumber!==inv.invoiceNumber?inv.invoiceNumber:null;
  const isDraftPreview = inv.id === 'draft-pos-preview' || inv.invoiceNumber?.includes('مسودة');
  const documentTitle=getInvoicePrintTitle(inv.workflowStatus,!!isDraftPreview);
  const workflow=getInvoiceWorkflowStatusMeta(inv.workflowStatus);
  const hasWorkflowTitle=workflow.id!=='new';
  const taxStyleTitle=getInvoicePrintTitle(inv.workflowStatus,!!isDraftPreview,isDraftPreview?'فاتورة مبيعات':'فاتورة ضريبية مبسطة');

  const handlePrint = () => {
    if(!qrReady){
      alert('يجري تخصيص معرّف ملف الفاتورة. ستظهر علامة QR فور جاهزية الرابط.');
      return;
    }
    void performPrint().catch(error=>
      alert('تعذّرت الطباعة: '+(error instanceof Error?error.message:String(error))));
  };
  const handleClose=()=>{
    if(qrEligible&&printedInvoiceKeyRef.current===qrKey&&
       qrPublication?.status==='publishing'){
      // Do not discard the only mounted source of the exact printed PDF.
      // Printing already happened; close automatically after IndexedDB commit.
      closeAfterCaptureRef.current=true;
      return;
    }
    if(qrEligible&&printedInvoiceKeyRef.current===qrKey&&
       qrPublication?.status==='error'&&!window.confirm(
         'لم تكتمل أرشفة PDF للفاتورة المطبوعة. سيظل رابط QR دون ملف حتى تُحل المشكلة. هل تريد الإغلاق؟'))return;
    setSelectedInvoiceForPrint(null);
  };
  const chooseFormat=(format:'sales'|'a4'|'a4-custom'|'thermal')=>{
    if(printedInvoiceKeyRef.current===qrKey&&qrPublication?.status==='publishing'){
      alert('تمت الطباعة. يجري حفظ نسخة PDF المطابقة في طابور الرفع قبل تغيير القالب.');
      return;
    }
    setPrintFormat(format);
  };

  // القاعدة النظامية: "زبون رئيسي / زبون فرعي"
  const formattedCustomerDisplayName = formatInvoiceCustomerDisplay(inv, parties);

  // =========================================================================
  // Sales and quotation pages use measured content. Legacy fixed-row
  // preprinted forms keep their original 15-row layout.
  // =========================================================================
  const ITEMS_PER_PAGE = 15;
  const rawItems = inv.items || [];
  const itemChunks: typeof rawItems[] = [];
  const measuredCounts=printFormat==='sales' && salesPagination?.invoice===inv &&
    salesPagination.orientation===salesOrientation && salesPagination.margins===salesMargins
    ?salesPagination.counts:null;
  const pageStarts:number[]=[];
  if(measuredCounts && measuredCounts.reduce((sum,n)=>sum+n,0)===rawItems.length){
    let start=0;
    for(const count of measuredCounts){
      pageStarts.push(start);
      itemChunks.push(rawItems.slice(start,start+count));
      start+=count;
    }
  }else if (rawItems.length === 0) {
    pageStarts.push(0);itemChunks.push([]);
  } else {
    for (let i = 0; i < rawItems.length; i += ITEMS_PER_PAGE) {
      pageStarts.push(i);itemChunks.push(rawItems.slice(i, i + ITEMS_PER_PAGE));
    }
  }

  const totalPages = itemChunks.length;
  const currentSalesPage = Math.min(salesPageIndex,totalPages-1);
  const isMultiPage = totalPages > 1;
  const printPageAmounts=calculateInvoicePrintPageAmounts(inv,itemChunks);
  const printedPartNumber=(index:number)=>printedInvoicePartNumber(visibleInvoiceNumber,index,totalPages);

  const exportSalesCsv = () => {
    // Keep the exact order of saved cashier invoice rows.
    const data = [
      ['م', 'الصنف / البيان', 'الطول', 'العرض', 'العدد', 'الكمية', 'السعر', 'الإجمالي'],
      ...rawItems.map((it, index) => [
        index + 1, [it.itemName, it.notes || it.description].filter(Boolean).join(' / '),
        displayDimension(it.length, hasVisibleInvoiceDimensions(it)), displayDimension(it.width, hasVisibleInvoiceDimensions(it)), displayDimension(it.count, hasVisibleInvoiceDimensions(it)), it.quantity, it.unitPrice, it.total,
      ]),
    ];
    const csvCell = (value: unknown) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const csv = '\uFEFF' + data.map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = documentTitle + '-' + String(inv.invoiceNumber).replace(/[\/:*?"<>|]/g, '-') + '.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const changeSalesPage = (difference: number) => {
    setSalesPageIndex(index => Math.min(Math.max(0, index + difference), totalPages - 1));
  };
  const currentQrStatus = qrPublication?.key===qrKey ? qrPublication.status : 'reserving';
  const qrStatusText = {
    reserving:'جارٍ إعداد QR',
    publishing:'QR جاهز • تجهيز PDF',
    queued:'QR جاهز • رفع PDF',
    ready:'PDF جاهز عبر QR',
    error:'تعذّر تجهيز PDF',
  }[currentQrStatus];
  const qrStatusDetail = {
    reserving:'يجري تخصيص رابط QR مباشر لهذه الفاتورة.',
    publishing:'رمز QR جاهز للطباعة الآن، وسيُنشأ ملف PDF ويُرفع إلى Drive دون تأخير الطباعة.',
    queued:'حُفظ PDF في طابور الرفع، وسيصبح رابط QR صالحًا للتنزيل بعد اكتمال رفعه.',
    ready:'PDF متوفر بالفعل عبر رمز QR مباشرة من Google Drive.',
    error:'تعذّر تجهيز PDF: '+(qrPublication?.message||'يرجى إعادة فتح الفاتورة لإعادة المحاولة'),
  }[currentQrStatus];

  return (
    <div {...invoiceLayout} data-pdf-document data-invoice-pdf className="invoice-fit-overlay fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 print:p-0 print:m-0 print:bg-white print:static print:overflow-visible print-modal-container">
      <div data-no-modal-expand className={`invoice-fit-dialog bg-white rounded-2xl w-full shadow-2xl border border-slate-200 overflow-hidden print:border-none print:shadow-none print:max-w-none print:w-full print:rounded-none print:overflow-visible ${
        printFormat === 'thermal' ? 'max-w-[400px]' : printFormat === 'sales' ? 'max-w-[1160px]' : 'max-w-[950px]'
      }`}>
        {/* Header Controls (Hidden during print) */}
        <div className="invoice-fit-header bg-slate-50 p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-600">طريقة العرض والطباعة:</span>
            <div className="bg-slate-200 p-0.5 rounded-lg flex text-xs">
              <button type="button"
                onClick={() => chooseFormat('sales')}
                className={['px-3 py-1 rounded-md font-semibold cursor-pointer',
                  printFormat === 'sales' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'].join(' ')}>
                {documentTitle}
              </button>
              <button
                onClick={() => chooseFormat('a4')}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  printFormat === 'a4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                فاتورة ضريبية A4
              </button>
              <button
                onClick={() => chooseFormat('a4-custom')}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  printFormat === 'a4-custom' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                فاتورة A5 (تصميم 2)
              </button>
              <button
                onClick={() => chooseFormat('thermal')}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  printFormat === 'thermal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                إيصال حراري (80mm)
              </button>
            </div>
          </div>

          {isDraftPreview && (
            <div className="flex items-center gap-1.5 px-3 py-1 bg-amber-50 text-amber-900 border border-amber-300 rounded-lg font-bold text-xs">
              <FileText className="w-3.5 h-3.5 text-amber-700" />
              <span>مسودة مراجعة الفاتورة قبل الحفظ</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            {printFormat!=='thermal'&&qrParts.length>1&&<button type="button" className="border border-slate-300 rounded-md px-3 py-1 text-xs font-bold" onClick={()=>setShowQrAppendix(v=>!v)}>{showQrAppendix?'عرض الفاتورة':'عرض رموز QR'}</button>}
            {printFormat!=='sales' && <ReportPdfButton filename={documentPdfFilename(inv.workflowStatus==='quotation'?'عرض سعر':'فاتورة مبيعات',visibleInvoiceNumber,formattedCustomerDisplayName,inv.date)} selector="[data-invoice-pdf]" scope="[data-invoice-pdf]" paper={printFormat==='a4-custom'?'a5':printFormat==='thermal'?'thermal':'a4'} compact={salesMargins==='compact'} />}
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-xs transition-colors cursor-pointer"
              title="طباعة الفاتورة للعميل لمراجعة البنود والأسعار"
            >
              <Printer className="w-4 h-4" />
              <span>{isDraftPreview ? 'طباعة المسودة للعميل' : 'طباعة الآن'}</span>
            </button>
            <button
              onClick={handleClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              title="إغلاق والعودة لشاشة الكاشير"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>


        {/* Unified right-hand preview controls; rendered outside the printable paper. */}
        <aside className="invoice-print-sidebar print:hidden" dir="rtl">
          <section className="invoice-sidebar-section">
            <h3>نوع المستند</h3>
            <div className="invoice-format-grid">
              {([
                ['sales', documentTitle],
                ['a4', 'فاتورة ضريبية A4'],
                ['a4-custom', 'فاتورة A5 (تصميم 2)'],
                ['thermal', 'إيصال حراري (80mm)'],
              ] as const).map(([format, label]) => (
                <button key={format} type="button" aria-pressed={printFormat === format}
                  className={'invoice-format-choice' + (printFormat === format ? ' is-active' : '')}
                  onClick={() => chooseFormat(format)}>
                  <FileText size={20}/><span>{label}</span>
                  {printFormat === format && <span className="invoice-format-check">✓</span>}
                </button>
              ))}
            </div>
          </section>
          <section className="invoice-sidebar-section invoice-sidebar-settings">
            <h3>إعدادات الصفحة</h3>
            <div className="invoice-sidebar-settings-grid">
              <label>الورق والاتجاه
                <select value={salesOrientation} onChange={e => setSalesOrientation(e.target.value as 'portrait' | 'landscape')}
                  disabled={printFormat === 'thermal'}>
                  <option value="portrait">A4 عمودي</option><option value="landscape">A4 أفقي</option>
                </select>
              </label>
              <label>الهوامش
                <select value={salesMargins} onChange={e => setSalesMargins(e.target.value as 'normal' | 'compact')}>
                  <option value="normal">افتراضية</option><option value="compact">مضغوطة</option>
                </select>
              </label>
            </div>
          </section>
          <section className="invoice-sidebar-section invoice-sidebar-preview-tools">
            <h3>العرض والتكبير والتنقل بين الصفحات</h3>
            <div className="invoice-sidebar-compact-controls">
              <div className="invoice-sidebar-zoom-control" role="group" aria-label="العرض والتكبير">
                <button type="button" title="تصغير" aria-label="تصغير" onClick={() => setSalesZoom(Math.max(10, actualSalesZoom - 10))} disabled={actualSalesZoom <= 10}><ZoomOut size={16}/></button>
                <strong dir="ltr" aria-label="نسبة التكبير">{actualSalesZoom}%</strong>
                <button type="button" title="تكبير" aria-label="تكبير" onClick={() => setSalesZoom(Math.min(fittedZoom, actualSalesZoom + 10))} disabled={actualSalesZoom >= fittedZoom}><ZoomIn size={16}/></button>
                <button type="button" title="ملاءمة الصفحة" aria-label="ملاءمة الصفحة" onClick={() => setSalesZoom(0)}><Maximize2 size={16}/></button>
              </div>
              <div className="invoice-sidebar-page-control" role="group" aria-label="التنقل بين الصفحات">
                <button type="button" title="الصفحة السابقة" aria-label="الصفحة السابقة" onClick={() => changeSalesPage(-1)} disabled={currentSalesPage <= 0}><ChevronRight size={16}/></button>
                <strong dir="ltr" aria-label="رقم الصفحة">{currentSalesPage + 1}/{totalPages}</strong>
                <button type="button" title="الصفحة التالية" aria-label="الصفحة التالية" onClick={() => changeSalesPage(1)} disabled={currentSalesPage >= totalPages - 1}><ChevronLeft size={16}/></button>
              </div>
            </div>
          </section>
          <section className="invoice-sidebar-section invoice-sidebar-actions">
            <div className="invoice-sidebar-actions-heading">
              <h3>التصدير والطباعة</h3>
              {qrEligible && <span className={'invoice-qr-publish-status invoice-qr-status-'+currentQrStatus}
                role="status" title={qrStatusDetail} aria-label={qrStatusDetail}>{qrStatusText}</span>}
            </div>
            <div className={'invoice-sidebar-file-actions'+(printFormat==='sales'?' with-csv':'')}>
              {qrReady ? <ReportPdfButton filename={documentPdfFilename(inv.workflowStatus==='quotation'?'عرض سعر':'فاتورة مبيعات',visibleInvoiceNumber,formattedCustomerDisplayName,inv.date)}
                selector="[data-invoice-pdf]" scope="[data-invoice-pdf]"
                paper={printFormat==='thermal'?'thermal':printFormat==='a4-custom'?'a5':salesOrientation==='landscape'?'a4-landscape':'a4'}
                compact={salesMargins==='compact'} className="invoice-sidebar-pdf print:hidden"/> :
                <button type="button" disabled aria-disabled="true" className="invoice-sidebar-pdf-pending"><FileDown size={17}/> حفظ PDF</button>}
              {printFormat === 'sales' && <button type="button" className="invoice-sidebar-csv" onClick={exportSalesCsv}><Download size={16}/> تصدير CSV</button>}
            </div>
            <button type="button" className="invoice-sidebar-print" onClick={handlePrint} disabled={!qrReady}><Printer size={19}/> طباعة</button>
          </section>
        </aside>

        {/* Functional toolbar for sales print preview. */}
        {printFormat === 'sales' && (
          <div className="sales-invoice-toolbar print:hidden" dir="rtl">
            <div className="sales-invoice-toolbar-actions">
              <span className="font-bold text-slate-800">معاينة {documentTitle}</span>
              <button type="button" onClick={handlePrint} className="sales-tool-primary" title="طباعة جميع الصفحات">
                <Printer size={15} /> طباعة الآن
              </button>
              <ReportPdfButton filename={documentPdfFilename(inv.workflowStatus==='quotation'?'عرض سعر':'فاتورة مبيعات',visibleInvoiceNumber,formattedCustomerDisplayName,inv.date)} selector="[data-invoice-pdf]" scope="[data-invoice-pdf]" paper={printFormat==='thermal'?'thermal':printFormat==='sales'&&salesOrientation==='landscape'?'a4-landscape':'a4'} compact={salesMargins==='compact'} />
              <button type="button" onClick={exportSalesCsv} title="تصدير البنود بحسب ترتيب الكاشير">
                <Download size={15} /> تصدير CSV
              </button>
              <button type="button" onClick={() => setSalesSettingsOpen(v => !v)} aria-expanded={salesSettingsOpen}>
                <Settings2 size={15} /> إعدادات الطباعة
              </button>
            </div>
            <div className="sales-invoice-toolbar-view">
              <select aria-label="حجم المعاينة" value={salesZoom}
                onChange={event => setSalesZoom(Number(event.target.value))}>
                <option value={0}>ملاءمة الشاشة ({fittedZoom}%)</option>
                {Array.from(new Set([10,20,30,40,50,60,70,80,90,100,...(salesZoom?[salesZoom]:[])])).filter(value=>value<=fittedZoom||value===salesZoom).sort((a,b)=>a-b).map(value => <option key={value} value={value} disabled={value>fittedZoom}>{Math.min(value,fittedZoom)}%</option>)}
              </select>
              <button type="button" title="تصغير" disabled={actualSalesZoom<=10} onClick={() => setSalesZoom(Math.max(1, actualSalesZoom - 10))}>
                <ZoomOut size={16} />
              </button>
              <button type="button" title="تكبير ضمن حدود الشاشة" disabled={actualSalesZoom>=fittedZoom} onClick={() => setSalesZoom(Math.min(fittedZoom, actualSalesZoom + 10))}>
                <ZoomIn size={16} />
              </button>
              <button type="button" title="الصفحة السابقة" disabled={currentSalesPage <= 0}
                onClick={() => changeSalesPage(-1)}><ChevronRight size={16} /></button>
              <strong className="sales-invoice-page-indicator" dir="ltr">{currentSalesPage + 1} / {totalPages}</strong>
              <button type="button" title="الصفحة التالية" disabled={currentSalesPage >= totalPages - 1}
                onClick={() => changeSalesPage(1)}><ChevronLeft size={16} /></button>
              <select aria-label="مقاس واتجاه الورقة" value={salesOrientation} onChange={event =>
                setSalesOrientation(event.target.value as 'portrait' | 'landscape')}>
                <option value="portrait">A4 عمودي</option>
                <option value="landscape">A4 أفقي</option>
              </select>
            </div>
            {salesSettingsOpen && (
              <div className="sales-invoice-toolbar-settings">
                <label>هوامش الطباعة:
                  <select value={salesMargins} onChange={event =>
                    setSalesMargins(event.target.value as 'normal' | 'compact')}>
                    <option value="normal">عادية</option>
                    <option value="compact">ضيقة</option>
                  </select>
                </label>
                <span>يحفظ زر PDF نسخة من المستند بنفس تنسيق الطباعة والهوامش والاتجاه.</span>
              </div>
            )}
          </div>
        )}

        {printFormat!=='sales'&&printFormat!=='thermal'&&totalPages>1&&(
          <div className="invoice-preview-navigation print:hidden" dir="rtl">
            <button type="button" title="الصفحة السابقة" disabled={currentSalesPage<=0} onClick={()=>changeSalesPage(-1)}><ChevronRight size={16}/></button>
            <strong dir="ltr">{currentSalesPage+1} / {totalPages}</strong>
            <button type="button" title="الصفحة التالية" disabled={currentSalesPage>=totalPages-1} onClick={()=>changeSalesPage(1)}><ChevronLeft size={16}/></button>
          </div>
        )}
        {/* Measure real row heights at paper width, never export this sample. */}
        {printFormat==='sales' && (
          <div ref={paginationProbe} aria-hidden="true" data-no-print="true"
            className={'sales-pagination-probe print:hidden sales-invoice-'+salesOrientation}>
            <SalesInvoicePrintPage invoice={inv} items={rawItems} startIndex={0}
              pageIndex={1} pageCount={2} currency={inv.currencySymbol || settings.currency}
              treasuries={treasuries} compact={salesMargins==='compact'} isDraft={isDraftPreview}
              pageAmounts={calculateInvoicePrintPageAmounts(inv,[rawItems])[0]}/>
            {settings.printMargins?.invoices&&salesMargins==='normal'&&(
            <SalesInvoicePrintPage invoice={inv} items={rawItems} startIndex={0}
              pageIndex={0} pageCount={2} currency={inv.currencySymbol || settings.currency}
              treasuries={treasuries} compact={salesMargins==='compact'} isDraft={isDraftPreview}
              pageAmounts={calculateInvoicePrintPageAmounts(inv,[rawItems])[0]}/>
            )}
          </div>
        )}
        {/* Fit the current complete page, never scroll the print preview. */}
        <div ref={invoiceViewport} className={'invoice-fit-viewport'+(printFormat==='sales'?' invoice-fit-sales':'')}>
        {printFormat === 'sales' ? (
          <div className={'invoice-preview-fit-page sales-invoice-print-root sales-invoice-' + salesOrientation}
            style={{ zoom: actualSalesZoom / 100 }} dir="rtl">
            {itemChunks.map((chunk, index) => (
              <div key={index}
                className={'sales-invoice-print-wrap' + (index !== currentSalesPage ? ' sales-preview-page-hidden' : '')}>
                <SalesInvoicePrintPage invoice={inv} items={chunk} startIndex={pageStarts[index]}
                  pageIndex={index} pageCount={totalPages} currency={inv.currencySymbol || settings.currency}
                  treasuries={treasuries} compact={salesMargins === 'compact'} isDraft={isDraftPreview} qrParts={qrParts} customerDisplayName={formattedCustomerDisplayName} pageAmounts={printPageAmounts[index]} />
              </div>
            ))}
          </div>
        ) : printFormat === 'a4' ? (
          <div className="invoice-preview-fit-page invoice-preview-a4 p-8 space-y-8 text-slate-800 text-xs font-sans print:p-0" style={{zoom:fittedZoom/100}}>
            {itemChunks.map((chunk, chunkIdx) => {
              const printInvoiceNumber = printedPartNumber(chunkIdx);
              const isLastPage = chunkIdx === totalPages - 1;

              return (
                <div
                  key={chunkIdx}
                  className={`invoice-a4-sheet space-y-6 ${isMultiPage?'invoice-a4-part':''} ${chunkIdx!==currentSalesPage?'invoice-preview-page-hidden':''} ${chunkIdx < totalPages - 1 ? 'break-after-page print:break-after-page pb-8 border-b border-slate-200 print:border-none' : ''}`}
                >
                  {/* Standard or Full Header Banner with Page Specific Invoice Number */}
                  <PrintHeader
                    title={taxStyleTitle}
                    subtitle={hasWorkflowTitle ? undefined : isDraftPreview ? "معاينة الفاتورة ومراجعة البنود قبل السداد والاعتماد" : "Simplified Tax Invoice"}
                    docNumber={printInvoiceNumber}
                    docDate={inv.date}
                    badge={isDraftPreview ? "مسودة مراجعة للعميل" : hasWorkflowTitle ? undefined : "فاتورة مبيعات معتمدة"}
                  />

                  {/* Customer Meta Row */}
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 grid grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1">
                      <div><span className="text-slate-500">رقم الفاتورة:</span> <strong className="font-mono text-slate-900">{printInvoiceNumber}</strong>{originalNumberNote&&<span className="block text-[9px]">الرقم الرسمي السابق: {originalNumberNote}</span>}</div>
                      <div><span className="text-slate-500">تاريخ الإصدار:</span> <span className="font-mono">{formatDateDisplay(inv.date)}</span></div>
                      <div><span className="text-slate-500">طريقة السداد:</span> <strong>{inv.paymentMethod === 'cash' ? 'نقدي' : (inv.paymentMethod === 'card' || inv.paymentMethod === 'bank_transfer') ? (inv.paymentMethod === 'bank_transfer' ? 'تحويل بنكي' : 'بطاقة بنكية / مدى') : 'آجل على الحساب'}</strong></div>
                    </div>
                    <div className="space-y-1">
                      <div><span className="text-slate-500">العميل:</span> <strong className="text-slate-900">{formattedCustomerDisplayName}</strong></div>
                      {(inv.customerPhone || inv.subCustomerPhone) && (
                        <div><span className="text-slate-500">هاتف العميل:</span> <span className="font-mono">{inv.customerPhone || inv.subCustomerPhone}</span></div>
                      )}
                      {inv.customerTaxNumber && (
                        <div><span className="text-slate-500">الرقم الضريبي للعميل:</span> <span className="font-mono">{inv.customerTaxNumber}</span></div>
                      )}
                    </div>
                  </div>

                  {/* Invoice Notes */}
                  {inv.notes && (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 text-xs flex items-start gap-2 shadow-2xs">
                      <FileText className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <span className="font-bold text-amber-950 ml-1.5">ملاحظات الفاتورة:</span>
                        <span className="text-slate-800 font-medium whitespace-pre-wrap">{inv.notes}</span>
                      </div>
                    </div>
                  )}

                  {/* Line Items Table (Max 15 items per page) */}
                  <table className="w-full text-right text-xs border border-slate-200 rounded-lg overflow-hidden">
                    <thead className="bg-slate-100 text-slate-800 font-black border-b border-slate-300">
                      <tr>
                        <th className="p-2 w-8 text-center font-bold text-slate-900">م</th>
                        <th className="p-2 min-w-[120px]">الصنف</th>
                        <th className="p-2 min-w-[120px]">البيان</th>
                        <th className="p-2 w-14 text-center">الطول</th>
                        <th className="p-2 w-14 text-center">العرض</th>
                        <th className="p-2 w-12 text-center">العدد</th>
                        <th className="p-2 w-16 text-center">الكمية</th>
                        <th className="p-2 w-14 text-center">الوحدة</th>
                        <th className="p-2 w-16 text-left">السعر</th>
                        <th className="p-2 w-14 text-left">الخصم</th>
                        <th className="p-2 w-14 text-left">الضريبة</th>
                        <th className="p-2 w-20 text-left">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-sans">
                      {chunk.map((it, idxWithinChunk) => {
                        const overallIndex = chunkIdx * ITEMS_PER_PAGE + idxWithinChunk + 1;
                        const hasDimensions = hasVisibleInvoiceDimensions(it);
                        const unit = it.unit || (hasDimensions ? 'م²' : 'حبة');

                        return (
                          <tr key={idxWithinChunk} className="hover:bg-slate-50/50">
                            <td className="p-2 text-slate-400 font-mono text-center">{overallIndex}</td>
                            <td className="p-2 font-bold text-slate-900">
                              <div>
                                <ItemNameWithNote name={it.itemName} notes={it.notes} description={it.description} noteClassName="text-slate-600 font-normal text-xs"/>
                              </div>
                              {it.imageThumbnail && (
                                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                  {parseThumbnails(it.imageThumbnail).map((imgStr, imgIdx) => (
                                    <img
                                      key={imgIdx}
                                      src={imgStr}
                                      alt="معاينة"
                                      className="w-9 h-9 object-cover rounded border border-slate-300 shadow-2xs"
                                    />
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="p-2 text-slate-700 text-xs font-normal">
                              {it.notes || it.description || '-'}
                            </td>
                            <td className="p-2 text-center font-mono font-medium">
                              {displayDimension(it.length, hasDimensions)}
                            </td>
                            <td className="p-2 text-center font-mono font-medium">
                              {displayDimension(it.width, hasDimensions)}
                            </td>
                            <td className="p-2 text-center font-mono font-medium">
                              {displayDimension(it.count, hasDimensions)}
                            </td>
                            <td className="p-2 text-center font-mono font-bold text-blue-900">
                              {it.quantity}
                            </td>
                            <td className="p-2 text-center text-[11px] text-slate-700 font-medium">
                              {unit}
                            </td>
                            <td className="p-2 text-left font-mono">{it.unitPrice.toFixed(2)}</td>
                            <td className="p-2 text-left font-mono text-rose-600">
                              {it.discount && it.discount > 0 ? it.discount.toFixed(2) : '0.00'}
                            </td>
                            <td className="p-2 text-left font-mono text-indigo-700">
                              {it.tax && it.tax > 0 ? it.tax.toFixed(2) : '0.00'}
                            </td>
                            <td className="p-2 text-left font-mono font-black text-slate-900">
                              {it.total.toFixed(2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {/* Each printed part has a full financial footer and stamp. */}
                  {(
                    <div className="invoice-a4-end space-y-6">
                      <div className="flex justify-end">
                        <div className="w-72 space-y-2 bg-slate-50 p-4 rounded-xl border border-slate-200">
                          <div className="flex justify-between text-slate-600">
                            <span>المجموع الفرعي:</span>
                            <span className="font-mono font-bold">{printPageAmounts[chunkIdx].subtotal.toFixed(2)} {inv.currencySymbol || settings.currency}</span>
                          </div>
                          {printPageAmounts[chunkIdx].discount > 0 && (
                            <div className="flex justify-between text-rose-600">
                              <span>الخصم:</span>
                              <span className="font-mono font-bold">-{printPageAmounts[chunkIdx].discount.toFixed(2)} {inv.currencySymbol || settings.currency}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-slate-600">
                            <span>ضريبة القيمة المضافة ({inv.taxRate}%):</span>
                            <span className="font-mono font-bold text-indigo-700">{printPageAmounts[chunkIdx].tax.toFixed(2)} {inv.currencySymbol || settings.currency}</span>
                          </div>
                          <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t border-slate-300">
                            <span>{isMultiPage?'إجمالي هذا الجزء':'الإجمالي المستحق'}:</span>
                            <span className="font-mono text-indigo-700">{printPageAmounts[chunkIdx].total.toFixed(2)} {inv.currencySymbol || settings.currency}</span>
                          </div>
                        </div>
                      </div>

                      {isMultiPage && <div className="invoice-part-total-line">
                        <strong>إجمالي فاتورة <bdi dir="ltr">{printInvoiceNumber}</bdi></strong>
                        <bdi dir="ltr">{printPageAmounts[chunkIdx].total.toFixed(2)} {inv.currencySymbol || settings.currency}</bdi>
                      </div>}
                      {isMultiPage && isLastPage && <div className="invoice-whole-total-line">
                        <strong>إجمالي الفاتورة الكلي</strong>
                        <bdi dir="ltr">{inv.totalAmount.toFixed(2)} {inv.currencySymbol || settings.currency}</bdi>
                      </div>}
                      {/* Full signature, stamp and the SAME invoice PDF QR on each printed part. */}
                      <ReportSignatures centerContent={<InvoiceQrPaperCenter parts={qrParts}/>} columns={2} rightLabel="توقيع وختم المستلم" leftLabel="الختم" />
                    </div>
                  )}
                  <div className="invoice-a4-print-footer">
                    <span>{settings.invoiceFooter}</span>
                    <span>شكراً لتعاملكم مع {settings.businessName}</span>
                    {isMultiPage && <strong className="invoice-print-page-sequence">{printedInvoicePageLabel(chunkIdx,totalPages)}</strong>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : printFormat === 'a4-custom' ? (
          /* A5 portrait: the same physical sheet and template in screen, print and PDF. */
          <div className="invoice-preview-fit-page invoice-a5-document text-slate-800 text-sm font-sans bg-white" style={{zoom:fittedZoom/100}} dir="rtl" data-invoice-paper="a5">
            {itemChunks.map((chunk, chunkIdx) => {
              const printInvoiceNumber = printedPartNumber(chunkIdx);
              const isLastPage = chunkIdx === totalPages - 1;

              return (
                <div key={chunkIdx}
                  className={`invoice-a5-paper ${chunkIdx!==currentSalesPage?'invoice-preview-page-hidden':''}`}>
                  <div className="invoice-a5-template flex flex-col relative bg-white">
                    <div className="invoice-a5-inner-frame flex-1 flex flex-col justify-between bg-white">
                    {/* Header Banner & Sub-bar */}
                    <PrintHeader
                      title={documentTitle}
                      docNumber={printInvoiceNumber}
                      docDate={inv.date}
                      showBorder={true}
                    />

                    {/* Customer Info Box (Single Row, single-line inline flow in preview and print) */}
                    <div
                      className="border-[2px] border-[#2b3a67] rounded-lg p-1.5 px-3 flex items-center justify-start gap-2.5 text-xs font-bold text-[#2b3a67] whitespace-nowrap overflow-hidden leading-tight bg-white w-full"
                      style={{ border: '2px solid #2b3a67' }}
                    >
                      <div className="flex items-center gap-1 shrink min-w-0">
                        <span className="shrink-0 text-[#2b3a67]">اسم العميل:</span>
                        <span className="text-slate-950 font-extrabold truncate max-w-[380px]">{formattedCustomerDisplayName}</span>
                      </div>
                      
                      <span className="text-slate-400 shrink-0">|</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[#2b3a67]">الهاتف:</span>
                        <span className="font-mono text-slate-900 font-bold">{inv.customerPhone || inv.subCustomerPhone || '—'}</span>
                      </div>

                      {inv.customerTaxNumber && (
                        <>
                          <span className="text-slate-400 shrink-0">|</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[#2b3a67]">الرقم الضريبي:</span>
                            <span className="font-mono text-slate-900 font-bold">{inv.customerTaxNumber}</span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Table (Exactly 15 rows numbered 1-15, thicker borders, dark blue table header with white text, one ink Z across unused rows) */}
                    <div className="invoice-a5-items flex-1 flex flex-col justify-start bg-white">
                      <table className="invoice-print-table w-full text-center border-collapse border-[2.5px] border-[#2b3a67] bg-white">
                        <thead>
                          <tr className="bg-[#2b3a67] text-white font-black text-xs border-b-[2.5px] border-[#2b3a67]">
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 w-10 bg-[#2b3a67] text-white font-black">م</th>
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 w-48 bg-[#2b3a67] text-white font-black">الصنف</th>
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 bg-[#2b3a67] text-white font-black">البيان</th>
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 w-20 bg-[#2b3a67] text-white font-black">الكمية</th>
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 w-24 bg-[#2b3a67] text-white font-black">سعر الوحدة</th>
                            <th style={{ backgroundColor: '#2b3a67', color: '#ffffff' }} className="border-[2px] border-[#2b3a67] py-2 w-24 bg-[#2b3a67] text-white font-black">الإجمالي</th>
                          </tr>
                        </thead>
                        <tbody className="text-xs font-bold text-[#2b3a67]">
                          {chunk.map((item,rowIdx)=>(
                            <tr key={rowIdx} className="h-[1.65rem] bg-white">
                              <td className="border-[2px] border-[#2b3a67] font-mono font-extrabold text-center w-10 bg-white text-slate-900">{chunkIdx*ITEMS_PER_PAGE+rowIdx+1}</td>
                              <td className="border-[2px] border-[#2b3a67] px-2 text-right font-bold truncate bg-white">{item.itemName}</td>
                              <td className="border-[2px] border-[#2b3a67] px-2 text-right font-medium text-xs text-slate-800 bg-white">{item.notes||item.description||''}</td>
                              <td className="border-[2px] border-[#2b3a67] font-mono bg-white">{item.quantity}</td>
                              <td className="border-[2px] border-[#2b3a67] font-mono bg-white">{item.unitPrice.toFixed(2)}</td>
                              <td className="border-[2px] border-[#2b3a67] font-mono bg-white">{item.total.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                        {chunk.length<ITEMS_PER_PAGE&&(
                          <tbody className="invoice-unused-rows text-xs font-bold text-[#2b3a67]">
                            {Array.from({length:ITEMS_PER_PAGE-chunk.length},(_,index)=>(
                              <tr key={index} className="h-[1.65rem] bg-white">
                                <td className="border-[2px] border-[#2b3a67] font-mono font-extrabold text-center w-10">{chunkIdx*ITEMS_PER_PAGE+chunk.length+index+1}
                                  {index===0&&<EmptyInvoiceRowsMark seedText={inv.invoiceNumber+'|'+inv.date+'|'+chunkIdx}/>}
                                </td>
                                {Array.from({length:5},(_,cell)=><td key={cell} className="border-[2px] border-[#2b3a67] bg-white"/>)}
                              </tr>
                            ))}
                          </tbody>
                        )}
                      </table>
                    </div>

                    {/* Each printed part has its own totals, stamp and QR. */}
                    {(
                      <div className="invoice-a5-summary space-y-3 shrink-0 bg-white">
                        <div className="grid grid-cols-2 gap-4 items-start mt-1 bg-white">
                          {/* Totals Box with Complete Dark Blue Outer Border & Outline */}
                          <div
                            className="a4-totals-box border-[2.5px] border-[#2b3a67] rounded-lg flex flex-col text-xs bg-white"
                            style={{ border: '2.5px solid #2b3a67', outline: '2px solid #2b3a67' }}
                          >
                            <div className="flex border-b-[2px] border-[#2b3a67]">
                              <div className="w-1/2 p-1 font-bold text-center border-l-[2px] border-[#2b3a67] bg-white text-[#2b3a67]">إجمالي المبلغ</div>
                              <div className="w-1/2 p-1 font-mono text-center font-bold text-[#2b3a67] bg-white">{printPageAmounts[chunkIdx].subtotal.toFixed(2)}</div>
                            </div>
                            <div className="flex border-b-[2px] border-[#2b3a67]">
                              <div className="w-1/2 p-1 font-bold text-center border-l-[2px] border-[#2b3a67] bg-white text-[#2b3a67]">الخصم</div>
                              <div className="w-1/2 p-1 font-mono text-center font-bold text-[#2b3a67] bg-white">{printPageAmounts[chunkIdx].discount.toFixed(2)}</div>
                            </div>
                            <div className="flex border-b-[2px] border-[#2b3a67]">
                              <div className="w-1/2 p-1 font-bold text-center border-l-[2px] border-[#2b3a67] bg-white text-[#2b3a67]">قيمة الضريبة</div>
                              <div className="w-1/2 p-1 font-mono text-center font-bold text-[#2b3a67] bg-white">{printPageAmounts[chunkIdx].tax.toFixed(2)}</div>
                            </div>
                            <div className="flex bg-[#2b3a67] text-white font-black">
                              <div className="w-1/2 p-1 font-bold text-center border-l-[2px] border-[#2b3a67] bg-[#2b3a67] text-white">{isMultiPage?'إجمالي هذا الجزء':'المبلغ الإجمالي'}</div>
                              <div className="w-1/2 p-1 font-mono text-center bg-[#2b3a67] text-white font-black">{printPageAmounts[chunkIdx].total.toFixed(2)} {inv.currencySymbol || settings.currency}</div>
                            </div>
                          </div>

                          {/* Notes Box with Complete Dark Blue Outer Border & Outline */}
                          <div
                            className="a4-notes-box border-[2.5px] border-[#2b3a67] rounded-lg flex flex-col min-h-[90px] bg-white"
                            style={{ border: '2.5px solid #2b3a67', outline: '2px solid #2b3a67' }}
                          >
                            <div className="bg-white text-[#2b3a67] font-bold text-center py-1 border-b-[2px] border-[#2b3a67] text-xs">
                              ملاحظات
                            </div>
                            <div className="p-2 font-medium text-slate-800 text-xs whitespace-pre-wrap flex-1 bg-white">
                              {inv.notes || 'لا توجد ملاحظات إضافية'}
                            </div>
                          </div>
                        </div>

                        {isMultiPage && <div className="invoice-part-total-line" dir="rtl">
                          <strong>إجمالي فاتورة <bdi dir="ltr">{printInvoiceNumber}</bdi></strong>
                          <bdi dir="ltr">{printPageAmounts[chunkIdx].total.toFixed(2)} {inv.currencySymbol || settings.currency}</bdi>
                        </div>}
                        {isMultiPage && isLastPage && <div className="invoice-whole-total-line" dir="rtl">
                          <strong>إجمالي الفاتورة الكلي</strong>
                          <bdi dir="ltr">{inv.totalAmount.toFixed(2)} {inv.currencySymbol || settings.currency}</bdi>
                        </div>}
                        {/* The original unused-row Z and all original row markup above remain unchanged. */}
                        <div className="invoice-a5-signatures" data-invoice-footer><ReportSignatures centerContent={<InvoiceQrPaperCenter parts={qrParts} scale={.7}/>} columns={2} rightLabel="توقيع وختم المستلم" leftLabel="الختم" /></div>
                      </div>
                    )}

                    <div className="text-center font-bold text-[#2b3a67] pt-1 text-sm">
                      مع خالص الشكر والتقدير
                    </div>
                    {isMultiPage && <div className="invoice-print-page-sequence">{printedInvoicePageLabel(chunkIdx,totalPages)}</div>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Approved thermal receipt, using saved numbers only. */
          <div className="invoice-preview-fit-page invoice-preview-thermal receipt-approved" style={{zoom:fittedZoom/100}} dir="rtl">
            <ThermalReceiptHeader contactBeforeTitle className="receipt-approved-header" receiptTitle={hasWorkflowTitle ? documentTitle : isDraftPreview ? "مسودة معاينة الفاتورة" : "فاتورة مبسطة"} />
            {isDraftPreview&&<div className="receipt-draft">مسودة غير معتمدة</div>}
            <section className="receipt-meta">
              <div className="receipt-row"><span>رقم الفاتورة:</span><bdi dir="ltr">{visibleInvoiceNumber}</bdi></div>
              {originalNumberNote&&<div className="receipt-row"><span>الرقم الأصلي:</span><bdi dir="ltr">{originalNumberNote}</bdi></div>}
              <div className="receipt-row"><span>التاريخ:</span><bdi dir="ltr">{formatDateDisplay(inv.date)}</bdi></div>
              <div className="receipt-row"><span>العميل:</span><strong><bdi dir="auto">{formattedCustomerDisplayName}</bdi></strong></div>
              {(inv.customerPhone||inv.subCustomerPhone)&&<div className="receipt-row"><span>هاتف العميل:</span><bdi dir="ltr">{inv.customerPhone||inv.subCustomerPhone}</bdi></div>}
            </section>
            {inv.notes?.trim()&&<div className="receipt-notes">ملاحظة الفاتورة: <bdi dir="auto">{inv.notes}</bdi></div>}
            <section className="receipt-items">
              {inv.items.map((it,idx)=><div key={idx} className="receipt-item">
                <div className="receipt-item-name"><bdi dir="ltr">{idx+1}-</bdi>{' '}<ItemNameWithNote name={it.itemName} notes={it.notes} description={it.description} boldName noteClassName="receipt-item-note"/></div>
                <div className="receipt-calculation" dir="rtl">
                  <div className="receipt-factors" dir="rtl">{receiptCalculation(it).map((v,i)=><bdi key={i} dir="ltr">{v}</bdi>)}</div>
                  <strong className="receipt-line-total" dir="ltr">{receiptMoney(it.total)}</strong>
                </div>
                {Number(it.discount)>0&&<div className="receipt-adjustment">خصم البند: <bdi dir="ltr">{receiptMoney(it.discount)}</bdi></div>}
              </div>)}
            </section>
            <section className="receipt-summary">
              <div className="receipt-row"><span>عدد البنود:</span><bdi dir="ltr">{inv.items.length}</bdi></div>
              <div className="receipt-row"><span>الإجمالي:</span><bdi dir="ltr">{receiptMoney(inv.subtotal)}</bdi></div>
              <div className="receipt-row"><span>الخصم:</span><bdi dir="ltr">{receiptMoney(inv.discountTotal)}</bdi></div>
              {Number(inv.taxAmount)!==0&&Number.isFinite(Number(inv.taxAmount))&&<div className="receipt-row"><span>الصافي:</span><bdi dir="ltr">{receiptMoney(inv.totalAmount)}</bdi></div>}
              <div className="receipt-row"><span>المدفوع:</span><bdi dir="ltr">{receiptMoney(inv.paidAmount)}</bdi></div>
              <div className="receipt-row receipt-balance"><strong>الباقي:</strong><bdi dir="ltr">{inv.currencySymbol||settings.currency} {receiptMoney(inv.remainingAmount)}</bdi></div>
              {inv.currency&&inv.currency!=='ILS'&&inv.baseTotalAmount!=null&&<div className="receipt-row"><span>المقابل بالشيكل:</span><bdi dir="ltr">₪ {receiptMoney(inv.baseTotalAmount)}</bdi></div>}
            </section>
            {(()=>{const payment=receiptPayment(inv,treasuries);return payment&&<section className="receipt-payment">
              {payment.method&&<div>الدفع: {payment.method}</div>}
              {payment.bankOnly&&payment.note&&<div>ملاحظة الإيصال: <bdi dir="auto">{payment.note}</bdi></div>}
              {payment.bankOnly&&payment.treasury&&<div>الصندوق: <bdi dir="auto">{payment.treasury}</bdi></div>}
            </section>;})()}
            <div className="receipt-qr-footer">
              <div className="receipt-qr-list">{qrParts.map(part=><InvoiceQrCode key={part.index} part={part} size={Math.max(26,(part.modules+8)*.36)+'mm'}/>)}</div>
              {settings.invoiceFooter&&<p>{settings.invoiceFooter}</p>}
            </div>
          </div>
        )}
        {printFormat!=='thermal'&&showQrAppendix&&qrParts.length>1&&<div className="invoice-qr-preview-overlay print:hidden" data-no-print="true"><InvoiceQrAppendix parts={qrParts} number={visibleInvoiceNumber}/></div>}
        {printFormat!=='thermal'&&<InvoiceQrAppendix parts={qrParts} number={visibleInvoiceNumber} paper={printFormat==='a4-custom'?'a5':'a4'}/>}
        </div>
      </div>
    </div>
  );
};
