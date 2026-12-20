import test from 'node:test';
import assert from 'node:assert/strict';
import {proveSubCustomerRepair,repairedSubCustomerValue} from '../invoice-subcustomer-repair.mjs';
import {staleSubCustomerRevision} from '../invoice-subcustomer-history.mjs';
const fixture=(paid=0)=>{
 const before={id:'sale',invoiceNumber:'INV-00000777',isOfficial:true,isAccountingPosted:true,customerId:'cash',subCustomerId:'musa',subCustomerName:'Musa',totalAmount:510,baseTotalAmount:510,paidAmount:paid,basePaidAmount:paid,items:[]};
 const current={...before,customCustomerText:'',statusHistory:[{id:'revision-clear',revisionChanges:{subCustomerId:{previous:'musa',current:null}}}]};
 const ic=(version,value)=>({entity:'invoices',id:'sale',version,value});
 const balance=(id,version,balance)=>({entity:'parties',id,version,value:{balance}});
 const priorPartyRows=[balance('musa',1,850),balance('cash',1,100)];
 const changes=[ic(2,current)];
 if(paid!==510)changes.push(balance('musa',2,850-(510-paid)),balance('cash',2,100+(510-paid)));
 return {row:{record_id:'sale',version:2,value:current},events:[{sequence:1,command_id:'create',changes:[ic(1,before)]},{sequence:2,command_id:'clear',changes}],priorPartyRows};
};
for(const paid of [0,250,510])test('historical repair uses only prior committed ownership intent and exact party deltas: paid '+paid,()=>{
 const f=fixture(paid),proof=proveSubCustomerRepair(f.row,f.events,f.priorPartyRows);
 assert.equal(proof.status,'VERIFIED');
 const next=repairedSubCustomerValue(f.row,proof,'2026-12-20T12:00:00.000Z');
 assert.equal(next.subCustomerId,undefined);assert.equal(next.subCustomerName,undefined);
 assert.equal(next.paidAmount,paid);assert.equal(next.totalAmount,510);
 assert.equal(staleSubCustomerRevision(next),false);
 assert.equal(proveSubCustomerRepair({...f.row,value:next},f.events,f.priorPartyRows).status,'NOT_A_CANDIDATE');
});
test('reject missing prior party evidence, later edits and linked documents',()=>{
 const f=fixture();
 assert.equal(proveSubCustomerRepair(f.row,f.events,[]).status,'REVIEW');
 assert.equal(proveSubCustomerRepair(f.row,f.events,f.priorPartyRows,[{id:'voucher'}]).status,'REVIEW');
 assert.equal(proveSubCustomerRepair({...f.row,version:3},f.events,f.priorPartyRows).status,'REVIEW');
 f.events[1].changes[1].value.balance=999;
 assert.equal(proveSubCustomerRepair(f.row,f.events,f.priorPartyRows).status,'REVIEW');
});
