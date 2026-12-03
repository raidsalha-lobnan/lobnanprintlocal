import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeBalances} from '../src/utils/treasuryCurrencyBook';
import type {Treasury} from '../src/types';
test('book total is never reused as missing native ILS balance',()=>{
 const t={currency:'ILS',balance:350,currencyBalances:{USD:100}} as Treasury;
 assert.deepEqual(nativeBalances(t),{USD:100});
 assert.equal(nativeBalances(t).ILS??0,0);
 assert.deepEqual(nativeBalances({...t,currencyBalances:undefined}),{ILS:350});
 assert.throws(()=>nativeBalances({...t,currency:'USD',currencyBalances:undefined}),/FX_NATIVE_BASELINE_REVIEW/);
});
