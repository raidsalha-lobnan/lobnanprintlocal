import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import type {StoredRecord} from '../src/sync-next/types';

const make=()=>new LocalHttpSyncTransport(
  'https://safe-receipt-'+crypto.randomUUID()+'.example.invalid','',
  'lobnan_main'
);
const row=(entity:StoredRecord['entity'],id:string,value:StoredRecord['value']):StoredRecord=>
 ({entity,id,key:entity+'\u001f'+id,version:4,value});
const narrow=[
  row('vouchers','vch-1',{id:'vch-1',type:'receipt',partyId:'p1',treasuryAccountCode:'CASH-1101'}),
  row('parties','p1',{id:'p1',name:'A'}),
  row('treasuries','t1',{id:'t1',accountCode:'CASH-1101'})
];
const head=(ctx:LocalHttpSyncTransport,request:(path:string,options?:RequestInit)=>Promise<unknown>)=>{
  (ctx as any).request=request;
};

test('old PostgreSQL gateway preserves one legacy bootstrap and no capability probes',async()=>{
  const transport=make(),calls:string[]=[];
  head(transport,async path=>{
    calls.push(path);
    if(path.startsWith('head?'))return {sequence:19};
    if(path.startsWith('bootstrap?'))return {
      records:narrow,cursor:{seconds:0,nanoseconds:0,eventId:'legacy',sequence:19}
    };
    throw Error('unexpected new route');
  });
  assert.equal(await transport.head(),19);
  const result=await transport.fetchReceiptAmendmentContext('vch-1','p1','CASH-1101');
  assert.deepEqual(result.records,narrow);
  assert.equal(result.linkedJournal,undefined);
  assert.deepEqual(calls.map(p=>p.split('?')[0]),['head','bootstrap']);
});

test('server-advertised v1 uses only one bounded POST, not all-accounting bootstrap',async()=>{
  const transport=make(),calls:Array<{path:string;options?:RequestInit}>=[];
  head(transport,async(path,options)=>{
    calls.push({path,options});
    if(path.startsWith('head?'))return {sequence:20,receiptAmendmentContextVersion:1};
    if(path.startsWith('receipts/amendment-context?'))return {
      records:narrow,linkedJournal:false
    };
    throw Error('FULL_SNAPSHOT_SHOULD_NOT_BE_FETCHED');
  });
  assert.equal(await transport.head(),20);
  const result=await transport.fetchReceiptAmendmentContext('vch-1','p1','CASH-1101');
  assert.equal(result.linkedJournal,false);
  assert.deepEqual(result.records,narrow);
  assert.deepEqual(calls.map(x=>x.path.split('?')[0]),
    ['head','receipts/amendment-context']);
  assert.equal(calls[1].options?.method,'POST');
  assert.deepEqual(JSON.parse(String(calls[1].options?.body)),{
    voucherId:'vch-1',partyId:'p1',treasuryAccountCode:'CASH-1101'
  });
});

test('permission and network failures in advertised mode fail closed, never load legacy snapshot',async()=>{
  const transport=make(),calls:string[]=[];
  head(transport,async path=>{
    calls.push(path);
    if(path.startsWith('head?'))return {sequence:50,receiptAmendmentContextVersion:1};
    if(path.startsWith('receipts/amendment-context?'))
      throw Error('SESSION_LOGIN_REQUIRED');
    throw Error('ILLEGAL_FALLBACK');
  });
  await transport.head();
  await assert.rejects(transport.fetchReceiptAmendmentContext('vch-1','p1','CASH-1101'),
    /SESSION_LOGIN_REQUIRED/);
  assert.deepEqual(calls.map(p=>p.split('?')[0]),['head','receipts/amendment-context']);
});

test('invalid server response cannot be interpreted as proof of no linked journals',async()=>{
  const transport=make(),calls:string[]=[];
  head(transport,async path=>{
    calls.push(path);
    if(path.startsWith('head?'))return {sequence:51,receiptAmendmentContextVersion:1};
    if(path.startsWith('receipts/amendment-context?'))return {
      records:narrow,linkedJournal:undefined
    };
    throw Error('ILLEGAL_FALLBACK');
  });
  await transport.head();
  await assert.rejects(transport.fetchReceiptAmendmentContext('vch-1','p1','CASH-1101'),
    /INVALID_RECEIPT_AMENDMENT_CONTEXT/);
  assert.equal(calls.length,2);
});

test('capability removal in a later normal head response immediately reverts to legacy',async()=>{
  const transport=make(),calls:string[]=[];let advertised=true;
  head(transport,async path=>{
    calls.push(path);
    if(path.startsWith('head?'))return {
      sequence:10, ...(advertised?{receiptAmendmentContextVersion:1}:{})
    };
    if(path.startsWith('bootstrap?'))return {
      records:narrow,cursor:{seconds:0,nanoseconds:0,eventId:'r',sequence:10}
    };
    throw Error('ADVERTISED_ROUTE_SHOULD_NOT_BE_USED');
  });
  await transport.head();
  advertised=false;
  await transport.head();
  const snapshot=await transport.fetchReceiptAmendmentContext('vch-1','p1','CASH-1101');
  assert.equal(snapshot.linkedJournal,undefined);
  assert.deepEqual(calls.map(p=>p.split('?')[0]),['head','head','bootstrap']);
});
