import type {DraftInvoiceItem} from './liveSheetService';
import type {InventoryItem} from '../types';
import {isSquareMeterUnit} from '../utils/unitsOfMeasure';

/**
 * A size mentioned in an imported print-job description (e.g. "15 posters
 * 70x100") is a PRODUCT SPECIFICATION, not a posting quantity. The POS
 * function otherwise multiplies length*width*count whenever dimensions exist,
 * silently converting 15 pieces into 7,000 or even 105,000 units.
 *
 * Keep the full source description in item.notes. For an explicitly verified
 * square-metre inventory unit, require a human to enter the quantity in m2
 * without silently assuming the source dimensions are metres.
 */
export function prepareExcelDraftPosDimensions(
  item:Pick<DraftInvoiceItem,'quantity'|'count'|'length'|'width'|'unit'|'hasDimensions'|'parsedFromDescription'|'sourceText'>,
  catalog:Pick<InventoryItem,'unit'|'unitCalculationType'>,
  importedFromExcel:boolean
):{quantity:number;count:number;length:number;width:number;hasDimensions:boolean;unit?:string}{
  const quantity=Number(item.quantity);
  if(!Number.isFinite(quantity)||quantity<=0)
    throw Error('كمية بند المسودة غير صالحة. أدخل كمية موجبة وتحقق منها قبل اعتماد الفاتورة.');

  const length=Number(item.length||0),width=Number(item.width||0);
  const areaUnit=isSquareMeterUnit(catalog.unit,catalog.unitCalculationType);
  if(importedFromExcel){
    if(areaUnit && (length>1||width>1||item.parsedFromDescription && length>0&&width>0)){
      throw Error('المقاس الوارد في وصف Excel ('+
        (item.sourceText||[length,width].join('×'))+
        ') ليس كمية بالمتر المربع. لا يمكن اعتماد بند مساحي من أبعاد بلا وحدة موثقة. '+
        'راجع المقاس بالمتر والعدد وسعر المتر، ثم أدخله صراحة في الكاشير/مسودة مؤكدة؛ لا تستخدم 70×100 ككمية 7000.');
    }
    // This includes pieces with descriptive centimetre measurements, and
    // explicit quantity imported from a spreadsheet column. Never synthesize
    // area by multiplying a label's dimensions.
    return {quantity,count:quantity,length:1,width:1,
      hasDimensions:false,unit:catalog.unit||item.unit||'قطعة'};
  }
  return {
    quantity,
    count:Number(item.count)||1,
    length:Number(item.length)||0,
    width:Number(item.width)||0,
    hasDimensions:item.hasDimensions===true,
    unit:catalog.unit||item.unit
  };
}

export function checkExcelDraftLinePosting(
  item:Pick<DraftInvoiceItem,'quantity'|'unitPrice'|'totalAmount'>,
  plannedQuantity:number
):void{
  const price=Number(item.unitPrice),lineTotal=Number(item.totalAmount);
  if(!Number.isFinite(price)||price<0||!Number.isFinite(lineTotal)||lineTotal<0)
    throw Error('قيمة مالية غير صالحة في البند المستورد. راجع السعر والإجمالي قبل الاعتماد.');
  if(Math.abs(plannedQuantity-Number(item.quantity))>0.00001)
    throw Error('كمية الفاتورة النهائية تختلف عن كمية المسودة؛ منعنا الاعتماد كي لا يحدث ترحيل مضاعف.');
  // A price-derived total must agree with the displayed source draft.
  if(Math.abs(plannedQuantity*price-lineTotal)>0.051)
    throw Error('إجمالي البند المستورد لا يطابق الكمية × السعر ('+
      plannedQuantity+' × '+price+' ≠ '+lineTotal+'). راجع المسودة قبل اعتمادها.');
}
