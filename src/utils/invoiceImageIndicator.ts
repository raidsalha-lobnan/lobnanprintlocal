import type {InvoiceItem} from '../types';

/**
 * Metadata-only image indicator. Do not decode, parse or load thumbnails
 * while rendering cashier invoice history; actual photos remain in detail views.
 */
export function invoiceHasImages(items:readonly InvoiceItem[]|undefined|null):boolean{
 return Boolean(items?.some(item=>{
  if(typeof item.imageThumbnail==='string'&&item.imageThumbnail.trim()!=='')return true;
  return item.attachments?.some(att=>{
   const type=String(att.type||'').toLowerCase();
   const name=String(att.name||'');
   return type.startsWith('image/')||
    /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic|heif|svg|avif)$/i.test(name)||
    String(att.data||'').startsWith('data:image/');
  })===true;
 }));
}
