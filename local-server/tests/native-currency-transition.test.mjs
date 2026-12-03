import test from 'node:test';
import assert from 'node:assert/strict';
import {validateNativeTreasuryTransition} from '../native-currency-transition.mjs';
const before={id:'cash',currency:'ILS',balance:1350,currencyBalances:{ILS:1000,USD:100},transactions:[{id:'old',currency:'USD',type:'deposit',amount:100,baseAmount:350}]};
const command={changes:[{entity:'journalEntries',expectedVersion:0,value:{referenceId:'pay',lines:[{accountCode:'1101',credit:35,debit:0}]}}]};
test('foreign native balance and carrying value cannot be silently rewritten',()=>{
 assert.throws(()=>validateNativeTreasuryTransition(before,{...before,balance:1400},command),/FX_IMPLICIT_REVALUATION_FORBIDDEN/);
 assert.throws(()=>validateNativeTreasuryTransition(before,{...before,currencyBalances:{ILS:1000,USD:90}},command),/FX_NATIVE_BALANCE_REQUIRES_MOVEMENT/);
 assert.throws(()=>validateNativeTreasuryTransition(before,{...before,transactions:[]},command),/FX_TREASURY_HISTORY_IMMUTABLE/);
 const movement={id:'new',currency:'USD',type:'withdrawal',amount:10,baseAmount:-40,referenceId:'pay'};
 const after={...before,balance:1310,currencyBalances:{ILS:1000,USD:90},transactions:[movement,...before.transactions]};
 assert.throws(()=>validateNativeTreasuryTransition(before,after,command),/FX_CARRYING_COST_POSTING_REQUIRED/);
 assert.throws(()=>validateNativeTreasuryTransition(before,{...after,balance:1315,transactions:[{...movement,baseAmount:-35},...before.transactions]},{changes:[]}),/FX_NATIVE_MOVEMENT_REQUIRES_ATOMIC_JOURNAL/);
 assert.doesNotThrow(()=>validateNativeTreasuryTransition(before,{...after,balance:1315,transactions:[{...movement,baseAmount:-35},...before.transactions]},command));
});
