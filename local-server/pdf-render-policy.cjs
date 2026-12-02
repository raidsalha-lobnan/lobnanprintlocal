'use strict';
// One print policy for native Chromium (offline) and server Chrome (web/Telegram).
// Preserve the document's named @page rules and disable optional PDF tagging.
const common=Object.freeze({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false,generateTaggedPDF:false,generateDocumentOutline:false,scale:1});
function nativePdfOptions(){return {...common,pageSize:'A4'};}
function serverPdfOptions(){return {...common,paperWidth:210/25.4,paperHeight:297/25.4,marginTop:0,marginBottom:0,marginLeft:0,marginRight:0};}
function assertPdf(bytes,max=150_000_000){
 if(!bytes||bytes.length<100||bytes.length>max||Buffer.from(bytes.subarray(0,5)).toString()!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 return bytes;
}
module.exports={nativePdfOptions,serverPdfOptions,assertPdf};
