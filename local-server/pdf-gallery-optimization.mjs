/** Encode a decoded bitmap without changing the DOM or original attachment. */
export function encodePdfGalleryBitmap(img,before,{maxEdge=320,quality=.72}={}){
 if(!img.complete||!img.naturalWidth||img.naturalWidth*img.naturalHeight>40_000_000||Math.max(img.naturalWidth,img.naturalHeight)<=120)return null;
 let candidate=null,canvas;
 try{
     const w=img.naturalWidth,h=img.naturalHeight;
     const scale=Math.min(1,maxEdge/Math.max(w,h));
     canvas=img.ownerDocument.createElement('canvas');
     canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
     const ctx=canvas.getContext('2d',{willReadFrequently:true});
     if(ctx){
      ctx.imageSmoothingQuality='high';ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let transparent=false;
      for(let j=3;j<rgba.length;j+=4)if(rgba[j]!==255){transparent=true;break;}
      // Keep transparent graphics intact. Only opaque gallery photos become JPEG.
      const data=canvas.toDataURL(transparent?'image/png':'image/jpeg',quality);
      const after=Math.floor((data.length-data.indexOf(',')-1)*.75);
      if(after>0&&(!before||after<before*.95)&&(scale<1||before>0))candidate={data,before,after,w,h};
     }
 }catch{ /* Unsupported image: retain original. */ }
 finally{if(canvas){canvas.width=0;canvas.height=0;}}
 return candidate;
}

/**
 * Optimize only explicitly marked statement gallery photos, never text, logos,
 * signatures or original files. This self-contained browser function also runs
 * in the trusted server print document. The caller must restore the live DOM.
 */
export async function preparePdfGallery(root,{maxEdge=320,quality=.72}={}){
 const stats={photos:0,unique:0,changed:0,beforeBytes:0,afterBytes:0};
 const changes=[],cache=new Map();
 const dataBytes=s=>s.startsWith('data:')?Math.floor((s.length-s.indexOf(',')-1)*.75):0;
 const restoreOne=change=>{
  const {img,attributes,replacement}=change;
  // Do not overwrite a newer source assigned by React during export.
  if(img.getAttribute('src')!==replacement)return;
  for(const [key,value] of attributes)value===null?img.removeAttribute(key):img.setAttribute(key,value);
 };
 const restore=async()=>{
  for(const change of changes.reverse())restoreOne(change);
  await Promise.all(changes.map(({img})=>img.decode().catch(()=>{})));
  changes.length=0;
 };
 const photos=[...root.querySelectorAll('img[data-statement-photo-status]')].filter(img=>
  !img.closest('[data-lobnan-pdf-exclude],.no-print,[data-no-print="true"]')&&img.complete&&img.naturalWidth>0);
 stats.photos=photos.length;
 try{
  for(const img of photos){
   const source=img.currentSrc||img.src;
   if(!source||img.naturalWidth*img.naturalHeight>40_000_000||Math.max(img.naturalWidth,img.naturalHeight)<=120)continue;
   if(!cache.has(source)){
    let candidate=null;
    try{
     let before=dataBytes(source);
     // Blob URLs refer to an already loaded local original, not another network download.
     if(source.startsWith('blob:'))try{before=(await (await fetch(source)).blob()).size;}catch{}
     candidate=encodePdfGalleryBitmap(img,before,{maxEdge,quality});
    }catch{ /* An unsupported/cross-origin image stays at original quality. */ }
    cache.set(source,candidate);
   }
   const candidate=cache.get(source);
   if(!candidate)continue;
   const attributes=['src','srcset','sizes','width','height'].map(key=>[key,img.getAttribute(key)]);
   changes.push({img,attributes,replacement:candidate.data});
   // Preserve intrinsic layout dimensions; only the embedded bitmap is smaller.
   if(!img.hasAttribute('width'))img.setAttribute('width',String(candidate.w));
   if(!img.hasAttribute('height'))img.setAttribute('height',String(candidate.h));
   img.removeAttribute('srcset');img.removeAttribute('sizes');img.setAttribute('src',candidate.data);
   stats.changed++;stats.beforeBytes+=candidate.before;stats.afterBytes+=candidate.after;
  }
  await Promise.all(changes.map(({img})=>img.decode()));
  stats.unique=cache.size;
  return {stats,restore};
 }catch(error){await restore();throw error;}
}
