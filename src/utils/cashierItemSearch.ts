import type {InventoryItem} from '../types';

export function normalizeArabic(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '') // remove Tashkeel
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[-_.,()/\\]/g, ' ');
}

// Cache normalized names by item identity, including a guard for in-place edits.
const names=new WeakMap<InventoryItem,{original:string;normalized:string}>();
function nameOf(item:InventoryItem){
  const original=item.name||'';
  const cached=names.get(item);
  if(cached?.original===original)return cached.normalized;
  const normalized=normalizeArabic(original);
  names.set(item,{original,normalized});
  return normalized;
}

export function searchCashierItems(inventory:readonly InventoryItem[],value:string){
  if(!inventory?.length)return [];
  const query=normalizeArabic(value),raw=(value||'').trim().toLowerCase();
  const limit=15;
  if(!query)return inventory.slice(0,limit);
  // Keep the first 15 under the original stable prefix/name ordering.
  const best:{item:InventoryItem;name:string;rank:number}[]=[];
  for(const item of inventory){
    if(!item)continue;
    const name=nameOf(item);
    if(!name.includes(query)&&!(item.code||'').toLowerCase().includes(raw)&&
       !(item.barcode||'').toLowerCase().includes(raw)&&
       !item.additionalBarcodes?.some(b=>b&&b.toLowerCase().includes(raw))&&
       !item.barcodeEntries?.some(b=>b.barcode?.toLowerCase().includes(raw)||b.label?.toLowerCase().includes(raw)))continue;
    const rank=name.startsWith(query)?0:1;
    let i=best.length;
    while(i>0){
      const previous=best[i-1];
      if(previous.rank<rank||(previous.rank===rank&&previous.name.localeCompare(name)<=0))break;
      i--;
    }
    if(i>=limit)continue;
    best.splice(i,0,{item,name,rank});
    if(best.length>limit)best.pop();
  }
  return best.map(entry=>entry.item);
}
