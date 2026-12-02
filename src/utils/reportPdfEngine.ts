import {preparePdfGallery} from '../../local-server/pdf-gallery-optimization.mjs';
/** Save the original print document; HTML/CSS are the source of truth.
 * This module never recalculates totals, retypesets or rasterizes pages. */
export type PdfPaper='a4'|'a4-landscape'|'a5'|'a5-landscape'|'thermal';
export type ReportPdfOptions={filename:string;paper?:PdfPaper;compact?:boolean;numberPages?:boolean;includeFormValues?:boolean};
/** Filename only: do not modify invoice numbering or financial data.
 * A main / sub customer separator is not a valid Windows filename character. */
export function invoicePdfFilename(number:unknown,partyName:unknown,fallbackParty='زبون نقدي'):string{
 const clean=(value:unknown)=>String(value??'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,' - ').replace(/\s+/g,' ').replace(/[ .]+$/g,'').trim();
 const id=clean(number)||'مسودة';
 const party=clean(partyName)||fallbackParty;
 return (id+' - '+party).slice(0,180).replace(/[ .]+$/g,'')+'.pdf';
}
type NativePrintApi={renderPrintPdf?:(request:{windowName?:string})=>Promise<Uint8Array>;isElectron?:boolean};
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
function downloadOriginalPdf(bytes:Uint8Array,filename:string){
 if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}));
 const a=document.createElement('a');a.href=url;a.download=filename;
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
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
/** Local rollback applies without a new installer; physical printing stays untouched. */
function compactPdfEnabled(){
 if(import.meta.env.VITE_PDF_GALLERY_OPTIMIZE==='0')return false;
 try{return localStorage.getItem('lobnan.pdf.gallery.original')!=='1';}catch{return true;}
}
async function renderCompactScopedPdf(scoped:ReturnType<typeof scopeOriginalPrint>){
 if(!compactPdfEnabled())return renderScopedPdf(scoped.doc);
 let prepared:Awaited<ReturnType<typeof preparePdfGallery>>;
 try{prepared=await preparePdfGallery(scoped.surface);}
 catch{return renderScopedPdf(scoped.doc);} // Original images have been restored.
 try{return await renderScopedPdf(scoped.doc);}
 finally{await prepared.restore();}
}
/** Same original-print PDF bytes for non-download consumers such as Telegram. */
export async function renderReportSurfacePdf(root:HTMLElement):Promise<Blob>{
 if(savingPrintDocument)throw Error('هناك مستند قيد الحفظ حاليًا.');
 if(!root.isConnected)throw Error('لا يوجد مستند مفتوح للحفظ.');
 savingPrintDocument=true;
 let scoped:ReturnType<typeof scopeOriginalPrint>|undefined;
 try{
  scoped=scopeOriginalPrint(root);
  await waitOriginalPrintResources(scoped.surface);
  const bytes=await renderCompactScopedPdf(scoped);
  if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
  return new Blob([new Uint8Array(bytes)],{type:'application/pdf'});
 }finally{scoped?.restore();savingPrintDocument=false;}
}
export async function saveReportPdf(root:HTMLElement,options:ReportPdfOptions):Promise<void>{
 if(savingPrintDocument)throw Error('هناك مستند قيد الحفظ حاليًا.');
 if(!root.isConnected)throw Error('لا يوجد مستند مفتوح للحفظ.');
 savingPrintDocument=true;
 const name=(options.filename||'مستند').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').replace(/\.pdf$/i,'')+'.pdf';
 let scoped:ReturnType<typeof scopeOriginalPrint>|undefined;
 try{
  scoped=scopeOriginalPrint(root);
  await waitOriginalPrintResources(scoped.surface);
  scoped.doc.title=name.replace(/\.pdf$/i,'');
  const bytes=await renderCompactScopedPdf(scoped);
  downloadOriginalPdf(bytes,name);
 }finally{scoped?.restore();savingPrintDocument=false;}
}
export function requirePdfRoot(selector:string,scope:ParentNode=document):HTMLElement{
 const roots=Array.from(scope.querySelectorAll<HTMLElement>(selector));
 const root=roots.at(-1);
 if(!root)throw Error('لا يوجد تقرير أو مستند مفتوح للحفظ.');
 return root;
}
