// Lossless request representation, expanded before the existing HTML validation.
const IMAGE=/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$/i;
const LIMIT=64_000_000;
const size=s=>new TextEncoder().encode(s).length;
export function packPdfSnapshot(snapshot){
 const assets=[],indices=new Map();
 function visit(n){
  if(typeof n==='string')return n;
  const attrs={...n.attrs};
  if(n.tag==='img'&&typeof attrs.src==='string'&&IMAGE.test(attrs.src)){
   let i=indices.get(attrs.src);
   if(i===undefined){i=assets.length;indices.set(attrs.src,i);assets.push(attrs.src);}
   attrs.src='';
   return {tag:n.tag,attrs,asset:i,children:n.children.map(visit)};
  }
  return {tag:n.tag,attrs,children:n.children.map(visit)};
 }
 return {encoding:'image-dictionary-v1',snapshot:{...snapshot,tree:visit(snapshot.tree)},assets};
}
export function unpackPdfSnapshot(value){
 if(value?.encoding!=='image-dictionary-v1')return value;
 const {snapshot,assets}=value;
 if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)||snapshot.encoding!==undefined||!Array.isArray(assets)||assets.length>150000)throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
 if(assets.some(a=>typeof a!=='string'||a.length>32_000_000||!IMAGE.test(a)))throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
 let expanded=size(JSON.stringify(snapshot)),count=0;
 if(expanded>LIMIT)throw Error('PDF_SNAPSHOT_TOO_LARGE');
 function visit(n,depth=0){
  if(++count>150000||depth>100)throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
  if(typeof n==='string')return n;
  if(!n||typeof n!=='object'||typeof n.tag!=='string'||!n.attrs||typeof n.attrs!=='object'||Array.isArray(n.attrs)||!Array.isArray(n.children))throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
  const attrs={...n.attrs};
  if(Object.hasOwn(n,'asset')){
   if(n.tag!=='img'||attrs.src!==''||!Number.isInteger(n.asset)||n.asset<0||n.asset>=assets.length)throw Error('PDF_SNAPSHOT_ENCODING_INVALID');
   attrs.src=assets[n.asset];expanded+=size(JSON.stringify(attrs.src))+16;
   if(expanded>LIMIT)throw Error('PDF_SNAPSHOT_TOO_LARGE');
  }
  return {tag:n.tag,attrs,children:n.children.map(child=>visit(child,depth+1))};
 }
 return {...snapshot,tree:visit(snapshot.tree)};
}
