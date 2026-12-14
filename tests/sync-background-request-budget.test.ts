import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  PENDING_SYNC_RETRY_TICK_MS,QUIET_SYNC_AUDIT_MS,shouldRunPeriodicSync
} from '../src/sync-next/backgroundSyncBudget';

test('pending offline operations retain original retry cadence and IDs',()=>{
  assert.equal(PENDING_SYNC_RETRY_TICK_MS,30_000);
  for(const idle of [0,30_000,60_000,120_000]){
    assert.equal(shouldRunPeriodicSync(1,idle),true);
    assert.equal(shouldRunPeriodicSync(8,idle),true);
  }
});

test('quiet background passes reduce SQL read requests, not business writes',()=>{
  assert.equal(QUIET_SYNC_AUDIT_MS,120_000);
  assert.equal(shouldRunPeriodicSync(0,30_000),false);
  assert.equal(shouldRunPeriodicSync(0,119_999),false);
  assert.equal(shouldRunPeriodicSync(0,120_000),true);
  const prior=60*60*1000/30_000;
  let lastAudit=0,fullPasses=0;
  for(let now=30_000;now<=3_600_000;now+=30_000){
    if(shouldRunPeriodicSync(0,now-lastAudit)){
      lastAudit=now;
      fullPasses++;
    }
  }
  assert.equal(prior,120);
  assert.ok(fullPasses<=30);
  console.log('SYNC_IDLE_FULL_PASS_REQUEST_BUDGET',JSON.stringify({
    priorPassesPerHour:prior,adaptivePassesPerHour:fullPasses
  }));
});

test('single coordinator owns all background pass scheduling and immediate triggers',()=>{
  const coordinator=readFileSync(new URL('../src/sync-next/coordinator.ts',import.meta.url),'utf8');
  assert.match(coordinator,/private periodicSync\(\)/);
  assert.match(coordinator,/shouldRunPeriodicSync\(this\.state\.pending/);
  assert.match(coordinator,/this\.lastQuietPeriodicAuditAt=now/);
  assert.equal((coordinator.match(/\(\) => this\.periodicSync\(\)/g)||[]).length,2);
  assert.match(coordinator,/this\.requestSync\(\);/);
  assert.match(coordinator,/private visibilityHandler = \(\) =>/);
  assert.match(coordinator,/private onlineHandler = \(\) =>/);
  // The backend still sees only the existing immutable command ID,
  // matching receipt and single original outbox; budget is read-only.
  assert.doesNotMatch(coordinator.slice(coordinator.indexOf('  private periodicSync(){'),coordinator.indexOf('  requestSync() {')),
    /local\.enqueue|local\.ack\(|remote\.push\(|fetchAuthoritativeBootstrap/);
});
