import type {SheetInvoiceRow} from './liveSheetService';

/**
 * A range is deliberately required for a remote Excel import. Values are the
 * actual 1-based worksheet row numbers shown in Excel's left gutter, not
 * the ordinal position of a non-empty record after parsing.
 */
export interface ExcelRowSelection {
  numbers:ReadonlySet<number>;
  count:number;
  first:number;
  last:number;
  key:string;
}
const normalizeDigits=(value:string)=>value
  .replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
  .replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));

export function parseExcelRowSelection(input:string,limit=5000):ExcelRowSelection{
  const raw=normalizeDigits(String(input||'')).trim();
  if(!raw)throw new Error('حدد أرقام صفوف Excel قبل الاستيراد؛ مثل 150-200 أو 150،155،160-170.');
  if(raw.length>500)throw new Error('تحديد الصفوف طويل جدًا. قسّمه إلى عمليات استيراد أصغر.');
  const pieces=raw.split(/[,،;؛\n]+/).map(x=>x.trim());
  if(pieces.some(x=>!x))throw new Error('توجد فاصلة دون رقم صف. صحح قائمة الأرقام.');
  const found=new Set<number>();
  for(const part of pieces){
    const match=part.match(/^(\d{1,7})(?:\s*[-–—:]\s*(\d{1,7}))?$/);
    if(!match)throw new Error('صيغة صفوف غير صحيحة: '+part+'. مثال: 150-200،205.');
    const start=Number(match[1]),end=match[2]!==undefined?Number(match[2]):start;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<2||end<start||
        end>1048576)throw new Error('الصفوف المطلوبة يجب أن تكون بين 2 و1048576 وبترتيب تصاعدي: '+part);
    if(end-start+1>limit)throw new Error('النطاق كبير جدًا. الحد الأقصى '+limit+' صف في العملية الواحدة.');
    for(let n=start;n<=end;n++){
      found.add(n);
      if(found.size>limit)throw new Error('عدد الصفوف المختارة يتجاوز '+limit+' صف. قسّم الاستيراد.');
    }
  }
  if(!found.size)throw new Error('لم يتم تحديد صفوف للاستيراد.');
  const sorted=Array.from(found).sort((a,b)=>a-b);
  return {
    numbers:found,count:sorted.length,first:sorted[0],last:sorted[sorted.length-1],
    key:sorted.join(',')
  };
}
export function selectExcelDraftRows(
  parsed:ReadonlyArray<SheetInvoiceRow>,selection:ExcelRowSelection
):SheetInvoiceRow[]{
  return parsed.filter(row=>
    Number.isSafeInteger(row.rawRowIndex)&&
    selection.numbers.has((row.rawRowIndex as number)+1)
  );
}
