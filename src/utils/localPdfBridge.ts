const LOCAL_PDF='http://127.0.0.1:4578';
const KEY='lobnan.localPdf.pairing.v1';
export function localPdfKey():string{
 try{return localStorage.getItem(KEY)||'';}catch{return '';}
}
export async function pairLocalPdf(key:string){
 key=key.trim();
 if(!/^[a-f0-9]{64}$/.test(key))throw Error('LOCAL_PDF_PAIRING_KEY_INVALID');
 const response=await fetch(LOCAL_PDF+'/v1/check',{method:'POST',headers:{'X-Lobnan-Pdf-Key':key},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(6000)});
 if(!response.ok||(await response.json())?.protocol!=='lobnan-local-pdf-v1')throw Error('LOCAL_PDF_PAIRING_FAILED');
 localStorage.setItem(KEY,key);
}
export function unpairLocalPdf(){localStorage.removeItem(KEY);}
export async function renderPairedLocalPdf(body:string,key:string):Promise<Uint8Array>{
 const started=performance.now();
 let response;
 try{response=await fetch(LOCAL_PDF+'/v1/render',{method:'POST',headers:{'X-Lobnan-Pdf-Key':key,'Content-Type':'application/json','Accept':'application/pdf'},body,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(100000)});}
 catch{throw Error('تعذر الاتصال بمحرك PDF المحلي. تأكد من تشغيل الخدمة وسماح المتصفح بالاتصال المحلي.');}
 if(!response.ok)throw Error('LOCAL_PDF_HTTP_'+response.status);
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length<100||bytes.length>150_000_000||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 console.info('LOCAL_PDF_CLIENT_TIMING',{ms:Math.round(performance.now()-started),pdfBytes:bytes.length});
 return bytes;
}
