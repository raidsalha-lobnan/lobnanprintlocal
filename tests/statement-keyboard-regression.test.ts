import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {confirmInPage} from '../src/utils/confirmInPage';
const src=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('opening balance uses nonblocking confirmation and statement preserves native input focus',()=>{
 const ctx=src('src/context/AccountingContext.tsx');
 const save=ctx.slice(ctx.indexOf('const savePartyProfile:'),ctx.indexOf('const correctPartyOpening=async'));
 assert.match(save,/if\(!await confirmInPage\(/);
 assert.doesNotMatch(save,/window\.confirm\(/);
 assert.ok(save.indexOf('await confirmInPage')<save.indexOf('await queueCanonicalChanges'));
 const modal=src('src/components/AccountStatementModal.tsx');
 assert.match(modal,/role="dialog" aria-modal="true" aria-label="كشف الحساب" data-native-field-editing/);
 assert.match(modal,/value=\{fromDate\}\s+allowEmpty/);
 assert.match(modal,/<DateInput allowEmpty value=\{toDate\}/);
 const app=src('src/App.tsx');
 assert.equal(app.match(/target\.closest\('\[data-native-field-editing\]'\)/g)?.length,2);
 assert.match(app,/\['date','time','datetime-local','month','week'\]\.includes\(target.type\)/);
});
test('in-page confirmation resolves once, restores previous focus and never approves cancellation',async()=>{
 class Element extends EventTarget{
  dir='';className='';textContent='';type='';open=false;isConnected=true;children:Element[]=[];focused=false;
  setAttribute(){} append(...c:Element[]){this.children.push(...c);} showModal(){this.open=true;}
  close(){this.open=false;this.dispatchEvent(new Event('close'));}
  remove(){this.isConnected=false;} matches(){return false;}focus(){this.focused=true;}
 }
 const g=globalThis as any,oldDocument=g.document,oldElement=g.HTMLElement;
 const prev=new Element(),body=new Element();
 g.HTMLElement=Element;g.document={activeElement:prev,body,createElement:()=>new Element()};
 try{
  for(const kind of ['cancel','accept','escape','close'] as const){
   prev.focused=false;
   const pending=confirmInPage('مبلغ قديم وجديد');
   const dialog=body.children.at(-1)!,buttons=dialog.children[2].children;
   assert.equal(dialog.open,true);assert.equal(buttons[0].focused,true);
   if(kind==='cancel'||kind==='accept')buttons[kind==='cancel'?0:1].dispatchEvent(new Event('click'));
   else if(kind==='escape')dialog.dispatchEvent(new Event('cancel',{cancelable:true}));
   else dialog.close();
   assert.equal(await pending,kind==='accept');assert.equal(dialog.isConnected,false);assert.equal(prev.focused,true);
  }
 }finally{g.document=oldDocument;g.HTMLElement=oldElement;}
});
