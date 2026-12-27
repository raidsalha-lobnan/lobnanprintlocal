import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {BusinessSettings} from '../types';
import {
  GLOBAL_SETTINGS_ID, LEGACY_SETTINGS_ID,selectWorkspaceSettings,workspacePublication,
  applyWorkspaceSettings, mergeWorkspaceSettingsDraft, sharedWorkspaceSettings,
} from './workspaceSettingsSync';

const local={businessName:'محلي قديم',headerImageUrl:'data:image/png;base64,AAA',
  sqlServerConfig:{enabled:true,serverUrl:'http://127.0.0.1:3000/api',dbType:'postgres',
    dbName:'local',autoSync:false,syncIntervalMinutes:30},
  currency:'₪',logoUrl:'data:image/png;base64,BBB',
} as BusinessSettings;
const row=(id:string,value:any,version=1,pending=false)=>({id,value,version,pending});
test('canonical global record wins over imported legacy settings; never merge two conflicting global sources',()=>{
  const rows=[row(LEGACY_SETTINGS_ID,{id:LEGACY_SETTINGS_ID,businessName:'old'}),
    row(GLOBAL_SETTINGS_ID,{id:GLOBAL_SETTINGS_ID,businessName:'new'},2)];
  assert.equal(selectWorkspaceSettings(rows)?.value?.businessName,'new');
  assert.equal(selectWorkspaceSettings(rows.slice(0,1))?.id,LEGACY_SETTINGS_ID);
  assert.equal(selectWorkspaceSettings([]),undefined);
});
test('settings across two devices inherit exactly one workspace brand, currency and letterhead',()=>{
  const publicSettings={id:'global',businessName:'مطبعة ومكتبة لبنان',
    headerImageUrl:'data:image/png;base64,HEADER',logoUrl:'data:image/png;base64,LOGO',
    currency:'₪',unitsOfMeasure:[{id:'ea',name:'حبة'}],
    categories:[{id:'print',name:'مطبعة',prefix:'PRI'}]};
  const a=applyWorkspaceSettings(local,publicSettings);
  const b=applyWorkspaceSettings({...local,headerImageUrl:'',logoUrl:'',businessName:'جهاز ثانٍ'},
    publicSettings);
  assert.equal(a.headerImageUrl,b.headerImageUrl);
  assert.equal(a.logoUrl,b.logoUrl);
  assert.equal(a.businessName,b.businessName);
  assert.deepEqual(a.unitsOfMeasure,b.unitsOfMeasure);
  assert.deepEqual(a.categories,b.categories);
  assert.equal(b.sqlServerConfig?.serverUrl,local.sqlServerConfig?.serverUrl);
});
test('an offline partial edit merges only changed workspace fields and has a permanent record ID',()=>{
  const outgoing=mergeWorkspaceSettingsDraft(
    {id:'workspace-settings',headerImageUrl:'data:image/jpeg;base64,HEADER',
     businessName:'مطبعة لبنان',currency:'₪',telegramConfig:{enabled:true}},
    {currency:'$'},LEGACY_SETTINGS_ID);
  assert.equal(outgoing.id,'workspace-settings');
  assert.equal(outgoing.headerImageUrl,'data:image/jpeg;base64,HEADER');
  assert.equal(outgoing.currency,'$');
  assert.equal(outgoing.businessName,'مطبعة لبنان');
  assert.deepEqual(outgoing.telegramConfig,{enabled:true});
});
test('server missing an asset clears an old device-only image, without dropping its fallback copy',()=>{
 const value=applyWorkspaceSettings(local,{id:'global',businessName:'الشركة'});
 assert.equal(value.headerImageUrl,'');
 assert.equal(value.logoUrl,'');
 assert.equal(value.stampUrl,'');
 assert.equal(value.signatureUrl,'');
 assert.equal(local.headerImageUrl,'data:image/png;base64,AAA');
});
test('device-only SQL connection is excluded from every shared settings update',()=>{
  assert.equal('sqlServerConfig' in sharedWorkspaceSettings(local),false);
  const outgoing=mergeWorkspaceSettingsDraft({id:'global',businessName:'Main'},local);
  assert.equal('sqlServerConfig' in outgoing,false);
  assert.equal(outgoing.id,GLOBAL_SETTINGS_ID);
  const incoming=applyWorkspaceSettings(local,{id:'global',sqlServerConfig:
    {enabled:false},businessName:'الشركة الموحدة'});
  assert.equal(incoming.sqlServerConfig?.enabled,true);
  assert.equal(incoming.businessName,'الشركة الموحدة');
});
test('same-device backing localStorage is never silently uploaded during hydration',()=>{
  const source=readFileSync(new URL('../context/AccountingContext.tsx',import.meta.url),'utf8');
  assert.match(source,/selectWorkspaceSettings\(await repo\.all\('settings'\)\)/);
  assert.match(source,/createWorkspaceSettingsPatch\(base,newSettings,recordId\)/);
  assert.match(source,/await queueCanonicalChanges\(\[\{entity:'settings'/);
  assert.doesNotMatch(source,/setDoc\(doc\(db, 'settings', 'global'\), cleanDocForFirestore\(merged\)/);
  assert.doesNotMatch(source,/pushDeltaToServer\('settings', 'upsert', merged\)/);
  assert.match(source,/settings_legacy_device_backup/);
});
test('admin general settings save awaits durable outbox and prevents stale full snapshots',()=>{
  const ui=readFileSync(new URL('../components/SettingsView.tsx',import.meta.url),'utf8');
  assert.match(ui,/const accepted = await updateSettings\(\{/);
  assert.match(ui,/setSettingsSaveError/);
  assert.match(ui,/onChangeCapture=\{\(\) => setGeneralDirty\(true\)\}/);
  assert.doesNotMatch(ui,/updateSettings\(\{\s*\.\.\.settings,/);
});

test('switching from administrator to cashier removes privileged Telegram settings without losing device SQL config',()=>{
  const adminSettings={...local,telegramConfig:{enabled:true,defaultChatId:'123',botToken:'OLD_DEVICE_TOKEN'}} as BusinessSettings;
  const cashierView=applyWorkspaceSettings(adminSettings,{
    id:'global',businessName:'Central current business',headerImageUrl:'new-header'
  });
  assert.equal(cashierView.telegramConfig,undefined);
  assert.equal(cashierView.headerImageUrl,'new-header');
  assert.equal(cashierView.businessName,'Central current business');
  assert.equal(cashierView.sqlServerConfig?.serverUrl,local.sqlServerConfig?.serverUrl);
  const adminView=applyWorkspaceSettings(cashierView,{
    id:'global',telegramConfig:{enabled:true,defaultChatId:'456'}
  });
  assert.equal(adminView.telegramConfig?.defaultChatId,'456');
  assert.equal(adminView.telegramConfig?.botToken,undefined);
});

test('publication requires a committed version and matching settings, independent of unrelated invoices',()=>{
 const desired={reportHeaderHeightMm:49,reportHeaderGapMm:0,reportPaperOrientation:'landscape' as const};
 const rows=[{id:'global',version:8,value:{businessName:'Main',...desired}}];
 const change={entity:'settings' as const,id:'global',expectedVersion:7,value:null};
 assert.equal(workspacePublication([],[],desired).state,'unverified');
 assert.equal(workspacePublication([{...rows[0],version:0}],[],desired).state,'unverified');
 for(const status of ['pending','conflict','rejected'] as const){
   assert.equal(workspacePublication(rows,[{status,changes:[change]}],desired).state,status);
 }
 assert.equal(workspacePublication(rows,[],{reportHeaderHeightMm:37}).state,'different');
 assert.deepEqual(workspacePublication(rows,[{status:'pending',changes:[{...change,entity:'invoices'}]}],desired),
   {state:'confirmed',version:8});
 assert.deepEqual(workspacePublication([{...rows[0],id:'workspace-settings'}],[],desired),{state:'confirmed',version:8});
});

test('two installations converge on shared margins and do not retain device-specific legacy print values',()=>{
 const first={top:0,left:4,right:3,bottom:5},next={...first,top:10};
 const printMargins={reports:{first,next}};
 const saved={id:'global',printMargins,reportPaperOrientation:'landscape',reportHeaderHeightMm:53,reportHeaderGapMm:0};
 const other={...local,reportPaperOrientation:'portrait' as const,reportHeaderGapMm:8,reportHeaderHeightMm:25};
 const desktop=applyWorkspaceSettings(local,saved);
 const browser=applyWorkspaceSettings(other,JSON.parse(JSON.stringify(saved)));
 assert.deepEqual(browser,desktop);
 assert.equal(browser.reportHeaderGapMm,0);
 assert.equal(browser.sqlServerConfig,other.sqlServerConfig);
 const expected={printMargins:{reports:{next,first}}};
 assert.equal(workspacePublication([{id:'global',version:9,value:saved}],[],expected).state,'confirmed');
 const reset=applyWorkspaceSettings(browser,{id:'global',businessName:'Main'});
 assert.equal(reset.printMargins,undefined);
 assert.equal(reset.reportPaperOrientation,undefined);
 assert.equal(reset.reportHeaderHeightMm,undefined);
 assert.equal(reset.reportHeaderGapMm,undefined);
});

test('tax-only stamp is synced independently and never inherits the general stamp',()=>{
 const general='data:image/png;base64,GENERAL',tax='data:image/png;base64,TAX';
 const legacy=applyWorkspaceSettings({...local,taxStampUrl:'stale'},{id:'global',stampUrl:general});
 assert.equal(legacy.stampUrl,general);assert.equal(legacy.taxStampUrl,'');
 const updated=mergeWorkspaceSettingsDraft({id:'global',stampUrl:general,currency:'ILS'},{taxStampUrl:tax});
 assert.equal(updated.stampUrl,general);assert.equal(updated.taxStampUrl,tax);assert.equal(updated.currency,'ILS');
 const device=applyWorkspaceSettings(local,updated);
 assert.equal(device.taxStampUrl,tax);assert.equal(device.stampUrl,general);
 const generalUpdate=mergeWorkspaceSettingsDraft(updated,{stampUrl:'new-general'});
 assert.equal(generalUpdate.taxStampUrl,tax);
});
