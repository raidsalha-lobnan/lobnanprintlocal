import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  headPollDelayMs,HEAD_POLL_ACTIVE_MS,HEAD_POLL_IDLE_MS,
  HEAD_POLL_LONG_IDLE_MS,HEAD_POLL_HIDDEN_MS,HEAD_POLL_ERROR_MS
} from '../src/sync-next/headPollBudget';

function countHeadRequestsForOneIdleHour(hidden=false):number{
  let elapsed=0,requests=0;
  while(elapsed<60*60*1000){
    requests++;
    elapsed+=headPollDelayMs(elapsed,hidden,false);
  }
  return requests;
}

test('active foreground watcher stays responsive but long idle costs fewer READ operations',()=>{
  assert.equal(headPollDelayMs(0,false),HEAD_POLL_ACTIVE_MS);
  assert.equal(headPollDelayMs(59_999,false),HEAD_POLL_ACTIVE_MS);
  assert.equal(headPollDelayMs(60_000,false),HEAD_POLL_IDLE_MS);
  assert.equal(headPollDelayMs(299_999,false),HEAD_POLL_IDLE_MS);
  assert.equal(headPollDelayMs(300_000,false),HEAD_POLL_LONG_IDLE_MS);
  assert.ok(HEAD_POLL_ACTIVE_MS>=2_500);
  assert.ok(HEAD_POLL_IDLE_MS>HEAD_POLL_ACTIVE_MS);
  assert.ok(HEAD_POLL_LONG_IDLE_MS>HEAD_POLL_IDLE_MS);
  assert.ok(HEAD_POLL_LONG_IDLE_MS<=15_000,
    'visible users must see other devices changes within at most 15 s + network');
});

test('read request count declines during an hour with no remote changes',()=>{
  const baseline=60*60*1000/2_500;
  const quiet=countHeadRequestsForOneIdleHour(false);
  const hidden=countHeadRequestsForOneIdleHour(true);
  assert.equal(baseline,1440);
  assert.ok(quiet<baseline/4,'at least 75% fewer idle /head reads');
  assert.ok(hidden<quiet,'background tab further reduces SQL reads');
  console.log('SYNC_HEAD_READ_REQUEST_BUDGET',JSON.stringify({
    priorFixedReadsPerHour:baseline,adaptiveVisibleReadsPerHour:quiet,
    adaptiveHiddenReadsPerHour:hidden
  }));
});

test('hidden/offline error backoff does not accelerate read operations',()=>{
  assert.equal(headPollDelayMs(0,true),HEAD_POLL_HIDDEN_MS);
  assert.equal(headPollDelayMs(600_000,true,true),HEAD_POLL_HIDDEN_MS);
  assert.equal(headPollDelayMs(0,false,true),HEAD_POLL_ERROR_MS);
  assert.equal(headPollDelayMs(-1,false),HEAD_POLL_ACTIVE_MS);
  assert.equal(headPollDelayMs(NaN,false),HEAD_POLL_ACTIVE_MS);
});

test('only the existing transport watcher uses the budget, with immediate resume and stop cleanup',()=>{
  const transport=readFileSync(new URL('../src/sync-next/httpTransport.ts',import.meta.url),'utf8');
  assert.match(transport,/watchLatest\(onChanged:/);
  assert.match(transport,/headPollDelayMs\(Date\.now\(\)-lastChangedAt,hidden\(\),lastProbeFailed\)/);
  assert.match(transport,/void probe\(\);/);
  assert.match(transport,/document\.addEventListener\('visibilitychange',onVisibilityChange\)/);
  assert.match(transport,/document\.removeEventListener\('visibilitychange',onVisibilityChange\)/);
  assert.match(transport,/if\(timer!==null\)clearTimeout\(timer\)/);
  const watcher=transport.slice(transport.indexOf('  watchLatest(onChanged:'));
  assert.doesNotMatch(watcher,/this\.request\('push/);
  assert.doesNotMatch(watcher,/local\.enqueue\(/);
});
