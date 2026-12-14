import type {InventoryItem} from '../types';
import type {PosTableLine} from '../components/PosView';
import type {MultiItemDraftInvoice} from './liveSheetService';
import {createExcelDraftRepository,type ExcelVault} from './excelDraftRepository';
import {recordCreatedOneDriveInvoice} from './oneDriveDraftImport';

/**
 * An Excel draft opens in POS as a NEW, UNPOSTED sale.  Dimensions in an
 * imported text description are specifications, never square-metre quantities.
 * The operator must verify prices, dimensional units and the account before
 * the ordinary POS Save posts a financial command.
 */
export function excelDraftToCashierLines(
  draft:MultiItemDraftInvoice,inventory:ReadonlyArray<InventoryItem>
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
    const dimensional=!isImported && Boolean(item.hasDimensions);
    return {
      id:'excel-pos-'+draft.id+'-'+index,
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
      unitPrice:price,
      discount:0,
      tax:0,
      total,
      attachments:item.attachments||[],
      imageThumbnail:item.imageThumbnail
    };
  });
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
):Promise<{nextIndex:number;remaining:number}>{
  if(!draftId||!invoiceId)throw Error('EXCEL_POS_ACK_MISSING_ID');
  const snapshot=await vault.load();
  if(!snapshot)throw Error('EXCEL_POS_VAULT_UNAVAILABLE');
  const index=snapshot.drafts.findIndex(d=>d.id===draftId);
  if(index<0){
    // Idempotent check: only accept a repeat acknowledgement already in the
    // durable ledger. Never remove another invoice's pending draft.
    if(Object.values(snapshot.ledger.rows).some(r=>
      r.stage==='invoice_created'&&r.invoiceId===invoiceId))
      return {nextIndex:0,remaining:snapshot.drafts.length};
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
  return {nextIndex:Math.min(index,Math.max(0,drafts.length-1)),remaining:drafts.length};
}
