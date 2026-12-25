// Real browser regression: a small closing overflow must use the space on
// the last statement sheet, while a genuinely oversized closing gets its own.
// Synthetic transactions only; no production/customer data.
import {transform} from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';

const chrome=process.env.CHROME_PATH || (process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const css=fs.readdirSync('dist/assets').filter(n=>n.endsWith('.css'))
  .map(n=>fs.readFileSync(path.join('dist/assets',n),'utf8')).join('\n');
if(!css)throw Error('BUILD_CSS_FIRST');
const party=(await transform(fs.readFileSync('src/utils/paginatePartyStatementPrint.ts','utf8'),
  {loader:'ts',format:'iife',globalName:'PartyPager'})).code;
const employee=(await transform(fs.readFileSync('src/utils/paginateEmployeeStatementPrint.ts','utf8'),
  {loader:'ts',format:'iife',globalName:'EmployeePager'})).code;
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'statement-closing-fit-'));
const browserTest=async()=>{
 let scenario='';
 const assert=(condition,message)=>{if(!condition)throw Error(scenario+' '+message);};
 const px=96/25.4;
 const specs=[
   {kind:'customer',orientation:'portrait'},
   {kind:'supplier',orientation:'portrait'},
   {kind:'employee',orientation:'portrait'},
   {kind:'employee',orientation:'landscape'}
 ];
 const results=[];
 for(const {kind,orientation} of specs){
  scenario=kind+' '+orientation;
  const staff=kind==='employee';
  const total=staff?'إجمالي الحركات في الفترة':'الإجمالي العام للحركات بالفترة';
  const pageHeight=orientation==='landscape'?210:297;
  // Make the first ledger group larger than the second. Their combined
  // height forces two pages, but the second retains enough room for the
  // complete uncompressed approval even in landscape orientation.
  const tallFirst=pageHeight*.65,tallSecond=pageHeight*.42;
  const row=(i,height=0)=>'<tr data-fixture-row="'+i+'" '+(staff?'':('data-statement-transaction="'+i+'" data-statement-document-type="'+(kind==='supplier'?'payment':'receipt')+'" data-statement-debit="10" data-statement-credit="0" data-statement-balance="'+(10*i)+'"'))+
     (height?' style="height:'+height+'mm"':'')+'><td>'+i+'</td><td>2026-12-01</td><td>حركة مالية</td><td>10.00</td><td>0.00</td><td>'+10*i+'.00</td></tr>';
  const head='<thead><tr><th>م</th><th>التاريخ</th><th>البيان</th><th>مدين</th><th>دائن</th><th>رصيد</th></tr></thead>';
  const footerRow='<tr><td colspan="3">'+total+'</td><td>40.00</td><td>0.00</td><td>40.00</td></tr>';
  const fixture=(spacer=0)=>{
    const root=document.createElement('div');
    root.className='report-a4-container';root.dir='rtl';
    root.dataset.reportOrientation=orientation;
    root.dataset.printMargins='reports';
    for(const which of ['first','next']){
      for(const [edge,mm] of Object.entries({top:which==='first'?0:8,right:6,bottom:6,left:6}))
        root.style.setProperty('--paper-'+which+'-'+edge,mm+'mm');
    }
    root.innerHTML='<div style="height:5mm">كشف حساب</div><div><div><table class="report-table" '+(staff?'data-employee-statement="true"':'data-statement-opening-balance="0"')+'>'+
      head+'<tbody><tr data-statement-opening-row><td>-</td><td>2026-12-01</td><td>رصيد سابق</td><td>0.00</td><td>0.00</td><td>0.00</td></tr>'+
      row(1,tallFirst)+row(2,tallSecond)+row(3)+row(4)+'</tbody>'+
      (staff?'<tfoot>'+footerRow+'</tfoot>':'<tbody class="statement-final-summary">'+footerRow+'</tbody>')+
      '</table></div><div class="mt-2 p-1.5 statement-closing-summary"><div class="grid grid-cols-4"><div>رصيد سابق 0.00</div><div>مدين 40.00</div><div>دائن 0.00</div><div>رصيد 40.00</div></div><div data-statement-closing-total>الإجمالي كلمات: أربعون شيكل | الإجمالي أرقام: 40.00</div></div>'+
      '<div class="statement-closing-approval pt-4 mt-4"><div data-fixture-spacer style="height:'+spacer+'px"></div><div class="official-stamp" data-fixture-stamp style="width:4cm;height:4cm;border:1px solid #000">الختم</div></div></div>';
    document.body.appendChild(root);
    return root;
  };
  const paginate=staff?EmployeePager.paginateEmployeeStatementPrint:PartyPager.paginatePartyStatementPrint;
  const selector=staff?'.report-generic-page':'.statement-printed-page';
  const content=staff?'.report-generic-content':'.statement-printed-content';
  const footer=staff?'.report-generic-footer':'.statement-page-footer';
  const run=async(spacer)=>{
    const root=fixture(spacer);
    const count=await paginate(root);
    const repeated=await paginate(root);
    assert(repeated===count,'NOT_IDEMPOTENT '+kind+' '+orientation+' spacer='+spacer+' first='+count+' repeated='+repeated);
    const pages=[...root.querySelectorAll(selector)];
    assert(count===pages.length,'PAGE_COUNT_MISMATCH');
    const ids=[...root.querySelectorAll('[data-fixture-row]')].map(row=>row.dataset.fixtureRow);
    assert(ids.join(',')==='1,2,3,4','MISSING_OR_DUPLICATE_LEDGER_ROWS');
    assert(root.querySelectorAll('[data-fixture-stamp]').length===1,'STAMP_COUNT');
    assert(root.querySelectorAll('[data-statement-closing-total]').length===1,'TOTAL_COUNT');
    assert(root.querySelectorAll(staff?'tfoot':'.statement-final-summary').length===1,'GRAND_TOTAL_COUNT');
    const stamp=root.querySelector('[data-fixture-stamp]').getBoundingClientRect();
    assert(Math.abs(stamp.height-40*px)<1&&Math.abs(stamp.width-40*px)<1,'STAMP_SIZE_CHANGED');
    const metrics=pages.map(page=>{
      const body=page.querySelector(content);
      const foot=page.querySelector(footer);
      const css=getComputedStyle(page);
      const max=(pageHeight-.4)*px-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
      const b=body.getBoundingClientRect(),f=foot.getBoundingClientRect(),p=page.getBoundingClientRect();
      assert(b.height<=max+1&&b.bottom<=f.top-1,'CONTENT_OVERLAPS_FOOTER');
      assert(Math.abs(p.bottom-f.bottom-3*px)<1,'FOOTER_NOT_LOWERED');
      let closingSaved=0,rowsSaved=0;
      if(!spacer&&page.querySelector('[data-fixture-stamp]')){
        page.classList.add('statement-compact-closing');
        const compactHeight=body.getBoundingClientRect().height;
        closingSaved=b.height-compactHeight;
        page.classList.add('statement-compact-rows');
        rowsSaved=compactHeight-body.getBoundingClientRect().height;
        page.classList.remove('statement-compact-closing','statement-compact-rows');
      }
      return {remaining:max-b.height,closingSaved,rowsSaved,compact:page.classList.contains('statement-compact-closing'),
          rows:page.classList.contains('statement-compact-rows'),ids:[...page.querySelectorAll('[data-fixture-row]')].map(r=>r.dataset.fixtureRow),
          stamp:!!page.querySelector('[data-fixture-stamp]')};
    });
    if(!staff){
      assert(pages[0].querySelector(footer).textContent.includes('10.00'),'PAGE1_LEDGER_TOTAL');
      assert(pages[1].querySelector(footer).textContent.includes('30.00'),'PAGE2_LEDGER_TOTAL');
      assert(pages.at(-1).querySelector(footer).textContent.includes('40.00'),'CLOSING_BALANCE');
    }
    root.remove();
    return metrics;
  };
  const normal=await run(0);
  assert(normal.length===2&&!normal.some(p=>p.compact),'NORMAL_LAYOUT_SHOULD_FIT_TWO');
  // Calibrate against exactly the same browser, fonts and stylesheet. This
  // forces an overflow of ~6px, independent of Windows/Linux font metrics.
  const spare=normal[1].remaining;
  const compact=await run(Math.ceil(spare+6));
  assert(compact.length===2&&compact[1].compact&&compact[1].stamp&&!compact[0].compact,'CLOSING_SHOULD_MERGE_IN_LAST_PAGE');
  // Force the second compaction stage too; at least a few pixels are
  // saved by the non-fixed-height ledger cells and header.
  const rowSaved=normal[1].rowsSaved;
  assert(rowSaved>3,'NO_LEDGER_PADDING_TO_RECLAIM');
  const rowCompact=await run(Math.ceil(spare+normal[1].closingSaved+2));
  assert(rowCompact.length===2&&rowCompact[1].compact&&rowCompact[1].rows&&rowCompact[1].stamp,'ROW_PADDING_SHOULD_MERGE_CLOSING');
  const fallback=await run(Math.ceil(spare+normal[1].closingSaved+rowSaved+25));
  assert(fallback.length===3&&!fallback[1].compact&&fallback[2].stamp,'GENUINE_OVERFLOW_MUST_GET_NEW_PAGE');
  results.push({kind,orientation,normal,compact,rowCompact,fallback});
 }
 return results;
};
try{
 const file=path.join(temp,'fixture.html');
 fs.writeFileSync(file,'<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>'+css+'</style><style>body{margin:0}.report-table{table-layout:fixed;width:100%}.official-stamp{box-sizing:border-box}</style></head><body><script>'+party+'\n'+employee+'\n('+browserTest.toString()+')().then(result=>document.body.append(Object.assign(document.createElement("pre"),{id:"METRICS",textContent:JSON.stringify({result})}))).catch(error=>document.body.append(Object.assign(document.createElement("pre"),{id:"METRICS",textContent:JSON.stringify({error:String(error)})})));</script></body></html>');
 const result=spawnSync(chrome,['--headless=new','--no-sandbox','--no-first-run','--disable-gpu','--disable-dev-shm-usage','--virtual-time-budget=15000','--dump-dom','--user-data-dir='+path.join(temp,'profile'),pathToFileURL(file).href],{encoding:'utf8',maxBuffer:15*1024*1024,timeout:45000});
 const match=result.stdout?.match(/<pre id="METRICS">([^<]+)<\/pre>/);
 if(!match)throw Error('NO_BROWSER_METRICS '+result.error+' '+result.stderr?.slice(-500));
 const metrics=JSON.parse(match[1].replaceAll('&quot;','"'));
 if(metrics.error)throw Error(metrics.error);
 console.log('STATEMENT_CLOSING_FIT_VERIFIED',JSON.stringify(metrics.result));
}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
