import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PosCustomButtonRenderer} from '../src/components/pos/PosCustomButtonRenderer';
import {DEFAULT_POS_BUTTONS,normalizeCoreShortcut,type PosCustomButton} from '../src/types/posCustomizer';

const markup=(button:PosCustomButton)=>renderToStaticMarkup(
 React.createElement(PosCustomButtonRenderer,{button,onExecuteAction:()=>{}})
);
const withoutTooltips=(html:string)=>html.replace(/\s+title="[^"]*"/g,'');

test('cashier action buttons show labels only; shortcuts remain in mouse hover hints',()=>{
 for(const [id,shortcut] of [
  ['btn_f5_save','Ctrl+S'],['btn_f10_print','Ctrl+D'],
  ['btn_pay_cash','Alt+S'],['btn_pay_print','Alt+D'],
  ['btn_top_new','Ctrl+N'],['btn_f9_hold','F9']
 ]){
  const button=DEFAULT_POS_BUTTONS.find(b=>b.id===id);
  assert.ok(button,'missing '+id);
  const html=markup(button);
  assert.ok(html.includes('('+shortcut+')'),'hover hint lost for '+id);
  assert.ok(html.includes('title="'),'missing native hover hint for '+id);
  assert.ok(html.includes('>'+button.label+'</span>'),'button label lost for '+id);
  assert.ok(!withoutTooltips(html).includes(shortcut),'shortcut visible inside '+id);
 }
});

test('custom shortcuts remain configurable and available in hover text only',()=>{
 const button:PosCustomButton={
  id:'custom-key',label:'وظيفة مخصصة',subLabel:'تفاصيل الوظيفة',
  iconName:'Tag',actionType:'insert_item',colorScheme:'amber',
  location:'quick_grid',shortcut:'Alt+Z',order:10,isVisible:true,isCustom:true
 };
 const html=markup(button);
 assert.ok(html.includes('title="تفاصيل الوظيفة (Alt+Z)"'));
 assert.ok(!withoutTooltips(html).includes('Alt+Z'));
});

test('core keyboard shortcuts are retained in data and not disabled by presentation change',()=>{
 const save=DEFAULT_POS_BUTTONS.find(b=>b.actionType==='save_invoice');
 assert.ok(save);
 assert.equal(normalizeCoreShortcut({...save,shortcut:'F8'}).shortcut,'Ctrl+S');
 assert.equal(save.shortcut,'Ctrl+S');
 const html=markup(save);
 assert.ok(html.includes('title="حفظ الفاتورة (Ctrl+S)"'));
});
