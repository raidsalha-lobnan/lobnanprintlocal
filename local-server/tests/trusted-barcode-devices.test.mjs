import test from 'node:test';
import assert from 'node:assert/strict';
import {TrustedBarcodeDevices} from '../trusted-barcode-devices.mjs';

function fixture(){
  const records=new Map();
  const pool={async query(sql,args=[]){
    if(sql.includes('CREATE TABLE'))return {rows:[],rowCount:0};
    const [workspace,a,b,c,d]=args;
    if(sql.includes('count(*)::integer'))
      return {rows:[{total:[...records.values()].filter(x=>x.workspace===workspace&&x.owner_id===a).length}]};
    if(sql.startsWith('INSERT')){
      records.set(a,{workspace,device_id:a,owner_id:b,label:c,token_sha256:d,createdAt:new Date(),lastSeen:new Date()});
      return {rows:[],rowCount:1};
    }
    if(sql.startsWith('SELECT device_id,owner_id,label')){
      const row=records.get(a);
      return {rows:row&&row.workspace===workspace&&row.token_sha256===b?[row]:[],rowCount:row?1:0};
    }
    if(sql.startsWith('UPDATE')){
      const row=records.get(a);if(row)row.lastSeen=new Date();
      return {rows:[],rowCount:row?1:0};
    }
    if(sql.startsWith('SELECT device_id AS')){
      return {rows:[...records.values()].filter(x=>x.workspace===workspace&&x.owner_id===a).map(x=>({
        id:x.device_id,name:x.label,createdAt:x.createdAt,lastSeen:x.lastSeen
      }))};
    }
    if(sql.startsWith('DELETE')){
      const row=records.get(b);
      if(row?.workspace===workspace&&row.owner_id===a){records.delete(b);return {rows:[{device_id:b}],rowCount:1};}
      return {rows:[],rowCount:0};
    }
    throw Error('unexpected query: '+sql.slice(0,100));
  }};
  return {pool,records};
}
const rejects=(fn,code)=>assert.rejects(fn,e=>e.message===code);

test('barcode trust persists only as a SHA256 hash and never yields accounts data',async()=>{
  const {pool,records}=fixture();
  const original=new TrustedBarcodeDevices(pool,'lobnan_main');
  await original.prepare();
  const saved=await original.enroll('cashier-a','هاتف المخزن');
  assert.ok(saved.trustedDeviceToken.length>=40);
  const stored=records.get(saved.trustedDeviceId);
  assert.equal(stored.owner_id,'cashier-a');
  assert.notEqual(stored.token_sha256,saved.trustedDeviceToken);
  assert.match(stored.token_sha256,/^[0-9a-f]{64}$/);
  const afterRestart=new TrustedBarcodeDevices(pool,'lobnan_main');
  const found=await afterRestart.authenticate(saved.trustedDeviceId,saved.trustedDeviceToken);
  assert.equal(found.owner_id,'cashier-a');
  await rejects(()=>afterRestart.authenticate(saved.trustedDeviceId,'wrong-secret-value-for-other-device-00000000'),'BARCODE_TRUST_REVOKED');
  const list=await afterRestart.list('cashier-a');
  assert.equal(list.devices.length,1);
  assert.ok(!JSON.stringify(list).includes(saved.trustedDeviceToken));
  await afterRestart.touch(saved.trustedDeviceId);
  assert.equal((await afterRestart.forget('cashier-b',saved.trustedDeviceId)).ok,false);
  assert.equal((await afterRestart.forget('cashier-a',saved.trustedDeviceId)).ok,true);
  await rejects(()=>afterRestart.authenticate(saved.trustedDeviceId,saved.trustedDeviceToken),'BARCODE_TRUST_REVOKED');
});

test('self-forget revokes durable credential and is scoped to the original cashier',async()=>{
  const {pool}=fixture(),store=new TrustedBarcodeDevices(pool,'test');
  const a=await store.enroll('cashier-a','A'),b=await store.enroll('cashier-b','B');
  const actor=await store.forgetSelf(a.trustedDeviceId,a.trustedDeviceToken);
  assert.equal(actor.owner_id,'cashier-a');
  assert.equal((await store.list('cashier-a')).devices.length,0);
  assert.equal((await store.list('cashier-b')).devices.length,1);
  await rejects(()=>store.authenticate(b.trustedDeviceId,a.trustedDeviceToken),'BARCODE_TRUST_REVOKED');
});
