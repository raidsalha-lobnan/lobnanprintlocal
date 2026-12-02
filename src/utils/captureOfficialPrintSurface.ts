import {renderReportSurfacePdf} from './reportPdfEngine';
/** Compatibility entrypoint. Never rasterize a financial report. */
export async function captureOfficialPrintSurface(root:HTMLElement,signal?:AbortSignal):Promise<Blob>{
 const check=()=>{if(signal?.aborted)throw Error('OFFICIAL_REPORT_RENDER_ABORTED');};
 check();
 const pdf=await renderReportSurfacePdf(root);
 check();
 return pdf;
}
