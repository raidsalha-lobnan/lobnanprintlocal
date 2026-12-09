import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');

test('browser and phone update notification keeps Update Now clickable',()=>{
  const start=app.indexOf('{availableBuildVersion && !isPrintModalActive && (');
  assert.ok(start>0,'mandatory update notice should appear when a new build is available');
  const banner=app.slice(start,start+1250);
  assert.match(banner,/onClick=\{requestBuildUpdate\}/);
  assert.match(banner,/تحديث الآن/);
  assert.doesNotMatch(banner,/disabled=/,'button must not be disabled by current POS tab or pending sync');
});

test('requested PWA update waits for safe accounting state and then reloads',()=>{
  assert.match(app,/const requestBuildUpdate = \(\) =>/);
  assert.match(app,/setBuildUpdateRequested\(true\)/);
  assert.match(app,/buildUpdateRequested && availableBuildVersion && mayApplyBuildUpdate/);
  assert.match(app,/!hasUnsyncedChanges && localWriteCount===0 && !isPrintModalActive/);
  assert.match(app,/navigator\.serviceWorker\.addEventListener\('controllerchange', reloadOnce/);
  assert.match(app,/window\.setTimeout\(reloadOnce,3500\)/);
});
