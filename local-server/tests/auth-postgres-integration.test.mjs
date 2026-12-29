import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const parent=path.dirname(root);
const url='http://127.0.0.1:14577';
const origin='https://lobnan-test.example';
const env={...process.env,SYNC_AUTH_MODE:'users',
  DATABASE_URL:process.env.DATABASE_URL,
  SYNC_ALLOWED_ORIGINS:origin,SYNC_PORT:'14577',SYNC_BIND_HOST:'127.0.0.1',
  SYNC_WORKSPACE:'lobnan_main'};
function execute(file,args){
  return new Promise((resolve,reject)=>{
    const run=spawn(process.execPath,[file,...args],{env,stdio:['ignore','pipe','pipe']});
    let out='';
    run.stdout.on('data',d=>{out+=d.toString()});
    run.stderr.on('data',d=>{out+=d.toString()});
    run.once('error',reject);
    run.once('exit',code=>code===0?resolve(out):reject(Error('exit '+code+': '+out.slice(-1000))));
  });
}
const fixture={
  exportedAt:'2026-11-08T00:00:00.000Z',
  roles:[
    {id:'role-admin',code:'SYS_ADMIN',permissions:{view:true,view_invoices:true,add:true,edit:true}},
    {id:'role-cashier',code:'CASHIER',permissions:{view:true,view_pos:true,add:true,edit:false}}
  ],
  users:[
    {id:'admin-id',username:'admin',password:'test-admin-only',roleId:'role-admin',
      companyId:'comp1',defaultBranchId:'b1',allowedBranchIds:['*'],status:'active',fullName:'Owner'},
    {id:'cash-id',username:'cashier',password:'test-cashier-only',roleId:'role-cashier',
      companyId:'comp1',defaultBranchId:'b1',allowedBranchIds:['b1'],status:'active',fullName:'Worker'}
  ],
  companies:[{id:'comp1',name:'Test Company'}],
  branches:[{id:'b1',name:'One',companyId:'comp1'},{id:'b2',name:'Two',companyId:'comp1'}],
  invoices:[{id:'inv1',invoiceNumber:'INV-0001',branchId:'b1',companyId:'comp1',totalAmount:6},
    {id:'inv2',invoiceNumber:'INV-0002',branchId:'b2',companyId:'comp1',totalAmount:7}]
};
async function api(route,{token,method='GET',body,Origin=origin}={}){
  const response=await fetch(url+route,{
    method,
    headers:{
      ...(Origin?{Origin}:{}),
      ...(token?{Authorization:'Bearer '+token}:{}),
      ...(body?{'Content-Type':'application/json'}:{})
    },
    ...(body?{body:JSON.stringify(body)}:{})
  });
  let data=null;
  try{data=await response.json()}catch{}
  return {status:response.status,data,headers:response.headers};
}
test('isolated PostgreSQL server enforces login, branch ACL, no secret leakage, and invoice sequence', {timeout:120000},async t=>{
  if(!env.DATABASE_URL)throw Error('Test DATABASE_URL not configured');
  const temp=mkdtempSync(path.join(tmpdir(),'lobnan-test-'));
  const file=path.join(temp,'sample-snapshot.json');
  writeFileSync(file,JSON.stringify(fixture));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const importLog=await execute(path.join(parent,'import-legacy-snapshot.mjs'),
    [file,'--apply','--confirm-empty-workspace']);
  assert.match(importLog,/IMPORT_COMMITTED/);
  const server=spawn(process.execPath,[path.join(parent,'server.mjs')],{env,stdio:['ignore','pipe','pipe']});
  t.after(()=>server.kill('SIGTERM'));
  let ready=false;
  for(let i=0;i<75;i++){
    if(server.exitCode!==null)throw Error('API crashed unexpectedly');
    try{const r=await api('/api/v1/health',{Origin:''});if(r.status===200&&r.data.authMode==='users'){ready=true;break;}}
    catch{}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(ready,'API did not bind to local port');
  assert.equal((await api('/api/v1/bootstrap?workspace=lobnan_main')).status,401);
  assert.equal((await api('/api/v1/auth/login',{method:'POST',body:{identifier:'admin',password:'wrong'}})).status,401);
  const admin=(await api('/api/v1/auth/login',{method:'POST',
    body:{identifier:'admin',password:'test-admin-only'}}));
  assert.equal(admin.status,200);
  assert.equal(admin.data.user.id,'admin-id');
  assert.equal(Object.hasOwn(admin.data.user,'password'),false);
  const worker=(await api('/api/v1/auth/login',{method:'POST',
    body:{identifier:'cashier',password:'test-cashier-only',backgroundDeviceId:'4bcb872a-7941-4eae-98eb-154d428e173f'}}));
  assert.equal(worker.status,200);
  assert.ok(worker.data.token);
  const background=worker.data.backgroundGrant;
  assert.ok(background?.token?.startsWith('bg1.'));
  assert.equal(background.actorId,'cash-id');
  assert.equal((await api('/api/v1/bootstrap',{token:background.token})).status,403);
  assert.equal((await api('/api/v1/auth/me',{token:background.token})).status,403);
  const adminSnap=(await api('/api/v1/bootstrap?workspace=lobnan_main',{token:admin.data.token}));
  assert.equal(adminSnap.status,200);
  assert.equal(adminSnap.data.records.filter(r=>r.entity==='invoices').length,2);
  const cashierSnap=(await api('/api/v1/bootstrap?workspace=lobnan_main',{token:worker.data.token}));
  assert.equal(cashierSnap.status,200);
  assert.deepEqual(cashierSnap.data.records.filter(r=>r.entity==='invoices').map(r=>r.id),['inv1']);
  assert.equal(JSON.stringify(cashierSnap.data).includes('test-admin-only'),false);
  assert.equal(JSON.stringify(cashierSnap.data).includes('test-cashier-only'),false);
  assert.equal((await api('/api/v1/bootstrap',{token:worker.data.token,Origin:'https://attacker.example'})).status,403);
  // The bounded initial-activation API must return the identical read-only
  // projection as the original snapshot, with the same ACL and cursor.
  const workerManifest=await api('/api/v1/bootstrap/manifest',{token:worker.data.token});
  assert.equal(workerManifest.status,200);
  assert.deepEqual(workerManifest.data.cursor,cashierSnap.data.cursor);
  assert.equal(workerManifest.data.records.length,cashierSnap.data.records.length);
  assert.equal(JSON.stringify(workerManifest.data).includes('totalAmount'),false);
  assert.equal(workerManifest.data.records.some(r=>r.id==='inv2'),false);
  const workerPage=await api('/api/v1/bootstrap/records',{method:'POST',token:worker.data.token,
    body:{scope:workerManifest.data.scope,keys:workerManifest.data.records}});
  assert.equal(workerPage.status,200);
  assert.deepEqual(workerPage.data.records,cashierSnap.data.records);
  const scopeCheck=await api('/api/v1/bootstrap/scope',{token:worker.data.token});
  assert.equal(scopeCheck.data.scope,workerManifest.data.scope);
  const adminManifest=await api('/api/v1/bootstrap/manifest',{token:admin.data.token});
  assert.equal(adminManifest.status,200);
  const forbiddenKey=adminManifest.data.records.find(r=>r.id==='inv2');
  assert.ok(forbiddenKey);
  assert.equal((await api('/api/v1/bootstrap/records',{method:'POST',token:worker.data.token,
    body:{scope:workerManifest.data.scope,keys:[forbiddenKey]}})).status,409);
  assert.equal((await api('/api/v1/bootstrap/records',{method:'POST',token:worker.data.token,
    body:{scope:adminManifest.data.scope,keys:[forbiddenKey]}})).status,409);
  assert.equal((await api('/api/v1/bootstrap/manifest')).status,401);
  assert.equal((await api('/api/v1/bootstrap/manifest',{token:background.token})).status,403);
  assert.equal((await api('/api/v1/bootstrap/manifest',{token:worker.data.token,Origin:'https://attacker.example'})).status,403);

  const forbidden={
    id:'command-crossbranch-0001',workspaceId:'lobnan_main',
    changes:[{entity:'invoices',id:'new2',expectedVersion:0,
      value:{id:'new2',branchId:'b2',companyId:'comp1',totalAmount:18}}]
  };
  assert.equal((await api('/api/v1/push',{method:'POST',token:worker.data.token,body:forbidden})).status,403);
  assert.equal((await api('/api/v1/push',{method:'POST',token:background.token,body:forbidden})).status,403);
  const accepted={
    id:'command-localbranch-0001',workspaceId:'lobnan_main',
    changes:[{entity:'invoices',id:'new1',expectedVersion:0,
      value:{id:'new1',branchId:'b1',companyId:'comp1',totalAmount:18,invoiceNumber:'TEMP-new1'}}]
  };
  const push=await api('/api/v1/push',{method:'POST',token:background.token,body:accepted});
  assert.equal(push.status,200,'PostgreSQL push response: '+JSON.stringify(push.data));
  assert.equal(push.data.changes[0].value.invoiceNumber,'INV-00000003');
  const replay=await api('/api/v1/push',{method:'POST',token:worker.data.token,body:accepted});
  assert.equal(replay.status,200);
  assert.deepEqual(replay.data,push.data);
  const backgroundReplay=await api('/api/v1/push',{method:'POST',token:background.token,body:accepted});
  assert.equal(backgroundReplay.status,200);assert.deepEqual(backgroundReplay.data,push.data);
  const otherUserReplay=await api('/api/v1/push',{
    method:'POST',token:admin.data.token,body:accepted
  });
  assert.equal(otherUserReplay.status,403,'Other users cannot replay a cashier operation');
  const concurrent=[1,2].map(n=>({
    id:'concurrent-device-'+n,workspaceId:'lobnan_main',
    changes:[{entity:'invoices',id:'concurrent-inv-'+n,expectedVersion:0,
      value:{id:'concurrent-inv-'+n,branchId:'b1',companyId:'comp1',
        totalAmount:10*n,invoiceNumber:'TEMP-concurrent-'+n}}]
  }));
  const concurrentlyPosted=await Promise.all(concurrent.map(cmd=>
    api('/api/v1/push',{method:'POST',token:worker.data.token,body:cmd})));
  assert.deepEqual(concurrentlyPosted.map(x=>x.status),[200,200]);
  const official=concurrentlyPosted.map(x=>x.data.changes[0].value.invoiceNumber);
  assert.equal(new Set(official).size,2);
  assert.deepEqual([...official].sort(),['INV-00000004','INV-00000005']);
  const synced=await api('/api/v1/events?after=0',{token:worker.data.token});
  assert.equal(synced.status,200);
  // The commercial workspace provisions permanent cash parties before login.
  // Those global party events are visible to cashiers as well as authorized
  // branch invoices, and are not an extra sale/receipt posting.
  const invoiceChanges=synced.data.events.flatMap(e=>e.changes.filter(c=>c.entity==='invoices'));
  assert.equal(invoiceChanges.length,3);
  assert.ok(invoiceChanges.every(c=>c.value?.branchId==='b1'));
  const defaults=synced.data.events.flatMap(e=>e.changes.filter(c=>c.entity==='parties'));
  assert.ok(defaults.some(c=>c.value?.code==='CUST-0001'));
  assert.ok(defaults.some(c=>c.value?.code==='SUPP-0001'));

  // Server-side admin directory must reject cashiers and issue revocable accounts.
  const extraProfile={username:'integration-new-user',fullName:'Integration User',
    roleId:'role-cashier',companyId:'comp1',defaultBranchId:'b1',
    allowedBranchIds:['b1'],status:'active'};
  const directoryRequest={action:'user.upsert',requestId:'integration-user-create-0001',
    profile:extraProfile,password:'Integration-Only-Strong-Password'};
  const denied=await api('/api/v1/admin/directory',{token:worker.data.token,
    method:'POST',body:directoryRequest});
  assert.equal(denied.status,403);
  const created=await api('/api/v1/admin/directory',{token:admin.data.token,
    method:'POST',body:directoryRequest});
  assert.equal(created.status,200,JSON.stringify(created.data));
  assert.equal(Object.hasOwn(created.data.value,'password'),false);
  const duplicate=await api('/api/v1/admin/directory',{token:admin.data.token,
    method:'POST',body:directoryRequest});
  assert.equal(duplicate.data.id,created.data.id);
  const enrolled=await api('/api/v1/auth/login',{method:'POST',body:{identifier:extraProfile.username,password:directoryRequest.password,backgroundDeviceId:'4bcb872a-7941-4eae-98eb-154d428e173f'}});
  assert.equal(enrolled.status,200);
  assert.ok(enrolled.data.backgroundGrant?.token);
  const disabled=await api('/api/v1/admin/directory',{token:admin.data.token,
    method:'POST',body:{action:'user.disable',requestId:'integration-user-disable-0001',id:created.data.id}});
  assert.equal(disabled.status,200);
  assert.equal((await api('/api/v1/push',{method:'POST',token:enrolled.data.backgroundGrant.token,body:accepted})).status,401);
  const loginDisabled=await api('/api/v1/auth/login',{method:'POST',
    body:{identifier:extraProfile.username,password:directoryRequest.password}});
  assert.equal(loginDisabled.status,401);
  const roleCommand={action:'role.upsert',requestId:'integration-role-create-0001',
    profile:{code:'TEMP_AUDITOR',name:'Temporary Auditor',description:'Integration role',
      permissions:{view:true,add:false,edit:false,view_reports:true}}};
  const roleSaved=await api('/api/v1/admin/directory',{token:admin.data.token,
    method:'POST',body:roleCommand});
  assert.equal(roleSaved.status,200,JSON.stringify(roleSaved.data));
  assert.equal(roleSaved.data.entity,'roles');
  const roleRemoved=await api('/api/v1/admin/directory',{token:admin.data.token,
    method:'POST',body:{action:'role.delete',requestId:'integration-role-delete-0001',id:roleSaved.data.id}});
  assert.equal(roleRemoved.status,200,JSON.stringify(roleRemoved.data));
  assert.equal(roleRemoved.data.value,null);
  const unauthorizedRole=await api('/api/v1/admin/directory',{token:worker.data.token,
    method:'POST',body:roleCommand});
  assert.equal(unauthorizedRole.status,403);
  const o=await fetch(url+'/api/v1/bootstrap',{method:'OPTIONS',headers:{
    Origin:origin,'Access-Control-Request-Headers':'authorization,skip_zrok_interstitial',
    'Access-Control-Request-Method':'GET'
  }});
  assert.equal(o.status,204);
  assert.match(o.headers.get('access-control-allow-headers')||'',/skip_zrok_interstitial/);
  await api('/api/v1/auth/logout',{method:'POST',token:worker.data.token});
  assert.equal((await api('/api/v1/bootstrap',{token:worker.data.token})).status,401);
});
