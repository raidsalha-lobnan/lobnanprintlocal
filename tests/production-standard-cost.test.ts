import test from 'node:test';
import assert from 'node:assert/strict';
import {appendProductionVersion,captureProductionCost,calculateProductionConsumption,productionRevisionDelta,type ProductionCostVersion} from '../src/sync-next/productionStandardCost';
const a='2026-12-03T00:00:00.000Z', b='2026-12-10T00:00:00.000Z';
const recipe: ProductionCostVersion={itemId:'printed',versionId:'v1',effectiveAt:a,components:[
 {itemId:'blank',inputQuantity:1,outputQuantity:1,standardUnitCost:70},
 {itemId:'ink',inputQuantity:1,outputQuantity:1000,standardUnitCost:100},
 {itemId:'paper',inputQuantity:1,outputQuantity:100,standardUnitCost:50}
]};
test('estimated production quantity and cost use raw stock units',()=>{
 const snap=captureProductionCost([recipe],'printed',a);
 assert.equal(calculateProductionConsumption(snap,1).totalCost,70.6);
 const lot=calculateProductionConsumption(snap,100);
 assert.deepEqual(lot.components.map(c=>c.quantity),[100,0.1,1]);
 assert.equal(lot.totalCost,7060);
});
test('new cost version never changes old invoice snapshot, even when quantity increases',()=>{
 const history=appendProductionVersion([],recipe);
 const original=captureProductionCost(history,'printed',a);
 const newer=appendProductionVersion(history,{...recipe,versionId:'v2',effectiveAt:b,components:recipe.components.map(c=>({...c,standardUnitCost:c.itemId==='blank'?74.4:c.standardUnitCost}))});
 assert.equal(calculateProductionConsumption(captureProductionCost(newer,'printed',b),1).totalCost,75);
 assert.equal(calculateProductionConsumption(original,20).totalCost,1412);
 assert.equal(productionRevisionDelta(original,10,20).totalCostDelta,706);
 assert.equal(productionRevisionDelta(original,20,10).totalCostDelta,-706);
 assert.equal(calculateProductionConsumption(captureProductionCost(newer,'printed',a),1).totalCost,70.6);
 assert.equal(history.length,1);
 assert.deepEqual(original.components,recipe.components);
});
test('historical missing version, invalid components, backdating and duplicate versions fail closed',()=>{
 assert.throws(()=>captureProductionCost([recipe],'printed','2026-12-02T00:00:00.000Z'),/NO_HISTORIC_VERSION/);
 assert.throws(()=>appendProductionVersion([recipe],{...recipe,versionId:'v2'}),/NOT_FORWARD/);
 assert.throws(()=>appendProductionVersion([recipe],{...recipe,effectiveAt:b}),/NOT_FORWARD/);
 assert.throws(()=>appendProductionVersion([],{...recipe,components:[{...recipe.components[0],itemId:'printed'}]}),/INVALID_COMPONENT/);
 assert.throws(()=>appendProductionVersion([],{...recipe,components:[recipe.components[0],recipe.components[0]]}),/INVALID_COMPONENT/);
 assert.throws(()=>appendProductionVersion([],{...recipe,components:[{...recipe.components[0],outputQuantity:0}]}),/INVALID_COMPONENT_VALUE/);
});
test('zero standard cost allowed and rounded differences telescope',()=>{
 const zero={...recipe,components:[{itemId:'raw',inputQuantity:1,outputQuantity:3,standardUnitCost:0}]};
 const s=captureProductionCost([zero],'printed',a);
 assert.equal(calculateProductionConsumption(s,1).totalCost,0);
 assert.equal(productionRevisionDelta(s,1,3).components[0].quantityDelta,0.666667);
 const nonzero=captureProductionCost([{...zero,components:[{...zero.components[0],standardUnitCost:1}]}],'printed',a);
 assert.equal(productionRevisionDelta(nonzero,0,1).totalCostDelta+productionRevisionDelta(nonzero,1,3).totalCostDelta,1);
});

test('manual estimated cost overrides calculation, without changing raw consumption or older snapshots',()=>{
 const original=captureProductionCost([recipe],'printed',a);
 const history=appendProductionVersion([recipe],{...recipe,versionId:'manual',effectiveAt:b,
  components:recipe.components.map(c=>({...c,estimatedCostPerOutput:c.itemId==='ink'?0.25:undefined}))});
 const manual=captureProductionCost(history,'printed',b);
 assert.equal(calculateProductionConsumption(manual,1).totalCost,70.75);
 assert.equal(calculateProductionConsumption(manual,100).components[1].quantity,0.1);
 assert.equal(calculateProductionConsumption(manual,100).components[1].totalCost,25);
 assert.equal(calculateProductionConsumption(original,100).totalCost,7060);
 assert.equal(productionRevisionDelta(manual,10,20).totalCostDelta,707.5);
});
test('manual zero is distinct from automatic; negative or nonfinite manual cost is rejected',()=>{
 const withManual=(n:number)=>({...recipe,components:[{...recipe.components[0],estimatedCostPerOutput:n}]});
 assert.equal(calculateProductionConsumption(captureProductionCost([withManual(0)],'printed',a),1).totalCost,0);
 for(const n of [-1,NaN,Infinity])assert.throws(()=>captureProductionCost([withManual(n)],'printed',a),/INVALID_COMPONENT_VALUE/);
});
