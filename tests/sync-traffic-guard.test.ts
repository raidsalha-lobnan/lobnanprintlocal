import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('the new business command bus cannot issue network requests or start a second sync engine',()=>{
  const bus=read('src/business/businessCommandBus.ts');
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  assert.doesNotMatch(bus,/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/);
  assert.doesNotMatch(bus,/new\s+(?:LocalHttpSyncTransport|SyncCoordinator|LocalSyncDb)\s*\(/);
  assert.equal((runtime.match(/new BusinessCommandBus\(/g)||[]).length,1);
  assert.match(boot,/await commandBus\.execute\(/);
  assert.match(bus,/this\.repository\.put\(entity,id/);
  assert.match(bus,/this\.repository\.getVisibleByIds\(\[\{entity,id\}\]\)/);
  assert.doesNotMatch(bus,/this\.repository\.all\(entity\)/);
});

test('current smart sync polling cannot silently become more aggressive',()=>{
  const coordinator=read('src/sync-next/coordinator.ts');
  const transport=read('src/sync-next/httpTransport.ts');
  assert.match(transport,/headPollDelayMs\(Date\.now\(\)-lastChangedAt,hidden\(\),lastProbeFailed\)/,
    'one central watcher must use the adaptive network-read budget');
  assert.match(transport,/setTimeout\(\(\)=>\{timer=null;void probe\(\);\},delay\)/);
  assert.match(transport,/document\.addEventListener\('visibilitychange',onVisibilityChange\)/);
  assert.doesNotMatch(transport,/setInterval\(\(\)=>\{void probe\(\);\},2500\)/);
  const period=[...coordinator.matchAll(/this\.timer\s*=\s*setInterval\(\s*\(\)\s*=>\s*this\.periodicSync\(\),\s*(\d+)/g)];
  assert.equal(period.length,2,'one leader timer for each browser capability mode');
  assert.ok(period.every(m=>Number(m[1])>=30000),'queued retries keep at least 30s spacing');
  assert.match(coordinator,/shouldRunPeriodicSync\(this\.state\.pending,now-this\.lastQuietPeriodicAuditAt\)/);
  assert.match(coordinator,/manifestIntervalMs=5\*60\*1000/);
  assert.match(coordinator,/settingsIntervalMs=15_000/);
});

test('no routine whole-database download was added by business command routing',()=>{
  const boot=read('src/sync-next/boot.ts');
  const bus=read('src/business/businessCommandBus.ts');
  assert.equal((boot.match(/await remote\.fetchAuthoritativeBootstrap\(\)/g)||[]).length,1);
  assert.match(boot,/if\(status==='empty'\|\|accountRefresh\)/);
  assert.doesNotMatch(bus,/fetchAuthoritativeBootstrap|fetchCloudSnapshot|fetchRecordsById/);
  const coordinator=read('src/sync-next/coordinator.ts');
  assert.match(coordinator,/await this\.remote\.pull\(/);
  assert.match(coordinator,/await this\.local\.applyEvent\(/);
});
