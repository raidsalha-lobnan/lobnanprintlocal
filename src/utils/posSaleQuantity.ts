import {isSquareMeterUnit} from './unitsOfMeasure';

export type PosSaleQuantityInput={
  item:{id:string;unit?:string;unitCalculationType?:string};
  quantity:number;
  hasDimensions?:boolean;
  length?:number;
  width?:number;
  count?:number;
  unit?:string;
};

/**
 * One canonical quantity for POS invoice, stock issue, cost journal, and
 * customer receivable. Descriptive dimensions are NEVER an area multiplier
 * unless the inventory unit is area-based or the user explicitly enabled
 * dimensional calculation.
 *
 * Fail BEFORE financial effects if the visible quantity differs from the
 * derived area. Do not silently convert 15 posters (70x100 size) into 7000.
 */
export function canonicalPosSaleQuantity(line:PosSaleQuantityInput):{
  quantity:number;hasDimensions:boolean;length:number;width:number;count:number
}{
  const quantity=Number(line.quantity);
  const label=String(line.item?.id||'unknown-item');
  if(!Number.isFinite(quantity)||quantity<=0)
    throw Error('POS_QUANTITY_MUST_BE_POSITIVE:'+label);
  const length=Number(line.length??0);
  const width=Number(line.width??0);
  const count=Number(line.count??1);
  if(![length,width,count].every(Number.isFinite) || count<=0 ||
    length<0||width<0)
    throw Error('POS_INVALID_DIMENSIONS:'+label);
  const hasDimensions=line.hasDimensions===true||
    (line.hasDimensions!==false &&
      isSquareMeterUnit(line.unit||line.item.unit,line.item.unitCalculationType));
  if(!hasDimensions){
    return {quantity,hasDimensions:false,length,width,count};
  }
  if(length<=0||width<=0)
    throw Error('POS_DIMENSIONS_REQUIRED_FOR_AREA:'+label);
  const dimensionalQuantity=Number((length*width*count).toFixed(3));
  if(!Number.isFinite(dimensionalQuantity)||dimensionalQuantity<=0)
    throw Error('POS_AREA_QUANTITY_INVALID:'+label);
  if(Math.abs(dimensionalQuantity-quantity)>0.001)
    throw Error('POS_INVOICE_STOCK_QUANTITY_MISMATCH:'+label+
      ': displayed='+quantity+'; dimensional='+dimensionalQuantity+
      '. راجع المقاس ووحدته والعدد قبل الاعتماد؛ لم تُنشأ فاتورة أو حركة مخزون.');
  return {
    quantity:dimensionalQuantity,hasDimensions:true,length,width,count
  };
}
