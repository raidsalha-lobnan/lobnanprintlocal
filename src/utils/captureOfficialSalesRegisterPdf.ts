import {renderReportSurfacePdf} from './reportPdfEngine';
import {openReportPrintWindow} from './openReportPrintWindow';
/** Render the original paginated sales register using the shared print engine.
 * Native export uses an approved local print window; web uses a temporary frame.
 * No print dialog, page screenshots or independent accounting template.
 */
export async function captureOfficialSalesRegisterPdf(html:string):Promise<Blob>{
 const native=(globalThis as unknown as {electronAPI?:{isElectron?:boolean;renderPrintPdf?:unknown}}).electronAPI;
 const popup=native?.isElectron||native?.renderPrintPdf?openReportPrintWindow():null;
 if((native?.isElectron||native?.renderPrintPdf)&&!popup)throw Error('OFFICIAL_SALES_WINDOW_UNAVAILABLE');
 const frame=popup?null:document.createElement('iframe');
 if(frame){
  frame.style.cssText='position:fixed;left:-15000px;top:0;width:850px;height:1200px;border:0;pointer-events:none;';
  frame.setAttribute('aria-hidden','true');document.body.appendChild(frame);
 }
 try{
  const doc=popup?.document||frame?.contentDocument;
  if(!doc)throw Error('OFFICIAL_SALES_FRAME_UNAVAILABLE');
  doc.open();doc.write(html);doc.close();
  const started=Date.now();
  while(doc.documentElement?.dataset.printReady!=='true'){
   if(Date.now()-started>16000)throw Error('OFFICIAL_SALES_PAGES_NOT_READY');
   await new Promise(r=>setTimeout(r,100));
  }
  const sheets=doc.querySelectorAll('#pages .sheet');
  if(!sheets.length||sheets.length>250)throw Error('OFFICIAL_SALES_INVALID_PAGE_COUNT');
  return await renderReportSurfacePdf(doc.body);
 }finally{frame?.remove();popup?.close();}
}
