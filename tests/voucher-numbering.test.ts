import test from 'node:test';
import assert from 'node:assert/strict';
import {nextVoucherNumber,displayVoucherNumber,compareVoucherNumbers} from '../src/utils/voucherNumbering';
test('independent eight-digit sequences continue across years and ignore internal evidence',()=>{
 assert.equal(nextVoucherNumber('RCT',['RCT-2026-0014','RCT-2027-0003','PAY-99999999','RCT-INV-00000100']),'RCT-00000015');
 assert.equal(nextVoucherNumber('PAY',['PAY-2026-0002','PAY-PUR-00000045-B','RCT-00000015']),'PAY-00000003');
 assert.equal(nextVoucherNumber('RCT',['RCT-00000015']),'RCT-00000016');
 assert.throws(()=>nextVoucherNumber('PAY',['PAY-99999999']),/EXHAUSTED/);
});
test('legacy numbers display an unambiguous eight digit alias without mutating historical references',()=>{
 const a={id:'a',voucherNumber:'RCT-2026-0014',date:'2026-12-03'},b={id:'b',voucherNumber:'RCT-00000015',date:'2026-12-02'};
 assert.equal(displayVoucherNumber(a,[a,b]),'RCT-00000014');
 assert.equal(a.voucherNumber,'RCT-2026-0014');
 assert.equal(compareVoucherNumbers(a,b),-1);
 const c={id:'c',voucherNumber:'RCT-2025-0014',date:'2025-12-03'};
 assert.equal(displayVoucherNumber(a,[a,b,c]),a.voucherNumber);
 assert.equal(displayVoucherNumber(c,[a,b,c]),c.voucherNumber);
});