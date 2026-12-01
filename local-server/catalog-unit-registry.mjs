import {InputError} from './sync-domain.mjs';

const fail=(message,details={})=>{throw new InputError(message,409,details);};
const clean=v=>String(v??'').trim();
const normalized=v=>clean(v).toLowerCase();
const core={print_raw:'PRI',stationery:'BOK',office_supplies:'ACC'};
const retired=new Set(['TEX','STA','STAT','CAT','PRA','ITM','COPY','SVC']);
const codePrefix=/^[A-Z]{2,8}$/;
const unitCode=/^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const tokens=u=>new Set([u.name,u.symbol].map(normalized).filter(Boolean));

export function allocateRegistrySerials(before,after){
 const assigned=new Map(),used=new Set();
 for(const row of before){
  if(row.serialNumber==null)continue;
  if(!Number.isSafeInteger(row.serialNumber)||row.serialNumber<1||used.has(row.serialNumber))fail('REGISTRY_SERIAL_INVALID');
  assigned.set(row.id,row.serialNumber);used.add(row.serialNumber);
 }
 let max=Math.max(0,...used);
 const allocate=id=>{if(max>=Number.MAX_SAFE_INTEGER)fail('REGISTRY_SERIAL_EXHAUSTED');assigned.set(id,++max);};
 for(const row of before)if(!assigned.has(row.id))allocate(row.id);
 return after.map(row=>{if(!assigned.has(row.id))allocate(row.id);return {...row,serialNumber:assigned.get(row.id)};});
}
export function validateCategoryRegistry(before,after,items,history=[]){
 if(!Array.isArray(before)||!Array.isArray(after)||!after.length)fail('CATALOG_REGISTRY_INVALID');
 const ids=new Set(),prefixes=new Set(),names=new Set();
 for(const c of after){
  if(!c||!clean(c.id)||!clean(c.name)||!codePrefix.test(c.prefix)||retired.has(c.prefix))
   fail('CATALOG_CATEGORY_INVALID',{id:c?.id});
  if(ids.has(c.id)||prefixes.has(c.prefix)||names.has(normalized(c.name)))fail('CATALOG_CATEGORY_DUPLICATE',{id:c.id});
  ids.add(c.id);prefixes.add(c.prefix);names.add(normalized(c.name));
 }
 const everUsed=prefix=>history.some(h=>normalized(h).startsWith(normalized(prefix)+'-'));
 for(const c of before){
  const next=after.find(x=>x.id===c.id);
  if(!next)fail('CATALOG_CATEGORY_REMOVAL_BLOCKED',{id:c.id});
  if(next.prefix!==c.prefix&&(core[c.id]||items.some(i=>i.category===c.id)||everUsed(c.prefix)))
   fail('CATALOG_USED_PREFIX_IMMUTABLE',{id:c.id});
 }
 for(const c of after){
  if(!before.some(x=>x.id===c.id&&x.prefix===c.prefix)&&everUsed(c.prefix))
   fail('CATALOG_PREFIX_ALREADY_RESERVED',{id:c.id});
 }
 for(const [id,prefix] of Object.entries(core)){
  if(before.some(c=>c.id===id)&&!after.some(c=>c.id===id&&c.prefix===prefix))
   fail('CATALOG_USED_PREFIX_IMMUTABLE',{id});
 }
 return after;
}

// Never infer a historic item's unit from a partial name or fuzzy match.
export function resolveItemUnit(item,units){
 if(!item)return null;
 if(item.unitId)return units.find(u=>u.id===item.unitId)||null;
 if(item.unitCode)return units.find(u=>normalized(u.code)===normalized(item.unitCode))||null;
 const match=units.filter(u=>tokens(u).has(normalized(item.unit)));
 return match.length===1?match[0]:null;
}
export function validateUnitRegistry(before,after,items){
 if(!Array.isArray(before)||!Array.isArray(after)||!after.length)fail('UNIT_REGISTRY_INVALID');
 const ids=new Set(),codes=new Set(),aliases=new Map();
 for(const u of after){
  if(!u||!clean(u.id)||!clean(u.name)||!unitCode.test(u.code)||!['unit','area','linear'].includes(u.calculationType))
   fail('UNIT_REGISTRY_INVALID',{id:u?.id});
  if(ids.has(u.id)||codes.has(normalized(u.code)))fail('UNIT_CODE_DUPLICATE',{id:u.id});
  ids.add(u.id);codes.add(normalized(u.code));
  for(const a of tokens(u)){
   if(aliases.has(a)&&aliases.get(a)!==u.id)fail('UNIT_NAME_OR_SYMBOL_DUPLICATE',{id:u.id});
   aliases.set(a,u.id);
  }
 }
 for(const old of before){
  const next=after.find(u=>u.id===old.id);
  if(!next)fail('UNIT_REMOVAL_BLOCKED',{id:old.id});
  if(next.code!==old.code)fail('UNIT_CODE_IMMUTABLE',{id:old.id});
  if(next.calculationType!==old.calculationType&&items.some(i=>resolveItemUnit(i,before)?.id===old.id))
   fail('USED_UNIT_CALCULATION_IMMUTABLE',{id:old.id});
 }
 return after;
}
export function projectRenamedUnits(items,before,after){
 const changes=[];
 for(const row of items){
  const item=row.value;
  if(!item||item._deleted===true)continue;
  const previous=resolveItemUnit(item,before);
  // An old unassigned/ambiguous value stays untouched. Never guess.
  if(!previous)continue;
  const unit=after.find(u=>u.id===previous.id);
  if(!unit)continue;
  if(item.unitCalculationType&&item.unitCalculationType!==unit.calculationType)
   fail('ITEM_UNIT_CALCULATION_REQUIRES_REVIEW',{id:row.record_id});
  const value={...item,unitId:unit.id,unitCode:unit.code,unit:unit.name,unitCalculationType:unit.calculationType};
  if(item.unitId!==value.unitId||item.unitCode!==value.unitCode||item.unit!==value.unit||item.unitCalculationType!==value.unitCalculationType)
   changes.push({id:row.record_id,version:Number(row.version)+1,value});
 }
 return changes;
}
export async function prepareRegistryEdit(client,workspace,recordId,oldValue,nextValue,patch,approved){
 const categories=patch?.changes&&Object.hasOwn(patch.changes,'categories');
 const units=patch?.changes&&Object.hasOwn(patch.changes,'unitsOfMeasure');
 if(!categories&&!units)return null;
 if(recordId!=='global'){
  const canonical=await client.query("SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='settings' AND record_id='global' AND value IS NOT NULL",[workspace]);
  if(canonical.rows.length)fail('CANONICAL_SETTINGS_REQUIRED');
 }
 const rows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND value IS NOT NULL",[workspace])).rows;
 const items=rows.map(r=>r.value).filter(i=>i&&i._deleted!==true);
 if(categories){
  const history=approved?(await client.query("SELECT normalized_code FROM sync_catalog_code_history WHERE workspace=$1",[workspace])).rows.map(r=>r.normalized_code):[];
  const before=oldValue?.categories||[];
  validateCategoryRegistry(before,nextValue.categories,items,history);
  nextValue.categories=allocateRegistrySerials(before,nextValue.categories);
 }
 if(units){
  const before=oldValue?.unitsOfMeasure||[];
  validateUnitRegistry(before,nextValue.unitsOfMeasure,items);
  nextValue.unitsOfMeasure=allocateRegistrySerials(before,nextValue.unitsOfMeasure);
  return {itemChanges:projectRenamedUnits(rows,before,nextValue.unitsOfMeasure)};
 }
 return {itemChanges:[]};
}
export async function applyRegistryItemChanges(client,workspace,changes,applied){
 for(const row of changes){
  await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,'inventory',row.id,row.version,row.value]);
  applied.push({entity:'inventory',id:row.id,value:row.value,version:row.version});
 }
}

export async function bindRegisteredUnitForWrite(client,workspace,previous,next){
 if(!next||(!next.unitId&&!next.unitCode&&!previous?.unitId&&!previous?.unitCode))return next;
 const result=await client.query("SELECT value->'unitsOfMeasure' AS units FROM sync_records WHERE workspace=$1 AND entity='settings' AND record_id IN ('global','workspace-settings') AND value IS NOT NULL ORDER BY CASE WHEN record_id='global' THEN 0 ELSE 1 END LIMIT 1",[workspace]);
 const units=result.rows[0]?.units;
 if(!Array.isArray(units))fail('UNIT_REGISTRY_INVALID');
 const sameIdentity=previous?.unitId&&(!next.unitId||next.unitId===previous.unitId)&&(!next.unitCode||next.unitCode===previous.unitCode);
 const request=sameIdentity?{...next,unitId:previous.unitId,unitCode:previous.unitCode}:next;
 const unit=resolveItemUnit(request,units);
 if(!unit||request.unitCode&&normalized(request.unitCode)!==normalized(unit.code))fail('UNIT_IDENTITY_INVALID');
 return {...next,unitId:unit.id,unitCode:unit.code,unit:unit.name,unitCalculationType:unit.calculationType};
}
