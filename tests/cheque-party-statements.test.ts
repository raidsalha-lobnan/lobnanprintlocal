import test from 'node:test';
import assert from 'node:assert/strict';
import {generateAccountStatement} from '../src/utils/statementGenerator';
import type {Party,JournalEntry} from '../src/types';
const customer={id:'cust-a',code:'CUST-0099',name:'عميل أ',type:'customer',balance:0,openingBalance:0} as Party;
const supplier={id:'supp-a',code:'SUPP-0099',name:'مورد أ',type:'supplier',balance:0,openingBalance:0} as Party;
const entry=(id:string,kind:string,accountCode:string,debit:number,credit:number,who:string):JournalEntry=>({
 id,entryNumber:'JE-CHQ-IN-00000001-01',date:'2026-12-05',createdAt:'2026-12-05T08:00:00Z',
 description:kind,referenceType:'cheque',referenceId:'chq-1',
 lines:[
 {accountCode,accountName:'ذمم',debit,credit,counterpartyId:who,
   counterpartyType:accountCode==='1201'?'customer':'supplier'} as JournalEntry['lines'][number],
 {accountCode:'1135',accountName:'شيكات بالخزنة',debit:credit,credit:debit}
 ]
});
test('customer cheque receipt appears once as an auditable credit in customer statement, without bank leg',()=>{
 const result=generateAccountStatement({party:customer,invoices:[],purchases:[],vouchers:[],
  journalEntries:[entry('je-in-1','استلام شيك','1201',0,300,'cust-a')]});
 const lines=result.rows.filter(r=>r.referenceNumber.includes('CHQ-IN'));
 assert.equal(lines.length,1);
 assert.equal(lines[0].debit,0);
 assert.equal(lines[0].credit,300);
 assert.match(lines[0].typeLabel,/شيك/);
 assert.equal(result.totalCredit,300);
});
test('endorsed cheque party settlement appears on supplier, not on unrelated customer',()=>{
 const journal=entry('je-endorse-1','تظهير شيك','2101',300,0,'supp-a');
 const supp=generateAccountStatement({party:supplier,invoices:[],purchases:[],vouchers:[],journalEntries:[journal]});
 assert.equal(supp.rows.filter(r=>r.referenceNumber.includes('CHQ-IN')).length,1);
 assert.equal(supp.rows.find(r=>r.referenceNumber.includes('CHQ-IN'))?.debit,300);
 const cust=generateAccountStatement({party:customer,invoices:[],purchases:[],vouchers:[],journalEntries:[journal]});
 assert.equal(cust.rows.filter(r=>r.referenceNumber.includes('CHQ-IN')).length,0);
});
test('return restores customer receivable, and settled cheque cannot show bank suspense as extra movement',()=>{
 const journal=[
  entry('je-receive','استلام شيك','1201',0,100,'cust-a'),
  entry('je-return','مرتجع شيك','1201',100,0,'cust-a')
 ];
 const result=generateAccountStatement({party:customer,invoices:[],purchases:[],vouchers:[],journalEntries:journal});
 assert.equal(result.totalDebit,100);
 assert.equal(result.totalCredit,100);
 assert.equal(result.rows.filter(r=>r.referenceNumber.includes('CHQ-IN')).length,2);
});

test('foreign cheque appears as receipt in customer ILS statement with preserved original USD and exchange rate',()=>{
 const journal={...entry('je-usd-receive','استلام شيك دولاري','1201',0,360,'cust-a'),
  currency:'USD',amount:100,exchangeRate:3.6,baseAmount:360,chequeNumber:'FOREIGN-2026-123'};
 const result=generateAccountStatement({party:customer,invoices:[],purchases:[],vouchers:[],
  journalEntries:[journal]});
 const matching=result.rows.filter(r=>r.referenceNumber.includes('CHQ-IN'));
 assert.equal(matching.length,1,'one cheque row, without duplicate bank suspense');
 assert.equal(matching[0].credit,360);
 assert.equal(matching[0].debit,0);
 assert.match(matching[0].description,/100 USD/);
 assert.match(matching[0].description,/3\.6/);
 assert.match(matching[0].voucherNotes||'',/360 ₪/);
 assert.equal(matching[0].chequeNumber,'FOREIGN-2026-123');
});

test('endorsed foreign cheque uses supplier endorsement rate, not original customer receipt rate',()=>{
 const journal={...entry('je-endorse-usd','تظهير شيك','2101',370,0,'supp-a'),
  currency:'USD',amount:100,exchangeRate:3.6,baseAmount:360,endorsementExchangeRate:3.7,
  chequeNumber:'FX-END-003'};
 const result=generateAccountStatement({party:supplier,invoices:[],purchases:[],vouchers:[],
  journalEntries:[journal]});
 const lines=result.rows.filter(r=>r.referenceNumber.includes('CHQ-IN'));
 assert.equal(lines.length,1);
 assert.equal(lines[0].debit,370);
 assert.match(lines[0].description,/3\.7/);
 assert.match(lines[0].voucherNotes||'',/370 ₪/);
});
