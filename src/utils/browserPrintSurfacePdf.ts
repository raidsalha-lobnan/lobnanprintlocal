import {localPdfKey,renderPairedLocalPdf} from './localPdfBridge';
import {authHeaders,getCurrentSessionToken,publicSyncApiUrl} from '../services/secureAuth';

type PrintNode=string|{tag:string;attrs:Record<string,string>;children:PrintNode[]};
const omit='[data-lobnan-pdf-exclude],script,style,link,iframe,object,embed,meta,base,template,noscript,.print\\:hidden,.no-print,[data-no-print="true"],[data-pdf-action]';
const safeTags=new Set('body main section article header footer aside div span p h1 h2 h3 h4 h5 h6 table thead tbody tfoot tr th td colgroup col br hr b bdi strong i em small label ul ol li dl dt dd figure figcaption address pre code sup sub input textarea select option img svg g path rect circle ellipse line polyline polygon text tspan defs clippath lineargradient radialgradient stop use symbol title desc a form button'.split(' '));
const imgData=/^data:image\/(?:png|jpeg|gif|webp);base64,/i;
function asData(blob:Blob):Promise<string>{
 return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(Error('PRINT_IMAGE_READ_FAILED'));r.readAsDataURL(blob);});
}
async function inlineImage(img:HTMLImageElement):Promise<string>{
 const url=img.currentSrc||img.src;
 if(imgData.test(url))return url;
 if(!img.naturalWidth||!img.naturalHeight)throw Error('لم تكتمل إحدى صور المستند.');
 try{
  const res=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if(res.ok){
   const blob=await res.blob();
   if(/^image\/(png|jpeg|gif|webp)$/i.test(blob.type)&&blob.size<=24_000_000)return await asData(blob);
  }
 }catch{}
 // Normalize only the individual image, never the page.
 if(img.naturalWidth*img.naturalHeight>40_000_000)throw Error('PRINT_IMAGE_TOO_LARGE');
 const canvas=img.ownerDocument.createElement('canvas');
 canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
 try{const ctx=canvas.getContext('2d');if(!ctx)throw Error('PRINT_IMAGE_CONTEXT');ctx.drawImage(img,0,0);return canvas.toDataURL('image/png');}
 finally{canvas.width=0;canvas.height=0;}
}
export async function buildBrowserPrintSnapshot(doc:Document){
 const css:string[]=[];
 for(const sheet of Array.from(doc.styleSheets)){
  if(sheet.disabled)continue;
  try{
   const rules=Array.from(sheet.cssRules).map(rule=>rule.cssText).join('\n');
   const media=sheet.media.mediaText;
   css.push(media&&media!=='all'?'@media '+media+' {\n'+rules+'\n}':rules);
  }catch{
   // Browser extensions sometimes insert inaccessible stylesheets. They are
   // not part of the application print template and must not block export.
   if(sheet.href && /^(chrome-extension|moz-extension|safari-web-extension):/i.test(sheet.href))continue;
   throw Error('تعذّر قراءة تنسيق الطباعة الأصلي. حدّث الصفحة ثم أعد المحاولة، أو استخدم طباعة التقرير.');
  }
 }
 for(const sheet of doc.adoptedStyleSheets||[])css.push(Array.from(sheet.cssRules).map(rule=>rule.cssText).join('\n'));
 const imageCache=new Map<string,Promise<string>>();
 let nodes=0;
 const visit=async(node:Node):Promise<PrintNode|null>=>{
  if(++nodes>150000)throw Error('PRINT_TREE_LIMIT');
  if(node.nodeType===3)return node.nodeValue||'';
  if(node.nodeType!==1)return null;
  const el=node as Element;
  if(el.matches(omit))return null;
  const raw=el.localName.toLowerCase();
  if(raw==='input'&&['password','file','hidden'].includes((el as HTMLInputElement).type))return null;
  const tag=raw==='canvas'?'img':safeTags.has(raw)?raw:'span';
  const attrs:Record<string,string>={};
  for(const attr of Array.from(el.attributes)){
   if(/^on/i.test(attr.name)||/^(src|srcset|action|formaction|target|ping|integrity|nonce)$/i.test(attr.name))continue;
   if(/^(href|xlink:href)$/i.test(attr.name)&&!(raw==='use'&&attr.value.startsWith('#')))continue;
   attrs[attr.name]=attr.value;
  }
  if(raw==='img'){
   const img=el as HTMLImageElement,key=img.currentSrc||img.src;
   if(!imageCache.has(key))imageCache.set(key,inlineImage(img));
   attrs.src=await imageCache.get(key)!;
  }else if(raw==='canvas'){
   const canvas=el as HTMLCanvasElement;
   attrs.src=canvas.toDataURL('image/png');attrs.width=String(canvas.width);attrs.height=String(canvas.height);
  }else if(raw==='input'){
   const input=el as HTMLInputElement;attrs.value=input.value;
   if(input.checked)attrs.checked='';else delete attrs.checked;
  }else if(raw==='option'){
   if((el as HTMLOptionElement).selected)attrs.selected='';else delete attrs.selected;
  }
  const children:PrintNode[]=[];
  if(raw==='textarea')children.push((el as HTMLTextAreaElement).value);
  else for(const child of Array.from(el.childNodes)){
   const result=await visit(child);if(result!==null)children.push(result);
  }
  return {tag,attrs,children};
 };
 const tree=await visit(doc.body);
 if(!tree||typeof tree==='string')throw Error('PRINT_SURFACE_MISSING');
 // Retain html class and inline style for inherited theme/custom properties.
 const htmlAttrs={class:doc.documentElement.className,style:doc.documentElement.getAttribute('style')||'',dir:doc.documentElement.dir||'rtl',lang:doc.documentElement.lang||'ar'};
 return {tree,css:css.join('\n'),htmlAttrs};
}
// Compress the request, never the PDF or the embedded image quality.
export async function encodePdfSnapshotTransport(body:string):Promise<string>{
 if(typeof CompressionStream==='undefined')return body;
 try{
  const zipped=await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  if(zipped.size*1.34+100>=new Blob([body]).size*.95)return body;
  const dataUrl=await asData(zipped);
  return JSON.stringify({encoding:'gzip-base64-v1',data:dataUrl.slice(dataUrl.indexOf(',')+1)});
 }catch{return body;}
}
export async function renderBrowserPrintPdf(doc:Document):Promise<Uint8Array>{
 const pairedKey=localPdfKey();
 if(pairedKey){
  // Local mode is intentional. No central login refresh, internet check,
  // remote health probe, or silent upload if the local helper fails.
  const start=performance.now();
  const body=JSON.stringify(await buildBrowserPrintSnapshot(doc));
  if(new Blob([body]).size>64_000_000)throw Error('LOCAL_PDF_TOO_LARGE');
  console.info('LOCAL_PDF_PREPARE_MS',Math.round(performance.now()-start));
  return renderPairedLocalPdf(body,pairedKey);
 }
 const token=getCurrentSessionToken();
 if(!token)throw Error('يرجى تسجيل الدخول قبل حفظ PDF من المتصفح.');
 if(!navigator.onLine)throw Error('الحفظ المباشر من المتصفح يحتاج اتصالًا بخادم البرنامج.');
 const api=publicSyncApiUrl();
 const start=performance.now();
 const snapshot=await buildBrowserPrintSnapshot(doc);
 const body=JSON.stringify(snapshot);
 if(new Blob([body]).size>64_000_000)throw Error('حجم المستند يتجاوز الحد المسموح للحفظ.');
 const originalBytes=new Blob([body]).size;
 const preparedAt=performance.now();
 // Ask the server for its protocol capability so an older server still works.
 let compressed=false;
 try{
  const health=await fetch(api+'/api/v1/health',{cache:'no-store',signal:AbortSignal.timeout(4000),headers:authHeaders(api,'')});
  compressed=health.ok&&(await health.json())?.features?.pdfSnapshotGzipV1===true;
 }catch{}
 const wire=compressed?await encodePdfSnapshotTransport(body):body;
 const sentAt=performance.now();
 let response:Response;
 try{response=await fetch(api+'/api/v1/reports/print-surface-pdf',{
  method:'POST',cache:'no-store',signal:AbortSignal.timeout(120000),
  headers:{...authHeaders(api,token),'Content-Type':'application/json','Accept':'application/pdf'},
  body:wire
 });}catch(error){
  console.warn('PDF_EXPORT_NETWORK_FAILURE',{prepareMs:Math.round(preparedAt-start),wireBytes:new Blob([wire]).size,requestMs:Math.round(performance.now()-sentAt)});
  if(error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError'))throw Error('\u0627\u0646\u062a\u0647\u062a \u0645\u0647\u0644\u0629 \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0628\u062e\u0627\u062f\u0645 PDF. \u064a\u0631\u062c\u0649 \u0627\u0644\u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u0627\u062a\u0635\u0627\u0644 \u0623\u0648 \u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u0646\u0633\u062e\u0629 Windows \u0644\u0644\u062d\u0641\u0638 \u0627\u0644\u0645\u062d\u0644\u064a.');
  throw error;
 }
 if(!response.ok){
  if(response.status===404)throw Error('خدمة الحفظ المباشر تحتاج تحديث الخادم المحلي.');
  if(response.status===401||response.status===403)throw Error('جلسة الدخول أو صلاحية الحفظ غير متاحة.');
  if(response.status===429)throw Error('الخادم منشغل بإنشاء PDF آخر. أعد المحاولة.');
  throw Error('تعذّر إنشاء PDF من قالب الطباعة ('+response.status+').');
 }
 let bytes:Uint8Array;
 try{bytes=new Uint8Array(await response.arrayBuffer());}
 catch(error){
  console.warn('PDF_EXPORT_DOWNLOAD_FAILURE',{requestMs:Math.round(performance.now()-sentAt)});
  if(error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError'))throw Error('انتهت مهلة تنزيل ملف PDF من الخادم. يرجى إعادة المحاولة.');
  throw error;
 }
 if(bytes.length<100||bytes.length>150_000_000||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('PRINT_PDF_INVALID');
 console.info('PDF_EXPORT_TIMING',{prepareMs:Math.round(preparedAt-start),transportMs:Math.round(sentAt-preparedAt),requestMs:Math.round(performance.now()-sentAt),originalBytes,wireBytes:new Blob([wire]).size,pdfBytes:bytes.length});
 return bytes;
}
