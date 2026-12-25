// Browser geometry verification for partially paginated statements.
// Runs the exact TypeScript paginator on a realistic table inside Chromium.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {transform} from 'esbuild';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const chrome=process.env.CHROME_PATH || (process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-statement-part-pages-'));
const cssFiles=fs.readdirSync(path.join(root,'dist','assets')).filter(name=>name.endsWith('.css'));
if(!cssFiles.length)throw Error('BUILD_CSS_FIRST');
const css=cssFiles.map(file=>fs.readFileSync(path.join(root,'dist','assets',file),'utf8')).join('\n');
const raw=fs.readFileSync(path.join(root,'src','utils','paginatePartyStatementPrint.ts'),'utf8');
const paginator=(await transform(raw,{loader:'ts',format:'iife',globalName:'PrintPager'})).code;
function header(type,seq,amount){
 return '<tr class="statement-invoice-title" data-statement-document-type="'+type+
 '" data-statement-transaction="'+seq+'" data-statement-debit="'+amount+
 '" data-statement-credit="0" data-statement-balance="'+amount+'">'+
 '<td>'+seq+'</td><td>26/11/2026</td><td><span data-statement-main-title>'+
 (type==='invoice'?'فاتورة مبيعات':type==='purchase'?'فاتورة مشتريات':'سند قبض')+
 '</span> - <bdi dir="ltr">INV-00000799</bdi></td>'+
 '<td>'+amount+'</td><td>-</td><td>'+amount+'</td></tr>';
}
function invoiceItems(n){
 let items='';
 for(let i=1;i<=n;i++){
  items+='<tr data-statement-item><td>'+i+'</td><td>مطبوعات جلدية - جلد استيكر مقاس 160×60 على خامة طباعة عالية الجودة</td>'+
    '<td>1.6</td><td>3</td><td>1</td><td>'+i+'</td><td>120.00</td><td>120.00</td></tr>';
 }
 return '<tr data-statement-items-detail-row><td colspan="6">'+
  '<table data-statement-item-subtable class="report-sub-table"><thead><tr>'+
  '<th>م</th><th>الصنف والبيان</th><th>الطول</th><th>العرض</th><th>العدد</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th>'+
  '</tr></thead><tbody>'+items+'</tbody></table>'+
  '<div data-statement-invoice-financial class="invoice-financial-strip">قبل الخصم: 480.00 ₪ | الإجمالي: 480.00 ₪ | المتبقي: 480.00 ₪</div>'+
  '</td></tr>';
}
function docHtml({intro=0,n=4,prefix=false,type='invoice',note=false,closingHeight=20}){
 const normal=
  '<tbody><tr data-statement-opening-row><td>-</td><td>01/11/2026</td><td>رصيد افتتاحي</td>'+
    '<td>8412.50</td><td>-</td><td>8412.50</td></tr>'+
  (prefix?header('receipt',1,1505):'')+
  header(type,prefix?2:1,480)+
  (note?'<tr class="statement-detail-line" data-statement-invoice-note><td colspan="6">ملاحظة: مشروع توريد مطبوعات</td></tr>':'')+
  (type==='receipt'?'':invoiceItems(n))+
  '</tbody>';
 return '<div id="report" class="report-a4-container">'+
  '<div class="statement-logo" style="height:'+intro+'mm">ترويسة كشف الحساب - مطبعة لبنان</div>'+
  '<div class="statement-section">'+
  '<div class="statement-wrap"><table class="report-table" data-statement-opening-balance="8412.50">'+
    '<thead><tr><th>م</th><th>التاريخ</th><th>البيان والشرح والتفاصيل الكاملة</th><th>مدين</th><th>دائن</th><th>رصيد</th></tr></thead>'+
    normal+
    '<tbody class="statement-final-summary"><tr><td colspan="3">إجمالي الحركات بالفترة</td><td>480.00</td><td>0.00</td><td>8892.50</td></tr></tbody>'+
  '</table></div>'+
  '<div class="statement-summary" style="height:9mm">ملخص الكشف</div></div>'+
  '<div class="closing" style="height:'+closingHeight+'mm">الختم والتوقيع - 4 سم</div>'+
  '</div>';
}
const specs=[
 {name:'part-at-page-end',intro:221,n:4,note:true},
 {name:'supplier-invoice-part',intro:221,n:4,note:true,type:'purchase'},
 {name:'no-first-item-room',intro:248,n:4,prefix:true},
 {name:'invoice-fits-whole',intro:50,n:4},
 {name:'full-last-invoice-before-closing',intro:188,n:2,prefix:true,closingHeight:45},
 {name:'long-invoice-42',intro:20,n:42},
 {name:'receipt-not-split',intro:15,n:0,type:'receipt'},
 // A nearly full page followed by totals and stamp should not repeat the
 // financial table heading on the separate closing sheet.
 {name:'closing-only-no-phantom-header',intro:250,n:0,type:'receipt'}
];
try{
 for(const spec of specs){
  const filename=path.join(temp,spec.name+'.html');
  const inner=[
    '<!doctype html><html dir="rtl"><head><meta charset="utf-8">',
    '<style>'+css+'</style><style>',
    'body{margin:0;background:#fff}#report{width:210mm;min-height:0!important;height:auto!important;padding:0!important;margin:0!important;}',
    '.report-table{width:100%!important;table-layout:fixed;border-collapse:collapse;font-size:11px}',
    '.report-table>tbody>tr>td,.report-table>thead>tr>th{padding:2px!important;border:1px solid #8e9caf!important;}',
    '.report-sub-table{width:100%;table-layout:fixed;border-collapse:collapse}',
    '.report-sub-table td,.report-sub-table th{height:7mm!important;padding:0 2px!important;border:1px solid #bac6d4;}',
    '.statement-logo{width:100%;box-sizing:border-box;border-bottom:1px solid #ddd;}',
    '.invoice-financial-strip{min-height:6mm;display:block;line-height:6mm;}',
    '.statement-page-footer{font-size:9px!important;}',
    '</style></head><body>',
    docHtml(spec),
    '<script>'+paginator+'</script>',
    '<script>window.addEventListener("load",async()=>{try{const root=document.getElementById("report");',
    'const original=[...root.querySelectorAll("tr[data-statement-item]")].map(t=>t.cells[0].textContent);',
    'const count=await PrintPager.paginatePartyStatementPrint(root);',
    'const pages=[...root.querySelectorAll(".statement-printed-page")];',
    'const itemIds=[...root.querySelectorAll("tr[data-statement-item]")].map(t=>t.cells[0].textContent);',
    'const details=pages.map(p=>({items:[...p.querySelectorAll("tr[data-statement-item]")].map(t=>Number(t.cells[0].textContent)),',
    'movingRows:p.querySelectorAll("tr[data-statement-transaction]").length,',
    'continued:p.querySelectorAll("tr[data-statement-continuation]").length,',
    'financial:p.querySelectorAll("[data-statement-invoice-financial]").length,notes:p.querySelectorAll("[data-statement-invoice-note]").length,',
    'debitFooter:p.querySelector(".statement-page-footer").textContent,',
    'tableHeader:p.querySelectorAll(".statement-page-table-wrap > table.report-table > thead").length,',
   'tableBodyRows:p.querySelectorAll(".statement-page-table-wrap > table.report-table > tbody tr").length,',
   'closing:p.querySelectorAll("[data-report-closing=true]").length,',
   'contentHeight:p.querySelector(".statement-printed-content").getBoundingClientRect().height,',
    'maxHeight:p.getBoundingClientRect().height-parseFloat(getComputedStyle(p).paddingTop)-parseFloat(getComputedStyle(p).paddingBottom)}));',
    'const out=document.createElement("pre");out.id="METRICS";out.textContent=JSON.stringify({count,details,',
    'noLostRows:JSON.stringify(itemIds)===JSON.stringify(original),',
    'allGroupsOnce:root.querySelectorAll("tr[data-statement-transaction]").length===(specPrefix?2:1),',
    'totalFinancial:root.querySelectorAll("[data-statement-invoice-financial]").length});',
    'document.body.append(out);}catch(error){const el=document.createElement("pre");el.id="METRICS";el.textContent=JSON.stringify({error:String(error),stack:String(error?.stack),heights:[...document.querySelectorAll(".statement-printed-page")].map(p=>({body:p.querySelector(".statement-printed-content").getBoundingClientRect().height,items:p.querySelectorAll("[data-statement-item]").length,groupCount:p.querySelectorAll("[data-statement-transaction]").length}))});document.body.append(el);}});',
    'const specPrefix='+String(Boolean(spec.prefix))+';</script>',
    '</body></html>'
  ].join('');
  fs.writeFileSync(filename,inner,'utf8');
  const result=spawnSync(chrome,['--headless=new','--no-first-run','--no-sandbox','--disable-gpu','--disable-extensions',
    '--allow-file-access-from-files','--window-size=1200,1200','--virtual-time-budget=3000','--dump-dom',
    '--user-data-dir='+path.join(temp,'profile-'+spec.name),pathToFileURL(filename).href],
    {encoding:'utf8',maxBuffer:10*1024*1024,timeout:25000});
  if(result.error)throw result.error;
  const match=result.stdout.match(/<pre id="METRICS">([^<]+)<\/pre>/);
  if(!match)throw Error(spec.name+' CHROME_NO_METRICS status='+result.status+' output='+result.stdout.slice(-600));
  const m=JSON.parse(match[1].replaceAll('&quot;','"'));
  console.log('PRINT_STATEMENT_CHROME '+spec.name+' '+JSON.stringify(m));
  if(m.error)throw Error(spec.name+' '+m.error);
  if(!m.noLostRows||!m.allGroupsOnce)throw Error(spec.name+' DUPLICATE_OR_MISSING_ROWS');
  if(m.details.some(x=>x.contentHeight>x.maxHeight+1))throw Error(spec.name+' OVERFLOW');
  if(m.details.some(x=>x.tableHeader>0&&x.tableBodyRows===0))
    throw Error(spec.name+' PHANTOM_TABLE_HEADER_ON_EMPTY_PAGE');
  if(spec.name==='closing-only-no-phantom-header' &&
      !(m.count>=2&&m.details.at(-1)?.closing===1&&m.details.at(-1)?.tableHeader===0))
    throw Error('CLOSING_PAGE_HAS_ORPHAN_HEADING');
  if(spec.type!=='receipt'&&m.totalFinancial!==1)throw Error(spec.name+' TOTALS_DUPLICATED');
  if(['part-at-page-end','supplier-invoice-part'].includes(spec.name)&&!(m.details[0]?.items.length>=1&&m.count>1&&m.details[0]?.notes===1&&m.details.slice(1).every(x=>x.notes===0)))
    throw Error('MISSING_FIRST_PAGE_ITEM');
  if(spec.name==='no-first-item-room'&&!(m.details[0]?.items.length===0&&m.details[1]?.items.length===4))
    throw Error('SHOULD_MOVE_WHOLE_INVOICE');
  if(spec.name==='full-last-invoice-before-closing'&&!(m.count>=2&&m.details[0].items.length===2&&m.details[0].movingRows===2&&m.details.at(-1).tableHeader===0))
    throw Error('CLOSING_MUST_NOT_EVICT_FITTING_INVOICE');
  if(spec.name==='invoice-fits-whole'&&m.count!==1)
    throw Error('NEEDLESS_PAGE_SPLIT');
  if(spec.name==='long-invoice-42'&&!(m.count>1))
    throw Error('LONG_INVOICE_NOT_PAGINATED');
 }
 console.log('STATEMENT_INVOICE_PART_PRINT_VERIFIED');
}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:2,retryDelay:100});}
