import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolveDataSourceProfile,DEFAULT_WORKSPACE_ID,LOCAL_DATABASE_NAMESPACE,
 ACTIVE_DATA_SOURCE_DRIVER,URL_KEY,TOKEN_KEY,WORKSPACE_KEY} from '../src/data/activeDataSource';

const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('all existing connection modes normalize to the SAME supported gateway contract',()=>{
 const url='https://data.example.invalid';
 const secure=resolveDataSourceProfile({mode:'secure-users',apiUrl:url+'///'});
 const cloud=resolveDataSourceProfile({mode:'cloud-gateway',
  protocol:'https:',origin:url});
 const paired=resolveDataSourceProfile({mode:'paired-device',
  url:url+'/',token:'A'.repeat(32),workspace:DEFAULT_WORKSPACE_ID});
 for(const p of [secure,cloud,paired]){
  assert.equal(p.driver,ACTIVE_DATA_SOURCE_DRIVER);
  assert.equal(p.driver,'sync-gateway-v1');
  assert.equal(p.url,url);
  assert.equal(p.workspace,DEFAULT_WORKSPACE_ID);
  assert.equal(p.localNamespace,LOCAL_DATABASE_NAMESPACE);
  assert.equal(p.localNamespace,'lobnan-offline-postgres-v1',
   'renaming the local namespace would orphan offline records and the outbox');
  assert.ok(Object.isFrozen(p));
 }
 assert.equal(secure.token,'');
 assert.equal(cloud.token,'');
 assert.equal(paired.token,'A'.repeat(32));
 assert.equal(URL_KEY,'lobnan_local_sync_server_url');
 assert.equal(TOKEN_KEY,'lobnan_local_sync_device_token');
 assert.equal(WORKSPACE_KEY,'lobnan_local_sync_workspace');
});

test('source selection refuses wrong or insecure endpoints, without silently switching providers',()=>{
 assert.throws(()=>resolveDataSourceProfile({
  mode:'secure-users',apiUrl:'http://insecure.example.invalid'
 }),/SECURE_SYNC_API_MUST_USE_HTTPS/);
 assert.throws(()=>resolveDataSourceProfile({
  mode:'cloud-gateway',protocol:'http:',origin:'http://example.invalid'
 }),/CLOUD_GATEWAY_REQUIRES_HTTPS/);
 assert.throws(()=>resolveDataSourceProfile({
  mode:'paired-device',url:'file:///tmp/db',token:'B'.repeat(40)
 }),/LOCAL_SYNC_NOT_CONFIGURED/);
 assert.throws(()=>resolveDataSourceProfile({
  mode:'paired-device',url:'https://example.invalid',token:'short'
 }),/LOCAL_SYNC_NOT_CONFIGURED/);
 const workspace=resolveDataSourceProfile({
  mode:'paired-device',url:'http://localhost:4600/',
  token:'C'.repeat(32),workspace:'workspace-test'
 });
 assert.equal(workspace.workspace,'workspace-test');
 assert.equal(workspace.url,'http://localhost:4600');
});

test('there is exactly one production wiring point, used by existing AccountingProvider',()=>{
 const boot=read('src/sync-next/boot.ts');
 const factory=read('src/data/dataRuntime.ts');
 const context=read('src/context/AccountingContext.tsx');
 assert.match(boot,/createCanonicalDataRuntime\(workspaceId\)/);
 assert.match(context,/createUnifiedDataLayer/);
 assert.match(factory,/new LocalSyncDb\(workspaceId,namespace,actor\)/);
 assert.match(factory,/const scoped=secureLoginEnabled\(\)&&!legacyArchive/);
 assert.match(factory,/namespace=scoped\?await accountOfflineNamespace\(actor!\):source\.localNamespace/);
 assert.match(factory,/new LocalHttpSyncTransport\(source\.url,source\.token,workspaceId,secureLoginEnabled\(\)\?getCurrentSessionActorId\(\):undefined\)/);
 assert.match(factory,/new SyncCoordinator\(local,remote,workspaceId\)/);
 assert.match(factory,/new UnifiedRepository\(local,coordinator\)/);
 assert.match(factory,/if\(source\.workspace!==workspaceId\)throw new Error\('WORKSPACE_MISMATCH'\)/);
 assert.doesNotMatch(boot,/new LocalSyncDb\(|new SyncCoordinator\(|new LocalHttpSyncTransport\(/);
 assert.doesNotMatch(boot,/new UnifiedRepository\(/);
 assert.match(boot,/const supported=new Set<string>\(\[/);
 assert.match(boot,/await local\.initializeAuthoritativeSnapshot\(snapshot\.records,snapshot\.cursor\)/);
 assert.match(boot,/await coordinator\.start\(\)/);
 assert.match(boot,/unregister\(\)/);
});

test('source configuration is centralized without breaking existing login, pairing or Telegram paths',()=>{
 const profile=read('src/data/activeDataSource.ts');
 const transport=read('src/sync-next/httpTransport.ts');
 const telegram=read('src/services/TelegramService.ts');
 const setup=read('src/components/LocalServerSetup.tsx');
 const writer=read('src/services/localRepositoryWrites.ts');
 assert.match(profile,/secureLoginEnabled\(\)/);
 assert.match(profile,/publicSyncApiUrl\(\)/);
 assert.match(profile,/VITE_SYNC_GATEWAY_MODE/);
 assert.match(profile,/localStorage\.getItem\(URL_KEY\)/);
 assert.match(transport,/export \{URL_KEY,TOKEN_KEY,WORKSPACE_KEY,getLocalSyncConfig\} from '\.\.\/data\/activeDataSource'/);
 assert.match(telegram,/getLocalSyncConfig.*\.\.\/data\/activeDataSource/);
 assert.match(setup,/URL_KEY,TOKEN_KEY,WORKSPACE_KEY.*\.\.\/data\/activeDataSource/);
 assert.match(writer,/DURABLE_REPOSITORY_NOT_INITIALIZED/);
 assert.doesNotMatch(profile,/fetch\(|push\(|deleteDatabase|clear\(|firebase\/|firebase\.app/);
});

test('future screens may not create independent synchronization transports',()=>{
 for(const path of [
  'src/components/PosView.tsx',
  'src/components/ReceiptVouchersView.tsx',
  'src/components/PaymentVouchersView.tsx',
  'src/components/DebtClearingView.tsx'
 ]){
  const code=read(path);
  assert.doesNotMatch(code,/new\s+(?:SyncCoordinator|LocalHttpSyncTransport|LocalSyncDb)\s*\(/);
  assert.doesNotMatch(code,/from\s+['"][^'"]*dataRuntime['"]/);
 }
});
