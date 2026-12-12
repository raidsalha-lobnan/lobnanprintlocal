import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nativeVersionDisplay} from '../src/utils/nativeVersionDisplay';

const src=()=>readFileSync(new URL('../src/components/DesktopUpdateStatus.tsx',import.meta.url),'utf8');

test('current version is the only visible badge, even immediately after a successful installation',()=>{
 const current=nativeVersionDisplay({phase:'current',currentVersion:'1.1.642'});
 const installed=nativeVersionDisplay({phase:'current',currentVersion:'1.1.642'});
 assert.deepEqual(current,installed);
 assert.equal(current.label,'v1.1.642');
 assert.equal(current.visual,'version');
 assert.equal(current.action,'check');
 assert.equal(current.disabled,false);
 const idle=nativeVersionDisplay({phase:'idle',currentVersion:'1.1.642'});
 assert.equal(idle.label,'v1.1.642');
 assert.equal(idle.visual,'version');
 assert.equal(nativeVersionDisplay({phase:'disabled',currentVersion:'1.1.642'}).action,'none');
});

test('the SAME place becomes an enabled update action only for verified ready builds',()=>{
 const view=nativeVersionDisplay({phase:'ready',currentVersion:'1.1.642',version:'1.1.643'});
 assert.equal(view.label,'تحديث إلى v1.1.643');
 assert.equal(view.visual,'update');
 assert.equal(view.action,'restart');
 assert.equal(view.disabled,false);
 const recovery=nativeVersionDisplay({phase:'install-error',currentVersion:'1.1.642',version:'1.1.643'});
 assert.equal(recovery.visual,'update');
 assert.equal(recovery.action,'restart');
});

test('checking and active downloads do not offer an unsafe install or pretend the update finished',()=>{
 const checking=nativeVersionDisplay({phase:'checking',currentVersion:'1.1.642'});
 assert.equal(checking.label,'v1.1.642');
 assert.equal(checking.visual,'checking');
 assert.equal(checking.disabled,true);
 assert.equal(checking.action,'none');
 const progress=nativeVersionDisplay({phase:'downloading',currentVersion:'1.1.642',version:'1.1.643',percent:52.6});
 assert.equal(progress.label,'تنزيل التحديث 53%');
 assert.equal(progress.visual,'progress');
 assert.equal(progress.disabled,true);
 assert.equal(progress.action,'none');
 const verifying=nativeVersionDisplay({phase:'downloading',downloadStage:'verifying',currentVersion:'1.1.642'});
 assert.equal(verifying.label,'التحقق من التحديث');
 assert.equal(verifying.action,'none');
 const restarting=nativeVersionDisplay({phase:'ready',version:'1.1.643',restartPending:true});
 assert.equal(restarting.disabled,true);
 assert.equal(restarting.action,'none');
});

test('network error keeps the version visible, allows manual recheck, and never signals new version',()=>{
 const failure=nativeVersionDisplay({phase:'error',currentVersion:'1.1.642'});
 assert.equal(failure.label,'v1.1.642');
 assert.equal(failure.visual,'error');
 assert.equal(failure.action,'check');
 assert.equal(failure.disabled,false);
});

test('native header has only one version/update control; no second installed badge or success notice',()=>{
 const code=src();
 assert.match(code,/data-testid="native-version-or-update"/);
 assert.equal((code.match(/<button\b/g)||[]).length,1,'native titlebar must use exactly one button');
 assert.doesNotMatch(code,/تم تثبيت التحديث|التطبيق محدّث/);
 assert.doesNotMatch(code,/installedVersion\?|'الإصدار المثبت فعليًا'/);
 assert.doesNotMatch(code,/<a href="https:\/\/github\.com\/raidsalha-lobnan\/lobnanprintlocal\/releases\/latest"/,
  'manual installer belongs in Help, not a second adjacent titlebar control');
 assert.match(code,/view\.action==='restart'&&api\.restartForDesktopUpdate/);
 assert.match(code,/view\.action==='check'/);
 assert.match(code,/if\(!api\?\.isElectron\)return null/);
 const help=readFileSync(new URL('../src/components/HeaderHelpMenu.tsx',import.meta.url),'utf8');
 assert.match(help,/<DesktopDownloadButton layout="help-menu"\/>/);
});
