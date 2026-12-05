import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateSequentialPartyCode} from '../src/utils/partyUtils';

test('commercial cash customer and supplier are always the reserved first serials',()=>{
 assert.equal(generateSequentialPartyCode('customer',[]),'CUST-0002');
 assert.equal(generateSequentialPartyCode('supplier',[]),'SUPP-0002');
 assert.equal(generateSequentialPartyCode('both',[]),'CUST-0002');
 assert.equal(generateSequentialPartyCode('customer',[{code:'CUST-0001',type:'customer'}]),'CUST-0002');
 assert.equal(generateSequentialPartyCode('supplier',[{code:'SUPP-0001',type:'supplier'}]),'SUPP-0002');
 assert.equal(generateSequentialPartyCode('supplier',[{code:'SUPP-0010',type:'supplier'}]),'SUPP-0011');
 assert.equal(generateSequentialPartyCode('customer',[],true),'SUB-0001');
});

test('voucher supplier combobox shows the complete directory when opened',()=>{
 const source=fs.readFileSync(new URL('../src/components/purchases/PaymentVoucherModal.tsx',import.meta.url),'utf8');
 const combo=fs.readFileSync(new URL('../src/components/common/AutocompleteCombobox.tsx',import.meta.url),'utf8');
 assert.match(source,/paymentVoucherRecipientOptions\(paymentTarget,parties,employees,expenses\)/);
 assert.match(source,/const recipientOptions=<AutocompleteCombobox/);
 assert.match(source,/allowQuickAdd=\{false\} showAllOnOpen/);
 assert.match(combo,/const rawQuery = showAllResults \? '' : inputText\.trim\(\)/);
});
