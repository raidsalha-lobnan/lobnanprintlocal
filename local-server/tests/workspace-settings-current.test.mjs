import test from 'node:test';
import assert from 'node:assert/strict';
import {currentWorkspaceSettings} from '../workspace-settings-current.mjs';

const identity={id:'global',businessName:'New shared business',
  headerImageUrl:'data:image/png;base64,SHARED_HEADER',
  telegramConfig:{enabled:true,botToken:'SERVER_ONLY_TOKEN',defaultChatId:'10'},
  sqlServerConfig:{serverUrl:'http://device-only'}};
function mock(rows){
  const seen=[];
  const pool={async query(sql,params){
    seen.push({sql,params});
    return {rows:rows(params)};
  }};
  return {pool,seen};
}
test('shared settings prefer canonical global and redact private fields',async()=>{
  const {pool,seen}=mock(()=>[{record_id:'global',version:'8',shared_value:identity}]);
  const data=await currentWorkspaceSettings(pool,'lobnan_main',{
    canRead:()=>true,can:()=>true
  });
  assert.equal(data.id,'global');
  assert.equal(data.version,8);
  assert.equal(data.record.key,'settings\u001fglobal');
  assert.equal(data.record.value.headerImageUrl,identity.headerImageUrl);
  assert.equal(data.record.value.businessName,identity.businessName);
  assert.equal(data.record.value.telegramConfig.botToken,undefined);
  assert.equal(data.record.value.sqlServerConfig,undefined);
  assert.deepEqual(seen[0].params,['lobnan_main','',0]);
  assert.match(seen[0].sql,/record_id='global' THEN 0 ELSE 1/);
});
test('unchanged version never returns the header or bot token again',async()=>{
  const {pool,seen}=mock(()=>[{record_id:'global',version:8,shared_value:null}]);
  const data=await currentWorkspaceSettings(pool,'lobnan_main',{
    canRead:()=>true,can:()=>true
  },{id:'global',version:8});
  assert.deepEqual(data,{id:'global',version:8,unchanged:true});
  assert.deepEqual(seen[0].params,['lobnan_main','global',8]);
});
test('historical settings id is fallback only and staff sees public branding',async()=>{
  const {pool}=mock(()=>[{record_id:'workspace-settings',version:3,shared_value:{
    ...identity,id:'workspace-settings'
  }}]);
  const data=await currentWorkspaceSettings(pool,'lobnan_main',{
    canRead:()=>true,can:()=>false
  });
  assert.equal(data.record.id,'workspace-settings');
  assert.equal(data.record.value.headerImageUrl,identity.headerImageUrl);
  assert.equal(data.record.value.telegramConfig,undefined);
});
test('permission denial and no-record state never expose settings',async()=>{
  const {pool}=mock(()=>[{record_id:'global',version:8,shared_value:identity}]);
  await assert.rejects(
    currentWorkspaceSettings(pool,'lobnan_main',{canRead:()=>false}),
    /SETTINGS_READ_PERMISSION_DENIED/
  );
  const empty=mock(()=>[]);
  assert.deepEqual(await currentWorkspaceSettings(empty.pool,'lobnan_main',{
    canRead:()=>true
  }),{id:null,version:0,record:null});
});
