import {authHeaders,getCurrentSessionToken,publicSyncApiUrl,secureLoginEnabled} from './secureAuth';

export type InvoiceQrTemplate='sales'|'a4'|'a4-custom'|'thermal';
export type InvoiceQrPageSettings={
 invoiceId:string;printFormat:InvoiceQrTemplate;
 orientation:'portrait'|'landscape';margins:'normal'|'compact';
};
export type InvoiceQrReservation={
 publicationId:string;url:string;ready:boolean;
};
function connection(){
 if(!secureLoginEnabled())throw Error('INVOICE_QR_REQUIRES_SECURE_LOGIN');
 const token=getCurrentSessionToken();
 if(!token)throw Error('INVOICE_QR_SESSION_REQUIRED');
 const base=publicSyncApiUrl();
 return {base,headers:authHeaders(base,token)};
}
function validDriveUrl(value:unknown):value is string{
 if(typeof value!=='string')return false;
 try{
  const url=new URL(value);
  return url.protocol==='https:' && url.hostname==='drive.google.com' &&
   url.pathname==='/uc' && url.searchParams.get('export')==='download' &&
   /^[A-Za-z0-9_-]{12,180}$/.test(url.searchParams.get('id')||'') &&
   !url.username&&!url.password&&!url.hash;
 }catch{return false;}
}
async function checkedReply(response:Response){
 const body=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(typeof body?.code==='string'?body.code:'INVOICE_QR_HTTP_'+response.status);
 return body;
}
export async function reserveInvoiceQrPdf(settings:InvoiceQrPageSettings,signal?:AbortSignal):Promise<InvoiceQrReservation>{
 const {base,headers}=connection();
 const response=await fetch(base+'/api/v1/invoices/qr-reserve',{
  method:'POST',headers:{...headers,'Content-Type':'application/json'},
  body:JSON.stringify(settings),signal,cache:'no-store'
 });
 const body=await checkedReply(response);
 if(!/^[0-9a-f-]{36}$/.test(body?.publicationId||'')||
   !validDriveUrl(body?.url)||typeof body?.ready!=='boolean')
  throw Error('INVOICE_QR_INVALID_RESERVATION');
 return body;
}
export async function publishInvoiceQrPdf(publicationId:string,pdf:Blob,signal?:AbortSignal):Promise<void>{
 if(!/^[0-9a-f-]{36}$/.test(publicationId))throw Error('INVOICE_QR_INVALID_PUBLICATION_ID');
 if(!(pdf instanceof Blob)||pdf.size<100||pdf.size>49*1024*1024)
  throw Error('INVOICE_QR_PDF_INVALID_SIZE');
 const {base,headers}=connection();
 const response=await fetch(base+'/api/v1/invoices/qr-publish?id='+encodeURIComponent(publicationId),{
  method:'POST',headers:{...headers,'Content-Type':'application/pdf'},
  body:pdf,signal,cache:'no-store'
 });
 const body=await checkedReply(response);
 if(body?.ready!==true||!validDriveUrl(body?.url))throw Error('INVOICE_QR_INVALID_PUBLICATION_RECEIPT');
}
