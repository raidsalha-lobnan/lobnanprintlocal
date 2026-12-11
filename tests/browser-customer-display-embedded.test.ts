import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const module=readFileSync(new URL('../src/components/pos/customer-display-browser-template.ts',import.meta.url),'utf8');
const rawTag='String.raw'+String.fromCharCode(96);
const at=module.indexOf(rawTag);
assert.ok(at>=0,'trusted bundled display template missing');
const markup=module.slice(at+rawTag.length,module.lastIndexOf(String.fromCharCode(96)+';'));
const source=markup.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
assert.ok(source,'bundled page must contain its own display-only runtime');
const session='customer-display-00000000-0000-4000-8000-000000000000';
const origin='https://example.test';

test('same-origin blank popup boots using injected session, acknowledges pings and updates prices',()=>{
 const nodes=new Map();
 const events=new Map();
 const openerMessages=[];
 const channelMessages=[];
 const elem=(id)=>{
  if(nodes.has(id))return nodes.get(id);
  const n={
   textContent:'',className:'',style:{},clientHeight:250,clientWidth:960,
   addEventListener(kind,listener){events.set(id+':'+kind,listener)},
   getBoundingClientRect(){return {width:180,height:40}},
   appendChild(){},
   replaceChildren(...children){this.children=children;}
  };
  nodes.set(id,n);
  return n;
 };
 const opener={location:{origin},
  postMessage(message,target){openerMessages.push({message,target})}};
 const screen={
  opener,location:{origin:'null',search:''},
  __lobnanCustomerDisplaySession:session,
  customerDisplayBridge:undefined,
  addEventListener(kind,listener){events.set('window:'+kind,listener)},
  setInterval(){return 1;},close(){},
  getComputedStyle:()=>({paddingTop:'0',paddingBottom:'0',columnGap:'0'})
 };
 const document={
  getElementById:elem,querySelector(){return elem('summary')},
  fonts:{ready:Promise.resolve()},
  createDocumentFragment(){return {appendChild(){}}},
  createElement(){return {...elem('new'),appendChild(){}}}
 };
 class Channel{
  constructor(name){assert.equal(name,session)}
  postMessage(message){channelMessages.push(message)}
  close(){}
 }
 const env={window:screen,location:screen.location,document,BroadcastChannel:Channel,
  ResizeObserver:class{observe(){}},requestAnimationFrame(){return 1},
  getComputedStyle:screen.getComputedStyle,URLSearchParams,Number,String,Date,
  Math,parseFloat,console};
 runInNewContext(source,env,{filename:'customer-display-browser-inline.js'});
 assert.equal(screen.__lobnanCustomerDisplaySession,undefined,
  'window bootstrap session should be deleted after initialization');
 assert.ok(openerMessages.some(m=>m.message.type==='ready'&&m.message.session===session&&m.target===origin));
 const message=events.get('window:message');
 assert.equal(typeof message,'function');
 const count=openerMessages.length;
 message({source:opener,origin:'https://evil.example',
  data:{type:'ping',session}});
 assert.equal(openerMessages.length,count,'cross-origin ping must not be accepted');
 message({source:opener,origin,data:{type:'ping',session}});
 assert.ok(openerMessages.length>count,'same-origin ping should get an immediate ready reply');
 assert.equal(openerMessages.at(-1).target,origin);
 message({source:opener,origin,data:{session,payload:{
  type:'lobnan-customer-display-snapshot',
  items:[{name:'Paper',quantity:2,price:10,total:20}],
  active:true,itemCount:1,pieceCount:2,amount:20,currency:'₪'
 }}});
 assert.equal(nodes.get('total').textContent,'20.00');
 assert.equal(nodes.get('currency').textContent,'₪');
 assert.equal(nodes.get('item-count').textContent,'1');
 assert.equal(nodes.get('piece-count').textContent,'2');
 assert.ok(channelMessages.some(m=>m.type==='ready'&&m.session===session));
});
