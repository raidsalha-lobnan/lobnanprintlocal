import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeArabic,searchCashierItems} from '../src/utils/cashierItemSearch';
import {barcodeIdleAllowed,scheduleCashierFocus} from '../src/utils/cashierFocusReturn';
import 'fake-indexeddb/auto';
import {activeDraftStorage,flushActiveDraft} from '../src/services/localActiveDrafts';

test('cashier suggestions preserve Arabic normalization, stable prefix order and barcode matching',()=>{
 const items=Array.from({length:500},(_,i)=>({
  id:String(i),name:['مطبعة','مطبعة','طباعة ورق','ورق طباعة','إعلان مُلصق'][i%5]+' '+((i*17)%31),
  code:'P-'+i,barcode:'B-'+i,additionalBarcodes:['extra'+i],barcodeEntries:[{barcode:'alternate'+i,label:'label'+i}]
 })) as any[];
 for(const value of ['','ط','طباعة','مطبعه','اعلان','مُلصق','extra5','B-1','p-3','alternate12','label30','XYZ']){
  const q=normalizeArabic(value),raw=value.toLowerCase();
  const expected=q?items.filter(x=>normalizeArabic(x.name).includes(q)||
   [x.code,x.barcode,...x.additionalBarcodes,x.barcodeEntries[0].barcode,x.barcodeEntries[0].label]
    .some(v=>v.toLowerCase().includes(raw))).sort((a,b)=>{
     const left=normalizeArabic(a.name),right=normalizeArabic(b.name);
     return Number(right.startsWith(q))-Number(left.startsWith(q))||left.localeCompare(right);
    }):items;
  assert.deepEqual(searchCashierItems(items,value),expected.slice(0,15));
 }
 items[0].name='تغيير الاسم';
 assert.equal(searchCashierItems(items,'تغيير')[0],items[0]);
});

test('delayed cashier handoff stops for typing, clicks, another field, IME or leaving the window',async()=>{
 const g=globalThis as any;
 const previous=Object.getOwnPropertyDescriptors(g);
 try{
  g.document=Object.assign(new EventTarget(),{activeElement:{},hasFocus:()=>true,querySelector:()=>null});
  g.window=new EventTarget();
  assert.equal(barcodeIdleAllowed({closest:()=>({})} as any),false);
  assert.equal(barcodeIdleAllowed(null),true);
  let moves=0;
  for(const type of ['keydown','pointerdown','beforeinput','compositionstart','focusin','blur','unmount','success']){
   const panel={current:{isConnected:true}} as any;
   scheduleCashierFocus(panel,()=>moves++,1);
   if(type==='unmount')panel.current=null;
   else if(type!=='success')(type==='blur'?g.window:g.document).dispatchEvent(new Event(type));
   await new Promise(r=>setTimeout(r,8));
   assert.equal(moves,type==='success'?1:0);
  }
 }finally{
  for(const k of ['window','document'])if(previous[k])Object.defineProperty(g,k,previous[k]);else delete g[k];
 }
});

test('draft burst shares one connection, persists every checkpoint, then reopens after idle',async()=>{
 const key='pos_active_full_draft:owner:'+crypto.randomUUID();
 const original=indexedDB.open;
 let opens=0,writes=0;
 indexedDB.open=function(...args){
  opens++;
  const r=original.apply(this,args);
  r.addEventListener('success',()=>{
   const tx=r.result.transaction.bind(r.result);
   r.result.transaction=(...opts)=>{
    const transaction=tx(...opts);
    if(opts[1]==='readwrite')transaction.addEventListener('complete',()=>writes++);
    return transaction;
   };
  });
  return r;
 };
 try{
  for(let i=0;i<40;i++)activeDraftStorage.setItem(key,JSON.stringify({i}));
  await flushActiveDraft(key);
  assert.equal(opens,1);assert.equal(writes,40);
  assert.equal(activeDraftStorage.getItem(key),'{"i":39}');
  activeDraftStorage.removeItem(key);
  await flushActiveDraft(key);
  assert.equal(opens,2);assert.equal(writes,41);
  assert.equal(activeDraftStorage.getItem(key),null);
 }finally{indexedDB.open=original;}
});
