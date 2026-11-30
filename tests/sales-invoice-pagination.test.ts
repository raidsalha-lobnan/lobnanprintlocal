import test from 'node:test';
import assert from 'node:assert/strict';
import {paginateSalesInvoice} from '../src/utils/paginateSalesInvoice';

test('18 short quotation rows fit on one page including totals when there is space',()=>{
  assert.deepEqual(paginateSalesInvoice(Array(18).fill(25),710,560),[18]);
});
test('longer or landscape invoices use actual row heights and reserve the final totals area',()=>{
  const rows=[70,30,70,30,70,30,70,30];
  const counts=paginateSalesInvoice(rows,200,140);
  let start=0;
  counts.forEach((count,i)=>{
    const height=rows.slice(start,start+count).reduce((a,b)=>a+b,0);
    assert.ok(height<=(i===counts.length-1?140:200));
    start+=count;
  });
  assert.equal(start,rows.length);
});
test('totals do not create an unnecessary empty final page, and no rows are lost',()=>{
  assert.deepEqual(paginateSalesInvoice([30,30,30],100,60),[2,1]);
  assert.deepEqual(paginateSalesInvoice([200],100,60),[1,0]);
  assert.deepEqual(paginateSalesInvoice([],100,60),[0]);
});
