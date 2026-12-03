/** Pure standard production cost policy. No persistence or historic mutation.
 *  Quantities are in each raw item's stock unit, not its selling unit.
 *  Revisions deliberately retain the captured version even when quantity grows.
 */
export type ProductionComponentInput = Readonly<{
  itemId: string; inputQuantity: number; outputQuantity: number;
  standardUnitCost: number;
  /** Optional manual estimated cost of this raw material per finished unit. */
  estimatedCostPerOutput?: number;
}>;
export type ProductionCostVersion = Readonly<{
  itemId: string; versionId: string; effectiveAt: string;
  components: readonly ProductionComponentInput[];
}>;
export type ProductionCostSnapshot = Readonly<{
  kind: 'production-standard-v1'; itemId: string; versionId: string;
  effectiveAt: string; components: readonly ProductionComponentInput[];
}>;
const fail = (code: string): never => { throw new Error(code); };
const finite = (n: number) => typeof n === 'number' && Number.isFinite(n);
const dateValue = (value: string) => {
  const n = Date.parse(value);
  if (!finite(n) || new Date(n).toISOString() !== value) fail('PRODUCTION_COST_INVALID_DATE');
  return n;
};
const rounded = (n: number, digits: number) => {
  const factor = 10 ** digits, scaled = Math.round(n * factor);
  if (!finite(n) || !Number.isSafeInteger(scaled)) fail('PRODUCTION_COST_PRECISION');
  return scaled / factor;
};
export function validateProductionVersion(v: ProductionCostVersion): void {
  if (!v.itemId || !v.versionId || !Array.isArray(v.components) || v.components.length === 0)
    fail('PRODUCTION_COST_INVALID_VERSION');
  dateValue(v.effectiveAt);
  const seen = new Set<string>();
  for (const c of v.components) {
    if (!c.itemId || c.itemId === v.itemId || seen.has(c.itemId))
      fail('PRODUCTION_COST_INVALID_COMPONENT');
    if (!finite(c.inputQuantity) || c.inputQuantity <= 0 ||
        !finite(c.outputQuantity) || c.outputQuantity <= 0 ||
        !finite(c.standardUnitCost) || c.standardUnitCost < 0 ||
        (c.estimatedCostPerOutput !== undefined && (!finite(c.estimatedCostPerOutput) || c.estimatedCostPerOutput < 0)))
      fail('PRODUCTION_COST_INVALID_COMPONENT_VALUE');
    seen.add(c.itemId);
  }
}
function immutableVersion(v: ProductionCostVersion): ProductionCostVersion {
  validateProductionVersion(v);
  return Object.freeze({itemId:v.itemId,versionId:v.versionId,effectiveAt:v.effectiveAt,
    components:Object.freeze(v.components.map(c=>Object.freeze({...c})))});
}
/** Appends only; does not reprice, replace or backdate earlier versions. */
export function appendProductionVersion(history: readonly ProductionCostVersion[], next: ProductionCostVersion) {
  const v = immutableVersion(next);
  validateHistory(history,v.itemId);
  if (history.some(old=>old.versionId===v.versionId || dateValue(old.effectiveAt)>=dateValue(v.effectiveAt)))
    fail('PRODUCTION_COST_VERSION_NOT_FORWARD');
  return Object.freeze([...history.map(immutableVersion),v]);
}
function validateHistory(history: readonly ProductionCostVersion[], itemId: string) {
  const ids=new Set<string>(), dates=new Set<string>();
  for(const v of history){
    validateProductionVersion(v);
    if(v.itemId!==itemId || ids.has(v.versionId) || dates.has(v.effectiveAt))
      fail('PRODUCTION_COST_INVALID_HISTORY');
    ids.add(v.versionId);dates.add(v.effectiveAt);
  }
}
/** New posted lines resolve by approval time; historical added lines resolve
 * by the original approval time, never today's cost. Missing evidence fails closed.
 */
export function captureProductionCost(history: readonly ProductionCostVersion[], itemId: string, approvedAt: string): ProductionCostSnapshot {
  const at=dateValue(approvedAt);
  validateHistory(history,itemId);
  const version=history.filter(v=>dateValue(v.effectiveAt)<=at)
    .sort((a,b)=>dateValue(b.effectiveAt)-dateValue(a.effectiveAt))[0];
  if(!version) fail('PRODUCTION_COST_NO_HISTORIC_VERSION');
  return Object.freeze({...immutableVersion(version),kind:'production-standard-v1' as const});
}
/** Existing lines must use their original persisted snapshot, not a live catalog lookup. */
export function calculateProductionConsumption(snapshot: ProductionCostSnapshot, quantity: number) {
  if(snapshot.kind!=='production-standard-v1') fail('PRODUCTION_COST_SNAPSHOT_REQUIRED');
  validateProductionVersion(snapshot);
  if(!finite(quantity)||quantity<0) fail('PRODUCTION_COST_INVALID_QUANTITY');
  const components=snapshot.components.map(c=>{
    const raw=quantity*c.inputQuantity/c.outputQuantity;
    const stockQuantity=rounded(raw,6);
    if(raw>0 && stockQuantity===0) fail('PRODUCTION_COST_BELOW_STOCK_PRECISION');
    return {itemId:c.itemId,quantity:stockQuantity,standardUnitCost:c.standardUnitCost,
      totalCost:rounded(c.estimatedCostPerOutput === undefined ? stockQuantity*c.standardUnitCost : quantity*c.estimatedCostPerOutput,2)};
  });
  return {components,totalCost:rounded(components.reduce((n,c)=>n+c.totalCost,0),2)};
}
/** Difference of rounded totals avoids cumulative rounding drift across edits. */
export function productionRevisionDelta(original: ProductionCostSnapshot, oldQuantity: number, newQuantity: number) {
  const before=calculateProductionConsumption(original,oldQuantity);
  const after=calculateProductionConsumption(original,newQuantity);
  return {components:after.components.map((c,i)=>({itemId:c.itemId,
    quantityDelta:rounded(c.quantity-before.components[i].quantity,6),
    costDelta:rounded(c.totalCost-before.components[i].totalCost,2),
    standardUnitCost:c.standardUnitCost})),totalCostDelta:rounded(after.totalCost-before.totalCost,2)};
}
