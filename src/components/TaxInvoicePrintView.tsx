import {documentPdfFilename} from '../../local-server/pdf-filename-policy.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { saveTaxInvoiceTwoUpPdf, saveTaxInvoiceOriginalPdf, prepareTaxInvoiceTwoUpImages, taxTwoUpLayout, taxStampTemplateSize } from '../utils/taxInvoiceTwoUpPdf';
import {drawTaxCurrencyChecks,formatTaxSummary,taxWholeAmount,taxFractionAmount,taxAmountWords,taxPrintCurrencies,taxPrintCurrency,type TaxPrintCurrency} from '../utils/taxPrintCurrency';
import templateUrl from '../assets/tax-invoice/original-clean.png?url';
import { useAccounting } from '../context/AccountingContext';
import {resizeAndCompressImage} from '../utils/imageCompress';
import {type TaxPrintData,type TaxInvoiceLine as Line,type TaxTextPlacement as Placement,type TaxTextPlacementMap as PlacementMap,type TaxPrintRecord,type TaxPrintSummary,type TaxPaymentDraft,type TaxPaymentTracking} from '../services/taxPrintArchive';
import {refreshSharedTaxArchive,queueTaxSave,flushTaxPending,getTaxPending,acknowledgeTaxPending,restoreTaxConflict,archiveRejectedTaxPending,readCentralTaxSnapshot,readSharedTaxRecord,resolveTaxDraftSerial,saveTaxPayment,retainNewerTaxPayments,type TaxPending} from '../services/sharedTaxArchive';
import {taxArchivePageCapacity} from '../utils/taxArchivePageCapacity';
import './TaxInvoicePrintView.css';

const bounded=(v:number|undefined,limit:number)=>Number.isFinite(v)?Math.max(-limit,Math.min(limit,v!)):0;
const positionOf=(map:PlacementMap|undefined,key:string)=>map?.[key]??{};
const setPosition=(map:PlacementMap|undefined,key:string,value:Placement):PlacementMap=>{
 const next={...map};if(Object.keys(value).length)next[key]=value;else delete next[key];return next;
};
function PlacementControl({label,parts}:{label:string;parts:{label:string;value:Placement;size:number;change:(value:Placement)=>void}[]}){
 const panel=useRef<HTMLSpanElement>(null);
 const [part,setPart]=useState(0);
 const selected=parts[part]??parts[0];
 const p=selected.value;
 const adjust=(key:'x'|'y'|'angle'|'size',delta:number)=>{
  const value=key==='size'?clampSize((p.size??selected.size)+delta):bounded((p[key]??0)+delta,key==='angle'?15:80);
  selected.change({...p,[key]:value});
 };
 const btn={border:'1px solid #cbd5e1',borderRadius:3,background:'#fff',padding:'0 2px',color:'#1d4ed8',width:20,height:20,minWidth:0,lineHeight:'16px',fontSize:12,boxSizing:'border-box'} as const;
 const group={display:'flex',alignItems:'center',justifyContent:'center',gap:2} as const;
 const num={minWidth:22,textAlign:'center',fontVariantNumeric:'tabular-nums',fontSize:10} as const;
 return <span style={{display:'inline-flex',flexShrink:0,verticalAlign:'middle',lineHeight:1}}>
  <button type="button" style={{...btn,width:16,height:17,padding:0,fontSize:11,lineHeight:'14px'}} title={'حجم وموضع وميل '+label} aria-label={'ضبط '+label} onClick={e=>{
   const el=panel.current;if(!el)return;
   if(el.matches(':popover-open')){el.hidePopover();return;}
   const box=e.currentTarget.getBoundingClientRect();
   el.showPopover();
   const {width,height}=el.getBoundingClientRect();
   el.style.left=Math.max(3,Math.min(box.left,window.innerWidth-width-3))+'px';
   el.style.top=Math.max(3,box.bottom+height+5<=window.innerHeight?box.bottom+2:box.top-height-2)+'px';
  }}>⚙</button>
  <span ref={panel} popover="auto" dir="rtl" style={{position:'fixed',margin:0,inset:'auto',width:132,maxWidth:'calc(100vw - 6px)',boxSizing:'border-box',padding:4,border:'1px solid #b9c6d4',borderRadius:4,boxShadow:'0 2px 8px #0002',background:'#fff',color:'#0f172a',fontSize:10,lineHeight:1.15}}>
   {parts.length>1&&<span style={{...group,marginBottom:3,flexWrap:'wrap'}}>{parts.map((v,i)=><button type="button" key={i} style={{...btn,width:'auto',height:17,fontSize:10,padding:'0 3px',background:i===part?'#dbeafe':'#fff'}} aria-pressed={i===part} onClick={()=>setPart(i)}>{v.label}</button>)}</span>}
   <span dir="ltr" style={{display:'flex',flexDirection:'column',gap:2}}>
    <span style={group}>
     <button type="button" style={btn} title="إزاحة لليسار" aria-label="إزاحة لليسار" onClick={()=>adjust('x',-1)}>←</button>
     <button type="button" style={btn} title="إزاحة لليمين" aria-label="إزاحة لليمين" onClick={()=>adjust('x',1)}>→</button>
     <button type="button" style={btn} title="رفع النص" aria-label="رفع النص" onClick={()=>adjust('y',-1)}>↑</button>
     <button type="button" style={btn} title="خفض النص" aria-label="خفض النص" onClick={()=>adjust('y',1)}>↓</button>
     <button type="button" style={btn} title="استعادة الخانة" aria-label="استعادة الخانة" onClick={()=>selected.change({})}>↺</button>
    </span>
    <span style={group}>
     <button type="button" style={btn} title="تصغير الخط" aria-label="تصغير الخط" onClick={()=>adjust('size',-1)}>−</button><span style={num} title="حجم الخط">{p.size??selected.size}</span><button type="button" style={btn} title="تكبير الخط" aria-label="تكبير الخط" onClick={()=>adjust('size',1)}>+</button>
     <span style={{...num,minWidth:32}} title="الإزاحة الأفقية والرأسية">{p.x??0},{p.y??0}</span>
    </span>
    <span style={group}>
     <button type="button" style={btn} title="إمالة عكس الساعة" aria-label="إمالة عكس الساعة" onClick={()=>adjust('angle',-1)}>↶</button><span style={num}>{p.angle??0}°</span><button type="button" style={btn} title="إمالة مع الساعة" aria-label="إمالة مع الساعة" onClick={()=>adjust('angle',1)}>↷</button>
     <button type="button" style={{...btn,marginLeft:2}} title="إغلاق" aria-label="إغلاق" onClick={()=>panel.current?.hidePopover()}>×</button>
    </span>
   </span>
  </span>
 </span>;
}
type HandStyle = 'ruqaa' | 'lemonada' | 'katibeh' | 'lateef' | 'playpen' | 'mikhak' | 'marhey' | 'ruwudu' | 'rakkas' | 'alkalami';
const fontNames: Record<HandStyle,string> = {ruqaa:'TaxInvoiceHandwriting',lemonada:'TaxInvoiceCasual',katibeh:'TaxInvoiceKatibeh',lateef:'TaxInvoiceLateef',playpen:'TaxInvoicePlaypen',mikhak:'TaxInvoiceMikhak',marhey:'TaxInvoiceMarhey',ruwudu:'TaxInvoiceRuwudu',rakkas:'TaxInvoiceRakkas',alkalami:'TaxInvoiceAlkalami'};
const fontFiles: Record<HandStyle,string> = {ruqaa:'ArefRuqaa-Regular.ttf',lemonada:'Lemonada.ttf',katibeh:'Katibeh-Regular.ttf',lateef:'Lateef-Regular.ttf',playpen:'PlaypenSansArabic.ttf',mikhak:'Mikhak-Light.ttf',marhey:'Marhey.ttf',ruwudu:'Ruwudu-Regular.ttf',rakkas:'Rakkas-Regular.ttf',alkalami:'Alkalami-Regular.ttf'};
const MAX_FONT_SIZE = 60;
const fontSpec = (style: HandStyle, size: number, playpenWeight = 300, family=fontNames[style]) => (style === 'playpen' ? playpenWeight : style === 'lemonada' || style === 'marhey' ? 300 : 400) + ' ' + size + 'px "' + family + '"';
const clampSize = (n: number) => Math.max(12,Math.min(MAX_FONT_SIZE,n));
const autoItemSize = (text: string, base: number) => {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return clampSize(base + (words <= 2 ? 5 : words <= 4 ? 2 : words <= 7 ? 0 : -Math.min(9,words-7)));
};
function fitSize(ctx: CanvasRenderingContext2D, text: string, width: number, desired: number, style: HandStyle, ready: boolean, maxHeight = 34, playpenWeight = 300, family=fontNames[style]) {
  let fitted = clampSize(desired);
  const measure = () => {
    ctx.font = ready ? fontSpec(style,fitted,playpenWeight,family) : fitted + 'px Arial';
    return ctx.measureText(text);
  };
  let m = measure();
  while (fitted > 12 && (m.width > width-4 || m.actualBoundingBoxAscent+m.actualBoundingBoxDescent > maxHeight)) {
    fitted = Math.max(12,fitted-0.5); m=measure();
  }
  return fitted;
}
type HeaderFontKey = 'customer' | 'address' | 'date' | 'note' | 'total' | 'vat' | 'grand' | 'words';
const todayTaxDate=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const blank = (): Line => ({ item: '', qty: '', price: '' });
const W = 1024, H = 1455, MAX = 15;
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
const fmt = (n: number) => (n / 100).toFixed(2);
const readSavedImage=(blob:Blob)=>new Promise<string>((resolve,reject)=>{
 const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error||Error('IMAGE_READ_FAILED'));reader.readAsDataURL(blob);
});
function renderTaxRecord(c:HTMLCanvasElement,documentSerial:string,data:TaxPrintData,image:HTMLImageElement|null,stampImage:HTMLImageElement|null,fontReady:boolean,family=fontNames[data.style]){
    const {date,customer,address,lines,vat,note,words,size,cancelEmpty,headerSizes,style,playpenWeight,applyStamp,positions}=data;
    const effectiveVat=vat.trim()===''?'0':vat;
    const active=lines.filter(l=>l.item.trim()||l.qty!==''||l.price!=='');
    const customerWanted=headerSizes.customer??autoItemSize(customer,size);
    const addressWanted=headerSizes.address??headerSizes.customer??autoItemSize(address,size);
    const lineAmount=(l:Line)=>cents((Number(l.qty)||0)*(Number(l.price)||0));
    const total=active.reduce((sum,l)=>sum+lineAmount(l),0);
    const tax=Math.round(total*(Number(effectiveVat)||0)/100),grand=total+tax;
    const amountWords=words.trim()||taxAmountWords(grand,data.currency);
    if(!image)return false;
    c.width = 2048; c.height = 2910;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.scale(2,2);
    ctx.fillStyle = '#fff'; ctx.fillRect(0,0,W,H);
    ctx.drawImage(image,0,0,W,H);
    drawTaxCurrencyChecks(ctx,data.currency);
    // Resize the original printed B glyph only; retain the original template elsewhere.
    ctx.fillStyle='#fff';ctx.fillRect(405,269,38,42);
    ctx.drawImage(image,409*image.width/W,271*image.height/H,28*image.width/W,35*image.height/H,416,275,22,28);
    // Draw the entered serial in red without altering its digits.
    ctx.fillStyle = '#d40000'; ctx.font = '34px Arial'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.direction = 'ltr';
    const serialPos=positionOf(positions,'serial');
    ctx.save();ctx.translate(454+bounded(serialPos.x,80),289+bounded(serialPos.y,80));ctx.rotate(bounded(serialPos.angle,15)*Math.PI/180);
    ctx.font=clampSize(serialPos.size??34)+'px Arial';ctx.fillText(documentSerial,0,0,210);ctx.restore();
    const hand = (value: string,x: number,y: number,width: number,rtl = true,sz = size,maxHeight = 34,p:Placement={}) => {
      if (!value) return;
      ctx.save(); ctx.direction = rtl ? 'rtl' : 'ltr'; ctx.textAlign = rtl ? 'right' : 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#153b9e';
      // Measure and fit complete Arabic phrases, preserving contextual shaping.
      ctx.textBaseline = 'alphabetic';
      fitSize(ctx,value,width,p.size??sz,style,fontReady,maxHeight,playpenWeight,family);
      const ink=ctx.measureText(value);
      const baseline=y+(ink.actualBoundingBoxAscent-ink.actualBoundingBoxDescent)/2;
      ctx.translate(x+bounded(p.x,80),y+bounded(p.y,80));ctx.rotate(bounded(p.angle,15)*Math.PI/180);ctx.fillText(value,0,baseline-y,width - 4);
      ctx.restore();
    };
    const split = (n: number, y: number, whole: number, frac: number, sz = size, map?:PlacementMap,key='',withSymbol=false) => {
      hand(taxWholeAmount(n,data.currency,withSymbol),whole,y,whole===342 ? 92 : 127,false,sz,34,positionOf(map,key+'Whole'));
      hand(taxFractionAmount(n,data.currency),frac,y,45,false,sz,34,positionOf(map,key+'Frac'));
    };
    const parts = date.split('-');
    if (parts.length === 3) {
      hand(parts[0].slice(2),790,270,32,false,headerSizes.date ?? 23,34,positionOf(positions,'dateYear'));
      hand(parts[1],836,270,35,false,headerSizes.date ?? 23,34,positionOf(positions,'dateMonth'));
      hand(parts[2],875,270,27,false,headerSizes.date ?? 23,34,positionOf(positions,'dateDay'));
    }
    hand(customer,758,319,608,true,customerWanted,40,positionOf(positions,'customer'));
    hand(address,855,361,649,true,addressWanted,34,positionOf(positions,'address'));
    active.slice(0,MAX).forEach((l,i) => {
      const y = 534 + i * 42.5;
      const rowSize = l.fontSize ?? autoItemSize(l.item,size);
      hand(l.item,939,y,373,true,rowSize,34,positionOf(l.positions,'item'));
      hand(l.qty,500,y,98,false,rowSize,34,positionOf(l.positions,'qty'));
      if (l.price !== '') split(cents(Number(l.price)||0),y,342,419,rowSize,l.positions,'price');
      if (l.qty !== '' && l.price !== '') split(lineAmount(l),y,154,258,rowSize,l.positions,'amount');
    });
    if (note.trim() && active.length < MAX) hand(note,939,534 + active.length * 42.5,373,true,headerSizes.note ?? size,34,positionOf(positions,'note'));
    const occupied = Math.min(MAX,active.length+(note.trim()?1:0));
    if (cancelEmpty && active.length > 0 && occupied < MAX) {
      const top = 513 + occupied * (640/MAX) + 10;
      const bottom = 1153 - 10;
      if (bottom > top) {
        // Stable variation per invoice: preview, PDF and print use the same cancellation mark.
        let seed = 2166136261;
        for (const char of documentSerial+'|'+date) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
        const rand = () => {
          seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
          return seed / 4294967296;
        };
        const between = (lo:number, hi:number) => lo+(hi-lo)*rand();
        const h = bottom-top;
        const y = (fraction:number) => top + h*Math.max(0,Math.min(1,fraction));
        const x1=between(99,116), x2=between(922,939);
        const x3=between(99,116), x4=between(922,939);
        const y1=y(between(.025,.075)), y2=y(between(.025,.075));
        const y3=y(between(.925,.975)), y4=y(between(.925,.975));
        ctx.save();
        // Clip the mark strictly to the unused rows, including when only one remains.
        ctx.beginPath(); ctx.rect(91,top-3,852,h+6); ctx.clip();
        ctx.strokeStyle='#153b9e'; ctx.lineCap='round'; ctx.lineJoin='round';
        ctx.lineWidth=between(2.0,2.5);
        ctx.beginPath(); ctx.moveTo(x1,y1);
        ctx.bezierCurveTo(between(310,380),y(between(.005,.10)),between(650,735),y(between(.015,.11)),x2,y2);
        ctx.stroke();
        ctx.lineWidth=between(2.2,2.8);
        ctx.beginPath(); ctx.moveTo(x2,y2);
        ctx.bezierCurveTo(between(660,760),y(between(.24,.39)),between(270,395),y(between(.62,.77)),x3,y3);
        ctx.stroke();
        ctx.lineWidth=between(1.9,2.5);
        ctx.beginPath(); ctx.moveTo(x3,y3);
        ctx.bezierCurveTo(between(300,385),y(between(.88,.98)),between(650,730),y(between(.90,.995)),x4,y4);
        ctx.stroke(); ctx.restore();
      }
    }
    split(total,1181,154,258,headerSizes.total ?? size,positions,'total',true);
    {
      if (tax === 0) {
        // One centered dash per VAT amount cell, scaled to its actual width.
        ctx.save();
        ctx.strokeStyle = '#153b9e';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        for (const [left, right, key] of [[85,222,'vatWhole'],[222,293,'vatFrac']] as const) {
          const mid = (left + right) / 2;
          const p=positionOf(positions,key);const half = (right - left) * 0.32 * (p.size?clampSize(p.size)/(headerSizes.vat??size):1);ctx.save();ctx.translate(mid+bounded(p.x,80),1234+bounded(p.y,80));ctx.rotate(bounded(p.angle,15)*Math.PI/180);
          ctx.beginPath();
          ctx.moveTo(-half,1);
          ctx.lineTo(half,-1);
          ctx.stroke();ctx.restore();
        }
        ctx.restore();
      } else {
        split(tax,1234,154,258,headerSizes.vat ?? size,positions,'vat');
      }
    }
    split(grand,1288,154,258,headerSizes.grand ?? size,positions,'grand',true);
    if (Number(effectiveVat) > 0) hand(effectiveVat,416,1234,38,false,headerSizes.vat ?? 22,34,positionOf(positions,'vatRate'));
    hand(amountWords,793,1365,700,true,headerSizes.words ?? Math.min(size,26),34,positionOf(positions,'words'));
    // Size the official stamp to 40 mm on each actual A5 print copy.
    // Preserve the uploaded artwork, aspect ratio and ink colors.
    if (applyStamp && stampImage) {
      const maxSize=taxStampTemplateSize();
      const ratio=Math.min(maxSize/stampImage.naturalWidth,maxSize/stampImage.naturalHeight);
      const sw=stampImage.naturalWidth*ratio, sh=stampImage.naturalHeight*ratio;
      ctx.save();
      ctx.translate(717,1218);
      ctx.globalCompositeOperation='multiply';
      ctx.drawImage(stampImage,-sw/2,-sh/2,sw,sh);
      ctx.restore();
    }
    return true;
  };


const loadTaxImage=(src:string)=>new Promise<HTMLImageElement>((resolve,reject)=>{
 const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('TAX_ASSET_LOAD_FAILED'));image.src=src;
});
const taxCanvasBlob=(canvas:HTMLCanvasElement)=>new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('IMAGE_SAVE_FAILED')),'image/png'));
async function taxRecordImage(record:TaxPrintRecord):Promise<string>{
 if(record.renderedPng.size)return readSavedImage(record.renderedPng);
 if(record.templateVersion!=='tax-v1')throw Error('TAX_LEGACY_IMAGE_REQUIRED');
 const d=record.data;
 const family='TaxArchivePrint_'+crypto.randomUUID().replace(/-/g,'');
 const font=new URL(import.meta.env.BASE_URL+'fonts/tax-invoice/'+fontFiles[d.style],document.baseURI).href;
 const featureSettings=d.style==='playpen'?'"calt" '+(d.contextual?'1':'0')+', "ss01" '+(d.alternate==='ss01'?'1':'0')+', "ss02" '+(d.alternate==='ss02'?'1':'0'):'normal';
 const face=new FontFace(family,'url('+font+')',{weight:d.style==='lemonada'||d.style==='marhey'?'300 700':d.style==='playpen'?'100 800':'400',featureSettings});
 const [image,stamp]=await Promise.all([loadTaxImage(templateUrl),d.applyStamp?loadTaxImage(record.stampData):Promise.resolve(null),face.load()]);
 document.fonts.add(face);
 try{
  const canvas=document.createElement('canvas');
  if(!renderTaxRecord(canvas,record.serial,d,image,stamp,true,family))throw Error('IMAGE_SAVE_FAILED');
  return await readSavedImage(await taxCanvasBlob(canvas));
 }finally{document.fonts.delete(face);}
}

async function downloadTaxPdf(record:TaxPrintRecord,format:'pdf'|'pdf-original'='pdf'){
 const dataUrl=await taxRecordImage(record);
 const filename=documentPdfFilename('فاتورة ضريبية',record.serial,record.data.customer,record.data.date);
 if(format==='pdf-original')await saveTaxInvoiceOriginalPdf(dataUrl,filename.replace(/\.pdf$/i,' - الأصل فقط.pdf'));
 else await saveTaxInvoiceTwoUpPdf(dataUrl,filename);
}

const taxPaymentMethods={cash:'نقدي',bank:'تحويل / إيداع بنكي',cheque:'شيك',wallet:'محفظة إلكترونية',other:'أخرى'};
const emptyTaxPayment:TaxPaymentDraft={status:'unpaid',date:'',method:'',place:'',reference:'',notes:''};
function TaxPaymentDialog({row,editable,onClose,onSaved}:{row:TaxPrintSummary;editable:boolean;onClose:()=>void;onSaved:(payment:TaxPaymentTracking)=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 const attempt=useRef<{key:string;id:string}|null>(null);
 const saving=useRef(false);
 const [draft,setDraft]=useState<TaxPaymentDraft>(()=>row.payment?.status==='paid'?{status:'paid',date:row.payment.date,method:row.payment.method,place:row.payment.place,reference:row.payment.reference,notes:row.payment.notes}:editable?{...emptyTaxPayment,status:'paid',date:todayTaxDate()}:emptyTaxPayment);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [stale,setStale]=useState(false);
 const patch=(value:Partial<TaxPaymentDraft>)=>setDraft(old=>({...old,...value}));
 useEffect(()=>{const el=dialog.current;if(el&&!el.open)el.showModal();return()=>{if(el?.open)el.close();};},[]);
 const submit=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(!editable||saving.current||stale)return;
  if(draft.status==='paid'&&(!draft.date||!draft.method))return;
  if(draft.status==='unpaid'&&row.payment?.status==='paid'&&!window.confirm('إعادة الحالة إلى غير مسددة ستمسح بيانات السداد السابقة من سجل المتابعة فقط. هل تريد المتابعة؟'))return;
  const payment=draft.status==='paid'?draft:emptyTaxPayment;
  const key=JSON.stringify(payment);
  if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()};
  saving.current=true;setBusy(true);setError('');
  try{onSaved(await saveTaxPayment(row.id,payment,row.payment?.revision??0,attempt.current.id));}
  catch(e){
   const code=(e as Error).message;
   if(['TAX_PAYMENT_CHANGED','TAX_PAYMENT_REQUEST_REUSED'].includes(code)){setStale(true);setError('غيّر جهاز آخر حالة السداد. أغلق النافذة وحدّث السجل ثم أعد فتحها للمراجعة.');}
   else if(/PERMISSION_DENIED|401|403|ACTOR_CHANGED|LOGIN_REQUIRED/.test(code))setError('لا توجد صلاحية لتعديل السداد أو انتهت جلسة الدخول.');
   else setError('تعذر تأكيد الحفظ. بقيت البيانات في هذه النافذة؛ أعد المحاولة عند عودة الاتصال.');
  }finally{saving.current=false;setBusy(false);}
 };
 return <dialog ref={dialog} dir="rtl" className="tax-payment-dialog print:hidden" aria-labelledby="tax-payment-title" onCancel={e=>{e.preventDefault();if(!saving.current)onClose();}}>
  <form onSubmit={submit}>
   <header><div><h3 id="tax-payment-title">متابعة سداد الفاتورة الضريبية</h3><p>{row.serial} — {row.customer}</p></div><button type="button" className="tax-payment-close" aria-label="إغلاق" disabled={busy} onClick={onClose}>×</button></header>
   <div className="tax-payment-info">الإجمالي: <strong><bdi>{formatTaxSummary(row.totalCents,row.currency)}</bdi></strong><span>متابعة إدارية فقط — لا قيد محاسبي ولا تظهر في الفاتورة أو PDF.</span></div>
   <fieldset disabled={!editable||busy||stale}>
    <label>حالة السداد<select value={draft.status} onChange={e=>patch({status:e.target.value==='paid'?'paid':'unpaid',date:draft.date||todayTaxDate()})}><option value="unpaid">غير مسددة</option><option value="paid">مسددة ✓</option></select></label>
    {draft.status==='paid'&&<div className="tax-payment-fields">
     <label>تاريخ السداد<input type="date" required value={draft.date} onChange={e=>patch({date:e.target.value})}/></label>
     <label>طريقة السداد<select required value={draft.method} onChange={e=>patch({method:e.target.value as TaxPaymentDraft['method']})}><option value="">اختر طريقة السداد</option>{Object.entries(taxPaymentMethods).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
     <label>مكان السداد / البنك / المستلم<input maxLength={240} value={draft.place} onChange={e=>patch({place:e.target.value})} placeholder="مثال: بنك فلسطين / الفرع / اسم المستلم"/></label>
     <label>رقم المرجع / الحوالة (اختياري)<input maxLength={160} value={draft.reference} onChange={e=>patch({reference:e.target.value})}/></label>
     <label className="tax-payment-notes">ملاحظات السداد<textarea rows={3} maxLength={2000} value={draft.notes} onChange={e=>patch({notes:e.target.value})}/></label>
    </div>}
   </fieldset>
   {!editable&&<p className="tax-payment-muted">عرض فقط — تعديل السداد يتطلب الاتصال بالسجل المشترك وصلاحية تعديل الفواتير.</p>}
   {row.payment&&<p className="tax-payment-muted">آخر تحديث: {new Date(row.payment.updatedAt).toLocaleString('ar')}</p>}
   {error&&<p role="alert" className="tax-payment-error">{error}</p>}
   <footer><button type="button" disabled={busy} onClick={onClose}>{editable?'إلغاء':'إغلاق'}</button>{editable&&<button type="submit" className="tax-payment-save" disabled={busy||stale}>{busy?'جارٍ الحفظ…':'حفظ حالة السداد'}</button>}</footer>
  </form>
 </dialog>;
}

export const TaxInvoicePrintView: React.FC = () => {
  const template = templateUrl;
  const { settings,updateSettings,hasPermission } = useAccounting();
  const canReplaceStamp=hasPermission('view_settings')&&hasPermission('edit');
  const [savedStamp,setSavedStamp]=useState<string|null>(null);
  const stampUrl = savedStamp ?? (settings.taxStampUrl?.trim() || '');
  const [style,setStyle] = useState<HandStyle>('playpen');
  const [playpenWeight,setPlaypenWeight] = useState(300);
  const [contextual,setContextual] = useState(true);
  const [alternate,setAlternate] = useState<'standard'|'ss01'|'ss02'>('standard');
  const featureSettings = style==='playpen' ? '"calt" '+(contextual?'1':'0')+', "ss01" '+(alternate==='ss01'?'1':'0')+', "ss02" '+(alternate==='ss02'?'1':'0') : 'normal';
  const fontKey = style+':'+featureSettings;
  const [loadedStyle,setLoadedStyle] = useState<string | null>(null);
  const fontReady = loadedStyle === fontKey;
  const font = new URL(import.meta.env.BASE_URL + 'fonts/tax-invoice/' + fontFiles[style], document.baseURI).href;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [loadedStamp,setLoadedStamp] = useState<{url:string;image:HTMLImageElement} | null>(null);
  const stampImage = loadedStamp?.url === stampUrl ? loadedStamp.image : null;
  const [stampChoice,setApplyStamp] = useState<boolean|null>(null);
  const applyStamp=stampChoice??!!stampUrl;
  const stampPngCache=useRef<{source:string;png:string}|null>(null);
  const [stampUploading,setStampUploading]=useState(false);
  const [stampFailed,setStampFailed] = useState(false);
  const [serial, setSerial] = useState('');
  const [nextSerial,setNextSerial]=useState('');
  const [sequenceReady,setSequenceReady]=useState(false);
  const [centralCount,setCentralCount]=useState(0);
  const [initialDate,setInitialDate]=useState(todayTaxDate);
  const [date, setDate] = useState(initialDate);
  const [customer, setCustomer] = useState('');
  const [address, setAddress] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [vat, setVat] = useState('0');
  const [currency,setCurrency]=useState<TaxPrintCurrency|undefined>('ILS');
  const effectiveVat=vat.trim()===''?'0':vat;
  const [note, setNote] = useState('');
  const [words, setWords] = useState('');
  const [size, setSize] = useState(27);
  const [cancelEmpty, setCancelEmpty] = useState(true);
  const [headerSizes, setHeaderSizes] = useState<Partial<Record<HeaderFontKey, number>>>({});
  const [message, setMessage] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tab,setTab]=useState<'edit'|'archive'>('edit');
  const [positions,setPositions]=useState<PlacementMap>({});
  const [rowPage,setRowPage]=useState(0);
  const [archiveOffset,setArchiveOffset]=useState(0);
  const [archivePageSize,setArchivePageSize]=useState(8);
  const archiveViewport=useRef<HTMLDivElement>(null);
  const archiveHeader=useRef<HTMLTableSectionElement>(null);
  const [archiveQuery,setArchiveQuery]=useState('');
  const [paymentFilter,setPaymentFilter]=useState<'all'|'paid'|'unpaid'>('all');
  const [paymentRow,setPaymentRow]=useState<TaxPrintSummary|null>(null);
  const [paymentTrackingVersion,setPaymentTrackingVersion]=useState<1|undefined>();
  const [archive,setArchive]=useState<TaxPrintSummary[]>([]);
  const [archiveBusy,setArchiveBusy]=useState(false);
  const [pending,setPending]=useState<TaxPending|undefined>();
  const [confirmRejectedId,setConfirmRejectedId]=useState<string|null>(null);
  const [sharedOnline,setSharedOnline]=useState(false);
  const [dataOnlyVersion,setDataOnlyVersion]=useState<'tax-v1'|undefined>();
  const [pendingReady,setPendingReady]=useState(false);
  const [saved,setSaved]=useState<{id:string;createdAt:string;updatedAt:string;fingerprint:string}|null>(null);
  const [archiveError,setArchiveError]=useState('');
  const [lastSavedId,setLastSavedId]=useState<string|null>(null);
  const [lastSavedSerial,setLastSavedSerial]=useState('');
  const previewArea=useRef<HTMLDivElement>(null);
  const [previewWidth,setPreviewWidth]=useState(0);
  const archiveLock=useRef(false);
  const [availableHeight,setAvailableHeight]=useState(650);
  const compact=availableHeight<590;
  const host=useRef<HTMLElement>(null);
  useEffect(()=>{
    const el=host.current;if(!el)return;
    const resize=()=>setAvailableHeight(el.clientHeight);
    resize();const ob=new ResizeObserver(resize);ob.observe(el);return()=>ob.disconnect();
  },[]);
  useEffect(()=>{
    const area=previewArea.current;if(!area)return;
    const measure=()=>setPreviewWidth(Math.floor(Math.min(area.clientWidth,area.clientHeight*W/H)));
    measure();const ob=new ResizeObserver(measure);ob.observe(area);return()=>ob.disconnect();
  },[]);
  const perPage=Math.min(7,Math.max(1,Math.floor((availableHeight-320)/40)));
  const visiblePage=Math.min(rowPage,Math.max(0,Math.ceil(lines.length/perPage)-1));
  const data:TaxPrintData={serial,date,customer,address,lines,vat:effectiveVat,note,words,size,cancelEmpty,headerSizes,style,playpenWeight,contextual,alternate,applyStamp,positions:Object.keys(positions).length?positions:undefined,currency};
  const fingerprint=JSON.stringify(data);
  const hasInput=!!((date!==initialDate)||customer||address||effectiveVat!=='0'||currency!== 'ILS'||note||words||lines.some(l=>l.item||l.qty||l.price)||(!nextSerial&&serial));
  const dirty=saved?saved.fingerprint!==fingerprint:hasInput;
  const refreshArchive=async()=>{
    try{
      const snapshot=await refreshSharedTaxArchive();
      setDataOnlyVersion(snapshot.dataOnlyVersion);setPaymentTrackingVersion(snapshot.paymentTrackingVersion);setArchive(snapshot.records);setNextSerial(snapshot.next);setCentralCount(snapshot.records.filter(row=>row.shared).length);setSharedOnline(snapshot.online);setArchiveError(snapshot.warning);setSequenceReady(snapshot.online||!!snapshot.next);
      return snapshot;
    }catch{setSharedOnline(false);setPaymentTrackingVersion(undefined);setSequenceReady(false);setArchive([]);setNextSerial('');setCentralCount(0);setArchiveError('تعذر قراءة السجل المشترك. تحقق من صلاحية الدخول والاتصال.');return undefined;}
  };
  useEffect(()=>{if(sequenceReady&&!saved&&!pending&&!archiveBusy)setSerial(current=>resolveTaxDraftSerial(current,nextSerial,centralCount,sharedOnline));},[sequenceReady,saved,pending,nextSerial,centralCount,sharedOnline,archiveBusy]);
  useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(dirty||archiveLock.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
  const filteredArchive=archive.filter(r=>(paymentFilter==='all'||(r.payment?.status??'unpaid')===paymentFilter)&&[r.serial,r.customer,r.date,r.payment?.place,r.payment?.reference,r.payment?.notes].join(' ').toLowerCase().includes(archiveQuery.trim().toLowerCase()));
  const archivePages=Math.max(1,Math.ceil(filteredArchive.length/archivePageSize));
  const currentArchivePage=Math.min(Math.floor(archiveOffset/archivePageSize),archivePages-1);
  // Measure the actual list area, not the outer editor or a fixed screen breakpoint.
  // The row-height CSS variable is shared with the table; unusual local rows may
  // grow and remain reachable by scrolling, without resizing the navigation.
  useEffect(()=>{
    if(tab!=='archive')return;
    const viewport=archiveViewport.current,header=archiveHeader.current;
    if(!viewport||!header)return;
    const measure=()=>{
      if(!viewport.clientHeight)return;
      const rowHeight=parseFloat(getComputedStyle(viewport).getPropertyValue('--tax-archive-row-height'));
      const size=taxArchivePageCapacity(viewport.clientHeight,header.getBoundingClientRect().height,rowHeight);
      setArchivePageSize(previous=>previous===size?previous:size);
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(viewport);observer.observe(header);
    return()=>observer.disconnect();
  },[tab]);
  useEffect(()=>{
    // Clamp the anchor if filtering/refresh removes records. On resize keep
    // the former first record within the newly sized page.
    setArchiveOffset(previous=>Math.min(previous,Math.max(0,filteredArchive.length-1)));
  },[filteredArchive.length]);
  useEffect(()=>{
    if(tab==='archive'&&archiveViewport.current)archiveViewport.current.scrollTop=0;
  },[tab,currentArchivePage,archiveQuery,paymentFilter,archivePageSize]);
  const active = lines.filter(l => l.item.trim() || l.qty !== '' || l.price !== '');
  const customerWanted = headerSizes.customer ?? autoItemSize(customer,size);
  const addressWanted = headerSizes.address ?? headerSizes.customer ?? autoItemSize(address,size);
  const headerPart=(key:string,label:string,base:number)=>({label,value:positionOf(positions,key),size:base,change:(p:Placement)=>setPositions(old=>setPosition(old,key,p))});
  const rowPart=(index:number,key:string,label:string,base:number)=>({label,value:positionOf(lines[index].positions,key),size:base,change:(p:Placement)=>setLines(old=>old.map((l,i)=>i===index?{...l,positions:setPosition(l.positions,key,p)}:l))});
  const headerControl=(label:string,key:string,base:number)=><PlacementControl label={label} parts={[headerPart(key,label,base)]}/>;
  const splitControl=(label:string,key:string,base:number)=><PlacementControl label={label} parts={[headerPart(key+'Whole','صحيح',base),headerPart(key+'Frac','كسور',base)]}/>;
  const rowControl=(i:number,label:string,key:string,base:number,split=false)=><PlacementControl label={label+' '+(i+1)} parts={split?[rowPart(i,key+'Whole','صحيح',base),rowPart(i,key+'Frac','كسور',base)]:[rowPart(i,key,label,base)]}/>;
  const validLine = (l: Line) => !!l.item.trim() && l.qty !== '' && l.price !== '' && Number.isFinite(Number(l.qty)) && Number(l.qty) > 0 && Number.isFinite(Number(l.price)) && Number(l.price) >= 0 && Number(l.price) <= 999999 && Number(l.qty) <= 999999 && Math.abs(Number(l.price)*100 - Math.round(Number(l.price)*100)) < 0.000001;
  const lineAmount = (l: Line) => cents((Number(l.qty) || 0) * (Number(l.price) || 0));
  const total = active.reduce((sum,l) => sum + lineAmount(l),0);
  const tax = Math.round(total * (Number(effectiveVat) || 0) / 100);
  const grand = total + tax;
  const amountWords = words.trim() || taxAmountWords(grand,currency);
  const saveBlockReason =
    stampUploading ? 'انتظر اعتماد الختم.' :
    !pendingReady ? 'انتظر قراءة الطلبات المحفوظة.' :
    pending ? 'يوجد طلب سابق يحتاج إلى تأكيد أو مراجعة.' :
    !sequenceReady ? 'انتظر قراءة الترقيم المركزي.' :
    !image ? 'انتظر تحميل نموذج الفاتورة.' :
    applyStamp&&!stampImage ? 'الختم غير جاهز؛ انتظر تحميله أو ألغِ علامة وضع الختم.' :
    !fontReady ? 'انتظر تحميل الخط المختار.' :
    !/^\d{1,12}$/.test(serial) ? 'رقم الفاتورة غير متاح أو غير صحيح.' :
    !date||!date.startsWith('20') ? 'أدخل تاريخًا صحيحًا.' :
    !customer.trim() ? 'أدخل اسم العميل.' :
    active.length===0 ? 'أضف بندًا واحدًا على الأقل.' :
    !active.every(validLine) ? 'راجع اسم الصنف والكمية وسعر الوحدة في كل بند مدخل.' :
    active.length+(note.trim()?1:0)>MAX ? 'عدد البنود يتجاوز مساحة النموذج.' :
    !Number.isFinite(Number(effectiveVat))||Number(effectiveVat)<0||Number(effectiveVat)>100 ? 'نسبة الضريبة يجب أن تكون بين 0 و100.' :
    !Number.isFinite(grand)||grand>9999999999 ? 'إجمالي الفاتورة يتجاوز الحد المسموح.' : '';
  const ready = !saveBlockReason;

  useEffect(() => {
    setImage(null);
    if (!template) return;
    let stopped = false;
    const img = new Image();
    img.onload = () => {
      if (stopped) return;
      if (Math.abs(img.width / img.height - W / H) > 0.025) { setMessage('أبعاد النموذج الأصلي المدمج غير صحيحة.'); return; }
      setImage(img);
    };
    img.onerror = () => { if (!stopped) setMessage('تعذر فتح النموذج الأصلي المدمج. أعد فتح الشاشة.'); };
    img.src = template;
    return () => { stopped = true; };
  }, [template]);

  useEffect(() => {
    setLoadedStamp(null);
    setStampFailed(false);
    if (!stampUrl) return;
    let stopped=false;
    const img=new Image();
    if (!/^(data:|blob:)/i.test(stampUrl)) img.crossOrigin='anonymous';
    img.onload=()=>{if(!stopped)setLoadedStamp({url:stampUrl,image:img});};
    img.onerror=()=>{if(!stopped)setStampFailed(true);};
    img.src=stampUrl;
    return ()=>{stopped=true;};
  },[stampUrl]);

  useEffect(() => {
    setLoadedStyle(null);
    if (!font) return;
    let stopped = false;
    let face: FontFace | undefined;
    (async () => {
      try {
        face = new FontFace(fontNames[style], 'url(' + font + ')', {weight:style==='lemonada'||style==='marhey'?'300 700':style==='playpen'?'100 800':'400',featureSettings});
        await face.load();
        if (stopped) return;
        document.fonts.add(face);
        setLoadedStyle(fontKey);
      } catch { if (!stopped) setMessage('تعذر تحميل الخط المدمج. أعد فتح الشاشة قبل الطباعة.'); }
    })();
    return () => { stopped = true; if (face) document.fonts.delete(face); };
  }, [font,style,featureSettings,fontKey]);

  const renderInvoice=(c:HTMLCanvasElement,documentSerial:string)=>renderTaxRecord(c,documentSerial,data,image,stampImage,fontReady);
  // Coalesce rapid edits; final print/save still renders immediately at full resolution.
  useEffect(()=>{const timer=window.setTimeout(()=>{if(canvas.current)renderInvoice(canvas.current,serial);},250);return()=>window.clearTimeout(timer);},[image,fontReady,style,serial,date,customer,customerWanted,address,addressWanted,lines,vat,note,words,size,headerSizes,cancelEmpty,playpenWeight,stampImage,applyStamp,positions,currency]);

  const finishPending=async(p:TaxPending)=>{
    if(p.status!=='done')return;
    const record=p.record,next=p.next||'';
    setNextSerial(next);setLastSavedId(record.id);setLastSavedSerial(record.serial);
    if(p.expectedUpdatedAt){
      loadFields(record);
      setSaved({id:record.id,createdAt:record.createdAt,updatedAt:record.updatedAt,fingerprint:JSON.stringify(record.data)});
    }else clearForm(next);
    setMessage('تم تأكيد حفظ الفاتورة '+record.serial+' في السجل المشترك.'+(!p.expectedUpdatedAt&&next?' — الرقم التالي '+next:''));
    // The committed record is kept locally until the user has a chance to export.
    if(p.action==='pdf'||p.action==='pdf-original'||p.action==='print'){
      try{if(p.action==='print')await printImage(await taxRecordImage(record));else await downloadTaxPdf(record,p.action);}
      catch{setMessage('تم حفظ الفاتورة '+record.serial+' مركزيًا، لكن تعذر إخراج المستند. أعد الإخراج من السجل.');}
    }
    await acknowledgeTaxPending(p);setPending(undefined);
    const summary:TaxPrintSummary={id:record.id,serial:record.serial,createdAt:record.createdAt,updatedAt:record.updatedAt,totalCents:record.totalCents,shared:true,customer:record.data.customer,date:record.data.date,currency:record.data.currency};
    setArchive(old=>retainNewerTaxPayments([summary,...old.filter(row=>row.id!==record.id)],old).sort((a,b)=>Number(b.serial)-Number(a.serial)));
    if(!p.expectedUpdatedAt)setCentralCount(old=>old+1);
    setSharedOnline(true);setSequenceReady(true);
    // The periodic refresh reconciles other devices without blocking this save.
  };
  const retryPending=async()=>{
    if(archiveLock.current)return;
    archiveLock.current=true;setArchiveBusy(true);
    try{
      const p=await flushTaxPending();setPending(p);
      if(p?.status==='done')await finishPending(p);
      else if(p?.status==='conflict')setMessage('تعارض في الرقم أو نسخة الفاتورة. الطلب محفوظ محليًا ولم يستبدل بيانات أي جهاز.');
      else if(p)setMessage('تم حفظ الطلب محليًا؛ ينتظر تأكيد الخادم قبل اعتماد الرقم أو إخراج المستند.');
    }catch{setMessage('تعذر تأكيد المزامنة؛ الطلب المحلي محفوظ.');}
    finally{setPendingReady(true);archiveLock.current=false;setArchiveBusy(false);}
  };
  const saveInvoice=async(action:TaxPending['action']='save')=>{
    if(!ready||!canvas.current||archiveLock.current)return;
    archiveLock.current=true;setArchiveBusy(true);setMessage('');
    try{
      // Fresh server sequence immediately before rendering a new invoice. Never change an existing invoice's number.
      // Existing invoices keep their confirmed serial; the server checks their revision.
      const snapshot=saved||dataOnlyVersion?undefined:await refreshArchive();
      if(!saved&&!dataOnlyVersion&&!snapshot)throw Error('TAX_SEQUENCE_UNAVAILABLE');
      const documentSerial=saved||dataOnlyVersion?serial:resolveTaxDraftSerial(serial,snapshot!.next,snapshot!.records.filter(row=>row.shared).length,snapshot!.online);
      if(!/^\d{1,12}$/.test(documentSerial))throw Error('TAX_SEQUENCE_UNAVAILABLE');
      if(!saved)setSerial(documentSerial);
      const format=dataOnlyVersion??snapshot?.dataOnlyVersion;
      let stampData='';
      if(applyStamp){
        if(!stampImage)throw Error('STAMP_NOT_READY');
        if(stampPngCache.current?.source===stampUrl)stampData=stampPngCache.current.png;
        else if(stampUrl.startsWith('data:image/png;base64,'))stampData=stampUrl;
        else{
          const stamp=document.createElement('canvas');stamp.width=stampImage.naturalWidth;stamp.height=stampImage.naturalHeight;
          const ctx=stamp.getContext('2d');if(!ctx)throw Error('STAMP_CONTEXT');
          ctx.drawImage(stampImage,0,0);stampData=stamp.toDataURL('image/png');
          stampPngCache.current={source:stampUrl,png:stampData};
        }
      }
      let renderedPng=new Blob();
      // Legacy servers still require a raster. New servers receive only the versioned inputs.
      if(!format){const output=document.createElement('canvas');if(!renderInvoice(output,documentSerial))throw Error('IMAGE_SAVE_FAILED');renderedPng=await taxCanvasBlob(output);}
      const now=new Date().toISOString();
      const record:TaxPrintRecord={id:saved?.id||crypto.randomUUID(),createdAt:saved?.createdAt||now,updatedAt:now,data:{...data,serial:documentSerial},stampData,totalCents:grand,renderedPng,serial:documentSerial,...(format?{templateVersion:format}:{})};
      const p=await queueTaxSave(record,saved?.updatedAt,action);
      setPending(p);
      const result=await flushTaxPending();setPending(result||p);
      if(result?.status==='done')await finishPending(result);
      else setMessage(result?.status==='conflict'?'تعارض الرقم أو النسخة؛ الطلب محفوظ محليًا للمراجعة.':'تم حفظ الطلب محليًا؛ سيتم إرساله عند عودة الاتصال، ولن يطبع رقم غير مؤكد.');
    }catch(e){setMessage(String(e).includes('TAX_PENDING_EXISTS')?'يوجد طلب محفوظ ينتظر المزامنة.':String(e).includes('TAX_SEQUENCE_UNAVAILABLE')?'تعذر تأكيد الرقم من السجل المركزي؛ بقيت المدخلات دون حذف.':'تعذر تأكيد الحفظ؛ لم تُحذف المدخلات.');}
    finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const loadFields=(r:TaxPrintRecord)=>{
    const d=r.data;
    setSavedStamp(d.applyStamp?r.stampData:null);loadData(d);
  };
  const loadData=(d:TaxPrintData)=>{
    setSerial(d.serial);setDate(d.date);setCustomer(d.customer);setAddress(d.address);setLines(d.lines);setVat(d.vat);setCurrency(taxPrintCurrency(d.currency));setNote(d.note);setWords(d.words);setSize(d.size);setCancelEmpty(d.cancelEmpty);setHeaderSizes(d.headerSizes);setPositions(d.positions??{});setStyle(d.style);setPlaypenWeight(d.playpenWeight);setContextual(d.contextual);setAlternate(d.alternate);setApplyStamp(d.applyStamp);
    setRowPage(0);setTab('edit');
  };
  const reviewConflict=async()=>{
    if(!pending||archiveLock.current)return;
    if(!window.confirm('استعادة بيانات الطلب المحفوظ ومراجعة الرقم الجديد قبل الحفظ؟'))return;
    archiveLock.current=true;setArchiveBusy(true);
    try{
      const snapshot=await refreshArchive();if(!snapshot?.online||!snapshot.next)throw Error('TAX_SEQUENCE_UNAVAILABLE');
      await restoreTaxConflict(pending);
      loadFields(pending.record);setSaved(null);setSerial(snapshot.next);setPending(undefined);
      setMessage('تم استعادة البيانات. راجع الرقم الجديد ثم احفظ الفاتورة.');
    }catch{setMessage('تعذر استعادة الطلب؛ بقي محفوظًا محليًا.');}
    finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const closeRejectedRequest=()=>{
    if(!pending||pending.status!=='conflict'||archiveLock.current)return;
    setConfirmRejectedId(pending.requestId);
  };
  const confirmCloseRejectedRequest=async()=>{
    if(!pending||pending.status!=='conflict'||confirmRejectedId!==pending.requestId||archiveLock.current)return;
    const rejected=pending;
    archiveLock.current=true;setArchiveBusy(true);
    try{
      const snapshot=await readCentralTaxSnapshot();
      await archiveRejectedTaxPending(rejected);
      setConfirmRejectedId(null);setPending(undefined);
      setArchive(old=>[...snapshot.records,...old.filter(row=>!row.shared&&!snapshot.records.some(r=>r.id===row.id))]);
      setNextSerial(snapshot.next);setCentralCount(snapshot.records.length);setSharedOnline(true);setSequenceReady(true);setArchiveError('');
      clearForm(snapshot.next);
      setMessage('تم إغلاق الطلب المتعارض '+rejected.record.serial+' دون المساس بالسجل المركزي.'+(snapshot.next?' — الرقم التالي '+snapshot.next:''));
    }catch{setMessage('تعذر إغلاق الطلب بأمان؛ بقي محفوظًا دون تغيير. تحقق من الاتصال وأعد المحاولة.');}
    finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const downloadRejectedCopy=async()=>{
    if(!pending||pending.status!=='conflict'||archiveLock.current)return;
    archiveLock.current=true;setArchiveBusy(true);
    try{
      // Recovery copy of rejected data, deliberately not an issued invoice/PDF.
      const record=pending.record;
      const blob=new Blob([JSON.stringify({...record,renderedPng:record.renderedPng.size?await readSavedImage(record.renderedPng):'',status:'rejected-recovery-only',requestId:pending.requestId,error:pending.error})],{type:'application/json'});
      const url=URL.createObjectURL(blob);const link=document.createElement('a');
      link.href=url;link.download='tax-rejected-recovery-'+record.serial+'.json';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      setMessage('تم طلب تنزيل نسخة استرداد للطلب المرفوض (ليست فاتورة معتمدة).');
    }catch{setMessage('تعذر تنزيل نسخة الاسترداد؛ الطلب المحلي محفوظ.');}
    finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const latestTaxPoll=useRef<()=>Promise<void>>(async()=>{});
  latestTaxPoll.current=async()=>{
    if(archiveLock.current)return;
    try{
      const p=await getTaxPending();if(archiveLock.current)return;setPending(p);setPendingReady(true);
      if(p?.status==='done'||p?.status==='pending'){await retryPending();return;}
      await refreshArchive();
    }catch{setArchiveError('تعذر قراءة الطلب المحلي؛ لا تحذف بيانات الموقع.');}
  };
  useEffect(()=>{
    const poll=()=>void latestTaxPoll.current();
    poll();const timer=window.setInterval(poll,10000);window.addEventListener('online',poll);window.addEventListener('focus',poll);
    return()=>{window.clearInterval(timer);window.removeEventListener('online',poll);window.removeEventListener('focus',poll);};
  },[]);
  const openInvoice=async(id:string)=>{
    if(pending||archiveLock.current||(dirty&&!window.confirm('توجد تعديلات غير محفوظة. هل تريد فتح فاتورة أخرى؟')))return;
    archiveLock.current=true;setArchiveBusy(true);
    try{
      const r=await readSharedTaxRecord(id,archive.find(row=>row.id===id)?.shared!==false,true);if(!r)throw Error('NOT_FOUND');
      if(!r.shared)throw Error('TAX_LEGACY_NOT_SYNCED');
      loadFields(r);
      setSaved({id:r.id,createdAt:r.createdAt,updatedAt:r.updatedAt,fingerprint:JSON.stringify(r.data)});
      setRowPage(0);setTab('edit');setMessage('تم فتح الفاتورة المحفوظة.');
    }catch{setArchiveError('تعذر فتح الفاتورة المشتركة. تحقق من الاتصال أو نقل النسخة المحلية.');}
    finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const archivedPdf=async(id:string,action:'pdf'|'pdf-original'|'print'='pdf')=>{
    if(archiveLock.current)return;archiveLock.current=true;setArchiveBusy(true);
    try{
      const r=await readSharedTaxRecord(id,archive.find(row=>row.id===id)?.shared!==false);if(!r)throw Error('NOT_FOUND');
      if(action==='print'){await printImage(await taxRecordImage(r));return;}
      await downloadTaxPdf(r,action);
    }catch{setArchiveError('تعذر إخراج النسخة المحفوظة.');}finally{archiveLock.current=false;setArchiveBusy(false);}
  };
  const update = (index: number,key: 'item' | 'qty' | 'price',value: string) => setLines(old => old.map((l,i) => i===index ? {...l,[key]:value} : l));
  // Re-export an unchanged committed document without a new database revision.
  // Otherwise keep the chosen PDF format in the durable save request.
  const exportPdf=(format:'pdf'|'pdf-original')=>{
    if(saved&&!dirty)void archivedPdf(saved.id,format);
    else void saveInvoice(format);
  };
  const printImage = async(dataUrl:string) => {
    // Use the same A5 positions and copy mask as the PDF exporter.
    const {copy,width,height}=await prepareTaxInvoiceTwoUpImages(dataUrl);
    const layout=taxTwoUpLayout(width,height);
    const frame=document.createElement('iframe');
    frame.style.cssText='position:fixed;width:1px;height:1px;left:-10000px;top:0;border:0';
    document.body.appendChild(frame);
    const doc=frame.contentDocument,win=frame.contentWindow;
    if(!doc||!win){frame.remove();throw Error('TAX_PRINT_FRAME_FAILED');}
    try{
      doc.open();doc.write('<!doctype html><html><head><title>Tax invoice</title><style>@page{size:A4 landscape;margin:0}html,body{margin:0;padding:0;width:297mm;height:210mm;overflow:hidden}body{position:relative}img{position:absolute;display:block;max-width:none;max-height:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}</style></head><body></body></html>');doc.close();
      const add=(src:string,pos:typeof layout.original)=>new Promise<void>((resolve,reject)=>{
        const img=doc.createElement('img');
        img.style.cssText='left:'+pos.x+'mm;top:'+pos.y+'mm;width:'+pos.width+'mm;height:'+pos.height+'mm';
        img.onload=()=>resolve();img.onerror=()=>reject(Error('TAX_PRINT_IMAGE_FAILED'));
        doc.body.appendChild(img);img.src=src;
      });
      await Promise.all([add(dataUrl,layout.original),add(copy.toDataURL('image/png'),layout.copy)]);
      win.addEventListener('afterprint',()=>frame.remove(),{once:true});
      win.focus();win.print();
    }catch(error){frame.remove();throw error;}
  };
  const print=()=>void saveInvoice('print');
  const field='w-full rounded border border-slate-300 px-2 py-1.5 text-sm bg-white text-slate-900';
  const clearForm=(next:string)=>{setSaved(null);setSavedStamp(null);setRowPage(0);setTab('edit');setSerial(next);const today=todayTaxDate();setInitialDate(today);setDate(today);setCustomer('');setAddress('');setLines([blank()]);setVat('0');setNote('');setWords('');setApplyStamp(null);setPositions({});setCurrency('ILS');};
  // Cancel only the current unsaved input, never a central document or an outbox request.
  const cancelEntry=()=>{
    if(!pendingReady||pending||archiveBusy||stampUploading||archiveLock.current)return;
    if(dirty&&!window.confirm(saved?'إلغاء التعديلات غير المحفوظة والعودة إلى بيانات الفاتورة الأصلية؟':'إلغاء المدخلات الحالية مع الاحتفاظ بنفس رقم الفاتورة؟'))return;
    if(saved){
      // Restore the last confirmed fields for an existing invoice, retaining its identity and stamp.
      loadData(JSON.parse(saved.fingerprint) as TaxPrintData);
      setMessage('تم إلغاء التعديلات غير المحفوظة؛ الفاتورة '+serial+' باقية في السجل.');
      return;
    }
    const currentSerial=serial;
    clearForm(currentSerial);
    setMessage('تم إلغاء المدخلات؛ رقم الفاتورة '+currentSerial+' محفوظ للنموذج الحالي.');
  };
  const reset=async()=>{if(pending||archiveLock.current||(dirty&&!window.confirm('توجد تعديلات غير محفوظة. هل تريد نموذجاً جديداً؟')))return;archiveLock.current=true;setArchiveBusy(true);try{const snapshot=await refreshArchive();if(!snapshot)throw Error('TAX_SEQUENCE_UNAVAILABLE');clearForm(snapshot.next);setMessage(snapshot.next?'رقم الفاتورة التالية: '+snapshot.next:'');}catch{setMessage('تعذر قراءة الرقم التالي؛ تم الاحتفاظ بالنموذج الحالي.');}finally{archiveLock.current=false;setArchiveBusy(false);}};
  const replaceTaxStamp=async(file:File)=>{
    if(!canReplaceStamp||archiveLock.current||stampUploading)return;
    if(!window.confirm('سيُعتمد هذا الختم للفواتير الضريبية الجديدة فقط على جميع الأجهزة. لن يتغير ختم الكشوفات أو السندات. هل تريد المتابعة؟'))return;
    archiveLock.current=true;setStampUploading(true);
    try{
      const url=await resizeAndCompressImage(file,600,600,.96);
      if(!await updateSettings({taxStampUrl:url}))throw Error('STAMP_SETTINGS_NOT_CONFIRMED');
      if(!saved){setSavedStamp(null);setApplyStamp(null);}
      setMessage('تم اعتماد الختم الضريبي للفواتير الجديدة فقط؛ الفواتير السابقة تحتفظ بختمها.');
    }catch{setMessage('تعذر تأكيد تغيير الختم الضريبي. تحقق من الإعدادات والاتصال.');}
    finally{archiveLock.current=false;setStampUploading(false);}
  };
  const adoptArchivedTaxStamp=async()=>{
    if(!canReplaceStamp||archiveLock.current||stampUploading||!savedStamp||!savedStamp.startsWith('data:image/png;base64,'))return;
    if(!window.confirm('اعتماد ختم هذه الفاتورة للفواتير الضريبية الجديدة فقط؟ لن يتغير ختم الكشوفات أو الفاتورة المحفوظة.'))return;
    archiveLock.current=true;setStampUploading(true);
    try{
      if(!await updateSettings({taxStampUrl:savedStamp}))throw Error('STAMP_SETTINGS_NOT_CONFIRMED');
      setMessage('تم اعتماد الختم المحفوظ كختم ضريبي مستقل.');
    }catch{setMessage('تعذر تأكيد اعتماد الختم الضريبي. بقي الختم المحفوظ كما هو.');}
    finally{archiveLock.current=false;setStampUploading(false);}
  };
  return <section ref={host} dir="rtl" className="tax-print-workspace print:hidden">
    <div className="tax-print-grid">
      <div className="tax-print-editor bg-white border rounded-lg">
        {tab==='archive'?<div className="tax-archive">
          <div className="tax-archive-heading">
            <strong>سجل الفواتير الضريبية المستقل</strong>
            <input className={field} aria-label="بحث سجل الفواتير الضريبية" placeholder="بحث بالرقم أو العميل أو السداد" value={archiveQuery} onChange={e=>{setArchiveQuery(e.target.value);setArchiveOffset(0);}}/>
            <div className="tax-payment-filters"><label>حالة السداد <select aria-label="تصفية حسب حالة السداد" value={paymentFilter} onChange={e=>{setPaymentFilter(e.target.value as typeof paymentFilter);setArchiveOffset(0);}}><option value="all">الكل</option><option value="unpaid">غير مسددة</option><option value="paid">مسددة</option></select></label><button type="button" disabled={archiveBusy} onClick={()=>void refreshArchive()}>تحديث السجل</button></div>
          </div>
          {archiveError&&<p role="alert" className="text-red-700">{archiveError}</p>}
          {sharedOnline&&!paymentTrackingVersion&&<p role="alert" className="text-xs text-amber-700">تحديث السيرفر مطلوب لتفعيل حفظ حالة السداد.</p>}
          <div className="tax-archive-viewport" ref={archiveViewport} role="region" aria-label="جدول سجل الفواتير الضريبية" tabIndex={0}>
          <table className="tax-archive-table"><thead ref={archiveHeader}><tr><th>الرقم</th><th>التاريخ</th><th>العميل</th><th>الإجمالي</th><th>حالة السداد</th><th>الإجراء</th></tr></thead><tbody>
          {!filteredArchive.length&&<tr><td colSpan={6}>لا توجد فواتير محفوظة مطابقة.</td></tr>}
          {filteredArchive.slice(currentArchivePage*archivePageSize,(currentArchivePage+1)*archivePageSize).map(r=><tr key={r.id}><td>{r.serial}{!r.shared&&<small className="block text-amber-700">محلي — غير معتمد مركزيًا</small>}</td><td>{r.date}</td><td title={r.customer}>{r.customer}</td><td><bdi>{formatTaxSummary(r.totalCents,r.currency)}</bdi></td><td><button type="button" className={'tax-payment-status '+(r.payment?.status==='paid'?'is-paid':'is-unpaid')} title={r.payment?.status==='paid'?[r.payment.date,r.payment.place,r.payment.notes].filter(Boolean).join(' — '):'لم تسجل حالة سداد'} disabled={archiveBusy||(!paymentTrackingVersion&&!r.payment)} onClick={()=>setPaymentRow(r)}>{r.payment?.status==='paid'?'✓ مسددة':'○ غير مسددة'}</button></td><td><button type="button" disabled={archiveBusy||!r.shared} onClick={()=>void openInvoice(r.id)}>تعديل</button> <button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(r.id,'print')}>طباعة</button> <button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(r.id)}>PDF نسختان</button> <button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(r.id,'pdf-original')}>PDF الأصل</button></td></tr>)}
          </tbody></table>
          </div>
          {paymentRow&&<TaxPaymentDialog row={paymentRow} editable={!!paymentTrackingVersion&&sharedOnline&&!!paymentRow.shared&&hasPermission('edit')&&hasPermission('view_invoices')&&hasPermission('view')} onClose={()=>setPaymentRow(null)} onSaved={payment=>{setArchive(old=>old.map(row=>row.id===paymentRow.id?{...row,payment}:row));setPaymentRow(null);setMessage('تم حفظ حالة السداد في سجل المتابعة.');}}/>}
          <nav className="tax-page-nav tax-archive-pagination" aria-label="صفحات سجل الفواتير">
            <div className="tax-page-nav"><button type="button" disabled={currentArchivePage===0} onClick={()=>setArchiveOffset((currentArchivePage-1)*archivePageSize)}>السابق</button><span>{currentArchivePage+1} / {archivePages}</span><button type="button" disabled={currentArchivePage+1>=archivePages} onClick={()=>setArchiveOffset((currentArchivePage+1)*archivePageSize)}>التالي</button></div>
            <span>عدد الفواتير: {filteredArchive.length}</span>
          </nav>
        </div>:<fieldset disabled={archiveBusy||stampUploading||!!pending||!pendingReady} className="tax-print-fields">
        <div className="tax-top-fields">
          <label><span>رقم الفاتورة {headerControl('رقم الفاتورة','serial',34)}</span><input className={field} dir="ltr" inputMode="numeric" maxLength={12} value={serial} readOnly={!!saved||!!nextSerial||!sequenceReady||!sharedOnline||centralCount>0} onChange={e=>setSerial(e.target.value.replace(/[^0-9]/g,''))} placeholder={sharedOnline&&centralCount===0?"أدخل رقم البداية مرة واحدة":"بانتظار الرقم من السجل المركزي"}/></label>
          <div className="tax-date-field"><label><span>التاريخ <PlacementControl label="التاريخ" parts={[headerPart('dateDay','اليوم',headerSizes.date??23),headerPart('dateMonth','الشهر',headerSizes.date??23),headerPart('dateYear','السنة',headerSizes.date??23)]}/></span><input className={field} type="date" value={date} onChange={e=>setDate(e.target.value)}/></label></div>
          <label><span>الضريبة % {headerControl('نسبة الضريبة','vatRate',headerSizes.vat??22)}</span><input aria-label="نسبة الضريبة" className={field} type="number" min="0" max="100" step=".01" value={vat} onChange={e=>setVat(e.target.value)} onBlur={()=>{if(vat.trim()==='')setVat('0');}}/></label>
          <label><span>الملاحظات {headerControl('الملاحظات','note',headerSizes.note??size)}</span><input className={field} value={note} onChange={e=>setNote(e.target.value)} placeholder="اختياري"/></label>
          <label>العملة<select aria-label="عملة الفاتورة" className={field} value={currency??''} onChange={e=>setCurrency(taxPrintCurrency(e.target.value))}>{currency===undefined&&<option value="">غير محددة (سابقة)</option>}{Object.entries(taxPrintCurrencies).map(([code,info])=><option key={code} value={code}>{info.name}</option>)}</select></label>
          <label>حجم الخط<select aria-label="حجم الخط العام" className={field} value={size} onChange={e=>setSize(Number(e.target.value))}>{Array.from({length:MAX_FONT_SIZE-11},(_,j)=>j+12).map(n=><option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <div className="tax-contact-fields" style={{gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)'}}>
          <label><span>اسم العميل {headerControl('اسم العميل','customer',customerWanted)}</span><input id="tax-customer-name" className={field} value={customer} onChange={e=>setCustomer(e.target.value)}/></label>
          <label><span>العنوان {headerControl('العنوان','address',addressWanted)}</span><input className={field} value={address} onChange={e=>setAddress(e.target.value)}/></label>
        </div>
        <div className="tax-lines"><table className="w-full text-sm"><thead><tr><th style={{width:'42%'}}>الصنف</th><th style={{width:'16%'}}>الكمية</th><th style={{width:'20%'}}>سعر الوحدة</th><th style={{width:'17%'}}>المبلغ</th><th style={{width:'5%'}}></th></tr></thead><tbody>
          {lines.slice(visiblePage*perPage,(visiblePage+1)*perPage).map((l,j)=>{const i=visiblePage*perPage+j;const base=l.fontSize??autoItemSize(l.item,size);const inline={display:'flex',alignItems:'center',gap:2,minWidth:0};return <tr key={i}>
           <td><div style={inline}><input aria-label={'الصنف '+(i+1)} className={field} value={l.item} onChange={e=>update(i,'item',e.target.value)}/>{rowControl(i,'الصنف','item',base)}</div></td>
           <td><div style={inline}><input aria-label="الكمية" className={field} type="number" min="0" step="any" value={l.qty} onChange={e=>update(i,'qty',e.target.value)}/>{rowControl(i,'الكمية','qty',base)}</div></td>
           <td><div style={inline}><input aria-label="سعر الوحدة" className={field} type="number" min="0" step=".01" value={l.price} onChange={e=>update(i,'price',e.target.value)}/>{rowControl(i,'سعر الوحدة','price',base,true)}</div></td>
           <td><div style={inline}><span>{fmt(lineAmount(l))}</span>{rowControl(i,'المبلغ','amount',base,true)}</div></td>
           <td><button type="button" aria-label="حذف البند" onClick={()=>setLines(old=>old.length===1?[blank()]:old.filter((_,j)=>i!==j))}>×</button></td>
          </tr>;})}
        </tbody></table></div>
        <div className="tax-page-nav"><button type="button" disabled={lines.length>=MAX} onClick={()=>{setRowPage(Math.floor(lines.length/perPage));setLines(old=>[...old,blank()]);}}>+ إضافة بند</button><span>{lines.length} / 15 بنداً</span><button type="button" disabled={visiblePage===0} onClick={()=>setRowPage(visiblePage-1)}>السابق</button><span>{visiblePage+1} / {Math.ceil(lines.length/perPage)}</span><button type="button" disabled={(visiblePage+1)*perPage>=lines.length} onClick={()=>setRowPage(visiblePage+1)}>التالي</button></div>
        <div className="tax-totals-compact"><span>المجموع: <bdi>{formatTaxSummary(total,currency)}</bdi> {splitControl('المجموع','total',headerSizes.total??size)}</span><span>الضريبة: {fmt(tax)} {splitControl('الضريبة','vat',headerSizes.vat??size)}</span><strong>الإجمالي: <bdi>{formatTaxSummary(grand,currency)}</bdi> {splitControl('الإجمالي','grand',headerSizes.grand??size)}</strong></div>
        <label className="block"><span>المبلغ بالكلمات {headerControl('المبلغ بالكلمات','words',headerSizes.words??Math.min(size,26))}</span><input className={field} value={words} placeholder={amountWords} onChange={e=>setWords(e.target.value)}/></label>
        <div className="tax-inline-style">
        <div className="tax-inline-font">
        <strong>إعدادات الخط والشطب</strong>
        <label className="block text-sm">نمط الخط العربي<select className={field} value={style} onChange={e=>setStyle(e.target.value as HandStyle)}><option value="ruqaa">رقعة — Aref Ruqaa</option><option value="lemonada">خط عربي حر خفيف — Lemonada</option><option value="katibeh">خط عربي بقلم عريض — Katibeh</option><option value="lateef">خط عربي لين — Lateef</option><option value="playpen">كتابة يدوية عربية — Playpen Sans Arabic</option><option value="mikhak">Mikhak Light — شبه يدوي خفيف</option><option value="marhey">Marhey Light — حروف مرسومة يدويًا</option><option value="ruwudu">Ruwudu — كتابة عربية تقليدية</option><option value="rakkas">Rakkas — رقعة حرة</option><option value="alkalami">Alkalami — كتابة بالقلم</option></select></label>
        <div className="tax-font-row"><label><input type="checkbox" checked={cancelEmpty} onChange={e=>setCancelEmpty(e.target.checked)}/> شطب Z</label></div>
        </div>
        <div className="tax-inline-stamp"><strong>ختم الفاتورة الضريبية — 4 سم</strong><div className="tax-stamp-content">{stampImage?<img src={stampUrl} alt="الختم الضريبي المعتمد"/>:<span className="text-xs text-slate-500">{stampUrl?'الختم قيد التحميل أو غير متاح':'لا يوجد ختم ضريبي معتمد'}</span>}<div><p>{applyStamp?'سيظهر على هذه الفاتورة':'هذه الفاتورة بدون ختم'}</p>{canReplaceStamp&&<label className="tax-stamp-upload">{stampUploading?'جارٍ الاعتماد…':'إرفاق / تغيير الختم'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={stampUploading||archiveBusy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void replaceTaxStamp(file);}}/></label>}{canReplaceStamp&&savedStamp&&savedStamp!==settings.taxStampUrl&&<button type="button" disabled={stampUploading||archiveBusy} className="tax-stamp-upload" onClick={()=>void adoptArchivedTaxStamp()}>اعتماد ختم الفاتورة للفواتير الضريبية الجديدة</button>}<label className="flex items-center gap-1"><input type="checkbox" checked={applyStamp} disabled={!stampUrl&&!applyStamp} onChange={e=>setApplyStamp(e.target.checked)}/> وضع الختم على الفاتورة</label></div></div>{stampFailed&&<p role="alert" className="text-red-700">تعذر تحميل الختم المعتمد؛ لم يُلغَ.</p>}</div>
        </div>
        <div className="tax-compact-font-settings" role="group" aria-label="إعدادات الخط المتقدمة">
          {style==='playpen'&&<>
            <label className="tax-pen-control" title="سماكة القلم موحدة لكل البنود (Playpen)">سماكة القلم للجميع <input type="range" min="100" max="800" step="50" value={playpenWeight} onChange={e=>setPlaypenWeight(Number(e.target.value))}/><span>{playpenWeight}</span></label>
            <label title="الأشكال السياقية للحروف (calt)"><input type="checkbox" checked={contextual} onChange={e=>setContextual(e.target.checked)}/> سياقي</label>
            <label>البدائل <select aria-label="أشكال الحروف الاختيارية" className={field} value={alternate} onChange={e=>setAlternate(e.target.value as typeof alternate)}><option value="standard">افتراضي</option><option value="ss01">بدائل 1</option><option value="ss02">بدائل 2</option></select></label>
          </>}
          <button type="button" className="border rounded tax-reset-font" title="إعادة إعدادات الخط والأحجام الافتراضية" aria-label="إعادة إعدادات الخط والأحجام الافتراضية" onClick={()=>{setPlaypenWeight(300);setContextual(true);setAlternate('standard');setHeaderSizes({});setPositions({});setLines(old=>old.map(l=>({...l,fontSize:undefined,positions:undefined})));setSize(27);}}>↺</button>
        </div>

        </fieldset>}
    <footer className="tax-editor-footer">
          <div className="tax-save-status" role="status">{sharedOnline?"متصل بالسجل المشترك — ":"غير متصل بالسجل المشترك — "}{archiveBusy?'جارٍ المعالجة…':tab==='archive'?(message||'سجل الفواتير'):saveBlockReason|| (saved?(dirty?'جاهزة لحفظ التعديلات':'محفوظ في السجل المشترك'):'جاهزة للحفظ والطباعة')}{message&&tab!=='archive'&&<span className="block">{message}</span>}</div>
          {pending&&<div className="tax-page-nav"><span>طلب رقم {pending.record.serial}: {pending.status==='done'?'مؤكد':pending.status==='conflict'?'تعارض يحتاج مراجعة':'محفوظ محليًا بانتظار المزامنة'}</span>{pending.status==='conflict'?<><span className="text-red-700" title={pending.error}>الطلب مرفوض من الخادم</span><button type="button" disabled={archiveBusy} onClick={closeRejectedRequest} className="text-red-700">إغلاق الطلب المتعارض</button><button type="button" disabled={archiveBusy} onClick={()=>void downloadRejectedCopy()}>نسخة استرداد</button></>:<button type="button" disabled={archiveBusy} onClick={()=>void retryPending()}>متابعة الطلب</button>}{pending.status==='conflict'&&!pending.expectedUpdatedAt&&['TAX_SERIAL_EXISTS','TAX_SEQUENCE_CHANGED'].includes(pending.error||'')&&<button disabled={archiveBusy} onClick={()=>void reviewConflict()}>مراجعة الرقم الجديد</button>}</div>}
          {pending?.status==='conflict'&&confirmRejectedId===pending.requestId&&<div role="group" aria-label="تأكيد إغلاق الطلب" className="border border-amber-300 bg-amber-50 rounded p-2 text-xs">
            <p>إغلاق الطلب المرفوض رقم {pending.record.serial} فقط، دون حذف أو تعديل أي فاتورة مركزية. ستبقى نسخة استرداد محفوظة محليًا.</p>
            {archive.filter(row=>row.shared&&Number(row.serial)===Number(pending.record.serial)).map(row=><p key={row.id}>الفاتورة الموجودة بالسجل: {row.serial} — {row.customer} — <bdi>{formatTaxSummary(row.totalCents,row.currency)}</bdi>.</p>)}
            <div className="tax-page-nav"><button type="button" disabled={archiveBusy} onClick={()=>void confirmCloseRejectedRequest()} className="text-red-700">{archiveBusy?'جارٍ التحقق…':'تأكيد الإغلاق'}</button><button type="button" disabled={archiveBusy} onClick={()=>setConfirmRejectedId(null)}>رجوع</button></div>
          </div>}
          <div className="tax-footer-bar"><nav className="tax-print-tabs"><button type="button" onClick={()=>setTab('edit')} aria-pressed={tab==='edit'}>البيانات</button><button type="button" onClick={()=>{if(tab==='archive'){setTab('edit');}else{setTab('archive');void refreshArchive();}}} aria-pressed={tab==='archive'}>سجل الفواتير ({centralCount})</button><button type="button" onClick={reset} disabled={archiveBusy||!!pending}>نموذج جديد</button></nav><div className="tax-output-actions"><button type="button" onClick={cancelEntry} disabled={tab==='archive'||!pendingReady||!!pending||archiveBusy||stampUploading} className="border border-red-300 text-red-700 bg-white rounded">إلغاء</button><button type="button" disabled={!ready||archiveBusy} onClick={()=>void saveInvoice()} className="bg-emerald-700 text-white rounded">{archiveBusy&&!pending?'جارٍ المعالجة…':saved?'حفظ التعديلات':'حفظ الفاتورة'}</button><button type="button" disabled={!ready||archiveBusy} onClick={print} className="bg-blue-700 text-white rounded">طباعة</button><button type="button" disabled={!ready||archiveBusy} onClick={()=>exportPdf('pdf')} className="bg-slate-800 text-white rounded">PDF نسختان</button><button type="button" disabled={!ready||archiveBusy} onClick={()=>exportPdf('pdf-original')} className="bg-slate-800 text-white rounded">PDF الأصل فقط</button>{lastSavedId&&!saved&&<><button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(lastSavedId,'print')} className="border rounded">طباعة آخر فاتورة ({lastSavedSerial})</button><button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(lastSavedId)} className="border rounded">PDF الأخيرة (نسختان)</button><button type="button" disabled={archiveBusy} onClick={()=>void archivedPdf(lastSavedId,'pdf-original')} className="border rounded">PDF الأخيرة (الأصل)</button></>}</div>
          </div>
    </footer>
      </div>
      <div className="tax-print-preview border rounded-lg bg-white"><h2>معاينة مباشرة — A4</h2><div ref={previewArea} className="tax-preview-fit"><canvas ref={canvas} style={previewWidth?{width:previewWidth,height:previewWidth*H/W}:undefined}/></div></div>
    </div>

  </section>;
};
