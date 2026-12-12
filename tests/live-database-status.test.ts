import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('bottom database status never presents navigator.onLine as database connectivity',()=>{
  const status=read('src/components/DesktopStatusBar.tsx');
  const section=status.split('{/* Live SQL health, pending outbox and confirmed sync are independent. */}')[1]?.split('{/* Panel 5: Google Drive Automated Backup Status */}')[0];
  assert.ok(section,'must have verified SQL status panel');
  assert.match(status,/checkSyncHealth\(\)/);
  assert.match(status,/serverHealth/);
  assert.match(section,/effectiveHealth==='healthy'/);
  assert.match(section,/syncCoordinatorState\.running/);
  assert.match(section,/waiting>0/);
  assert.match(section,/conflicts>0/);
  assert.match(section,/archived>0/);
  assert.match(section,/lastConfirmed/);
  assert.doesNotMatch(section,/isOnline\s*\?\s*\(/);
  assert.doesNotMatch(section,/Google Drive & Server Hub/);
  assert.match(status,/database_unreachable:'PostgreSQL: لا تستجيب'/);
  assert.match(status,/unverified:'PostgreSQL: غير متحقق منها'/);
});

test('green health requires server SQL SELECT proof and never assumes a legacy health response is green',()=>{
  const server=read('local-server/server.mjs');
  const health=read('src/services/syncHealthCheck.ts');
  assert.match(server,/SELECT 1 AS ready/);
  assert.match(server,/query_timeout:2000/);
  assert.match(server,/database='unreachable'/);
  assert.match(server,/database='connected'/);
  assert.match(health,/reply\.database==='connected'/);
  assert.match(health,/reply\.database==='unreachable'/);
  assert.match(health,/return 'unverified'/);
});

test('local SQLite is periodically checked by a live SQL read, not an existence flag',()=>{
  const main=read('electron/main.cjs');
  const storage=read('electron/storage.cjs');
  const display=read('src/components/DesktopStorageStatus.tsx');
  assert.match(main,/nativeDb\.healthCheck\(\)/);
  assert.match(storage,/SELECT installation_id,schema_version FROM desktop_identity/);
  assert.match(display,/getStorageInfo\(\)/);
  assert.match(display,/setInterval/);
  assert.match(display,/setError\(true\)/);
});
