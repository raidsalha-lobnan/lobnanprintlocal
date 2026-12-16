import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreCashierExitFocus} from '../src/utils/useCashierExitFocus';

test('cashier departure hands typing to the destination without disturbing a modal or later user input',async()=>{
  const env=globalThis as any;
  const original=Object.getOwnPropertyDescriptors(env);
  let calls=0,modal=false,foreground=true;
  const doc=Object.assign(new EventTarget(),{
    body:{},activeElement:null as unknown,hasFocus:()=>foreground,querySelector:()=>modal?{}:null
  });
  const field={matches:()=>false,closest:()=>null,getClientRects:()=>[1],focus:()=>{doc.activeElement=field;}};
  const root={isConnected:true,querySelectorAll:()=>[field]} as unknown as HTMLElement;
  const win=Object.assign(new EventTarget(),{electronAPI:{isElectron:true,restoreKeyboardFocus:async()=>{calls++;return true;}}});
  const mocks={document:doc,window:win,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{},
    getComputedStyle:()=>({visibility:'visible'})};
  try{
    Object.assign(env,mocks);
    doc.activeElement=doc.body;
    const done=restoreCashierExitFocus(root);
    assert.equal(doc.activeElement,field);
    assert.equal(calls,1);
    done();
    modal=true;doc.activeElement=doc.body;
    const endModal=restoreCashierExitFocus(root);
    await Promise.resolve();
    assert.equal(doc.activeElement,doc.body);
    endModal();
    modal=false;foreground=false;
    const leave=restoreCashierExitFocus(root);
    doc.dispatchEvent(new Event('pointerdown'));
    foreground=true;win.dispatchEvent(new Event('focus'));
    await Promise.resolve();
    assert.equal(doc.activeElement,doc.body);
    leave();
    const end=restoreCashierExitFocus(root);
    assert.equal(doc.activeElement,field);
    end();
  }finally{
    for(const key of Object.keys(mocks)){
      if(original[key])Object.defineProperty(env,key,original[key]);
      else delete env[key];
    }
  }
});
