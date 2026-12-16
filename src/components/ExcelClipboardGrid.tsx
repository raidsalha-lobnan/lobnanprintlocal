import React, {useMemo, useRef, useState} from 'react';
import {parseExcelClipboard} from '../utils/excelClipboard';
import type {SheetInvoiceRow} from '../services/liveSheetService';
import {
  GRID_FIELDS, GRID_MAX_COLS, GRID_MAX_ROWS, gridMatrixFromCells,
  prepareClipboardGridRows, suggestGridFieldMapping,
  type GridField, type GridFieldMapping, type GridCellValues
} from '../services/excelGridImport';

export type ExcelGridReviewMode='cashier'|'separate';
type GridProps={onImport:(rows:SheetInvoiceRow[],source:string,mode:ExcelGridReviewMode)=>Promise<string>;disabled?:boolean};
type Notice={kind:'success'|'error'|'info';text:string};
const INITIAL_ROWS=30,INITIAL_COLS=12,ROW_HEIGHT=29,VISIBLE_ROWS=52;
function columnName(index:number):string{
  let n=index+1,result='';
  while(n>0){n--;result=String.fromCharCode(65+n%26)+result;n=Math.floor(n/26);}
  return result;
}
export function ExcelClipboardGrid({onImport,disabled=false}:GridProps){
  const [cells,setCells]=useState<GridCellValues>({});
  const [dimensions,setDimensions]=useState({rows:INITIAL_ROWS,cols:INITIAL_COLS});
  const [source,setSource]=useState('ورقة Excel 1');
  const [direction,setDirection]=useState<'rtl'|'ltr'>('rtl');
  const [selection,setSelection]=useState({r:0,c:0});
  const [columnRoles,setColumnRoles]=useState<GridFieldMapping>({});
  const [rolesEdited,setRolesEdited]=useState(false);
  const [firstRowHasHeaders,setFirstRowHasHeaders]=useState(false);
  // One pasted table is one import batch; the same table cannot be posted twice
  // by clicking Convert again. A different paste starts a new review batch.
  const [pasteBatchId,setPasteBatchId]=useState(()=>crypto.randomUUID());
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<Notice|null>(null);
  const [virtualStart,setVirtualStart]=useState(0);
  const scroller=useRef<HTMLDivElement>(null);
  const cols=useMemo(()=>Array.from({length:dimensions.cols},(_,i)=>i),[dimensions.cols]);
  const visibleRows=useMemo(()=>Array.from(
    {length:Math.min(VISIBLE_ROWS,dimensions.rows-virtualStart)},
    (_,i)=>virtualStart+i
  ),[dimensions.rows,virtualStart]);
  const populated=Object.values(cells).some(s=>String(s).trim().length>0);
  const setCell=(r:number,c:number,value:string)=>{
    setCells(prev=>{
      const next={...prev},key=r+':'+c;
      if(value)next[key]=value;else delete next[key];
      return next;
    });
  };
  const focusCell=(r:number,c:number)=>{
    const nextR=Math.max(0,Math.min(GRID_MAX_ROWS-1,r));
    const nextC=Math.max(0,Math.min(GRID_MAX_COLS-1,c));
    setDimensions(prev=>({rows:Math.max(prev.rows,nextR+1),cols:Math.max(prev.cols,nextC+1)}));
    setSelection({r:nextR,c:nextC});
    // Virtual rows must exist before a keyboard navigation can focus them.
    if(nextR<virtualStart+2||nextR>=virtualStart+VISIBLE_ROWS-3){
      const nextStart=Math.max(0,nextR-10);
      setVirtualStart(nextStart);
      if(scroller.current)scroller.current.scrollTop=nextStart*ROW_HEIGHT;
    }
    requestAnimationFrame(()=>requestAnimationFrame(()=>
      document.getElementById('excel-clipboard-cell-'+nextR+'-'+nextC)?.focus()
    ));
  };
  const paste=(event:React.ClipboardEvent<HTMLTextAreaElement>,r:number,c:number)=>{
    const raw=event.clipboardData.getData('text/plain');
    if(!raw.includes('\t')&&!raw.includes('\n')&&!raw.includes('\r'))return;
    event.preventDefault();
    const pasted=parseExcelClipboard(raw);
    const width=pasted.reduce((max,line)=>Math.max(max,line.length),0);
    if(!pasted.length||r+pasted.length>GRID_MAX_ROWS||c+width>GRID_MAX_COLS){
      setNotice({kind:'error',text:'النطاق كبير جداً (الحد 5000 سطر و60 عمود). الصق نطاقاً أصغر.'});
      return;
    }
    const next={...cells};
    pasted.forEach((line,ri)=>line.forEach((value,ci)=>{
      const key=(r+ri)+':'+(c+ci);
      if(value)next[key]=value;else delete next[key];
    }));
    const changed=Object.keys(next).some(key=>next[key]!==cells[key])||
      Object.keys(cells).some(key=>next[key]!==cells[key]);
    if(changed)setPasteBatchId(crypto.randomUUID());
    setCells(next);
    setDimensions(prev=>({
      rows:Math.max(prev.rows,INITIAL_ROWS,r+pasted.length+2),
      cols:Math.max(prev.cols,INITIAL_COLS,c+width+1)
    }));
    if(!rolesEdited){
      const guessed=suggestGridFieldMapping(gridMatrixFromCells(next));
      setColumnRoles(guessed.roles);
      setFirstRowHasHeaders(guessed.firstRowHasHeaders);
    }
    setNotice({kind:'info',text:'وُزعت '+pasted.length+' صفوف في '+width+
      ' أعمدة. راجع مطابقة الأعمدة ثم اضغط تحويل إلى مسودات.'});
  };
  const assignRole=(col:number,role:GridField)=>{
    setRolesEdited(true);
    setColumnRoles(prev=>{
      const next={...prev};
      // One accounting field can only be mapped to one column at a time.
      if(role!=='ignore')for(const [key,value] of Object.entries(next)){
        if(value===role)delete next[Number(key)];
      }
      if(role==='ignore')delete next[col];else next[col]=role;
      return next;
    });
    setNotice(null);
  };
  const convert=async(mode:ExcelGridReviewMode)=>{
    if(busy)return;
    if(disabled){setNotice({kind:'error',text:'مخزن المسودات غير جاهز للحفظ. راجع رسالة حالة التخزين أعلى الصفحة.'});return;}
    if(!source.trim()){setNotice({kind:'error',text:'اكتب اسم مصدر ثابت للورقة قبل تحويلها.'});return;}
    try{
      const rows=prepareClipboardGridRows(gridMatrixFromCells(cells),columnRoles,firstRowHasHeaders);
      if(!rows.length){setNotice({kind:'error',text:'لا توجد بيانات قابلة للتحويل.'});return;}
      setBusy(true);
      setNotice({kind:'info',text:'جارٍ حفظ المسودات في المخزن الآمن...' });
      const outcome=await onImport(rows,source.trim()+'|clipboard-batch:'+pasteBatchId,mode);
      setNotice({kind:'success',text:outcome});
    }catch(err){
      setNotice({kind:'error',text:String(err instanceof Error?err.message:err)});
    }finally{setBusy(false);}
  };
  const stickySide=direction==='rtl'?{right:0}:{left:0};
  return (
    <section dir="rtl" className="flex min-w-0 w-full flex-col gap-2 rounded-xl border border-slate-300 bg-white p-2 sm:p-3 overflow-hidden"
      style={{height:'min(66dvh, 570px)',minHeight:300,maxWidth:'100%'}}
      aria-label="ورقة Excel للصق الخلايا">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-800">ورقة Excel — خلايا قابلة للصق</h3>
          <p className="text-[11px] text-slate-600">حدد A1 والصق Ctrl+V. طابق عمود العميل والبيان؛ لا حاجة لنسخ صف العناوين.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="text-[11px] font-bold" htmlFor="excel-grid-source">مصدر الورقة</label>
          <input id="excel-grid-source" aria-label="اسم مصدر الورقة" value={source} onChange={e=>setSource(e.target.value)}
            className="w-36 max-w-full rounded border border-slate-300 px-2 py-1 text-xs"/>
          <button type="button" aria-label="عكس اتجاه أعمدة ورقة Excel"
            onClick={()=>setDirection(prev=>prev==='rtl'?'ltr':'rtl')}
            className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-xs font-bold text-blue-800">
            {direction==='rtl'?'الاتجاه: يمين ← يسار':'الاتجاه: يسار → يمين'} ⟲
          </button>
          <button type="button" onClick={()=>setDimensions(v=>({...v,rows:Math.min(GRID_MAX_ROWS,v.rows+50)}))}
            className="rounded bg-slate-100 px-2 py-1 text-xs">+50 سطراً</button>
          <button type="button"
            onClick={()=>{
              if(window.confirm('مسح خلايا الورقة فقط؟ لن تُحذف أي مسودات سبق حفظها.')){
                setCells({});setColumnRoles({});setRolesEdited(false);setFirstRowHasHeaders(false);
                setPasteBatchId(crypto.randomUUID());
                setNotice({kind:'info',text:'تم مسح الخلايا فقط، دون تغيير المسودات المحفوظة.'});
              }
            }}
            className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-700">مسح الشبكة</button>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={firstRowHasHeaders} onChange={e=>setFirstRowHasHeaders(e.target.checked)}/>
          الصف الأول المنسوخ هو عناوين أعمدة (لا يُحوّل إلى مسودة)
        </label>
        <span className="text-slate-500">مطابقة الأعمدة من القوائم أسفل A وB وC…</span>
      </div>
      <textarea dir="auto" rows={cells[selection.r+':'+selection.c]?.includes('\n')?3:1} aria-label="محتوى الخلية المحددة"
          className="w-full shrink-0 resize-y rounded border border-blue-300 px-2 py-1 text-sm"
          value={cells[selection.r+':'+selection.c]??''}
          onPaste={e=>paste(e,selection.r,selection.c)}
          onChange={e=>setCell(selection.r,selection.c,e.target.value)}/>
      <div ref={scroller} onScroll={event=>{
        const next=Math.max(0,Math.floor(event.currentTarget.scrollTop/ROW_HEIGHT)-8);
        setVirtualStart(prev=>prev===next?prev:Math.min(next,Math.max(0,dimensions.rows-VISIBLE_ROWS)));
      }}
        className="w-full min-h-0 flex-1 overflow-auto border border-slate-300 overscroll-contain"
        dir={direction}>
        <table dir={direction} className="table-fixed border-collapse text-xs" style={{width:'max(100%, '+(dimensions.cols*112+44)+'px)'}}>
          <thead className="sticky top-0 z-20 bg-slate-100">
            <tr>
              <th style={stickySide} className="sticky z-30 w-12 border border-slate-300 bg-slate-200 text-center">#</th>
              {cols.map(c=><th key={c} className="w-28 border border-slate-300 px-1 py-1 text-center">{columnName(c)}</th>)}
            </tr>
            <tr>
              <th style={stickySide} className="sticky z-30 w-12 border border-slate-300 bg-slate-100 text-[10px]">نوع الحقل</th>
              {cols.map(c=><th key={c} className="w-28 border border-slate-300 p-0 bg-slate-50">
                <select aria-label={'مطابقة العمود '+columnName(c)}
                  value={columnRoles[c]||'ignore'} onChange={e=>assignRole(c,e.target.value as GridField)}
                  className="w-full max-w-28 min-w-0 border-0 bg-transparent px-0.5 py-1 text-[10px] font-normal text-slate-800 outline-blue-500">
                  {GRID_FIELDS.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </th>)}
            </tr>
          </thead>
          <tbody>
            {virtualStart>0&&<tr style={{height:virtualStart*ROW_HEIGHT}} aria-hidden="true">
              <td colSpan={cols.length+1} style={{height:virtualStart*ROW_HEIGHT,padding:0,border:0}}/>
            </tr>}
            {visibleRows.map(r=><tr key={r} style={{height:ROW_HEIGHT}}>
              <th style={stickySide} className="sticky z-10 w-12 border border-slate-300 bg-slate-100 text-center font-normal">{r+1}</th>
              {cols.map(c=><td key={c} className="w-28 border border-slate-300 p-0">
                <textarea rows={1} wrap="off" title={cells[r+':'+c]} id={'excel-clipboard-cell-'+r+'-'+c} aria-label={columnName(c)+(r+1)} dir="auto"
                  className={'block resize-none overflow-hidden py-1 h-7 w-full min-w-0 border-0 px-1 text-xs outline-none focus:bg-blue-50 focus:ring-2 focus:ring-inset focus:ring-blue-500 '+(selection.r===r&&selection.c===c?'bg-amber-50':'bg-white')}
                  value={cells[r+':'+c]??''} onFocus={()=>setSelection({r,c})}
                  onChange={e=>setCell(r,c,e.target.value)} onPaste={e=>paste(e,r,c)}
                  onKeyDown={e=>{
                    if(e.key==='Enter'&&(e.altKey||e.shiftKey))return;
                    if(e.key==='Enter'||e.key==='ArrowDown'){e.preventDefault();focusCell(r+1,c);}
                    else if(e.key==='ArrowUp'){e.preventDefault();focusCell(r-1,c);}
                    else if(e.key==='Tab'){e.preventDefault();focusCell(r,c+(e.shiftKey?-1:1));}
                  }}/>
              </td>)}
            </tr>)}
            {virtualStart+visibleRows.length<dimensions.rows&&
              <tr style={{height:(dimensions.rows-virtualStart-visibleRows.length)*ROW_HEIGHT}} aria-hidden="true">
                <td colSpan={cols.length+1} style={{height:(dimensions.rows-virtualStart-visibleRows.length)*ROW_HEIGHT,padding:0,border:0}}/>
              </tr>}
          </tbody>
        </table>
      </div>
      <div className="flex shrink-0 flex-col gap-1 border-t border-slate-200 bg-white pt-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-600">الخلية: {columnName(selection.c)}{selection.r+1} —
            سيحوَّل الجدول كاملًا إلى مسودات (مع استثناء الصف الأول فقط عند تفعيل خيار العناوين).</span>
          <div className="flex flex-wrap items-center gap-2" aria-label="اختر طريقة مراجعة المسودات">
            <button type="button" disabled={disabled||busy||!populated}
              onClick={()=>void convert('cashier')}
              className="shrink-0 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
              title="حفظ كل أسطر Excel كمسودات وفتحها بالتتابع في شاشة الكاشير الحقيقية؛ لا تصدر أرقامًا قبل الاعتماد">
              {busy?'جارٍ حفظ المسودات...':'تحويل إلى مسودات الكاشير المتتابعة'}
            </button>
            <button type="button" disabled={disabled||busy||!populated}
              onClick={()=>void convert('separate')}
              className="shrink-0 rounded-lg border border-indigo-600 bg-indigo-50 px-4 py-2 text-xs font-bold text-indigo-900 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
              title="حفظ الأسطر نفسها كمراجعة مستقلة خارج الكاشير، مع البحث والمقاسات وأسعار الكاشير ودون اعتماد تلقائي">
              {busy?'جارٍ حفظ المسودات...':'تحويل إلى مراجعة مستقلة خارج الكاشير'}
            </button>
          </div>
        </div>
        {notice&&<p role="status" className={'rounded px-2 py-1 text-xs '+
          (notice.kind==='error'?'bg-rose-50 text-rose-900':notice.kind==='success'?'bg-emerald-50 text-emerald-900':'bg-blue-50 text-slate-800')}>
          {notice.text}</p>}
        {disabled&&<p role="alert" className="text-xs text-rose-800">التحويل موقوف لحماية بياناتك: مخزن المسودات غير جاهز للحفظ.</p>}
      </div>
    </section>
  );
}
