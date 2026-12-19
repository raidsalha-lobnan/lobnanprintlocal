import test from 'node:test';
import assert from 'node:assert/strict';
import {clearSession,loginOnline,loginOffline,loginLocalFirst,getCurrentSessionProfile,
  getCurrentSessionToken,waitForLoginCheck,invalidateSession} from '../src/services/secureAuth';

const alice={id:'alice',username:'alice',email:'alice@test.invalid',status:'active',
  fullName:'Alice',roleId:'cashier',allowedBranchIds:['one']};
const reply=(token:string,user=alice)=>Response.json({user,token,expiresInSeconds:3600});
const storage=()=>{
 const map=new Map<string,string>();
 return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v),removeItem:(k:string)=>map.delete(k)};
};
const verified=async()=>true;
let cleanup=()=>{};
test.afterEach(()=>cleanup());
test.beforeEach(async()=>{
 const globals=globalThis as any;
 const original=globals.fetch;
 const keys=['localStorage','sessionStorage','navigator'];
 const descriptors=keys.map(k=>Object.getOwnPropertyDescriptor(globals,k));
 keys.forEach(k=>Object.defineProperty(globals,k,{value:k==='navigator'?{onLine:true}:storage(),configurable:true}));
 cleanup=()=>{
   clearSession();globals.fetch=original;
   keys.forEach((k,i)=>{const d=descriptors[i];if(d)Object.defineProperty(globals,k,d);else delete globals[k];});
 };
 globals.fetch=async()=>reply('old');
 await loginOnline('alice','correct');
 clearSession();
});

test('a stalled login cannot delay a verified local unlock and renewal replaces the old bearer',{timeout:4000},async()=>{
 let finish!:(r:Response)=>void;
 globalThis.fetch=()=>new Promise<Response>(resolve=>{finish=resolve;});
 const user=await loginLocalFirst('alice','correct',verified);
 assert.equal(user.id,'alice');
 assert.equal(getCurrentSessionToken(),'old');
 finish(reply('fresh'));
 await waitForLoginCheck();
 assert.equal(getCurrentSessionToken(),'fresh');
 invalidateSession('old');
 assert.equal(getCurrentSessionToken(),'fresh');
});
test('logout while validating prevents a late response from restoring a session',async()=>{
 let finish!:(r:Response)=>void;
 globalThis.fetch=()=>new Promise<Response>(resolve=>{finish=resolve;});
 await loginLocalFirst('alice','correct',verified);
 const pending=waitForLoginCheck();
 clearSession();
 finish(reply('late'));
 await pending;
 assert.equal(getCurrentSessionProfile(),null);
 assert.equal(getCurrentSessionToken(),'');
});
test('without a network, identity proof and the password are both required',async()=>{
 (navigator as any).onLine=false;
 let calls=0;
 globalThis.fetch=async()=>{calls++;return reply('unexpected');};
 await assert.rejects(loginLocalFirst('alice','bad',verified),/BAD_USERNAME/);
 await assert.rejects(loginLocalFirst('alice','correct',async()=>false),/OFFLINE_CACHE_INVALID/);
 assert.equal(getCurrentSessionToken(),'');
 await loginLocalFirst('alice','correct',verified);
 assert.equal(getCurrentSessionToken(),'old');
 assert.equal(calls,0);
});
test('a failed tunnel keeps the signed-in local user but does not extend expiry',async t=>{
 const start=Date.now();
 globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};
 await loginLocalFirst('alice','correct',verified);
 await waitForLoginCheck();
 assert.equal(getCurrentSessionToken(),'old');
 t.mock.method(Date,'now',()=>start+3601000);
 assert.equal(getCurrentSessionProfile(),null);
 await assert.rejects(loginOffline('alice','correct'),/EXPIRED/);
});
for(const [name,result] of Object.entries({
 denial:()=>new Response(null,{status:401}),
 disabled:()=>reply('inactive',{...alice,status:'inactive'}),
 branchChange:()=>reply('other',{...alice,allowedBranchIds:['two']}),
 roleChange:()=>reply('admin',{...alice,roleId:'admin'}),
 wrongActor:()=>reply('wrong',{...alice,id:'other'})
})){
 test(name+' invalidates the session and blocks both cached aliases until online login',async()=>{
  globalThis.fetch=async()=>result();
  await loginLocalFirst('alice','correct',verified);
  await waitForLoginCheck();
  assert.equal(getCurrentSessionProfile(),null);
  await assert.rejects(loginOffline('alice','correct'));
  await assert.rejects(loginOffline(alice.email,'correct'));
  globalThis.fetch=async()=>reply('renewed');
  await loginLocalFirst('alice','correct',verified);
  assert.equal(getCurrentSessionToken(),'renewed');
 });
}
