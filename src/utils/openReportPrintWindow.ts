import {saveReportPdf,printReportSurface} from './reportPdfEngine';
/** Only locally generated report windows receive the desktop print permission. */
export function openReportPrintWindow(): Window | null {
  const name='lobnan-print-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  return window.open('',name);
}

/** Open the preview first so an operator can change direction before either output. */
export function writeAndPrintReport(popup:Window,markup:string):void{
 popup.document.open();
 popup.document.write(markup);
 popup.document.close();
 attachReportPdfAction(popup);

}

/** The parent app owns the compiler; the isolated generated window only
 * exposes the document and local save button. No popup preload is needed. */
export function attachReportPdfAction(popup:Window,selector='body'):void{
 const doc=popup.document;
 const toolbar=doc.querySelector<HTMLElement>('.print-controls,.actions,.toolbar');
 if(!toolbar||toolbar.querySelector('[data-pdf-action]'))return;
 const old=toolbar.querySelector('button');
 const save=doc.createElement('button');
 const direction=doc.createElement('select');
 direction.setAttribute('aria-label','الاتجاه لهذه الطباعة');
 for(const [value,label] of [['portrait','طولي A4'],['landscape','عرضي A4']]){
  const option=doc.createElement('option');option.value=value;option.textContent=label;direction.appendChild(option);
 }
 direction.value=popup.getComputedStyle(doc.documentElement).getPropertyValue('--report-direction').trim()==='landscape'?'landscape':'portrait';
 const layout=doc.createElement('style');doc.head.appendChild(layout);
 direction.addEventListener('change',()=>{
  const wide=direction.value==='landscape';
  layout.textContent='@page{size:A4 '+(wide?'landscape':'portrait')+'}html{--report-paper-width:'+(wide?297:210)+'mm;--report-paper-height:'+(wide?210:297)+'mm;}';
  const label=doc.querySelector('[data-orientation-label]');
  if(label)label.textContent=wide?'معاينة A4 عرضي':'معاينة A4 طولي';
  const change=doc.createEvent('Event');change.initEvent('report-direction',false,false);popup.dispatchEvent(change);
 });
 toolbar.prepend(direction);
 if(old){
  old.textContent='طباعة';
  old.onclick=async()=>{
   if(old.disabled)return;
   old.disabled=direction.disabled=save.disabled=true;
   try{
    const root=doc.querySelector<HTMLElement>(selector);
    if(!root||!root.children.length)throw Error('لم تكتمل معاينة التقرير.');
    await printReportSurface(root);
   }catch(error){popup.alert('تعذرت الطباعة. '+String(error));}
   finally{old.disabled=direction.disabled=save.disabled=false;}
  };
 }
 save.type='button';save.textContent='حفظ PDF';save.dataset.pdfAction='true';
 save.addEventListener('click',async()=>{
  if(save.disabled)return;
  if(old)old.disabled=true;direction.disabled=save.disabled=true;save.textContent='جارٍ إنشاء PDF…';
  try{
   const root=doc.querySelector<HTMLElement>(selector);
   if(!root||!root.children.length)throw Error('لم تكتمل معاينة التقرير.');
   await saveReportPdf(root,{filename:doc.title||'تقرير محاسبي',numberPages:true});
  }catch(error){popup.alert('تعذّر حفظ PDF: '+(error instanceof Error?error.message:String(error)));}
  finally{if(old)old.disabled=false;direction.disabled=save.disabled=false;save.textContent='حفظ PDF';}
 });
 toolbar.appendChild(save);
}
