import test from 'node:test';
import assert from 'node:assert/strict';
import {accountBootstrapScope,accountBootstrapManifest,assertAccountBootstrapDirectory,validateAccountBootstrapRequest,verifiedAccountBootstrapPage} from '../account-bootstrap-pages.mjs';

const access={profile:{id:'alice',roleId:'cashier',allowedBranchIds:['b1']},role:{id:'cashier',permissions:{view_pos:true}},admin:false};
const scope=accountBootstrapScope('lobnan_main',access);
const row=(id,version=1,value={id,totalAmount:500})=>({key:'invoices\u001f'+id,entity:'invoices',id,version,value});
test('manifest is the exact authorized projection and includes tombstone evidence without values',()=>{
 const rows=[row('first'),row('deleted',3,null)];
 const manifest=accountBootstrapManifest({records:rows,cursor:{sequence:17}},scope);
 assert.equal(manifest.records.length,2);
 assert.equal(manifest.cursor.sequence,17);
 assert.equal(JSON.stringify(manifest).includes('totalAmount'),false);
 const keys=validateAccountBootstrapRequest({scope,keys:manifest.records},scope);
 assert.deepEqual(verifiedAccountBootstrapPage(rows,keys,scope),{scope,records:rows});
});
test('scope is bound to active actor, workspace and current role/branch permissions',()=>{
 assert.notEqual(accountBootstrapScope('other',access),scope);
 assert.notEqual(accountBootstrapScope('lobnan_main',{...access,profile:{...access.profile,id:'bob'}}),scope);
 assert.notEqual(accountBootstrapScope('lobnan_main',{...access,profile:{...access.profile,allowedBranchIds:['b2']}}),scope);
 assert.notEqual(accountBootstrapScope('lobnan_main',{...access,role:{...access.role,permissions:{view_pos:false}}}),scope);
 assert.throws(()=>validateAccountBootstrapRequest({scope:'old',keys:[]},scope),/ACCOUNT_BOOTSTRAP_SCOPE_CHANGED/);
});
test('missing, inaccessible, edited, or same-version changed rows reject the entire page',()=>{
 const rows=[row('first'),row('second')];
 const manifest=accountBootstrapManifest({records:rows,cursor:{sequence:17}},scope);
 const keys=manifest.records;
 for(const changed of [[rows[0]],[rows[0],row('second',2)],[rows[0],row('second',1,{id:'second',totalAmount:501})]])
  assert.throws(()=>verifiedAccountBootstrapPage(changed,keys,scope),/ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED/);
 assert.throws(()=>validateAccountBootstrapRequest({scope,keys:[keys[0],keys[0]]},scope),/ACCOUNT_BOOTSTRAP_INVALID_PAGE/);
 assert.throws(()=>validateAccountBootstrapRequest({scope,keys:[{...keys[0],bytes:40*1024*1024}]},scope),/ACCOUNT_BOOTSTRAP_RECORD_TOO_LARGE/);
});

test('directory changed between access resolution and SQL snapshot must not issue manifest',()=>{
  const snapshot={records:[{entity:'users',id:'alice',value:access.profile},{entity:'roles',id:'cashier',value:access.role}]};
  assert.doesNotThrow(()=>assertAccountBootstrapDirectory(snapshot,'lobnan_main',access,scope));
  const changed={records:[snapshot.records[0],{...snapshot.records[1],value:{...access.role,permissions:{view_pos:false}}}]};
  assert.throws(()=>assertAccountBootstrapDirectory(changed,'lobnan_main',access,scope),/ACCOUNT_BOOTSTRAP_SCOPE_CHANGED/);
});
