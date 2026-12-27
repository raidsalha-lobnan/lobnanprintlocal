import {saveReportPdf} from './reportPdfEngine';

const TEMPLATE_WIDTH=1024,TEMPLATE_HEIGHT=1455;
export const ORIGINAL_LABEL_RECT={x:122,y:272,width:178,height:33} as const;

/** Two portrait A5 slots in a single landscape A4 sheet, in Arabic reading order. */
export function taxTwoUpLayout(imageWidth:number,imageHeight:number,pageWidth=297,pageHeight=210){
 if(![imageWidth,imageHeight,pageWidth,pageHeight].every(v=>Number.isFinite(v)&&v>0))throw Error('INVALID_TAX_PDF_SIZE');
 const slot=pageWidth/2;
 const scale=Math.min(148/imageWidth,slot/imageWidth,210/imageHeight,pageHeight/imageHeight);
 const width=imageWidth*scale,height=imageHeight*scale;
 const x=(slot-width)/2,y=(pageHeight-height)/2;
 return {original:{x:slot+x,y,width,height},copy:{x,y,width,height}};
}
// Original-only page preserves the physical size of the existing A5 copy.
export function taxOriginalLayout(imageWidth:number,imageHeight:number){
 const {original}=taxTwoUpLayout(imageWidth,imageHeight);
 return {original:{...original,x:(148-original.width)/2}};
}
/** Maximum dimension of the stamp in template coordinates, at actual A5 size. */
export const TAX_STAMP_MM=40;
export function taxStampTemplateSize(){
 const {original}=taxTwoUpLayout(TEMPLATE_WIDTH,TEMPLATE_HEIGHT);
 return TAX_STAMP_MM*TEMPLATE_WIDTH/original.width;
}
export function taxOriginalLabelMask(width:number,height:number){
 const sx=width/TEMPLATE_WIDTH,sy=height/TEMPLATE_HEIGHT;
 return {x:Math.floor(ORIGINAL_LABEL_RECT.x*sx),y:Math.floor(ORIGINAL_LABEL_RECT.y*sy),
 width:Math.ceil(ORIGINAL_LABEL_RECT.width*sx),height:Math.ceil(ORIGINAL_LABEL_RECT.height*sy)};
}
async function loadInvoiceImage(dataUrl:string):Promise<HTMLImageElement>{
 return new Promise((resolve,reject)=>{
  const image=new Image();
  image.onload=()=>resolve(image);
  image.onerror=()=>reject(Error('TAX_PDF_IMAGE_LOAD_FAILED'));
  image.src=dataUrl;
 });
}
function taxImageDimensions(image:HTMLImageElement){
 const width=image.naturalWidth,height=image.naturalHeight;
 if(!width||!height||Math.abs(width/height-TEMPLATE_WIDTH/TEMPLATE_HEIGHT)>0.025)throw Error('INVALID_TAX_PDF_TEMPLATE');
 return {width,height};
}
/** Start with the exact committed raster for both copies. Only the left-hand
 * copy loses the printed Original/الأصل label. No rerender of fields or stamp. */
export async function prepareTaxInvoiceTwoUpImages(original:string){
 const image=await loadInvoiceImage(original);
 const {width,height}=taxImageDimensions(image);
 const copy=document.createElement('canvas');copy.width=width;copy.height=height;
 const ctx=copy.getContext('2d');if(!ctx)throw Error('TAX_COPY_CONTEXT_FAILED');
 ctx.drawImage(image,0,0);
 const mask=taxOriginalLabelMask(width,height);
 ctx.fillStyle='#ffffff';ctx.fillRect(mask.x,mask.y,mask.width,mask.height);
 return {copy,width,height};
}
export const taxPdfPrintCss='@page lobnanTaxA4{size:A4 landscape;margin:0} @media print{body[data-lobnan-tax-pdf] {margin:0!important;padding:0!important;} #lobnan-tax-pdf-sheet{page:lobnanTaxA4;position:relative!important;left:0!important;top:0!important;width:297mm!important;height:209.9mm!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;display:block!important;overflow:visible!important;transform:none!important;zoom:1!important;box-shadow:none!important;background:white!important;} #lobnan-tax-pdf-sheet img{position:absolute!important;display:block!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;object-fit:fill!important;print-color-adjust:exact!important;-webkit-print-color-adjust:exact!important;}}';
export const taxOriginalPdfPrintCss=taxPdfPrintCss.replaceAll('lobnanTaxA4','lobnanTaxA5').replace('A4 landscape','A5 portrait').replace('297mm','148mm');
export type TaxPdfFormat='two-up'|'original';
/** Use the same mounted print surface as ordinary PDFs, retaining the committed raster and copy mask. */
export async function mountTaxPdfSheet(original:string,format:TaxPdfFormat='two-up'){
 const twoUp=format==='two-up';
 const prepared=twoUp?await prepareTaxInvoiceTwoUpImages(original):null;
 const {width,height}=prepared??taxImageDimensions(await loadInvoiceImage(original));
 const layout=taxTwoUpLayout(width,height);
 const originalPosition=twoUp?layout.original:taxOriginalLayout(width,height).original;
 const doc=document,root=doc.createElement('section'),style=doc.createElement('style');
 if(doc.getElementById('lobnan-tax-pdf-sheet'))throw Error('PRINT_DOCUMENT_BUSY');
 root.id='lobnan-tax-pdf-sheet';
 root.style.cssText='position:fixed;left:-12000px;top:0;width:'+(twoUp?'297':'148')+'mm;height:209.9mm;pointer-events:none';
 style.textContent=twoUp?taxPdfPrintCss:taxOriginalPdfPrintCss;
 const add=(src:string,pos:typeof layout.original)=>{
  const img=doc.createElement('img');
  img.style.cssText='position:absolute;left:'+pos.x+'mm;top:'+pos.y+'mm;width:'+pos.width+'mm!important;height:'+pos.height+'mm!important';
  img.src=src;root.appendChild(img);
 };
 add(original,originalPosition);
 if(prepared)add(prepared.copy.toDataURL('image/png'),layout.copy);
 doc.head.appendChild(style);doc.body.setAttribute('data-lobnan-tax-pdf','true');doc.body.appendChild(root);
 return {root,restore:()=>{root.remove();style.remove();doc.body.removeAttribute('data-lobnan-tax-pdf');}};
}
export async function saveTaxInvoiceTwoUpPdf(original:string,filename:string){
 const sheet=await mountTaxPdfSheet(original);
 try{await saveReportPdf(sheet.root,{filename,paper:'a4-landscape'});}
 finally{sheet.restore();}
}

export async function saveTaxInvoiceOriginalPdf(original:string,filename:string){
 const sheet=await mountTaxPdfSheet(original,'original');
 try{await saveReportPdf(sheet.root,{filename,paper:'a5'});}
 finally{sheet.restore();}
}
