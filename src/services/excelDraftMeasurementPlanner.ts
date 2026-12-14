import type {DraftInvoiceItem} from './liveSheetService';
import type {InventoryItem} from '../types';
import {splitWorkDescription} from './smartExcelDraftParser';
import {isSquareMeterUnit} from '../utils/unitsOfMeasure';

export type DraftMeasurementPlan=Pick<DraftInvoiceItem,
  'length'|'width'|'count'|'quantity'|'hasDimensions'|
  'dimensionsExpanded'|'measurementNeedsConfirmation'|'measurementsConfirmed'>;

const round3=(value:number)=>Number(value.toFixed(3));

/** Read only a SINGLE already-split work line. The source description's
 * physical dimensions are a print size, NOT inventory quantities.
 * If the source explicitly says cm/metres, convert to POS metres. If it
 * lacks a unit, display the plausible cm interpretation without silently
 * changing the original stock quantity; it needs an explicit confirmation. */
export function planExcelDraftMeasurements(
  line:DraftInvoiceItem,
  catalog:Pick<InventoryItem,'unit'|'unitCalculationType'>
):DraftMeasurementPlan{
  const source=(line.sourceText||line.notes||'').trim();
  const parsed=source?splitWorkDescription(source)[0]:undefined;
  const length=parsed?.length||Number(line.length)||0;
  const width=parsed?.width||Number(line.width)||0;
  const hasSize=length>0&&width>0&&Number.isFinite(length)&&Number.isFinite(width);
  const originalQuantity=Number(line.quantity);
  const units=Number(line.count)||originalQuantity||parsed?.count||1;
  const count=Number.isFinite(units)&&units>0?units:1;
  const area=isSquareMeterUnit(catalog.unit,catalog.unitCalculationType);
  if(!area){
    // Piece inventory remains in piece quantities, even when a label reads
    // "7 posters 70x100". Measurements are only descriptive in this case.
    return {length:hasSize?length:1,width:hasSize?width:1,
      count,quantity:originalQuantity,
      hasDimensions:false,dimensionsExpanded:hasSize,
      measurementNeedsConfirmation:false,measurementsConfirmed:false};
  }
  if(!hasSize){
    return {length:1,width:1,count,
      quantity:originalQuantity,
      hasDimensions:false,dimensionsExpanded:true,
      measurementNeedsConfirmation:true,measurementsConfirmed:false};
  }
  // Unicode word boundaries: /\\b/ is ASCII-oriented and would not
  // distinguish Arabic «اسم» from the standalone centimetre unit «سم».
  const explicitCm=/(?:^|[^\p{L}])(?:سم|سنتيمتر|سنتي\s*متر|cm)(?!\p{L})/iu.test(source);
  const explicitMetre=/(?:^|[^\p{L}])(?:متر|meters?|metres?|m)(?!\p{L})/iu.test(source);
  const trusted=explicitCm||explicitMetre;
  const factor=explicitMetre&&!explicitCm?1:0.01;
  const l=round3(length*factor),w=round3(width*factor);
  const measuredQty=round3(l*w*count);
  return {length:l,width:w,count,
    quantity:trusted?measuredQty:originalQuantity,
    hasDimensions:trusted,dimensionsExpanded:true,
    measurementNeedsConfirmation:!trusted,measurementsConfirmed:trusted};
}

/** The operator confirms the SIZE UNIT as metres in the visible POS fields;
 * until then there is no area multiplication or financial posting. */
export function confirmExcelDraftAreaMeasurements(
  line:DraftInvoiceItem,
  catalog:Pick<InventoryItem,'unit'|'unitCalculationType'>
):DraftMeasurementPlan{
  if(!isSquareMeterUnit(catalog.unit,catalog.unitCalculationType))
    throw Error('تأكيد المقاس المساحي خاص بالأصناف بوحدة متر مربع.');
  const length=Number(line.length),width=Number(line.width),count=Number(line.count);
  if(![length,width,count].every(n=>Number.isFinite(n)&&n>0))
    throw Error('أدخل الطول والعرض بالمتر والعدد بصورة صحيحة أولًا.');
  const quantity=round3(length*width*count);
  if(quantity<=0)throw Error('كمية المتر المربع غير صالحة.');
  return {length,width,count,quantity,
    hasDimensions:true,dimensionsExpanded:true,
    measurementNeedsConfirmation:false,measurementsConfirmed:true};
}
