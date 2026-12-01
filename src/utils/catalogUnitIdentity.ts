import type {InventoryItem,UnitOfMeasure} from '../types';
const normalize=(v:unknown)=>String(v??'').trim().toLowerCase();

export function resolveInventoryUnit(item:Pick<InventoryItem,'unit'|'unitId'|'unitCode'>,units:readonly UnitOfMeasure[]):UnitOfMeasure|undefined{
 if(item.unitId)return units.find(u=>u.id===item.unitId);
 if(item.unitCode)return units.find(u=>normalize(u.code)===normalize(item.unitCode));
 const matched=units.filter(u=>[u.name,u.symbol].some(v=>normalize(v)&&normalize(v)===normalize(item.unit)));
 return matched.length===1?matched[0]:undefined;
}
export function bindInventoryUnit(item:InventoryItem,units:readonly UnitOfMeasure[]):InventoryItem{
 const unit=resolveInventoryUnit(item,units);
 return unit?{...item,unit:unit.name,unitId:unit.id,unitCode:unit.code,unitCalculationType:unit.calculationType}:item;
}
