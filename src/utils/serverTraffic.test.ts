import {test} from 'node:test';
import assert from 'node:assert/strict';
import {summarizeTraffic} from './serverTraffic';
test('official request counts are independent of local rows and estimated document totals',()=>{
 const traffic=summarizeTraffic([
  {day:'a',traffic:[{route:'head',kind:'read',success:8,failed:2,ms:100},{route:'push',kind:'write',success:1,failed:0,ms:50}]},
  {day:'b',traffic:[{route:'head',kind:'read',success:4,failed:0,ms:60}]},
  {day:'c'}
 ]);
 assert.equal(traffic.counts.read,12);
 assert.equal(traffic.counts.write,1);
 assert.equal(traffic.total,15);
 assert.equal(traffic.failed,2);
 assert.equal(traffic.samples,2);
 assert.equal(traffic.peak,11);
 assert.equal(traffic.averageMs,14);
 assert.equal(traffic.ranked[0].requests,14);
 assert.equal(summarizeTraffic([]).averageMs,null);
});
