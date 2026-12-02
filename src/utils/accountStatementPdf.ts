
const cleanFilePart=(value:string):string=>
  String(value||'').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,' ')
    .replace(/\s+/g,' ').trim().replace(/[. ]+$/,'');

export const pdfStatementDate=(value:string):string=>{
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match?`${match[3]}-${match[2]}-${match[1]}`:value;
};

export interface StatementPdfFileNameInput {
  primaryName:string;
  secondaryName?:string;
  fromDate?:string;
  toDate?:string;
  /** Today's local date in YYYY-MM-DD; passed explicitly in tests. */
  today?:string;
  kind?:'party'|'employee';
}

/**
 * Browser-safe Arabic PDF filename:
 * كشف حساب تفصيلي - العميل الرئيسي - العميل الثاني - من ... إلى ....pdf
 * The word "فرعي" is never appended to the secondary name.
 */
export function accountStatementPdfFilename(input:StatementPdfFileNameInput):string{
  const name=cleanFilePart(input.primaryName)||'بدون اسم';
  const secondary=cleanFilePart(input.secondaryName||'');
  const localToday=input.today||[
    new Date().getFullYear(),
    String(new Date().getMonth()+1).padStart(2,'0'),
    String(new Date().getDate()).padStart(2,'0')
  ].join('-');
  const from=input.fromDate?pdfStatementDate(input.fromDate):'بداية التعامل';
  const to=pdfStatementDate(input.toDate||localToday);
  const label=input.kind==='employee'?'كشف مالي تفصيلي':'كشف حساب تفصيلي';
  const segments=[label,name];
  if(secondary && secondary!==name)segments.push(secondary);
  segments.push(`من ${from} إلى ${to}`);
  // Prevent invalid Windows filenames and very long file paths.
  const clean=segments.map(cleanFilePart).filter(Boolean).join(' - ').slice(0,190).trim();
  return `${clean}.pdf`;
}

/** Fail with a useful, non-technical message rather than an incomplete PDF. */
export function explainStatementPdfError(error:unknown):string{
  const code=error instanceof Error?error.message:String(error);
  if(/STATEMENT_PDF_IMAGE_|OFFICIAL_REPORT_IMAGE_/.test(code)){
    return 'تعذّر تضمين إحدى صور الترويسة أو صور بنود الفاتورة في PDF. لم يتم تنزيل كشف ناقص. تحقق من أن الصور تظهر في الكشف، ثم أعد المحاولة. ويمكنك استخدام «طباعة التقرير» إذا كان مصدر الصور يمنع تصديرها مباشرة.';
  }
  if(/OFFICIAL_REPORT_TOO_MANY_PAGES|OFFICIAL_REPORT_INVALID_LENGTH/.test(code)){
    return 'الكشف كبير جداً للتصدير المباشر إلى PDF في المتصفح. حدّد فترة أقصر أو استخدم «طباعة التقرير» دون تعديل بيانات الحساب.';
  }
  return 'تعذّر تجهيز نسخة PDF مطابقة للترويسة والجداول والصور. لم تتغير البيانات المحاسبية. يُرجى إعادة المحاولة أو استخدام «طباعة التقرير».';
}

 /** Compatibility entrypoint: all statement exports use the same print surface. */
export async function downloadAccountStatementPdf(report:HTMLElement,filename:string):Promise<void>{
 const {saveReportPdf}=await import('./reportPdfEngine');
 await saveReportPdf(report,{filename,paper:'a4',numberPages:true});
}
