import test from 'node:test';
import assert from 'node:assert/strict';
import type {Party} from '../src/types';
import {formatInvoiceCustomerDisplay} from '../src/utils/partyUtils';

test('renamed customer is resolved from immutable party ID, not a cached invoice name', () => {
  const parties=[{id:'pt-1791702465196',code:'CUST-0045',name:'سمير عبد النبي - أبو جمال',type:'customer',balance:0}] as Party[];
  const invoice={customerId:'pt-1791702465196',customerName:'مؤسسة وقف الواقفين'};
  assert.equal(formatInvoiceCustomerDisplay(invoice,parties),'سمير عبد النبي - أبو جمال');
  assert.equal(parties[0].name,'سمير عبد النبي - أبو جمال');
  assert.equal(invoice.customerName,'مؤسسة وقف الواقفين');
});

test('a missing customer record keeps its historical invoice snapshot without changing IDs', () => {
  const invoice={customerId:'pt-missing',customerName:'الاسم التاريخي'};
  assert.equal(formatInvoiceCustomerDisplay(invoice,[]),'الاسم التاريخي');
});

test('existing subcustomer link still displays the canonical parent and subcustomer names', () => {
  const parties=[
    {id:'parent-1',code:'CUST-0001',name:'زبون نقدي',type:'customer',balance:0},
    {id:'sub-1',code:'SUB-0001',name:'مؤمن الدرفيل',parentPartyId:'parent-1',isSubCustomer:true,type:'customer',balance:25}
  ] as Party[];
  const invoice={customerId:'parent-1',subCustomerId:'sub-1',customerName:'زبون نقدي',subCustomerName:'قديمة'};
  assert.equal(formatInvoiceCustomerDisplay(invoice,parties),'زبون نقدي / مؤمن الدرفيل');
});

import {salesReportCustomerName} from '../src/utils/salesReportCustomer';
import {voucherPartyLabel} from '../src/utils/customerDisplayName';
import type {Invoice} from '../src/types';

test('punctuation never invents a subcustomer, even with an old display name or extra text',()=>{
  for(const name of ['جمعية قوافل الخير - غزة','أ - ب - ج','مؤسسة أ / ب - غزة','أ/ب','رام الله – البيرة']){
    const parties=[{id:'p',name}] as Party[];
    const invoice={customerId:'p',customerName:'اسم سابق',customCustomerText:'ملاحظة 0591234567'};
    assert.equal(formatInvoiceCustomerDisplay(invoice,parties),name);
    assert.equal(formatInvoiceCustomerDisplay({customerName:name}),name);
    assert.equal(salesReportCustomerName(invoice as Invoice,parties),name);
    assert.equal(voucherPartyLabel({partyId:'p',partyName:'قديم'},parties),name);
  }
});
test('only a matching linked child or explicit walk-in may add a separator',()=>{
  const name='جمعية قوافل الخير - غزة',child='مكتب - الشمال';
  const parties=[{id:'p',name},{id:'s',name:child,parentPartyId:'p',isSubCustomer:true},
    {id:'other',name:'مؤسسة أخرى'}] as Party[];
  const input={customerId:'p',customerName:name,subCustomerId:'s'};
  const expected=name+' / '+child;
  assert.equal(formatInvoiceCustomerDisplay(input,parties),expected);
  assert.equal(formatInvoiceCustomerDisplay({customerId:'s'},parties),expected);
  assert.equal(salesReportCustomerName(input as Invoice,parties),expected);
  assert.equal(voucherPartyLabel({partyId:'p',partyName:name,subCustomerId:'s'},parties),expected);
  assert.equal(formatInvoiceCustomerDisplay({...input,subCustomerId:'other'},parties),name);
  assert.equal(formatInvoiceCustomerDisplay({...input,customerId:'other'},parties),'مؤسسة أخرى');
  assert.equal(formatInvoiceCustomerDisplay({customerName:name,subCustomerName:child}),expected);
  assert.equal(formatInvoiceCustomerDisplay({customerName:expected,subCustomerName:child}),expected);
  assert.equal(formatInvoiceCustomerDisplay({customerName:name+' - [فرع/قسم: '+child+']',subCustomerName:child}),expected);
});
