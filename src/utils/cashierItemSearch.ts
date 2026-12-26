import type {InventoryItem} from '../types';
import {compareInventoryForDisplay,isInventoryDisplayOrdered} from './inventoryDisplayOrder';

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

/** Prioritize exact identifiers/name, then prefix, then partial matches by SKU. */
export function searchCashierItems(inventory:readonly InventoryItem[],value:string,limit=15,includeCategory=false){
  if(!inventory?.length || limit<=0)return [];
  const query=normalizeArabic(value),raw=(value||'').trim().toLowerCase();
  const ordered=isInventoryDisplayOrdered(inventory);
  if(ordered&&!query)return inventory.slice(0,limit);
  const buckets:InventoryItem[][]=[[],[],[],[]];
  const best:{item:InventoryItem;rank:number}[]=[];
  const compare=(a:typeof best[number],b:typeof best[number])=>a.rank-b.rank||compareInventoryForDisplay(a.item,b.item);
  for(const item of inventory){
    if(!item)continue;
    let rank=0;
    if(query){
      const name=nameOf(item);
      const code=(item.code||'').toLowerCase(), barcode=(item.barcode||'').toLowerCase();
      const identifiers=[code,barcode,...(item.legacyCodes||[]).map(x=>(x||'').toLowerCase()),
        ...(item.additionalBarcodes||[]).map(x=>(x||'').toLowerCase()),
        ...(item.barcodeEntries||[]).map(x=>(x?.barcode||'').toLowerCase())];
      if(identifiers.some(x=>x===raw))rank=0;
      else if(name===query)rank=1;
      else if(identifiers.some(x=>x.startsWith(raw))||name.startsWith(query))rank=2;
      else if(name.includes(query)||identifiers.some(x=>x.includes(raw))||
        item.barcodeEntries?.some(x=>(x?.label||'').toLowerCase().includes(raw))||
        (includeCategory&&normalizeArabic(item.category||'').includes(query)))rank=3;
      else continue;
    }
    if(ordered){if(buckets[rank].length<limit)buckets[rank].push(item);continue;}
    const entry={item,rank};
    // The cashier keeps a bounded ordered top-K; the full directory sorts once.
    if(limit>100){best.push(entry);continue;}
    let i=best.length;
    while(i>0&&compare(best[i-1],entry)>0)i--;
    if(i>=limit)continue;
    best.splice(i,0,entry);
    if(best.length>limit)best.pop();
  }
  if(ordered)return buckets.flat().slice(0,limit);
  if(limit>100)best.sort(compare);
  return best.slice(0,limit).map(entry=>entry.item);
}
