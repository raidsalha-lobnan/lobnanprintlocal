import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeArabic,searchCashierItems} from '../src/utils/cashierItemSearch';
import {sortInventoryForDisplay} from '../src/utils/inventoryDisplayOrder';
import {barcodeIdleAllowed,scheduleCashierFocus} from '../src/utils/cashierFocusReturn';
import 'fake-indexeddb/auto';
import {activeDraftStorage,flushActiveDraft} from '../src/services/localActiveDrafts';

test('cashier results are ordered by natural code with exact identifiers/name first, bounded to 15',()=>{
 const items=Array.from({length:500},(_,i)=>({
  id:String(i),name:['مطبعة','مطبعة','طباعة ورق','ورق طباعة','إعلان مُلصق'][i%5]+' '+((i*17)%31),
  code:'P-'+i,barcode:'B-'+i,additionalBarcodes:['extra'+i],barcodeEntries:[{barcode:'alternate'+i,label:'label'+i}]
 })).reverse() as any[];
 const original=JSON.stringify(items);
 assert.deepEqual(searchCashierItems(items,'').map(x=>x.id),Array.from({length:15},(_,i)=>String(i)));
 assert.deepEqual(searchCashierItems(items,'طباعة').map(x=>x.id),Array.from({length:15},(_,i)=>String(i*5+2)));
 assert.equal(searchCashierItems(items,'مُلصق')[0].id,'4');
 assert.equal(searchCashierItems(items,'extra5')[0].id,'5');
 assert.equal(searchCashierItems(items,'B-1')[0].id,'1');
 assert.equal(searchCashierItems(items,'p-3')[0].id,'3');
 assert.equal(searchCashierItems(items,'alternate12')[0].id,'12');
 assert.equal(searchCashierItems(items,'label30')[0].id,'30');
 assert.equal(searchCashierItems(items,'XYZ').length,0);
 assert.equal(searchCashierItems(items,'',Infinity).length,500);
 assert.equal(JSON.stringify(items),original);
 items[0].name='تغيير الاسم';
 assert.equal(searchCashierItems(items,'تغيير')[0],items[0]);
});

test('new item PRI-00044 never displaces earlier SKUs in the blank directory',()=>{
 const items=[{id:'44',code:'PRI-00044',name:'شهادة غلاف خشب'},...Array.from({length:43},(_,i)=>({id:String(i+1),code:'PRI-'+String(i+1).padStart(5,'0'),name:'مطبوعات '+String(i+1)}))] as any[];
 const initial=searchCashierItems(items,'');
 assert.equal(initial[0].code,'PRI-00001');
 assert.equal(initial[14].code,'PRI-00015');
 assert.equal(searchCashierItems(items,'PRI-00044')[0],items[0]);
 assert.equal(searchCashierItems(items,'شهادة غلاف خشب')[0],items[0]);
 const ordered=sortInventoryForDisplay(items);
 for(const query of ['', 'مطبوعات','PRI','PRI-00044','شهادة'])assert.deepEqual(searchCashierItems(ordered,query),searchCashierItems(items,query));
 assert.equal(items[0].code,'PRI-00044');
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
