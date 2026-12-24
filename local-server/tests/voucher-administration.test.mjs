import test from 'node:test';
import assert from 'node:assert/strict';
import {isVoucherAdministrativeUpdate} from '../voucher-administration.mjs';
const v={id:'vch-one',type:'receipt',voucherNumber:'RCT-00000034',date:'2026-11-30',description:'old',amount:2600,baseAmount:8479,currency:'USD',exchangeRate:3.261153846153846,treasuryAccountCode:'CASH-1106',treasuryRevisionHistory:[{id:'correction',amount:2600}],futureFinancialField:{amount:2}};
const change=value=>({entity:'vouchers',id:v.id,expectedVersion:2,value});
const classify=(value,before=v,other=[])=>isVoucherAdministrativeUpdate({changes:[change(value),...other]},change(value),before);
test('strict single-record administration preserves entire corrected voucher, including future fields',()=>{
 for(const type of ['receipt','payment']){
  const old={...v,type};
  assert.equal(classify({...old,description:'new'},old),true);
  assert.equal(classify({...old,paymentNotes:'new'},old),true);
 }
 for(const delta of [{amount:1},{baseAmount:2},{exchangeRate:1},{date:'2026-12-01'},{treasuryAccountCode:'CASH-1101'},{treasuryRevisionHistory:[]},{futureFinancialField:{amount:3}},{transferReference:'forged'},{description:null},{description:'x'.repeat(1001)}])
  assert.equal(classify({...v,description:'new',...delta}),false);
 assert.equal(classify({...v,description:'new'},v,[{entity:'treasuries'}]),false);
 for(const flags of [{status:'reversed'},{expensePostingVersion:1},{employeePostingVersion:3},{workshopAdvanceVersion:1},{relatedDocType:'sale',relatedDocId:'inv-one'}]){
  const old={...v,...flags};
  assert.equal(classify({...old,description:'new'},old),false);
 }
});
