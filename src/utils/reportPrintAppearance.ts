import {flowMargins,marginVars} from './printMargins';
import type {BusinessSettings} from '../types';

/**
 * One authoritative A4 business-report appearance policy, shared by:
 * - mounted React reports (PrintHeader / original print DOM),
 * - standalone A4 HTML registers,
 * - the exact same HTML passed to the common reportPdfEngine.
 *
 * Contents/columns, paper orientation and financial values stay owned by the
 * individual report. These settings only control the common letterhead block.
 * Missing values remain compatible with older synced settings records.
 */
export const DEFAULT_REPORT_HEADER_HEIGHT_MM=44;
export const DEFAULT_REPORT_HEADER_GAP_MM=2;
export const OFFICIAL_REPORT_STAMP_SIZE_CM=4;

export type ReportPaperOrientation='portrait'|'landscape';
export type ReportOrientationChoice=ReportPaperOrientation|'default';
export const REPORT_PAPER_LABELS={
  sales_invoice_register:'كشف فواتير المبيعات',
  quotation_register:'كشف عروض الأسعار',
  receipt_register:'سجل سندات القبض',
  customer_period_register:'سجل العملاء خلال فترة',
  supplier_period_directory:'سجل الموردين خلال فترة',
  employee_period_directory:'سجل الموظفين خلال فترة',
  customer_statement:'كشف حساب عميل', customer_items:'أصناف العميل',
  supplier_statement:'كشف حساب مورد', supplier_items:'أصناف المورد',
  receipt_vouchers:'تفاصيل سندات القبض', payment_vouchers:'تفاصيل سندات الصرف',
  employee_statement:'كشف حساب موظف', payroll_sheets:'كشف الرواتب',
  treasuries_movement:'حركة الصناديق', income:'قائمة الدخل والأرباح',
  balance_sheet:'الميزانية العمومية', vat:'الإقرار الضريبي',
  purchases_report:'فواتير المشتريات', inventory_report:'نواقص المخزون',
  expenses_report:'المصروفات',
} as const;

type AppearanceFields=Pick<BusinessSettings,
  'printMargins'|'reportHeaderHeightMm'|'reportHeaderGapMm'|'reportPaperOrientation'|'reportPaperOrientationOverrides'>;
const supportedOrientation=(value:unknown):value is ReportPaperOrientation=>
  value==='portrait'||value==='landscape';
export function reportOrientationChoice(settings:Partial<AppearanceFields>,key:string):ReportOrientationChoice{
  const value=settings.reportPaperOrientationOverrides?.[key];
  return supportedOrientation(value)?value:'default';
}

// Apply only edits made in this form to the latest synced map.
export function applyReportDirections(settings:Partial<AppearanceFields>,changes:Record<string,ReportOrientationChoice>){
  const overrides={...settings.reportPaperOrientationOverrides};
  for(const [key,value] of Object.entries(changes)){
    if(supportedOrientation(value))overrides[key]=value;
    else if(value==='default')delete overrides[key];
  }
  return overrides;
}

export function resolveReportPaperOrientation(
  settings:Partial<AppearanceFields>={},
  reportKey?:string
):ReportPaperOrientation{
  const override=reportKey&&settings.reportPaperOrientationOverrides?.[reportKey];
  if(supportedOrientation(override))return override;
  return supportedOrientation(settings.reportPaperOrientation)?settings.reportPaperOrientation:'portrait';
}
export function reportPaperDimensions(orientation:ReportPaperOrientation){
  return orientation==='landscape'
   ?{widthMm:297,heightMm:210,usableHeightMm:194}
   :{widthMm:210,heightMm:297,usableHeightMm:281};
}
/** Page geometry for standalone HTML reports and their common PDF engine. */
export function reportPaperPageCss(settings:Partial<AppearanceFields>={},reportKey?:string,margin='0'){
  const orientation=resolveReportPaperOrientation(settings,reportKey);
  const detailed=reportKey==='sales_invoice_register'||reportKey==='quotation_register';
  const vars=Object.entries(marginVars(settings.printMargins,'registers')).map(([k,v])=>k+':'+v+';').join('');
  return '@page{size:A4 '+orientation+';margin:'+margin+'}'+
    (detailed?'':flowMargins(settings.printMargins,'registers'))+
    'html{--report-direction:'+orientation+';'+vars+'--report-paper-width:'+(orientation==='landscape'?'297':'210')+'mm;'+
    '--report-paper-height:'+(orientation==='landscape'?'210':'297')+'mm;}';
}
const safeMm=(value:unknown,min:number,max:number,fallback:number):number=>
  typeof value==='number'&&Number.isFinite(value)
    ?Math.max(min,Math.min(max,Math.round(value))):fallback;

export function resolveReportPrintAppearance(settings:Partial<AppearanceFields>={},reportKey?:string){
  return Object.freeze({
    headerHeightMm:safeMm(settings.reportHeaderHeightMm,20,65,DEFAULT_REPORT_HEADER_HEIGHT_MM),
    headerGapMm:safeMm(settings.reportHeaderGapMm,0,12,DEFAULT_REPORT_HEADER_GAP_MM),
    stampSizeCm:OFFICIAL_REPORT_STAMP_SIZE_CM,
    orientation:resolveReportPaperOrientation(settings,reportKey),
  });
}

/** Numeric-only CSS variables are safe in both DOM styles and HTML export. */
export function reportLetterheadCssVariables(settings:Partial<AppearanceFields>={}){
  const {headerHeightMm,headerGapMm}=resolveReportPrintAppearance(settings);
  return {
    '--report-letterhead-height':headerHeightMm+'mm',
    '--report-letterhead-gap':headerGapMm+'mm',
  };
}

/** Shared stylesheet declaration for standalone report windows. */
export const REPORT_LETTERHEAD_CSS=
  '.business-letterhead{width:100%;margin-bottom:var(--report-letterhead-gap,2mm)}'+
  '.business-letterhead img{display:block;width:100%;'+
  'height:var(--report-letterhead-height,44mm);'+
  'max-height:var(--report-letterhead-height,44mm);'+
  'object-fit:contain;object-position:center}';
