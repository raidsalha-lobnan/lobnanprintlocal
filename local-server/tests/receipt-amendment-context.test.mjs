import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readReceiptAmendmentContext} from '../receipt-amendment-context.mjs';

const source=readFileSync(new URL('../receipt-amendment-context.mjs',import.meta.url),'utf8');
const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
const row=(entity,id,version,value)=>({
  entity,record_id:id,version,value
});
const voucher=row('vouchers','vch-1',12,{
  id:'vch-1',type:'receipt',partyId:'party-old',
  treasuryAccountCode:'CASH-1101',voucherNumber:'RCT-42'
});
const oldParty=row('parties','party-old',5,{id:'party-old',name:'old'});
const newParty=row('parties','party-new',7,{id:'party-new',name:'new'});
const oldTreasury=row('treasuries','treasury-1',9,{
  id:'treasury-1',accountCode:'CASH-1101',type:'cash_box',
  transactions:[{referenceId:'vch-1',amount:100}]
});
const newTreasury=row('treasuries','treasury-2',11,{
  id:'treasury-2',accountCode:'CASH-1102',type:'bank_account'
});
const request={voucherId:'vch-1',partyId:'party-new',treasuryAccountCode:'CASH-1102'};
const authorized=()=>({
  can:key=>['view','view_accounting','edit','create_receipt'].includes(key),
  canRead:()=>true
});
function fixture({
  voucherRecord=voucher,
  dependencies=[oldParty,newParty,oldTreasury,newTreasury],
  linked=false,
  access=authorized()
}={}){
  const queries=[];let isolation=null;
  const client={query:async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("entity='vouchers'"))return {rows:voucherRecord?[voucherRecord]:[]};
    if(sql.includes("entity='parties'"))return {rows:dependencies};
    if(sql.includes("SELECT EXISTS("))return {rows:[{linked}]};
    throw Error('UNEXPECTED_QUERY: '+sql);
  }};
  const service={withTx:async(fn,mode)=>{isolation=mode;return fn(client);}};
  return {service,access,queries,isolation:()=>isolation};
}

test('one repeatable-read context returns only voucher and four dependencies, not whole accounting database',async()=>{
  const f=fixture();
  const result=await readReceiptAmendmentContext(f.service,'workspace-alpha',f.access,request);
  assert.equal(f.isolation(),'REPEATABLE READ READ ONLY');
  assert.equal(f.queries.length,3);
  assert.deepEqual(f.queries[0].params,['workspace-alpha','vch-1']);
  assert.deepEqual(f.queries[1].params,[
    'workspace-alpha',['party-old','party-new'],['CASH-1101','CASH-1102']
  ]);
  assert.deepEqual(f.queries[2].params,['workspace-alpha','vch-1']);
  assert.equal(result.records.length,5);
  assert.equal(result.linkedJournal,false);
  assert.deepEqual(result.records.map(r=>r.entity),
    ['vouchers','parties','parties','treasuries','treasuries']);
  assert.equal(result.records[0].version,12);
  assert.equal(result.records[0].key,'vouchers\u001fvch-1');
  assert.ok(!result.records.some(r=>r.entity==='journalEntries'));
  for(const {sql} of f.queries){
    assert.match(sql,/workspace=\$1/);
    assert.doesNotMatch(sql,/INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|FOR UPDATE/i);
  }
});

test('journal protection is SQL-computed, never a journal record or client-supplied boolean',async()=>{
  const f=fixture({linked:true});
  const result=await readReceiptAmendmentContext(f.service,'w',f.access,{
    ...request,linkedJournal:false,
  });
  assert.equal(result.linkedJournal,true);
  assert.equal(result.records.length,5);
  assert.doesNotMatch(JSON.stringify(result.records),/journalEntries|ledger-line/);
});

test('same party and treasury produce exactly three unique read-only records',async()=>{
  const f=fixture({dependencies:[oldParty,oldTreasury]});
  const result=await readReceiptAmendmentContext(f.service,'w',f.access,{
    voucherId:'vch-1',partyId:'party-old',treasuryAccountCode:'CASH-1101'
  });
  assert.equal(result.records.length,3);
  assert.deepEqual(f.queries[1].params,['w',['party-old'],['CASH-1101']]);
});

test('fail closed without a view/edit/receipt permission, before any SQL query',async()=>{
  const noEdit=authorized();noEdit.can=key=>key!=='edit'&&authorized().can(key);
  const f=fixture({access:noEdit});
  await assert.rejects(
    readReceiptAmendmentContext(f.service,'w',f.access,request),
    /RECEIPT_AMENDMENT_CONTEXT_NOT_ACCESSIBLE/
  );
  assert.equal(f.queries.length,0);
});

test('an existing voucher editor with payment rights retains legacy ability to read a receipt',async()=>{
  const access=authorized();
  access.can=key=>key==='create_receipt'?false:
    key==='create_payment'?true:authorized().can(key);
  const f=fixture({access});
  const result=await readReceiptAmendmentContext(f.service,'w',f.access,request);
  assert.equal(result.records.length,5);
});

test('fail closed if any dependency belongs to an unauthorized branch',async()=>{
  const denied=authorized();denied.canRead=(entity,value)=>value?.id!=='party-new';
  const f=fixture({access:denied});
  await assert.rejects(
    readReceiptAmendmentContext(f.service,'w',f.access,request),
    /RECEIPT_AMENDMENT_CONTEXT_NOT_ACCESSIBLE/
  );
  assert.equal(f.queries.length,2,'no financial/journal query after an authorization failure');
});

test('unrelated foreign-branch treasury with the same code remains invisible and does not break a valid edit',async()=>{
  const foreign={...oldTreasury,record_id:'foreign-branch-cash',
    value:{...oldTreasury.value,id:'foreign-branch-cash',branchId:'other-branch'}};
  const access=authorized();
  access.canRead=(entity,value)=>value?.branchId!=='other-branch';
  const f=fixture({access,dependencies:[oldParty,newParty,oldTreasury,newTreasury,foreign]});
  const context=await readReceiptAmendmentContext(f.service,'w',f.access,request);
  assert.equal(context.records.length,5);
  assert.ok(!context.records.some(row=>row.id==='foreign-branch-cash'));
});

test('fail closed on missing or duplicate dependency instead of inventing a baseline',async()=>{
  for(const dependencies of [
    [oldParty,newParty,oldTreasury],
    [oldParty,newParty,oldTreasury,newTreasury,{...newTreasury,record_id:'duplicate-2'}]
  ]){
    const f=fixture({dependencies});
    await assert.rejects(
      readReceiptAmendmentContext(f.service,'w',f.access,request),
      /NOT_ACCESSIBLE|DUPLICATE_TREASURY_CODE/
    );
  }
});

test('invalid client IDs cannot reach PostgreSQL',async()=>{
  for(const bad of [
    {...request,voucherId:'abc;DROP TABLE'},
    {...request,partyId:'party/another'},
    {...request,treasuryAccountCode:'OTHER-1101'},
    {...request,voucherId:''}
  ]){
    const f=fixture();
    await assert.rejects(
      readReceiptAmendmentContext(f.service,'w',f.access,bad),
      /INVALID_RECEIPT_AMENDMENT_CONTEXT/
    );
    assert.equal(f.queries.length,0);
  }
});

test('HTTP route requires login, filters financial values, and advertises capability only with real server support',()=>{
  assert.match(server,/import \{readReceiptAmendmentContext\} from '\.\/receipt-amendment-context\.mjs'/);
  assert.match(server,/STRICT_AUTH\?\{receiptAmendmentContextVersion:1\}:\{\}/,
    'legacy token sessions must retain the existing bootstrap path');
  assert.match(server,/if\(!STRICT_AUTH\)throw new InputError\('SESSION_LOGIN_REQUIRED',401\)/);
  assert.match(server,/readReceiptAmendmentContext\(service,workspace,access,input\)/);
  assert.match(server,/records:safeSnapshot\(\{records:context\.records\},access\)\.records/);
  assert.doesNotMatch(source,/\bpool\.query\(|\bclient\.query\(\s*['"](?:INSERT|UPDATE|DELETE)/i);
});
