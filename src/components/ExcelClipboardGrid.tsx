import React, {useMemo, useState} from 'react';

type GridProps = {onImport:(text:string,source:string)=>Promise<string>; disabled?:boolean};
const INITIAL_ROWS=30;
const INITIAL_COLS=12;
const MAX_ROWS=5000;
const MAX_COLS=60;
function columnName(index:number):string {
  let n=index+1, result='';
  while(n>0){n--;result=String.fromCharCode(65+n%26)+result;n=Math.floor(n/26);}
  return result;
}
export function ExcelClipboardGrid({onImport,disabled=false}:GridProps){
  const [cells,setCells]=useState<Record<string,string>>({});
  const [dimensions,setDimensions]=useState({rows:INITIAL_ROWS,cols:INITIAL_COLS});
  const [source,setSource]=useState('ورقة Excel 1');
  const [selection,setSelection]=useState({r:0,c:0});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const rows=useMemo(()=>Array.from({length:dimensions.rows},(_,i)=>i),[dimensions.rows]);
  const cols=useMemo(()=>Array.from({length:dimensions.cols},(_,i)=>i),[dimensions.cols]);
  const populated=Object.values(cells).some(s=>String(s).trim());
  const focusCell=(r:number,c:number)=>{
    const nextR=Math.max(0,Math.min(MAX_ROWS-1,r));
    const nextC=Math.max(0,Math.min(MAX_COLS-1,c));
    setDimensions(prev=>({rows:Math.max(prev.rows,nextR+1),cols:Math.max(prev.cols,nextC+1)}));
    setSelection({r:nextR,c:nextC});
    requestAnimationFrame(()=>document.getElementById('excel-clipboard-cell-'+nextR+'-'+nextC)?.focus());
  };
  const paste=(event:React.ClipboardEvent<HTMLInputElement>,r:number,c:number)=>{
    const raw=event.clipboardData.getData('text/plain');
    if(!raw.includes('\t')&&!raw.includes('\n')&&!raw.includes('\r'))return;
    event.preventDefault();
    const lines=raw.replace(/\r\n?/g,'\n').split('\n');
    if(lines[lines.length-1]==='')lines.pop();
    const pasted=lines.map(line=>line.split('\t'));
    const width=Math.max(0,...pasted.map(line=>line.length));
    if(r+pasted.length>MAX_ROWS||c+width>MAX_COLS){
      setMessage('حجم البيانات يتجاوز الحد المسموح (5000 سطر و60 عمود). الصق نطاقاً أصغر.');
      return;
    }
    setCells(prev=>{
      const next={...prev};
      pasted.forEach((line,ri)=>line.forEach((value,ci)=>{
        const key=(r+ri)+':'+(c+ci);
        if(value)next[key]=value;else delete next[key];
      }));
      return next;
    });
    setDimensions(prev=>({rows:Math.max(prev.rows,INITIAL_ROWS,r+pasted.length+2),
      cols:Math.max(prev.cols,INITIAL_COLS,c+width+1)}));
    setMessage('تم توزيع '+pasted.length+' سطر و'+width+' عمود داخل الخلايا. راجع البيانات قبل التحويل.');
  };
  const serialize=()=>{
    const indices=Object.keys(cells).filter(key=>String(cells[key]??'').trim()).map(key=>key.split(':').map(Number));
    if(!indices.length)return '';
    const maxRow=Math.max(...indices.map(([r])=>r));
    const maxCol=Math.max(...indices.map(([,c])=>c));
    // Preserve empty leading cells and all intervening blank rows/columns.
    return Array.from({length:maxRow+1},(_,r)=>
      Array.from({length:maxCol+1},(_,c)=>cells[r+':'+c]??'').join('\t')
    ).join('\n');
  };
  const convert=async()=>{
    const text=serialize();
    if(!text.trim()||busy)return;
    if(!source.trim()){setMessage('أدخل اسم مصدر ثابت لهذه الورقة لمنع تكرار الاستيراد.');return;}
    setBusy(true);setMessage('');
    try{setMessage(await onImport(text,source.trim()));}
    catch(err){setMessage('تعذّر حفظ المسودات: '+String(err instanceof Error?err.message:err));}
    finally{setBusy(false);}
  };
  return <section dir="rtl" className="space-y-3 rounded-xl border border-slate-300 bg-white p-3" aria-label="ورقة Excel للصق الخلايا">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-base font-bold text-slate-800">ورقة Excel — لصق الخلايا مباشرة</h3>
        <p className="text-xs text-slate-600">انسخ النطاق في Excel، وحدد الخلية A1 هنا واضغط Ctrl+V. الصف الأول يجب أن يتضمن عناوين الأعمدة كما في ملف Excel.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs font-bold">اسم مصدر الورقة</label>
        <input aria-label="اسم مصدر الورقة" value={source} onChange={e=>setSource(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-xs" />
        <button type="button" onClick={()=>setDimensions(v=>({...v,rows:Math.min(MAX_ROWS,v.rows+50)}))} className="rounded bg-slate-100 px-3 py-1.5 text-xs">إضافة 50 سطراً</button>
        <button type="button" onClick={()=>{if(window.confirm('هل تريد مسح خلايا هذه الورقة فقط؟ لن تُحذف المسودات المحفوظة.')){setCells({});setMessage('تم مسح الشبكة فقط.');}}} className="rounded border border-rose-200 px-3 py-1.5 text-xs text-rose-700">مسح الشبكة</button>
      </div>
    </div>
    <div className="max-h-[60vh] overflow-auto border border-slate-300" dir="ltr">
      <table className="border-collapse table-fixed text-xs" style={{width:'max-content'}}>
        <thead className="sticky top-0 z-10 bg-slate-100"><tr><th className="sticky left-0 z-20 w-12 border border-slate-300 bg-slate-200">#</th>
          {cols.map(c=><th key={c} className="w-32 border border-slate-300 px-1 py-1 text-center">{columnName(c)}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr key={r}><th className="sticky left-0 z-10 w-12 border border-slate-300 bg-slate-100 text-center font-normal">{r+1}</th>
          {cols.map(c=><td key={c} className="border border-slate-300 p-0">
            <input id={'excel-clipboard-cell-'+r+'-'+c} aria-label={columnName(c)+(r+1)} dir="auto"
              className={'h-7 w-32 min-w-0 border-0 px-1 text-xs outline-none focus:bg-blue-50 focus:ring-2 focus:ring-inset focus:ring-blue-500 '+(selection.r===r&&selection.c===c?'bg-amber-50':'bg-white')}
              value={cells[r+':'+c]??''} onFocus={()=>setSelection({r,c})}
              onChange={e=>{const value=e.target.value;setCells(prev=>{const next={...prev};if(value)next[r+':'+c]=value;else delete next[r+':'+c];return next;});}}
              onPaste={e=>paste(e,r,c)}
              onKeyDown={e=>{if(e.key==='Enter'||e.key==='ArrowDown'){e.preventDefault();focusCell(r+1,c);}
                else if(e.key==='ArrowUp'){e.preventDefault();focusCell(r-1,c);}
                else if(e.key==='Tab'){e.preventDefault();focusCell(r,c+(e.shiftKey?-1:1));}}}
            /></td>)}</tr>)}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs text-slate-600">الخلية الحالية: {columnName(selection.c)}{selection.r+1} — التحويل ينشئ مسودات للمراجعة، وليس فواتير معتمدة.</span>
      <button type="button" disabled={disabled||busy||!populated} onClick={()=>void convert()}
        className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
        {busy?'جارٍ حفظ المسودات...':'تحويل الخلايا إلى مسودات'}
      </button>
    </div>
    {message&&<p role="status" className="rounded bg-blue-50 px-3 py-2 text-sm text-slate-800">{message}</p>}
    <p className="text-xs text-amber-800">لمنع التكرار، حافظ على اسم مصدر الورقة وترتيب صفوفها عند إعادة الاستيراد. تغيير البيانات المستوردة سابقاً يُرسل للمراجعة ولا يستبدل الفواتير المعتمدة.</p>
  </section>;
}
