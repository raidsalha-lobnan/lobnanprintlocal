// Physical Chromium regression: neither a closing block nor a stamp may
// evict already fitted transactions. Exercise both ledger families and the
// generic report path (purchases, expenses, inventory, treasury, etc).
import {transform} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const chrome=process.env.CHROME_PATH || (process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-page-fill-'));
const cssPaths=fs.readdirSync('dist/assets').filter(p=>p.endsWith('.css'));
if(!cssPaths.length)throw Error('BUILD_CSS_FIRST');
const css=cssPaths.map(file=>fs.readFileSync(path.join('dist/assets',file),'utf8')).join('\n');
const cells=(s)=>Array.from({length:6},(_,i)=>'<td>'+ (i===2?s:'1')+'</td>').join('');
const head='<thead><tr>'+Array.from({length:6},(_,i)=>'<th>H'+i+'</th>').join('')+'</tr></thead>';
const row=(id,attr='')=>'<tr '+attr+' data-row="'+id+'">'+cells(id)+'</tr>';
const detail=(n)=>'<tr class="print-allow-break"><td colspan="6"><table class="report-sub-table"><thead><tr><th>Item</th></tr></thead><tbody>'+Array.from({length:n},(_,i)=>'<tr><td data-item="'+(i+1)+'">item '+(i+1)+'</td></tr>').join('')+'</tbody></table><div class="invoice-financial-strip" data-invoice-total>total</div></td></tr>';
const fixtures=[
 {name:'employee-last-fits',mode:'employee',intro:214,items:2,orientation:'portrait',split:false},
 {name:'employee-split',mode:'employee',intro:208,items:15,orientation:'portrait',split:true},
 {name:'employee-landscape-split',mode:'employee',intro:115,items:15,orientation:'landscape',split:true},
 {name:'generic-last-row-fits',mode:'generic',intro:20,items:32,orientation:'portrait'},
 {name:'generic-landscape-last-row-fits',mode:'generic',intro:20,items:20,orientation:'landscape'},
 {name:'generic-direct-table-many-rows',mode:'generic',intro:20,items:70,orientation:'portrait',direct:true}
];
try{
 for(const f of fixtures){
  const employee=f.mode==='employee';
  const fn=employee?'paginateEmployeeStatementPrint':'paginateGenericA4Report';
  const code=(await transform(fs.readFileSync('src/utils/'+fn+'.ts','utf8'),{loader:'ts',format:'iife',globalName:'Pager'})).code;
  const content='<div style="height:'+f.intro+'mm">Intro</div>'+
    (employee?'<div><div><table class="report-table" data-employee-statement>'+head+'<tbody>'+row('opening')+row('first')+row('last')+detail(f.items)+'</tbody><tfoot><tr><td colspan="6">Grand total</td></tr></tfoot></table></div><div style="height:10mm">Summary</div></div>':
     (f.direct?'':'<div>')+'<table class="report-table">'+head+'<tbody>'+Array.from({length:f.items},(_,i)=>row('r'+i)).join('')+'</tbody></table>'+(f.direct?'':'</div>'))+
    '<div data-report-signatures style="height:45mm">Approval</div>';
  const html='<!doctype html><html><head><meta charset="utf-8"><style>'+css+'</style><style>body{margin:0} .report-table,.report-sub-table{width:100%;border-collapse:collapse;table-layout:fixed} .report-table td,.report-table th,.report-sub-table td,.report-sub-table th{height:7mm!important;padding:0!important;border:1px solid #aaa!important;font-size:11px}.report-table td:has(.report-sub-table){height:auto!important}.invoice-financial-strip{height:6mm}.report-a4-container{margin:0!important}</style></head><body><div id="report" class="report-a4-container" data-report-orientation="'+f.orientation+'">'+content+'</div><script>'+code+'</script><script>(async()=>{const r=document.getElementById("report");try{await Pager.'+fn+'(r);const pages=[...r.querySelectorAll(".report-generic-page")];const result=pages.map(p=>({rows:[...p.querySelectorAll("[data-row]")].map(x=>x.dataset.row),items:[...p.querySelectorAll("[data-item]")].map(x=>x.dataset.item),continuations:p.querySelectorAll("[data-employee-continuation]").length,totals:p.querySelectorAll("[data-invoice-total]").length,approval:p.querySelectorAll("[data-report-signatures]").length,overflow:p.querySelector(".report-generic-content").getBoundingClientRect().height>p.getBoundingClientRect().height-parseFloat(getComputedStyle(p).paddingTop)-parseFloat(getComputedStyle(p).paddingBottom)+1})); document.body.append(Object.assign(document.createElement("pre"),{id:"METRICS",textContent:JSON.stringify(result)}));}catch(e){document.body.append(Object.assign(document.createElement("pre"),{id:"METRICS",textContent:JSON.stringify({error:String(e)})}));}})();</script></body></html>';
  const file=path.join(dir,f.name+'.html');fs.writeFileSync(file,html);
  const result=spawnSync(chrome,['--headless=new','--no-sandbox','--no-first-run','--disable-gpu','--disable-dev-shm-usage','--virtual-time-budget=3000','--dump-dom','--user-data-dir='+path.join(dir,f.name),pathToFileURL(file).href],{encoding:'utf8',maxBuffer:12*1024*1024,timeout:30000});
  const match=result.stdout?.match(/<pre id="METRICS">([^<]+)<\/pre>/);
  if(!match)throw Error(f.name+' NO_METRICS '+result.status+' '+result.stderr?.slice(-600));
  const pages=JSON.parse(match[1]);console.log(f.name,JSON.stringify(pages));
  if(!Array.isArray(pages)||pages.some(p=>p.overflow)||pages.reduce((n,p)=>n+p.approval,0)!==1)throw Error(f.name+' INVALID_PAGES');
  if(employee){
   const ids=pages.flatMap(p=>p.items);
   if(ids.length!==f.items||ids.some((v,i)=>Number(v)!==i+1)||pages.reduce((n,p)=>n+p.totals,0)!==1)throw Error(f.name+' DUPLICATE_OR_LOST_ITEMS');
   if(f.split){
    if(!pages[0].items.length||pages[0].items.length===f.items||!pages.some(p=>p.continuations))throw Error(f.name+' FIRST_PAGE_NOT_FILLED');
   }else if(pages[0].items.length!==f.items||!pages[0].rows.includes('last')||pages[0].approval)throw Error(f.name+' CLOSING_EVICTED_ROW');
  }else{
   const ids=pages.flatMap(p=>p.rows);
   if(ids.length!==f.items||ids.some((v,i)=>v!=='r'+i)||(!f.direct&&pages[0].rows.length!==f.items)||(f.direct&&pages[0].rows.length<20))throw Error(f.name+' LOST_OR_EVICTED_ROW');
  }
 }
 console.log('REPORT_PAGE_FILL_VERIFIED');
}finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
