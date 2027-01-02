import type {InventoryItem,PaymentMethod} from '../types';
import {isSquareMeterUnit} from '../utils/unitsOfMeasure';
import type {PosTableLine} from '../components/PosView';
import type {MultiItemDraftInvoice,DraftInvoiceItem} from './liveSheetService';
import {createExcelDraftRepository,type ExcelVault} from './excelDraftRepository';
import {recordCreatedOneDriveInvoice} from './oneDriveDraftImport';

/**
 * An Excel draft opens in POS as a NEW, UNPOSTED sale.  Dimensions in an
 * imported text description are specifications, never square-metre quantities.
 * The operator must verify prices, dimensional units and the account before
 * the ordinary POS Save posts a financial command.
 */
export function excelDraftToCashierLines(
  draft:MultiItemDraftInvoice,inventory:ReadonlyArray<InventoryItem>,
  resolvePrice?:(catalog:InventoryItem,customerId?:string)=>number
):PosTableLine[]{
  if(!Array.isArray(draft.items)||!draft.items.length)
    throw Error('المسودة لا تحتوي على بنود.');
  return draft.items.map((item,index)=>{
    const qty=Number(item.quantity);
    const price=Number(item.unitPrice);
    const total=Number(item.totalAmount);
    if(!Number.isFinite(qty)||qty<=0||!Number.isFinite(price)||price<0||
      !Number.isFinite(total)||total<0)
      throw Error('تحقق من كمية وسعر البند '+(index+1)+' قبل فتحه في الكاشير.');
    const catalog=inventory.find(row=>row.id===item.matchedInventoryId)||
      inventory.find(row=>!!item.itemCode&&row.code===item.itemCode);
    const service=item.matchedInventoryId==='srv-delivery'||item.itemCode==='DELIVERY';
    const isImported=Boolean(draft.sourceDescription||item.parsedFromDescription);
    const dimensional=Boolean(item.hasDimensions)&&
      (!isImported||item.dimensionsExpanded===true)&&
      isSquareMeterUnit(catalog?.unit||item.unit);
    const origin=item.priceOrigin|| (price>0?'excel':'catalog');
    const catalogPrice=origin==='catalog'&&catalog&&resolvePrice
      ?Number(resolvePrice(catalog,draft.counterpartyType==='customer'||!draft.counterpartyType
        ?draft.customerId:undefined)):0;
    const effectivePrice=origin==='catalog'&&Number.isFinite(catalogPrice)&&catalogPrice>0
      ?catalogPrice:price;
    const calculatedTotal=origin==='catalog'&&effectivePrice!==price
      ?Number((qty*effectivePrice).toFixed(2)):total;
    return {
      id:'excel-pos-'+draft.id+'-'+index,
      excelSourceItemId:item.id,
      excelPriceOrigin:origin,
      excelMeasurementNeedsConfirmation:Boolean(item.measurementNeedsConfirmation),
      itemCode:catalog?.code||item.itemCode||'',
      barcode:catalog?.barcode||'',
      inventoryItemId:catalog?.id||(service?'srv-delivery':undefined),
      itemName:catalog?.name||item.itemName||'',
      description:item.sourceText||item.notes||'',
      notes:item.notes||item.sourceText||'',
      hasDimensions:dimensional,
      length:dimensional?Number(item.length||1):1,
      width:dimensional?Number(item.width||1):1,
      count:dimensional?Number(item.count||1):qty,
      quantity:qty,
      unit:catalog?.unit||item.unit||'قطعة',
      unitPrice:effectivePrice,
      discount:item.discount||0,
      tax:item.tax||0,
      total:calculatedTotal,
      attachments:item.attachments||[],
      imageThumbnail:item.imageThumbnail
    };
  });
}

/**
 * Persist unposted cashier edits ONLY in the Excel draft vault, without
 * invoicing, accounting entries, stock movement, or invoice numbering.
 * The repository's compare-and-swap revision also protects concurrent edits.
 */
export type ExcelCashierDraftFields={
  date:string;customerName:string;customerId?:string;
  counterpartyType:'customer'|'supplier'|'employee';
  subCustomerId?:string;subCustomerName?:string;subCustomerPhone?:string;
  paymentMethod:PaymentMethod;notes:string;paymentNotes:string;
  autoPaymentLeg?:'cash'|'bank';
  matchedTreasuryStatus?:MultiItemDraftInvoice['matchedTreasuryStatus'];
  lines:ReadonlyArray<PosTableLine>;totalAmount:number;
  overallDiscount:number;discountType:'amount'|'percent';
  additionalCharges:number;taxRate:number;taxEnabled:boolean;
  pricingTier:'retail'|'wholesale'|'special';useLastCustomerPrice:boolean;
  currency:string;exchangeRate:number;
  cashAmount:string;cashCurrency:string;cashExchangeRate:number;
  bankAmount:string;bankCurrency:string;bankExchangeRate:number;bankTreasuryCode:string;
};
export async function saveExcelCashierDraft(
  draftId:string,data:ExcelCashierDraftFields,
  vault:ExcelVault=createExcelDraftRepository()
):Promise<{saved:MultiItemDraftInvoice;nextDraft:MultiItemDraftInvoice|null;nextIndex:number;remaining:number;changed:boolean}>{
  if(!draftId)throw Error('EXCEL_DRAFT_ID_REQUIRED');
  const snapshot=await vault.load();
  if(!snapshot)throw Error('EXCEL_POS_VAULT_UNAVAILABLE');
  const index=snapshot.drafts.findIndex(d=>d.id===draftId);
  if(index<0)throw Error('EXCEL_POS_SOURCE_DRAFT_MISSING');
  const original=snapshot.drafts[index];
  if(original.isApproved||original.sourceOneDriveRowKey&&
    snapshot.ledger.rows[original.sourceOneDriveRowKey]?.stage==='invoice_created')
    throw Error('EXCEL_POS_DRAFT_ALREADY_APPROVED');
  const numbers=[data.totalAmount,data.overallDiscount,data.additionalCharges,data.taxRate,
    data.exchangeRate,data.cashExchangeRate,data.bankExchangeRate];
  if(numbers.some(n=>!Number.isFinite(Number(n)))||
    Number(data.totalAmount)<0||Number(data.additionalCharges)<0)
    throw Error('EXCEL_POS_DRAFT_INVALID_TOTAL');
  const items:DraftInvoiceItem[]=data.lines
    .filter(line=>Boolean(line.itemName.trim())||Boolean(line.itemCode?.trim()))
    .map(line=>{
      if(![line.quantity,line.unitPrice,line.total].every(n=>
        Number.isFinite(Number(n))&&Number(n)>=0))
        throw Error('EXCEL_POS_DRAFT_INVALID_ITEM_NUMBER');
      const previous=original.items.find(it=>it.id===line.excelSourceItemId);
      return {
        ...(previous||{}),
        id:previous?.id||line.id,
        itemCode:line.itemCode||'',
        itemName:line.itemName,
        matchedInventoryId:line.inventoryItemId,
        matchedInventoryName:line.inventoryItemId?line.itemName:undefined,
        unit:line.unit,
        quantity:Number(line.quantity),
        length:line.length,
        width:line.width,
        count:line.count,
        hasDimensions:line.hasDimensions,
        dimensionsExpanded:line.hasDimensions,
        unitPrice:Number(line.unitPrice),
        totalAmount:Number(line.total),
        priceOrigin:line.excelPriceOrigin||'manual',
        discount:Number(line.discount||0),
        tax:Number(line.tax||0),
        notes:line.notes||line.description||'',
        attachments:line.attachments,
        imageThumbnail:line.imageThumbnail,
        ...(!line.inventoryItemId?{catalogCandidates:[]}: {})
      } as DraftInvoiceItem;
    });
  const updated:MultiItemDraftInvoice={
    ...original,
    date:data.date,
    customerId:data.customerId||undefined,
    customerName:data.customerName,
    counterpartyType:data.counterpartyType,
    subCustomerId:data.subCustomerId||undefined,
    subCustomerName:data.subCustomerName||'',
    subCustomerPhone:data.subCustomerPhone||'',
    paymentMethod:data.paymentMethod,
    notes:data.notes,
    paymentNotes:data.paymentNotes,
    autoPaymentLeg:'autoPaymentLeg' in data?data.autoPaymentLeg:original.autoPaymentLeg,
    matchedTreasuryStatus:'matchedTreasuryStatus' in data?data.matchedTreasuryStatus:original.matchedTreasuryStatus,
    items,
    totalAmount:Number(data.totalAmount),
    discount:data.overallDiscount,
    discountType:data.discountType,
    additionalCharges:data.additionalCharges,
    taxRate:data.taxRate,
    taxEnabled:data.taxEnabled,
    pricingTier:data.pricingTier,
    useLastCustomerPrice:data.useLastCustomerPrice,
    currency:data.currency,
    exchangeRate:data.exchangeRate,
    cashAmount:data.cashAmount,
    cashCurrency:data.cashCurrency,
    cashExchangeRate:data.cashExchangeRate,
    bankAmount:data.bankAmount,
    bankCurrency:data.bankCurrency,
    bankExchangeRate:data.bankExchangeRate,
    bankTreasuryCode:data.bankTreasuryCode
  };
  // The original imported reference, source total, and receipt identity are
  // intentionally retained; only fields visible in the POS editor can change.
  const changed=JSON.stringify(updated)!==JSON.stringify(original);
  if(changed){
    const drafts=[...snapshot.drafts];
    drafts[index]=updated;
    await vault.save({expectedRevision:snapshot.revision,drafts,ledger:snapshot.ledger});
    try{
      localStorage.setItem('accounting_pending_multi_draft_invoices_v5',
        JSON.stringify(drafts));
    }catch{/* LocalStorage is not authoritative for durable Excel drafts. */}
  }
  const nextIndex=(index+1)%snapshot.drafts.length;
  try{
    window.dispatchEvent(new CustomEvent('accounting_drafts_updated'));
  }catch{/* Tests and older shells may not expose a DOM. */}
  return {
    saved:updated,
    nextDraft:snapshot.drafts.length>1?snapshot.drafts[nextIndex]:null,
    nextIndex,remaining:snapshot.drafts.length,changed
  };
}

/**
 * The invoice already exists in PostgreSQL/atomic POS at this point.
 * One single vault transaction removes the originating Excel draft and marks
 * its receipt as approved.  A failed vault write is an explicit blocker, not
 * permission to resubmit the financial command.
 */
export async function acknowledgeExcelDraftCashierSale(
  draftId:string,invoiceId:string,
  vault:ExcelVault=createExcelDraftRepository()
):Promise<{nextIndex:number;remaining:number;nextDraft:MultiItemDraftInvoice|null}>{
  if(!draftId||!invoiceId)throw Error('EXCEL_POS_ACK_MISSING_ID');
  const snapshot=await vault.load();
  if(!snapshot)throw Error('EXCEL_POS_VAULT_UNAVAILABLE');
  const index=snapshot.drafts.findIndex(d=>d.id===draftId);
  if(index<0){
    // Idempotent check: only accept a repeat acknowledgement already in the
    // durable ledger. Never remove another invoice's pending draft.
    if(Object.values(snapshot.ledger.rows).some(r=>
      r.stage==='invoice_created'&&r.invoiceId===invoiceId))
      return {nextIndex:0,remaining:snapshot.drafts.length,
        nextDraft:snapshot.drafts[0]||null};
    throw Error('EXCEL_POS_SOURCE_DRAFT_MISSING');
  }
  const draft=snapshot.drafts[index];
  if(draft.sourceOneDriveRowKey){
    const receipt=snapshot.ledger.rows[draft.sourceOneDriveRowKey];
    if(receipt?.stage==='invoice_created' && receipt.invoiceId!==invoiceId)
      throw Error('EXCEL_POS_RECEIPT_ALREADY_POSTED_DIFFERENT_INVOICE');
  }
  const drafts=snapshot.drafts.filter(d=>d.id!==draftId);
  const ledger=recordCreatedOneDriveInvoice(snapshot.ledger,draft,invoiceId);
  await vault.save({expectedRevision:snapshot.revision,drafts,ledger});
  try{
    localStorage.setItem('accounting_pending_multi_draft_invoices_v5',JSON.stringify(drafts));
  }catch{/* Durable vault is the source of truth; quota is only a legacy warning. */}
  try{
    localStorage.setItem('accounting_onedrive_rows_v1',JSON.stringify(ledger));
  }catch{/* Same as above. */}
  const nextIndex=Math.min(index,Math.max(0,drafts.length-1));
  return {nextIndex,remaining:drafts.length,nextDraft:drafts[nextIndex]||null};
}
