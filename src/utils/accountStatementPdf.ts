import {statementPdfFilename,pdfDate} from '../../local-server/pdf-filename-policy.mjs';
export const pdfStatementDate=pdfDate;

export interface StatementPdfFileNameInput {
  primaryName:string;
  secondaryName?:string;
  fromDate?:string;
  toDate?:string;
  /** Today's local date in YYYY-MM-DD; passed explicitly in tests. */
  today?:string;
  kind?:'party'|'employee';
  showItemDetails?:boolean;
  showImages?:boolean;
}

/**
 * Browser-safe Arabic PDF filename:
 * كشف حساب تفصيلي - العميل الرئيسي - العميل الثاني - من ... إلى ....pdf
 * The word "فرعي" is never appended to the secondary name.
 */
export function accountStatementPdfFilename(input:StatementPdfFileNameInput):string{
  return statementPdfFilename(input);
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
