import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  chooseCashierReturnField,eligibleCashierField,cashierReturnAllowed
} from '../src/utils/cashierFocusReturn';

type FakeField = HTMLElement & {key:string};
function fakeField(key:string,opts:{
  mounted?:boolean;visible?:boolean;disabled?:boolean;readonly?:boolean;inert?:boolean
}={}):FakeField {
  return {
    key,
    isConnected:opts.mounted!==false,
    getClientRects:()=>({length:opts.visible===false?0:1}),
    matches:(selector:string)=>!!((opts.disabled&&selector.includes(':disabled'))||
      (opts.readonly&&selector.includes('[readonly]'))),
    closest:()=>opts.inert?{}:null
  } as unknown as FakeField;
}
function cashier(...children:FakeField[]):HTMLElement {
  return {contains:(el:HTMLElement)=>children.includes(el as FakeField)} as unknown as HTMLElement;
}
const choose=(root:HTMLElement,fields:{
  previous?:HTMLElement|null;barcode?:HTMLElement|null;rowFields?:HTMLElement[];
  firstItem?:HTMLElement|null;customer?:HTMLElement|null;barcodeHandMode?:boolean
})=>chooseCashierReturnField(root,{
  previous:fields.previous||null,
  barcode:fields.barcode||null,
  rowFields:fields.rowFields||[],
  firstItem:fields.firstItem||null,
  customer:fields.customer||null,
  barcodeHandMode:!!fields.barcodeHandMode
});

test('closing Save/Cancel modal returns to the last actually editable cashier field',()=>{
  const last=fakeField('last'), row=fakeField('row'),barcode=fakeField('barcode');
  assert.equal(choose(cashier(last,row,barcode),{
    previous:last,rowFields:[row],barcode
  }),last);
});
test('barcode-hand mode returns immediately to barcode scanning rather than a modal button',()=>{
  const previous=fakeField('previous'),barcode=fakeField('barcode');
  assert.equal(choose(cashier(previous,barcode),{
    previous,barcode,barcodeHandMode:true
  }),barcode);
});
test('replaced invoice row falls back to the new row instead of a detached old input',()=>{
  const old=fakeField('detached',{mounted:false}),newRow=fakeField('new row');
  assert.equal(choose(cashier(newRow),{previous:old,rowFields:[newRow]}),newRow);
});
test('a disabled, readonly, inert or invisible field is not targeted after modal close',()=>{
  const invalid=[
    fakeField('disabled',{disabled:true}),
    fakeField('readonly',{readonly:true}),
    fakeField('inert',{inert:true}),
    fakeField('hidden',{visible:false})
  ];
  const fallback=fakeField('fallback');
  const root=cashier(...invalid,fallback);
  assert.ok(invalid.every(el=>!eligibleCashierField(root,el)));
  assert.equal(choose(root,{previous:invalid[0],rowFields:invalid.slice(1),firstItem:fallback}),fallback);
});
test('never focuses a field from another panel or a detached root',()=>{
  const outside=fakeField('different panel');
  const candidate=fakeField('current cashier');
  assert.equal(choose(cashier(candidate),{previous:outside,rowFields:[candidate]}),candidate);
  assert.equal(choose(cashier(),{previous:outside,rowFields:[]}),null);
});
test('never steals focus behind a modal, while saving or in a different application',()=>{
  assert.equal(cashierReturnAllowed({foreground:false,modalOpen:false,posting:false}),false);
  assert.equal(cashierReturnAllowed({foreground:true,modalOpen:true,posting:false}),false);
  assert.equal(cashierReturnAllowed({foreground:true,modalOpen:false,posting:true}),false);
  assert.equal(cashierReturnAllowed({foreground:true,modalOpen:false,posting:false}),true);
});
test('all cashier header dialogs and second-screen close use the shared focus lifecycle',()=>{
  const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  const display=readFileSync(new URL('../src/components/pos/CustomerDisplayControl.tsx',import.meta.url),'utf8');
  assert.match(pos,/activeHeaderSubModal \|\| isAddPartyModalOpen/);
  assert.match(pos,/focusReturnPendingRef\.current=true/);
  assert.match(pos,/window\.addEventListener\('focus',resume\)/);
  assert.match(pos,/window\.addEventListener\('pos:return-keyboard-focus',explicit\)/);
  assert.match(pos,/chooseCashierReturnField\(root/);
  assert.match(pos,/if\(isPostingCloudInvoice\|\|posSaveUiInFlightRef\.current\|\|heldBusy\)return/);
  assert.match(pos,/document\.hasFocus\(\)/);
  assert.match(display,/window\.dispatchEvent\(new Event\('pos:return-keyboard-focus'\)\)/);
});
