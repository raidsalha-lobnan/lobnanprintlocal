import test from 'node:test';
import assert from 'node:assert/strict';
import {nextReturnNumber,validateReturnQuantity,validateReturnBundle,applyReturnClaim,claimAtomicReturn} from '../return-numbering.mjs';
const source={id:'sale',invoiceNumber:'INV-1',isAccountingPosted:true,items:[{itemId:'a',quantity:5}]};
const doc={id:'srn-1',postingVersion:2,invoiceId:'sale',returnNumber:'TEMP-SRN-srn-1',items:[{itemId:'a',quantity:2}]};
const journal={entity:'journalEntries',id:'j',expectedVersion:0,value:{referenceType:'sales_return',referenceId:doc.id,entryNumber:'JE-'+doc.returnNumber,lines:[{accountCode:'4101',debit:20,credit:0},{accountCode:'1201',debit:0,credit:20}]}};
const movement={entity:'stockMovements',id:'sm-srn-1-a',expectedVersion:0,value:{itemId:'a',referenceType:'return',referenceId:doc.id,type:'in_return',quantity:2,referenceNumber:doc.returnNumber}};
const command={changes:[{entity:'salesReturns',id:doc.id,expectedVersion:0,value:doc},journal,movement,{entity:'inventory',id:'a',expectedVersion:1,value:{stockQuantity:7}}]};
test('independent return series preserve old records and ignore other kinds',()=>{
 assert.equal(nextReturnNumber('salesReturns',['SR-2026-0004','SRN-00000006','PRN-00000099']),'SRN-00000007');
 assert.equal(nextReturnNumber('purchaseReturns',['PRN-2026-0007','SRN-00000099']),'PRN-00000008');
 assert.equal(nextReturnNumber('salesReturns',[]),'SRN-00000001');
});
test('reject concurrent excess quantities, duplicated lines, missing source',()=>{
 assert.throws(()=>validateReturnQuantity(source,[{items:[{itemId:'a',quantity:4}]}],doc),/EXCEEDS_SOURCE/);
 assert.throws(()=>validateReturnQuantity(source,[],{items:[{itemId:'a',quantity:3},{itemId:'a',quantity:3}]}),/EXCEEDS_SOURCE/);
 assert.throws(()=>validateReturnQuantity(source,[],{items:[{itemId:'b',quantity:1}]}),/EXCEEDS_SOURCE/);
});
test('reject unbalanced journal, missing stock change or wrong stock direction',()=>{
 validateReturnBundle('salesReturns',doc,command.changes);
 assert.throws(()=>validateReturnBundle('salesReturns',doc,[...command.changes.slice(0,1),...command.changes.slice(2)]),/JOURNAL_REQUIRED/);
 assert.throws(()=>validateReturnBundle('salesReturns',doc,command.changes.map(c=>c.id==='j'?{...c,value:{...c.value,lines:[{accountCode:'4101',debit:20,credit:0}]}}:c)),/UNBALANCED/);
 assert.throws(()=>validateReturnBundle('salesReturns',doc,command.changes.map(c=>c===movement?{...c,value:{...c.value,type:'out_return'}}:c)),/DIRECTION_INVALID/);
});
test('claim updates linked references only and returns exact number under lock',async()=>{
 const queries=[];
 const client={query:async(sql,args)=>{queries.push([sql,args]);if(sql.includes('record_id=$3'))return {rows:[{value:source}]};if(sql.startsWith('SELECT value FROM sync_records'))return {rows:[{value:{returnNumber:'SR-2026-0003',invoiceId:'another',items:[]}}]};if(sql.startsWith('SELECT invoice_number'))return {rows:[{code:'SRN-00000004'}]};return {rows:[]};}};
 const claim=await claimAtomicReturn(client,'w',command);
 assert.equal(claim.number,'SRN-00000005');
 assert.equal(applyReturnClaim(command.changes[0],doc,claim).returnNumber,claim.number);
 assert.equal(applyReturnClaim(movement,movement.value,claim).referenceNumber,claim.number);
 assert.equal(applyReturnClaim(journal,journal.value,claim).entryNumber,'JE-'+claim.number);
 const unrelated={referenceType:'sales_return',referenceId:'other',description:doc.returnNumber};
 assert.equal(applyReturnClaim(journal,unrelated,claim),unrelated);
 assert.ok(queries.at(-1)[0].startsWith('INSERT INTO invoice_claims'));
});
