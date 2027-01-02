import {paginatePartyStatementPrint} from './paginatePartyStatementPrint';
import {paginateEmployeeStatementPrint} from './paginateEmployeeStatementPrint';
import {paginateGenericA4Report} from './paginateGenericA4Report';

/** Save the original print document; HTML/CSS are the source of truth.
 * This module never recalculates totals, retypesets or rasterizes pages. */
export type PdfPaper='a4'|'a4-landscape'|'a5'|'a5-landscape'|'thermal';
export type ReportPdfOptions={filename:string;paper?:PdfPaper;compact?:boolean;numberPages?:boolean;includeFormValues?:boolean;voucherCopies?:1|2};
/** Filename only: do not modify invoice numbering or financial data.
 * A main / sub customer separator is not a valid Windows filename character. */
export function invoicePdfFilename(number:unknown,partyName:unknown,fallbackParty='زبون نقدي'):string{
 const clean=(value:unknown)=>String(value??'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,' - ').replace(/\s+/g,' ').replace(/[ .]+$/g,'').trim();
 const id=clean(number)||'مسودة';
 const party=clean(partyName)||fallbackParty;
 return (id+' - '+party).slice(0,180).replace(/[ .]+$/g,'')+'.pdf';
}
type NativePrintApi={savePdfDownload?:(request:{filename:string;bytes:Uint8Array})=>Promise<string>;openPdfForPrint?:(request:{bytes:Uint8Array})=>Promise<boolean>;renderPrintPdf?:(request:{windowName?:string})=>Promise<Uint8Array>;isElectron?:boolean};
const nativePrintApi=()=> (globalThis as unknown as {electronAPI?:NativePrintApi}).electronAPI;
let savingPrintDocument=false;

/** Keep the actual mounted print DOM and stylesheet cascade. Only unrelated
 * siblings are removed from print flow. Never flatten or recreate the document. */
export function scopeOriginalPrint(root:HTMLElement){
 const doc=root.ownerDocument;
 const surface=root.closest<HTMLElement>('.reports-dashboard,.print-area,.print-modal-container')||root;
 const changes:Array<{el:Element;name:string;old:string|null}>=[];
 const mark=(el:Element,name:string)=>{
  changes.push({el,name,old:el.getAttribute(name)});el.setAttribute(name,'true');
 };
 mark(surface,'data-lobnan-pdf-surface');
 for(let el:Element|null=surface;el&&el!==doc.body;el=el.parentElement){
  const parent:Element|null=el.parentElement;
  if(!parent)break;
  if(parent!==doc.body)mark(parent,'data-lobnan-pdf-ancestor');
  for(const sibling of Array.from(parent.children)){
   if(sibling!==el&&!sibling.matches('style,link,script'))mark(sibling,'data-lobnan-pdf-exclude');
  }
 }
 mark(doc.body,'data-lobnan-pdf-active');
 const style=doc.createElement('style');
 style.textContent='@media print {'+
  'body[data-lobnan-pdf-active] [data-lobnan-pdf-exclude]{display:none!important;}'+
  'body[data-lobnan-pdf-active] [data-lobnan-pdf-ancestor]{display:block!important;visibility:visible!important;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;transform:none!important;}'+
  'body[data-lobnan-pdf-active] [data-lobnan-pdf-surface]{visibility:visible!important;}'+
  'body[data-lobnan-pdf-active] [data-pdf-action]{display:none!important;}'+
  '}';
 doc.head.appendChild(style);
 const previousTitle=doc.title;
 return {surface,doc,restore:()=>{
  style.remove();doc.title=previousTitle;
  for(const {el,name,old} of changes.reverse())old===null?el.removeAttribute(name):el.setAttribute(name,old);
 }};
}
async function waitOriginalPrintResources(surface:HTMLElement){
 const doc=surface.ownerDocument;
 const timeout=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
 await Promise.race([doc.fonts?.ready||Promise.resolve(),timeout(10000)]);
 const images=Array.from(surface.querySelectorAll<HTMLImageElement>('img')).filter(img=>!img.closest('.print\\:hidden,.no-print,[data-no-print="true"]'));
 // Include images from hidden invoice pages and the second receipt copy.
 await Promise.all(images.map(async img=>{
  if(!img.complete||!img.naturalWidth)await Promise.race([img.decode().catch(()=>{}),timeout(15000)]);
 }));
 if(images.some(img=>!img.complete||!img.naturalWidth))throw Error('لم تكتمل إحدى صور المستند. أعد المحاولة بعد تحميلها.');
}
export function pdfDownloadName(filename:string){
 const stem=(filename||'مستند').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').trim().replace(/(?:\.pdf)+$/i,'').slice(0,180).trim();
 return (stem||'مستند')+'.pdf';
}
export async function downloadOriginalPdf(bytes:Uint8Array,filename:string){
 filename=pdfDownloadName(filename);
 if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 const api=nativePrintApi();
 if(api?.savePdfDownload){await api.savePdfDownload({filename,bytes});return;}
 const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}));
 const a=document.createElement('a');a.href=url;a.download=filename;
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
/** Print from the exact previewed PDF bytes, never reflow the report HTML. */
export async function openReportPdfForPrint(bytes:Uint8Array):Promise<void>{
 if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 const native=nativePrintApi();
 if(native?.openPdfForPrint){await native.openPdfForPrint({bytes:bytes.slice()});return;}
 if(native?.isElectron)throw Error('PDF_PRINT_VIEWER_UNAVAILABLE');
 const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}));
 const viewer=window.open(url,'_blank');
 if(!viewer){URL.revokeObjectURL(url);throw Error('PDF_PRINT_POPUP_BLOCKED');}
 // The system PDF viewer prints the original vector document, not a reflow.
 setTimeout(()=>URL.revokeObjectURL(url),15*60*1000);
}

/** Physical printing only. PDF saving never opens this dialog. */
function openOriginalBrowserPrint(doc:Document):Promise<void>{
 const view=doc.defaultView;
 if(!view)throw Error('PRINT_WINDOW_UNAVAILABLE');
 return new Promise((resolve,reject)=>{
  let done=false;
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);view.removeEventListener('afterprint',finish);resolve();};
  const timer=setTimeout(finish,120000);
  view.addEventListener('afterprint',finish,{once:true});
  try{view.focus();view.print();}
  catch(error){clearTimeout(timer);view.removeEventListener('afterprint',finish);reject(error);}
 });
}
/** Physical printing uses the same scoped DOM and original print stylesheet. */
export async function printReportSurface(root:HTMLElement):Promise<void>{
 if(savingPrintDocument)throw Error('هناك مستند قيد الحفظ أو الطباعة حاليًا.');
 if(!root.isConnected)throw Error('لا يوجد مستند مفتوح للطباعة.');
 savingPrintDocument=true;
 let scoped:ReturnType<typeof scopeOriginalPrint>|undefined;
 try{
  scoped=scopeOriginalPrint(root);
  await waitOriginalPrintResources(scoped.surface);
  await openOriginalBrowserPrint(scoped.doc);
 }finally{scoped?.restore();savingPrintDocument=false;}
}
async function renderScopedPdf(doc:Document):Promise<Uint8Array>{
 const api=nativePrintApi();
 if(api?.renderPrintPdf){
  const other=doc!==document;
  const windowName=other?doc.defaultView?.name:undefined;
  if(other&&!windowName)throw Error('PRINT_WINDOW_UNAVAILABLE');
  return api.renderPrintPdf({windowName});
 }
 if(api?.isElectron)throw Error('يرجى تحديث نسخة Windows لتفعيل الحفظ المطابق للطباعة.');
 const {renderBrowserPrintPdf}=await import('./browserPrintSurfacePdf');
 return renderBrowserPrintPdf(doc);
}
// Single PDF export lifecycle for download, preview consumers and Telegram relay.
async function renderOriginalReportBytes(root:HTMLElement,title?:string,voucherCopies?:1|2):Promise<Uint8Array>{
 if(savingPrintDocument)throw Error('PRINT_DOCUMENT_BUSY');
 if(!root.isConnected)throw Error('PRINT_DOCUMENT_NOT_MOUNTED');
 savingPrintDocument=true;
 let scoped:ReturnType<typeof scopeOriginalPrint>|undefined;
 let statementShell:HTMLElement|undefined;
 let restoreVoucherCopies:(()=>void)|undefined;
 try{
  // Select the copy count only while the renderer holds its global print lock.
  // The original DOM and default physical two-up printing remain unchanged.
  if(voucherCopies!==undefined){
   if(!root.matches('.voucher-print-sheets.receipt-a5-sheet'))throw Error('VOUCHER_PDF_SURFACE_INVALID');
   const previous=root.getAttribute('data-voucher-pdf-copies');
   restoreVoucherCopies=()=>previous===null?root.removeAttribute('data-voucher-pdf-copies'):root.setAttribute('data-voucher-pdf-copies',previous);
   root.setAttribute('data-voucher-pdf-copies',String(voucherCopies));
  }
  let printable=root;
  const party=!!root.querySelector('table.report-table[data-statement-opening-balance]');
  const employee=!!root.querySelector('table.report-table[data-employee-statement]');
  if(party||employee||(root.matches('.report-a4-container')&&!root.dataset.statementPaginated&&!root.dataset.employeeStatementPaginated&&!root.dataset.genericPaginated)){
   const doc=root.ownerDocument;
   statementShell=doc.createElement('div');
   statementShell.className='reports-dashboard statement-clone-shell';
   statementShell.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;width:'+(root.dataset.reportOrientation==='landscape'?'297':'210')+'mm;pointer-events:none';
   printable=root.cloneNode(true) as HTMLElement;
   statementShell.appendChild(printable);
   doc.body.appendChild(statementShell);
   try {
     if(party)await paginatePartyStatementPrint(printable);
     else if(employee)await paginateEmployeeStatementPrint(printable);
     else await paginateGenericA4Report(printable);
   } catch (cause) {
     const message=cause instanceof Error?cause.message:String(cause);
     if (!party||!/^STATEMENT_PRINT_(?:FIRST_TRANSACTION_TOO_TALL|TRANSACTION_TOO_TALL|FINAL_BLOCK_TOO_TALL)$/.test(message))throw cause;
     // An exceptional transaction taller than A4 must never be clipped or
     // make PDF saving fail. Preserve the established continuous print flow.
     console.warn('STATEMENT_PAGINATION_FALLBACK',message);
     printable=root.cloneNode(true) as HTMLElement;
     statementShell.replaceChildren(printable);
   }
  }
  scoped=scopeOriginalPrint(printable);
  await waitOriginalPrintResources(scoped.surface);
  if(title)scoped.doc.title=title;
  const bytes=await renderScopedPdf(scoped.doc);
  if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
  return bytes;
 }finally{scoped?.restore();statementShell?.remove();restoreVoucherCopies?.();savingPrintDocument=false;}
}
/** Same original-print PDF bytes for non-download consumers such as Telegram. */
export async function renderReportSurfacePdf(root:HTMLElement):Promise<Blob>{
 const bytes=await renderOriginalReportBytes(root);
 return new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
}
export async function saveReportPdf(root:HTMLElement,options:ReportPdfOptions):Promise<void>{
 const name=pdfDownloadName(options.filename);
 const bytes=await renderOriginalReportBytes(root,name.replace(/\.pdf$/i,''),options.voucherCopies);
 await downloadOriginalPdf(bytes,name);
}
export function requirePdfRoot(selector:string,scope:ParentNode=document):HTMLElement{
 const roots=Array.from(scope.querySelectorAll<HTMLElement>(selector));
 const root=roots.at(-1);
 if(!root)throw Error('لا يوجد تقرير أو مستند مفتوح للحفظ.');
 return root;
}

