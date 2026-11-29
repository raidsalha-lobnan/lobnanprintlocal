import {jsPDF} from 'jspdf';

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
/** Maximum dimension of the stamp in template coordinates, at actual A5 size. */
export const TAX_STAMP_MM=38;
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
/** Start with the exact committed raster for both copies. Only the left-hand
 * copy loses the printed Original/الأصل label. No rerender of fields or stamp. */
export async function prepareTaxInvoiceTwoUpImages(original:string){
 const image=await loadInvoiceImage(original);
 const width=image.naturalWidth,height=image.naturalHeight;
 if(!width||!height||Math.abs(width/height-TEMPLATE_WIDTH/TEMPLATE_HEIGHT)>0.025)throw Error('INVALID_TAX_PDF_TEMPLATE');
 const copy=document.createElement('canvas');copy.width=width;copy.height=height;
 const ctx=copy.getContext('2d');if(!ctx)throw Error('TAX_COPY_CONTEXT_FAILED');
 ctx.drawImage(image,0,0);
 const mask=taxOriginalLabelMask(width,height);
 ctx.fillStyle='#ffffff';ctx.fillRect(mask.x,mask.y,mask.width,mask.height);
 return {copy,width,height};
}
export async function buildTaxInvoiceTwoUpPdf(original:string){
 const {copy,width,height}=await prepareTaxInvoiceTwoUpImages(original);
 const pdf=new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
 const layout=taxTwoUpLayout(width,height,pdf.internal.pageSize.getWidth(),pdf.internal.pageSize.getHeight());
 const a=layout.original,b=layout.copy;
 pdf.addImage(original,'PNG',a.x,a.y,a.width,a.height,'tax-original');
 pdf.addImage(copy.toDataURL('image/png'),'PNG',b.x,b.y,b.width,b.height,'tax-copy');
 return pdf;
}
