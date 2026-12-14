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
 * lacks a unit, show the expected area quantity and amount in the DRAFT
 * preview only; it must still be explicitly confirmed before posting. */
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
    // A manually entered square-metre quantity is valid even without a
    // print-size description; avoid warning for information not supplied.
    return {length:1,width:1,count,
      quantity:originalQuantity,
      hasDimensions:false,dimensionsExpanded:false,
      measurementNeedsConfirmation:false,measurementsConfirmed:false};
  }
  // Unicode word boundaries: /\\b/ is ASCII-oriented and would not
  // distinguish Arabic «اسم» from the standalone centimetre unit «سم».
  const explicitCm=/(?:^|[^\p{L}])(?:سم|سنتيمتر|سنتي\s*متر|cm)(?!\p{L})/iu.test(source);
  const explicitMetre=/(?:^|[^\p{L}])(?:متر|meters?|metres?|m)(?!\p{L})/iu.test(source);
  const trusted=explicitCm||explicitMetre;
  // With no written unit, show a *provisional* interpretation in the draft:
  // 150x300 is normally centimetres, while 1.5x3 is normally metres.
  // This visual guess is NEVER an authorization for financial posting.
  const factor=explicitMetre&&!explicitCm?1:
    explicitCm?0.01:
    Math.max(length,width)>10?0.01:1;
  const l=round3(length*factor),w=round3(width*factor);
  const measuredQty=round3(l*w*count);
  return {length:l,width:w,count,
    // A user needs to see the preview quantity/amount even BEFORE confirming
    // the physical unit. The guarded posting path checks both flags.
    quantity:measuredQty,
    hasDimensions:trusted,dimensionsExpanded:true,
    measurementNeedsConfirmation:!trusted,measurementsConfirmed:trusted};
}

/** The operator confirms the SIZE UNIT as metres in the visible draft fields;
 * provisional area totals are never financial postings. */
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
