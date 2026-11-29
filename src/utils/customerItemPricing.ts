import type {InventoryItem,Party,CustomerSpecialPrice} from '../types';
import {isCashCustomerParty} from './partyUtils';

export type CustomerPriceTier='price1'|'price2'|'price3'|'retail'|'wholesale'|'special';
type PriceInfo={price:number;isSpecialPrice:boolean;specialPriceLabel?:string};
const normalized=(value?:string)=>value?.trim().toLowerCase()||'';
const valid=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0;

// The customer profile is authoritative for a specific customer/item pair.
// Legacy item-card prices remain a fallback when no profile price exists.
export function profileSpecialPrice(item:InventoryItem,party?:Party|null):number|undefined{
 const prices=party?.specialPrices;
 if(!prices)return undefined;
 const keys=[item.id,item.code,item.barcode,item.name].filter(Boolean) as string[];
 for(const key of keys){if(valid(prices[key]))return prices[key];}
 for(const key of keys){const match=Object.keys(prices).find(k=>normalized(k)===normalized(key));if(match!==undefined&&valid(prices[match]))return prices[match];}
 return undefined;
}
function itemSpecialPrice(item:InventoryItem,party:Party|undefined,identifier:string){
 const id=party?.id||identifier,code=normalized(party?.code),name=normalized(party?.name||identifier);
 const rows=(item.customerSpecialPrices||[]).filter(row=>!isCashCustomerParty(row.customerId,row.customerCode,row.customerName)&&valid(row.price));
 // Exact stable identity wins over legacy code/name matching.
 return rows.find(row=>row.customerId===id||row.customerId===identifier)||
  rows.find(row=>code&&normalized(row.customerCode)===code)||
  rows.find(row=>name&&(normalized(row.customerName)===name||normalized(row.customerId)===name))||
  rows.find(row=>party?.phone&&row.customerName?.trim()===party.phone.trim());
}
export function resolveCustomerItemPrice(item:InventoryItem,parties:readonly Party[],customerId?:string,tier:CustomerPriceTier='price1',customerOverride?:Party):PriceInfo{
 const normalizedTier=tier==='retail'?'price1':tier==='wholesale'?'price2':tier==='special'?'price3':tier;
 const fallback=():PriceInfo=>({price:normalizedTier==='price2'?(item.sellingPrice2!==undefined&&item.sellingPrice2>0?item.sellingPrice2:Number((item.sellingPrice*0.9).toFixed(2))):normalizedTier==='price3'&&item.sellingPrice3!==undefined&&item.sellingPrice3>0?item.sellingPrice3:item.sellingPrice,isSpecialPrice:false});
 if(!customerId?.trim()||isCashCustomerParty(customerId))return fallback();
 const identifier=customerId.trim();
 const party=(customerOverride&&customerOverride.id===identifier?customerOverride:undefined)||parties.find(p=>p.id===identifier)||parties.find(p=>normalized(p.code)===normalized(identifier))||parties.find(p=>normalized(p.name)===normalized(identifier));
 if(party&&isCashCustomerParty(party))return fallback();
 const profile=profileSpecialPrice(item,party);
 if(profile!==undefined)return {price:profile,isSpecialPrice:true,specialPriceLabel:`سعر خاص مسجل بالعميل (${profile} ₪)`};
 const legacy=itemSpecialPrice(item,party,identifier);
 if(legacy)return {price:legacy.price,isSpecialPrice:true,specialPriceLabel:legacy.notes||`سعر خاص للعميل (${legacy.price} ₪)`};
 if(party?.isSubCustomer&&party.parentPartyId){
  const parent=parties.find(p=>p.id===party.parentPartyId);
  if(parent&&!isCashCustomerParty(parent)){
   const inherited=profileSpecialPrice(item,parent)??itemSpecialPrice(item,parent,parent.id)?.price;
   if(inherited!==undefined)return {price:inherited,isSpecialPrice:true,specialPriceLabel:`سعر خاص بالعميل الرئيسي (${inherited} ₪)`};
  }
 }
 return fallback();
}
// Use the same priority and canonical item IDs in customer price editors.
export function customerSpecialPriceMap(party:Party,inventory:readonly InventoryItem[]):Record<string,number>{
 const result:Record<string,number>={...(party.specialPrices||{})};
 for(const item of inventory){
  const price=profileSpecialPrice(item,party)??itemSpecialPrice(item,party,party.id)?.price;
  if(price!==undefined)result[item.id]=price;
 }
 return result;
}

// Canonicalize the direct relationship, never inherited branch prices.
const matchesParty=(row:CustomerSpecialPrice,party:Party)=>row.customerId===party.id||
 (!row.customerId||row.customerId===party.code||normalized(row.customerId)===normalized(party.name))&&
 ((!!party.code&&normalized(row.customerCode)===normalized(party.code))||normalized(row.customerName)===normalized(party.name))||
 (!!party.code&&normalized(row.customerCode)===normalized(party.code)&&!row.customerId);
const itemKeys=(item:InventoryItem)=>[item.id,item.code,item.barcode,item.name].filter(Boolean).map(normalized);
function removeItemKeys(prices:Record<string,number>,item:InventoryItem){
 const keys=itemKeys(item);
 for(const key of Object.keys(prices))if(keys.includes(normalized(key)))delete prices[key];
}
export function itemCustomerPriceRows(item:InventoryItem,parties:readonly Party[]):CustomerSpecialPrice[]{
 const rows:CustomerSpecialPrice[]=[];
 for(const party of parties){
  if(isCashCustomerParty(party))continue;
  const legacy=itemSpecialPrice(item,party,party.id);
  const price=profileSpecialPrice(item,party)??legacy?.price;
  if(price===undefined)continue;
  rows.push({...legacy,customerId:party.id,customerCode:party.code,customerName:party.name,price});
 }
 // Keep unmatched historic entries rather than silently deleting them.
 for(const row of item.customerSpecialPrices||[]){
  if(isCashCustomerParty(row.customerId,row.customerCode,row.customerName)||!valid(row.price))continue;
  if(!parties.some(p=>matchesParty(row,p)||itemSpecialPrice({...item,customerSpecialPrices:[row]},p,p.id)))rows.push(row);
 }
 return rows;
}
export function mirrorPartyPrices(party:Party,inventory:readonly InventoryItem[],now:string):InventoryItem[]{
 if(isCashCustomerParty(party))return [];
 const changed:InventoryItem[]=[];
 for(const item of inventory){
  const rows=item.customerSpecialPrices||[];
  const matches=rows.filter(row=>matchesParty(row,party)||!!itemSpecialPrice({...item,customerSpecialPrices:[row]},party,party.id));
  const price=profileSpecialPrice(item,party);
  if(price===undefined&&!matches.length)continue;
  if(price!==undefined&&matches.length===1&&matches[0].price===price&&matches[0].customerId===party.id&&matches[0].customerCode===party.code&&matches[0].customerName===party.name)continue;
  const next=rows.filter(row=>!matches.includes(row));
  if(price!==undefined)next.push({...matches[0],customerId:party.id,customerCode:party.code,customerName:party.name,price,updatedAt:now});
  changed.push({...item,customerSpecialPrices:next});
 }
 return changed;
}
export function mirrorItemPrices(item:InventoryItem,parties:readonly Party[]):Party[]{
 const changed:Party[]=[];
 for(const party of parties){
  if(isCashCustomerParty(party))continue;
  const price=itemSpecialPrice(item,party,party.id)?.price;
  const before=party.specialPrices||{};
  const next={...before};
  removeItemKeys(next,item);
  if(price!==undefined)next[item.id]=price;
  if(Object.keys(before).length===Object.keys(next).length&&Object.keys(next).every(key=>before[key]===next[key]))continue;
  changed.push({...party,specialPrices:next});
 }
 return changed;
}
