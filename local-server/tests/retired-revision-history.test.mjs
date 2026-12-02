import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyRetiredRevisionHistory} from '../retired-revision-history.mjs';

const date='2026-11-04',postedAt='2026-11-08T12:21:34.886Z',stamp=Date.parse(postedAt);
const invoiceId='inv-original',saleId='je-'+stamp+'-sale',costId='je-'+stamp+'-cost',stock1='sm-'+stamp+'-a',stock2='sm-'+stamp+'-b';
const base={id:invoiceId,invoiceNumber:'INV-1',isOfficial:true,isAccountingPosted:true,date,postedAt,customerId:'party',currency:'ILS',exchangeRate:1,paidAmount:0,basePaidAmount:0,paymentMethod:'credit',taxAmount:0,discountTotal:0};
const item=(itemId,quantity,unitPrice)=>({itemId,category:'print_raw',quantity,unitPrice,total:quantity*unitPrice,discount:0,tax:0});
const line=(accountCode,debit,credit)=>({accountCode,debit,credit});
const change=(entity,value,version=1)=>({entity,id:value.id,value,version});
const record=c=>({record_id:c.id,version:c.version,value:c.value});
const event=(sequence,command_id,changes)=>({sequence,command_id,committed_at:new Date(stamp+sequence*100),changes});
function fixture(){
 const original={...base,totalAmount:50,baseTotalAmount:50,subtotal:50,items:[item('a',4,5),item('b',3,10)]};
 const invoice={...base,totalAmount:40,baseTotalAmount:40,subtotal:40,items:[item('a',2,5),item('b',3,10)]};
 const sale={id:saleId,referenceType:'pos_invoice',referenceId:invoiceId,date,lines:[line('1201',50,0),line('4101',0,50)]};
 const cost={id:costId,referenceType:'cogs',referenceId:invoiceId,date,lines:[line('5101',7,0),line('1301',0,7)]};
 const stock=(id,itemId,quantity)=>({id,itemId,quantity,unitPrice:1,totalValue:quantity,balanceBefore:20,balanceAfter:20-quantity,type:'out_sale',referenceType:'pos_invoice',referenceNumber:'INV-1',date});
 const m1=stock(stock1,'a',4),m2=stock(stock2,'b',3);
 const correction={referenceId:invoiceId,referenceType:'invoice_correction',correctionGroupId:'revision-cmd',approvedRevision:true,internalCorrection:true,date};
 const jr={...correction,id:'jr-revenue',correctionKind:'revenue',lines:[line('4101',10,0),line('1201',0,10)]};
 const jc={...correction,id:'jr-cogs',correctionKind:'cogs',lines:[line('1301',2,0),line('5101',0,2)]};
 const mr={...correction,id:'mr',sourceInvoiceId:invoiceId,referenceNumber:'INV-1',type:'in_adjustment',itemId:'a',quantity:2,unitPrice:1,totalValue:2,balanceBefore:16,balanceAfter:18};
 const initial=event(12,'original-invoice',[change('invoices',original,2)]);
 const revision=event(40,'cmd',[change('invoices',invoice,3),change('journalEntries',jr),change('journalEntries',jc),change('stockMovements',mr)]);
 const e1=event(13,'original-stock-a',[change('stockMovements',m1)]),e2=event(14,'original-stock-b',[change('stockMovements',m2)]);
 const retired=event(80,'retire-legacy-stock-history-20261115-001',[{entity:'stockMovements',id:stock1,version:2,value:null},{entity:'stockMovements',id:stock2,version:2,value:null}]);
 return {invoice,journals:[sale,cost,jr,jc].map(v=>record(change('journalEntries',v))),movements:[record(change('stockMovements',mr))],invoiceEvents:[initial,revision],originalEvents:[event(10,'sale',[change('journalEntries',sale)]),event(11,'cost',[change('journalEntries',cost)]),initial,e1,e2],movementEvents:[e1,e2,retired],tombstones:[{record_id:stock1,version:2,value:null},{record_id:stock2,version:2,value:null}]};
}
test('retired original stock history reconciles exact initial and revised documents without resurrecting movements',()=>{
 const f=fixture(),before=structuredClone(f);
 const p=verifyRetiredRevisionHistory(f);
 assert.equal(p.kind,'retired_history_documentary');assert.equal(p.originalCost,7);assert.equal(p.totalCost,5);
 assert.equal(p.retiredMovementsRestored,false);assert.equal(p.inventoryCountVerified,false);
 assert.deepEqual(f,before);
});
test('retired history closes only with unchanged original events, approved correction and matching tombstones',()=>{
 for(const tamper of [
  f=>{f.tombstones[0].value={id:stock1}},
  f=>{f.movementEvents.at(-1).command_id='unrelated-delete'},
  f=>{f.movementEvents.at(-1).changes[0].version=3},
  f=>{f.originalEvents[3].changes[0].value.quantity=9},
  f=>{f.journals[3].value.lines[0].debit=3},
  f=>{f.invoice.items[0].quantity=1},
  f=>{f.movements[0].value.balanceAfter=17},
  f=>{f.originalEvents[3].sequence=16},
  f=>{f.returns=[{id:'return'}]}
 ]){const f=fixture();tamper(f);assert.throws(()=>verifyRetiredRevisionHistory(f));}
});

test('periodic audit reopens the case if archived evidence changes; no metadata writes needed',async()=>{
 const {assessInvoiceCostEvidence}=await import('../invoice-integrity-repair-audit.mjs');
 const f=fixture(),data={invoices:[{record_id:invoiceId,version:3,value:f.invoice}],journalEntries:f.journals,stockMovements:f.movements};
 assert.equal(assessInvoiceCostEvidence(data).counts.review,1);
 data.retiredRevisionEvidence=new Map([[invoiceId,{invoiceEvents:f.invoiceEvents,originalEvents:f.originalEvents,movementEvents:f.movementEvents,tombstones:f.tombstones}]]);
 const closed=assessInvoiceCostEvidence(data);
 assert.equal(closed.counts.verified,1);assert.equal(closed.unresolvedMissing,0);
 assert.equal(closed.cases[0].reason,'VERIFIED_RETIRED_REVISION_DOCUMENTARY_HISTORY');
 f.tombstones[0].version=99;
 assert.equal(assessInvoiceCostEvidence(data).counts.review,1);
 assert.equal(assessInvoiceCostEvidence(data).unresolvedMissing,1);
});
