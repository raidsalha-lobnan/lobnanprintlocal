import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';

const file='dist/customer-display-window.html';
assert.ok(existsSync(file),'Direct customer-only HTML page missing from production build');
assert.ok(existsSync('dist/customer-display.html'),'Electron customer display also required');
const built=readFileSync(file,'utf8');
assert.equal(built,readFileSync('dist/customer-display.html','utf8'),
  'browser and Electron customer display must remain identical');
assert.ok(built.includes('data-lobnan-customer-display="1"'),'missing customer-only identity');
assert.ok(!built.includes('<div id="root"'),'the customer display cannot contain the accounting SPA');
const vercel=JSON.parse(readFileSync('vercel.json','utf8'));
assert.ok(!vercel.rewrites.some(route=>route.source==='/customer-display-window.html'),
  'Vercel must serve the physical HTML, not rewrite it through the SPA');

const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview',
  '--host','127.0.0.1','--port','42743','--strictPort'],{
  stdio:['ignore','pipe','pipe']
});
let serverLogs='';
for(const stream of [child.stdout,child.stderr]){
  stream.setEncoding('utf8');
  stream.on('data',chunk=>serverLogs+=chunk.toString().slice(0,1000));
}
try{
  let received=false;
  for(let attempt=0;attempt<45;attempt++){
    if(child.exitCode!==null)break;
    try{
      const response=await fetch('http://127.0.0.1:42743/customer-display-window.html?session=customer-display-00000000-0000-4000-8000-000000000000',{
        signal:AbortSignal.timeout(1800),redirect:'manual'
      });
      const html=await response.text();
      assert.equal(response.status,200,'Customer route must serve its page, not a redirect');
      assert.ok(html.includes('data-lobnan-customer-display="1"'),
        'Customer URL was silently routed to the full accounting app');
      assert.ok(html.includes('id="item-count"')&&html.includes('id="total"'));
      assert.ok(!html.includes('<div id="root"'));
      received=true;
      break;
    }catch(error){
      if(error instanceof assert.AssertionError)throw error;
      await pause(200);
    }
  }
  assert.ok(received,'Customer display preview route did not become available: '+serverLogs.slice(-1200));
  console.log('CUSTOMER_DISPLAY_STANDALONE_ROUTE_VERIFIED');
}finally{
  child.kill();
}
