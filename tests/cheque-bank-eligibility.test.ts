import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleChequeBanks} from '../src/utils/chequeBankEligibility';
import type {Treasury} from '../src/types';
const b=(accountCode:string,name:string,type:Treasury['type'],status:Treasury['status']='active',currency?:string)=>
 ({id:accountCode,accountCode,name,type,status,currency} as Treasury);
test('existing Islamic bank app and regular bank accounts both support cheque clearing, wallets do not',()=>{
 const banks=[
  b('CASH-1102','البنك الإسلامي الفلسطيني','bank_app'),
  b('CASH-1103','جوال باي','digital_wallet'),
  b('CASH-1104','بنك فلسطين','bank_account'),
  b('CASH-1105','بنك غير نشط','bank_account','inactive'),
  b('CASH-1106','صندوق رئيسي','cash_box'),
  b('CASH-1107','بنك عملة أخرى','bank_account','active','USD')
 ];
 assert.deepEqual(new Set(eligibleChequeBanks(banks).map(a=>a.accountCode)),
  new Set(['CASH-1102','CASH-1104']));
 assert.deepEqual(new Set(eligibleChequeBanks(banks,'USD').map(a=>a.accountCode)),
  new Set(['CASH-1102','CASH-1104','CASH-1107']),
  'an existing USD-denominated account must be eligible for a USD cheque');
});
