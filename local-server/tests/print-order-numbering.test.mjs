import test from 'node:test';
import assert from 'node:assert/strict';
import {claimPrintOrderNumber} from '../print-order-numbering.mjs';
test('new offline tickets retain their identity and get one server sequence; retry requires the same business ID',async()=>{
 const queries=[];
 const client={query:async(sql,params)=>{
  queries.push({sql,params});
  if(sql.startsWith('SELECT last_number'))return {rows:[{last_number:'41'}]};
  if(sql.includes('SELECT record_id'))return {rows:[]};
  if(sql.startsWith('INSERT INTO print_order_claims'))return {rowCount:1};
  if(sql.startsWith('UPDATE print_order_sequences'))return {rowCount:1};
  throw Error('UNEXPECTED_QUERY:'+sql);
 }};
 const input={id:'job-abcdef',createdAt:'2026-12-13',orderNumber:'TEMP-JOB-job-abcdef'};
 const official=await claimPrintOrderNumber(client,'ws1',input.id,input);
 assert.equal(official.id,input.id);
 assert.equal(official.orderNumber,'JOB-2026-0042');
 assert.equal(official.tempOrderNumber,input.orderNumber);
 assert.equal(input.orderNumber,'TEMP-JOB-job-abcdef');
 assert.equal(queries.filter(q=>q.sql.startsWith('UPDATE print_order_sequences')).length,1);
});
test('bad client-selected serial cannot impersonate another reserved claim',async()=>{
 const client={query:async(sql)=>{
  if(sql.startsWith('SELECT last_number'))return {rows:[{last_number:9}]};
  if(sql.includes('SELECT record_id'))return {rows:[]};
  if(sql.startsWith('INSERT INTO print_order_claims'))return {rowCount:0};
  throw Error('UNEXPECTED_SQL');
 }};
 await assert.rejects(claimPrintOrderNumber(client,'ws1','job-new',{
  id:'job-new',orderNumber:'JOB-2026-0010',createdAt:'2026-12-13'
 }),/PRINT_ORDER_NUMBER_ALREADY_RESERVED/);
 await assert.rejects(claimPrintOrderNumber(client,'ws1','job-new',{
  id:'job-new',orderNumber:'TEMP-JOB-other',createdAt:'2026-12-13'
 }),/PRINT_ORDER_NUMBER_INVALID/);
});
