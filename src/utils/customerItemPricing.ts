import type {InventoryItem,Party} from '../types';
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
