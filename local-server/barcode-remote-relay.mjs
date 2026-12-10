import crypto from 'node:crypto';
import {InputError} from './sync-domain.mjs';

/**
 * Ephemeral, capability-scoped phone scanners. No device sees the catalogue,
 * payments, customer data, bearer auth or ledger documents.
 *
 * Sessions are intentionally RAM-only: an API restart revokes all devices.
 * This is a transport, never an accounting or stock posting endpoint.
 */
const randomToken=(n=32)=>crypto.randomBytes(n).toString('base64url');
const secretHash=x=>crypto.createHash('sha256').update(String(x)).digest('hex');
const isToken=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{24,110}$/.test(x);
const isId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{12,110}$/.test(x);
const denied=(code,status=403)=>new InputError(code,status);
const cleanName=x=>String(x||'هاتف ماسح').trim().replace(/[\x00-\x1f\x7f]/g,'').slice(0,48)||'هاتف ماسح';
const CODE_PATTERN=/^[^\x00-\x1f\x7f]{1,128}$/u;
const MAX_DEVICES=8;
const SESSION_LIFETIME=90*60*1000;
const PAIR_LIFETIME=3*60*1000;
const OWNER_TIMEOUT=60*1000;
const EVENT_RETENTION=4*60*1000;

export class RemoteBarcodeRelay {
  constructor({now=()=>Date.now(),random=randomToken}={}) {
    this.now=now;this.random=random;this.sessions=new Map();this.joinAttempts=new Map();
  }
  cleanup(){
    const t=this.now();
    for(const [id,s] of this.sessions)
      if(s.expires<t)this.sessions.delete(id);
    for(const [key,x] of this.joinAttempts)
      if(t-x.started>60000)this.joinAttempts.delete(key);
  }
  session(id){
    this.cleanup();
    const s=this.sessions.get(id);
    if(!s)throw denied('BARCODE_SESSION_EXPIRED',410);
    return s;
  }
  owner(id,actor){
    const s=this.session(id);
    if(!actor||s.ownerId!==actor)throw denied('BARCODE_SESSION_OWNER_REQUIRED');
    return s;
  }
  device(id,deviceId,token){
    const s=this.session(id);
    const d=s.devices.get(deviceId);
    if(!d||!isToken(token)||!crypto.timingSafeEqual(
      Buffer.from(secretHash(token),'hex'),Buffer.from(d.hash,'hex')))
      throw denied('BARCODE_DEVICE_UNAUTHORIZED');
    return {s,d};
  }
  ownerOnline(s){return this.now()-s.lastOwnerSeen<OWNER_TIMEOUT;}
  ownerPing(s){s.lastOwnerSeen=this.now();}
  queue(target,event){
    target.nextSeq=(target.nextSeq||0)+1;
    target.events.push({seq:target.nextSeq,at:this.now(),...event});
    if(target.events.length>350)target.events.splice(0,target.events.length-350);
  }
  start(ownerId){
    if(typeof ownerId!=='string'||ownerId.trim().length<1||ownerId.length>128)
      throw denied('BARCODE_OWNER_REQUIRED');
    this.cleanup();
    // One active bridge per cashier account; old pairing codes expire on restart.
    for(const [id,s] of this.sessions)
      if(s.ownerId===ownerId)this.sessions.delete(id);
    const id=this.random(22),pairCode=this.random(32),now=this.now();
    this.sessions.set(id,{
      id,ownerId,pairHash:secretHash(pairCode),pairExpires:now+PAIR_LIFETIME,
      expires:now+SESSION_LIFETIME,lastOwnerSeen:now,events:[],nextSeq:0,
      devices:new Map()
    });
    return {sessionId:id,pairCode,pairExpires:now+PAIR_LIFETIME,expiresAt:now+SESSION_LIFETIME,maxDevices:MAX_DEVICES};
  }
  refresh(ownerId,sessionId){
    const s=this.owner(sessionId,ownerId);
    const pairCode=this.random(32);
    s.pairHash=secretHash(pairCode);
    s.pairExpires=this.now()+PAIR_LIFETIME;
    this.ownerPing(s);
    return {sessionId:s.id,pairCode,pairExpires:s.pairExpires,expiresAt:s.expires};
  }
  join(pairCode,label='هاتف ماسح',ip='unknown'){
    if(!isToken(pairCode))throw denied('BARCODE_PAIR_INVALID',400);
    const now=this.now(),key=String(ip).slice(0,100);
    const attempt=this.joinAttempts.get(key);
    if(!attempt||now-attempt.started>60000)this.joinAttempts.set(key,{started:now,count:1});
    else if(++attempt.count>18)throw denied('BARCODE_PAIR_RATE_LIMIT',429);
    this.cleanup();
    const hash=secretHash(pairCode);
    const s=[...this.sessions.values()].find(x=>x.pairHash===hash&&x.pairExpires>now);
    if(!s||!this.ownerOnline(s))throw denied('BARCODE_PAIR_EXPIRED',410);
    if(s.devices.size>=MAX_DEVICES)throw denied('BARCODE_DEVICE_LIMIT',429);
    const deviceId=this.random(16),deviceToken=this.random(32);
    const d={id:deviceId,name:cleanName(label),hash:secretHash(deviceToken),
      seen:now,lastAccepted:0,scanIds:new Set(),scanTimestamps:[],events:[],nextSeq:0};
    s.devices.set(deviceId,d);
    this.queue(s,{kind:'joined',deviceId,name:d.name});
    return {sessionId:s.id,deviceId,deviceToken,expiresAt:s.expires,ownerOnline:true};
  }
  // A trusted phone has a durable PostgreSQL capability, but every resumed
  // transport still gets a fresh short-lived, barcode-only session token.
  markTrusted(sessionId,deviceId,deviceToken,trustedDeviceId){
    const {d}=this.device(sessionId,deviceId,deviceToken);
    d.trustedDeviceId=trustedDeviceId;
  }
  trustedDeviceFor(ownerId,sessionId,deviceId){
    const s=this.owner(sessionId,ownerId);
    return s.devices.get(deviceId)?.trustedDeviceId||null;
  }
  attachTrusted(ownerId,trustedDeviceId,label){
    this.cleanup();
    const s=[...this.sessions.values()].find(item=>item.ownerId===ownerId&&this.ownerOnline(item));
    if(!s)throw denied('BARCODE_OWNER_OFFLINE',409);
    for(const [id,device] of s.devices){
      if(device.trustedDeviceId===trustedDeviceId){
        s.devices.delete(id);
        this.queue(s,{kind:'left',deviceId:id});
      }
    }
    if(s.devices.size>=MAX_DEVICES)throw denied('BARCODE_DEVICE_LIMIT',429);
    const now=this.now(),deviceId=this.random(16),deviceToken=this.random(32);
    const d={id:deviceId,name:cleanName(label),hash:secretHash(deviceToken),
      trustedDeviceId,seen:now,lastAccepted:0,scanIds:new Set(),
      scanTimestamps:[],events:[],nextSeq:0};
    s.devices.set(deviceId,d);
    this.queue(s,{kind:'joined',deviceId,name:d.name});
    return {sessionId:s.id,deviceId,deviceToken,expiresAt:s.expires,ownerOnline:true};
  }
  detachTrusted(ownerId,trustedDeviceId){
    for(const s of this.sessions.values()){
      if(s.ownerId!==ownerId)continue;
      for(const [id,d] of s.devices){
        if(d.trustedDeviceId!==trustedDeviceId)continue;
        s.devices.delete(id);
        this.queue(s,{kind:'left',deviceId:id});
      }
    }
  }
  scan({sessionId,deviceId,deviceToken,scanId,code}){
    const {s,d}=this.device(sessionId,deviceId,deviceToken);
    if(!this.ownerOnline(s))throw denied('BARCODE_OWNER_OFFLINE',409);
    if(!isId(scanId)||typeof code!=='string'||!CODE_PATTERN.test(code.trim()))
      throw denied('BARCODE_SCAN_INVALID',400);
    if(d.scanIds.has(scanId))return {accepted:true,duplicate:true};
    const now=this.now();
    d.scanTimestamps=d.scanTimestamps.filter(x=>now-x<60000);
    if(d.scanTimestamps.length>=180||now-d.lastAccepted<110)
      throw denied('BARCODE_SCAN_RATE_LIMIT',429);
    const cleanCode=code.trim();
    d.scanIds.add(scanId);
    if(d.scanIds.size>250)d.scanIds.delete(d.scanIds.values().next().value);
    d.scanTimestamps.push(now);d.lastAccepted=now;d.seen=now;
    this.queue(s,{kind:'scan',deviceId,scanId,code:cleanCode});
    return {accepted:true,duplicate:false};
  }
  ownerEvents(ownerId,sessionId,cursor=0){
    const s=this.owner(sessionId,ownerId);
    this.ownerPing(s);
    const n=Math.max(0,Number(cursor)||0);
    s.events=s.events.filter(e=>this.now()-e.at<EVENT_RETENTION||e.seq>n);
    return {
      events:s.events.filter(e=>e.seq>n).slice(0,80),
      devices:[...s.devices.values()].map(d=>({
        id:d.id,name:d.name,lastSeen:d.seen,trustedDeviceId:d.trustedDeviceId||null
      })),
      cursor:s.nextSeq,expiresAt:s.expires
    };
  }
  acknowledge(ownerId,sessionId,{deviceId,scanId,ok,itemName=''}) {
    const s=this.owner(sessionId,ownerId),d=s.devices.get(deviceId);
    if(!d||!isId(scanId))throw denied('BARCODE_ACK_INVALID',400);
    if(!d.scanIds.has(scanId))return {ok:false,missing:true};
    this.queue(d,{kind:'ack',scanId,ok:ok===true,
      itemName:ok?String(itemName||'').slice(0,100):''});
    return {ok:true};
  }
  ownerSignal(ownerId,sessionId,deviceId,payload){
    const s=this.owner(sessionId,ownerId),d=s.devices.get(deviceId);
    if(!d)throw denied('BARCODE_DEVICE_MISSING',404);
    this.validateSignal(payload);
    this.queue(d,{kind:'signal',payload});
    return {ok:true};
  }
  deviceSignal(sessionId,deviceId,token,payload){
    const {s,d}=this.device(sessionId,deviceId,token);
    this.validateSignal(payload);
    d.seen=this.now();
    this.queue(s,{kind:'signal',deviceId,payload});
    return {ok:true};
  }
  validateSignal(value){
    if(!value||typeof value!=='object'||Array.isArray(value)||
       !['offer','answer','candidate'].includes(value.type)||
       JSON.stringify(value).length>18000)
      throw denied('BARCODE_SIGNAL_INVALID',400);
    if(value.type==='candidate'&&typeof value.candidate!=='string')
      throw denied('BARCODE_SIGNAL_INVALID',400);
    if(value.type!=='candidate'&&
       !(typeof value.sdp==='string'&&value.sdp.length<=17000))
      throw denied('BARCODE_SIGNAL_INVALID',400);
  }
  deviceEvents(sessionId,deviceId,token,cursor=0){
    const {s,d}=this.device(sessionId,deviceId,token);
    d.seen=this.now();
    const n=Math.max(0,Number(cursor)||0);
    d.events=d.events.filter(e=>this.now()-e.at<EVENT_RETENTION||e.seq>n);
    return {events:d.events.filter(e=>e.seq>n).slice(0,80),
      ownerOnline:this.ownerOnline(s),expiresAt:s.expires};
  }
  revoke(ownerId,sessionId,deviceId){
    const s=this.owner(sessionId,ownerId);
    const removed=s.devices.delete(deviceId);
    if(removed)this.queue(s,{kind:'left',deviceId});
    return {ok:removed};
  }
  leave(sessionId,deviceId,token){
    const {s}=this.device(sessionId,deviceId,token);
    s.devices.delete(deviceId);
    this.queue(s,{kind:'left',deviceId});
    return {ok:true};
  }
  close(ownerId,sessionId){
    this.owner(sessionId,ownerId);
    this.sessions.delete(sessionId);
    return {ok:true};
  }
}
