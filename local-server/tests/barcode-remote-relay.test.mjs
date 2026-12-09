import test from 'node:test';
import assert from 'node:assert/strict';
import {RemoteBarcodeRelay} from '../barcode-remote-relay.mjs';

function fixture(){
  let now=1700000000000,seq=0;
  const relay=new RemoteBarcodeRelay({
    now:()=>now,
    random:bytes=>'X'+String(++seq).padStart(32,'0')+'Z'.repeat(bytes>20?16:0)
  });
  return {relay,advance:ms=>{now+=ms}};
}
const deny=(fn,code)=>assert.throws(fn,error=>error.message===code);

test('owner must pair a temporary phone using a one-time scoped capability',()=>{
  const {relay}=fixture();
  const s=relay.start('cash-id');
  assert.ok(s.pairCode.length>40);
  deny(()=>relay.join('INVALID','phone'), 'BARCODE_PAIR_INVALID');
  const p=relay.join(s.pairCode,'مساحة التصوير 1','10.0.0.2');
  assert.ok(p.deviceToken.length>40);
  assert.equal(relay.ownerEvents('cash-id',s.sessionId,0).devices.length,1);
  deny(()=>relay.ownerEvents('other-owner',s.sessionId), 'BARCODE_SESSION_OWNER_REQUIRED');
  deny(()=>relay.scan({...p,deviceToken:'totally-wrong-device-token-1234567',scanId:'scan000000000001',code:'12345'}),'BARCODE_DEVICE_UNAUTHORIZED');
  assert.equal(Object.keys(p).includes('pairCode'),false);
});

test('one scan is delivered once; safe feedback is visible only to its device',()=>{
  const {relay}=fixture();
  const s=relay.start('cash-id'),a=relay.join(s.pairCode,'Phone A');
  const b=relay.join(s.pairCode,'Phone B');
  const scan={...a,scanId:'scan000000000001',code:'001234567890'};
  assert.equal(relay.scan(scan).accepted,true);
  assert.equal(relay.scan(scan).duplicate,true);
  const events=relay.ownerEvents('cash-id',s.sessionId,0).events.filter(e=>e.kind==='scan');
  assert.equal(events.length,1);
  assert.equal(events[0].code,'001234567890');
  relay.acknowledge('cash-id',s.sessionId,{deviceId:a.deviceId,scanId:scan.scanId,ok:true,itemName:'قلم أزرق'});
  const aEvents=relay.deviceEvents(s.sessionId,a.deviceId,a.deviceToken,0).events;
  const bEvents=relay.deviceEvents(s.sessionId,b.deviceId,b.deviceToken,0).events;
  assert.equal(aEvents.length,1);
  assert.equal(aEvents[0].itemName,'قلم أزرق');
  assert.equal(bEvents.length,0);
});

test('barcode details stay constrained and rate-limited without any posting APIs',()=>{
  const {relay,advance}=fixture();
  const s=relay.start('cash-id'),d=relay.join(s.pairCode,'Phone');
  deny(()=>relay.scan({...d,scanId:'scan000000000001',code:'A'.repeat(129)}),'BARCODE_SCAN_INVALID');
  deny(()=>relay.scan({...d,scanId:'scan000000000001',code:'INV\n123'}),'BARCODE_SCAN_INVALID');
  assert.equal(relay.scan({...d,scanId:'scan000000000001',code:'00123'}).accepted,true);
  deny(()=>relay.scan({...d,scanId:'scan000000000002',code:'00124'}),'BARCODE_SCAN_RATE_LIMIT');
  advance(150);
  assert.equal(relay.scan({...d,scanId:'scan000000000002',code:'00124'}).accepted,true);
});

test('old QR pairing expires, owner disappearance blocks scans and revoke is immediate',()=>{
  const {relay,advance}=fixture();
  const s=relay.start('cash-id');
  const d=relay.join(s.pairCode,'Phone');
  advance(3*60*1000+50);
  deny(()=>relay.join(s.pairCode,'Late phone'),'BARCODE_PAIR_EXPIRED');
  deny(()=>relay.scan({...d,scanId:'scan000000000001',code:'00123'}),'BARCODE_OWNER_OFFLINE');
  const fresh=relay.refresh('cash-id',s.sessionId);
  assert.notEqual(fresh.pairCode,s.pairCode);
  assert.equal(relay.scan({...d,scanId:'scan000000000002',code:'00123'}).accepted,true);
  assert.deepEqual(relay.revoke('cash-id',s.sessionId,d.deviceId),{ok:true});
  deny(()=>relay.scan({...d,scanId:'scan000000000003',code:'00123'}),'BARCODE_DEVICE_UNAUTHORIZED');
});

test('WebRTC signalling stays device-scoped, not an inventory or account channel',()=>{
  const {relay}=fixture();
  const s=relay.start('cash-id'),a=relay.join(s.pairCode,'Phone A'),b=relay.join(s.pairCode,'Phone B');
  const offer={type:'offer',sdp:'v=0\r\nm=application'};
  relay.ownerSignal('cash-id',s.sessionId,a.deviceId,offer);
  assert.equal(relay.deviceEvents(s.sessionId,a.deviceId,a.deviceToken,0).events[0].kind,'signal');
  assert.equal(relay.deviceEvents(s.sessionId,b.deviceId,b.deviceToken,0).events.length,0);
  relay.deviceSignal(s.sessionId,a.deviceId,a.deviceToken,{type:'answer',sdp:'v=0'});
  assert.equal(relay.ownerEvents('cash-id',s.sessionId,0).events.find(e=>e.kind==='signal').deviceId,a.deviceId);
  deny(()=>relay.deviceSignal(s.sessionId,a.deviceId,a.deviceToken,{type:'account-balance',records:[{amount:100}]}),'BARCODE_SIGNAL_INVALID');
});

test('closing bridge revokes all phones and deletes all pending codes',()=>{
  const {relay}=fixture(),s=relay.start('cash-id'),d=relay.join(s.pairCode,'Phone');
  relay.close('cash-id',s.sessionId);
  deny(()=>relay.deviceEvents(s.sessionId,d.deviceId,d.deviceToken),'BARCODE_SESSION_EXPIRED');
  deny(()=>relay.ownerEvents('cash-id',s.sessionId),'BARCODE_SESSION_EXPIRED');
});

test('trusted phone resumes safely after cashier restarts its temporary session',()=>{
  const {relay}=fixture(),session=relay.start('cash-id');
  const phone=relay.join(session.pairCode,'Phone A');
  relay.markTrusted(phone.sessionId,phone.deviceId,phone.deviceToken,'trusted-phone-a');
  assert.equal(relay.trustedDeviceFor('cash-id',phone.sessionId,phone.deviceId),'trusted-phone-a');
  relay.leave(phone.sessionId,phone.deviceId,phone.deviceToken);
  const resumed=relay.attachTrusted('cash-id','trusted-phone-a','Phone A');
  assert.equal(resumed.sessionId,session.sessionId);
  assert.notEqual(resumed.deviceToken,phone.deviceToken);
  deny(()=>relay.deviceEvents(phone.sessionId,phone.deviceId,phone.deviceToken),'BARCODE_DEVICE_UNAUTHORIZED');
  assert.equal(relay.ownerEvents('cash-id',session.sessionId).devices[0].trustedDeviceId,'trusted-phone-a');
  relay.close('cash-id',session.sessionId);
  deny(()=>relay.attachTrusted('cash-id','trusted-phone-a','Phone A'),'BARCODE_OWNER_OFFLINE');
  const next=relay.start('cash-id');
  const again=relay.attachTrusted('cash-id','trusted-phone-a','Phone A');
  assert.equal(again.sessionId,next.sessionId);
  relay.detachTrusted('cash-id','trusted-phone-a');
  deny(()=>relay.scan({...again,scanId:'scan000000000001',code:'123'}),'BARCODE_DEVICE_UNAUTHORIZED');
});

test('repeated trusted resume cannot accumulate ghost devices',()=>{
  const {relay}=fixture(),session=relay.start('cash-id');
  const first=relay.attachTrusted('cash-id','trusted-phone-b','Phone B');
  const second=relay.attachTrusted('cash-id','trusted-phone-b','Phone B');
  assert.equal(relay.ownerEvents('cash-id',session.sessionId).devices.length,1);
  deny(()=>relay.deviceEvents(first.sessionId,first.deviceId,first.deviceToken),'BARCODE_DEVICE_UNAUTHORIZED');
  assert.ok(relay.deviceEvents(second.sessionId,second.deviceId,second.deviceToken));
});
