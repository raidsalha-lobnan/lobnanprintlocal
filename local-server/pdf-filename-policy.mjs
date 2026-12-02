export const cleanPdfPart=value=>String(value??'').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');
export const pdfDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.split('-').reverse().join('-'):String(value||'');
export function reportPdfFilename({label,name,secondaryName,fromDate,toDate,today}){
 const now=new Date();
 const localToday=today||[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 const period='من '+(pdfDate(fromDate)||'بداية التعامل')+' إلى '+pdfDate(toDate||localToday);
 const title=cleanPdfPart(label)||'تقرير';
 const primary=cleanPdfPart(name),secondary=cleanPdfPart(secondaryName);
 const prefix=[title,primary,secondary!==primary?secondary:''].filter(Boolean).join(' - ');
 return prefix.slice(0,Math.max(1,185-period.length-3)).trim()+' - '+period+'.pdf';
}
export function statementPdfFilename(input){
 const label=input.kind==='employee'?'كشف حساب موظف':'كشف حساب';
 const mode=input.showItemDetails===false?'إجمالي':input.showImages===true?'تفصيلي مصور':'تفصيلي';
 return reportPdfFilename({...input,label:input.kind==='employee'&&input.showItemDetails===undefined?'كشف مالي تفصيلي':label+' '+mode,name:input.primaryName||'بدون اسم'});
}

const reportLabels={
 customer_items:'كشف أصناف عميل',supplier_items:'كشف أصناف مورد',receipt_vouchers:'كشف سندات قبض',payment_vouchers:'كشف سندات صرف',payroll_sheets:'كشف الرواتب',treasuries_movement:'كشف حركة الخزائن',income:'قائمة الدخل',balance_sheet:'الميزانية العمومية',vat:'تقرير الضريبة',purchases_report:'تقرير المشتريات',sales_report:'تقرير المبيعات',inventory_report:'تقرير المخزون',expenses_report:'تقرير المصروفات'
};
export function periodReportPdfFilename(type,input={}){
 return reportPdfFilename({...input,label:reportLabels[type]||'تقرير محاسبي'});
}
export function documentPdfFilename(label,number,name,date){
 const value=[label,number,name,pdfDate(date)].map(cleanPdfPart).filter(Boolean).join(' - ');
 return (value||'مستند').slice(0,185).trim()+'.pdf';
}
