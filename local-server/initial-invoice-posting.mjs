import {isDeepStrictEqual} from 'node:util';
import {buildNewAtomicPosSale} from './atomic-pos-builder.compiled.mjs';
import {validateProposedInvoice} from './invoice-revision-arithmetic.mjs';
import {officialInvoiceAmendment} from './invoice-amendments.mjs';
import {InputError} from './sync-domain.mjs';
import {planInitialSaleWarehouseStock} from './multi-warehouse-initial-sale.mjs';
import {verifiedInitialInvoiceTender} from './initial-invoice-tender.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status);};
const amount=value=>{
 const n=Number(value??0);
 if(!Number.isFinite(n)||Math.abs(n)>1e10||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>0.00001)fail('INITIAL_POSTING_INVALID_AMOUNT',422);
 return Math.round(n*100);
};
const unique=values=>[...new Set(values.filter(v=>typeof v==='string'&&v.length>0))];
const versioned=(entry,versions)=>{
 const key=entry.entity+'\u001f'+entry.id;
 const row=versions.get(key);
 if(entry.entity==='invoices')throw Error('INITIAL_POSTING_INTERNAL_INVOICE_VERSION');
 if(entry.entity==='parties'&& !row){
   if(entry.value?.isSubCustomer!==true||entry.id!=='pt-sub-'+entry.value?.sourceInvoiceId&&
      !entry.id.startsWith('pt-sub-inv-pos-'))fail('INITIAL_POSTING_NEW_PARTY_REQUIRES_REVIEW');
   return {...entry,expectedVersion:0};
 }
 if(['parties','inventory'].includes(entry.entity)){
   // PostgreSQL BIGINT versions are returned as decimal strings by pg.
   // They are still authoritative versions after safe integer conversion.
   const version=Number(row?.version);
   if(!row||row.value===null||!Number.isSafeInteger(version)||version<1)
     fail('INITIAL_POSTING_SERVER_BASELINE_MISSING');
   return {...entry,expectedVersion:version};
 }
 return {...entry,expectedVersion:0};
};
const queryRows=async(client,workspace,entity,ids)=>{
 if(!ids.length)return [];
 if(ids.length>80)fail('INITIAL_POSTING_TARGETED_READ_LIMIT');
 const result=await client.query(
  'SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=ANY($3::text[])',
  [workspace,entity,ids]);
 return result.rows;
};

/**
 * The authoritative initial-posting bridge for an EXISTING invoice.
 * Never changes its ID, assigned number, original lines or original creation
 * timestamp. Builds exactly one sale journal, at most one COGS journal, and
 * aggregated stock/debtor effects through the already-tested POS builder.
 *
 * The caller holds the workspace FOR UPDATE lock and immediately commits the
 * complete bundle through SyncService.pushInTx in the SAME SQL transaction.
 * An unsupported historical payment/warehouse/valuation is a review, never
 * an invitation to forge a second invoice or to repair it by guessing.
 */
export async function buildVerifiedInitialInvoicePosting(
 client,workspace,original,proposed,expectedVersion,commandId,actorId,actorName
){
 if(!original?.id?.startsWith('inv-pos-')||original.isOfficial!==true||
    !/^INV-[0-9]{8}$/.test(String(original.invoiceNumber||''))||
    original.isAccountingPosted!==false||original.postedAt||
    original.workflowStatus==='quotation'||
    !['ready','delivered'].includes(proposed?.workflowStatus)||
    proposed.workflowStatus===original.workflowStatus||
    !Number.isSafeInteger(expectedVersion)||expectedVersion<1)
   fail('INITIAL_POSTING_INVALID_STATE');
 const allowed=officialInvoiceAmendment(original,proposed);
 if(!allowed.allowed)fail('INITIAL_POSTING_FINANCIAL_EDITS_REQUIRE_REVISION',422);
 if(!isDeepStrictEqual(original.items,proposed.items)||
    !isDeepStrictEqual(original.customerId,proposed.customerId)||
    proposed.isAccountingPosted!==false)
   fail('INITIAL_POSTING_ORIGINAL_SALE_MUST_BE_UNCHANGED',422);
 const previousHistory=Array.isArray(original.statusHistory)?original.statusHistory:[];
 const pendingHistory=Array.isArray(proposed.statusHistory)?proposed.statusHistory:[];
 if(pendingHistory.length!==previousHistory.length+1||
    !isDeepStrictEqual(pendingHistory.slice(0,-1),previousHistory)||
    pendingHistory.at(-1)?.newStatus!==proposed.workflowStatus||
    pendingHistory.at(-1)?.previousStatus!==(original.workflowStatus||'new'))
   fail('INITIAL_POSTING_WORKFLOW_HISTORY_INVALID',422);
 if(original.costPostingEvidence!==undefined||
    original.productionCostBasis!==undefined)
   fail('INITIAL_POSTING_PREEXISTING_COST_EVIDENCE_REVIEW');
 // Legacy unposted invoices may contain real ILS payments in their own
 // immutable cash/bank tender fields. Only an exact known split with a
 // selected official treasury can be posted; unknown old cash is review-only.
 const tender=verifiedInitialInvoiceTender(original);
 if(amount(original.totalAmount)<=0)
   fail('INITIAL_POSTING_NONPOSITIVE_TOTAL_REVIEW');
 try{validateProposedInvoice(original,{original});}
 catch(e){fail('INITIAL_POSTING_ARITHMETIC_REVIEW:'+e.message);}
 const evidence=await client.query(
  "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND entity=ANY($3::text[]) AND (value->>'referenceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'invoiceId'=$2 OR value->>'referenceNumber'=$4) LIMIT 1",
  [workspace,original.id,['journalEntries','stockMovements','vouchers',
    'treasuryTransactions','salesReturns','purchaseReturns'],original.invoiceNumber]
 );
 if(evidence.rows.length)fail('INITIAL_POSTING_EXISTING_FINANCIAL_EVIDENCE_REVIEW');
 if(tender.paidAmount>0){
   // Treasury movements are embedded in the existing treasury record,
   // not always separate sync_records. Reject prior cash already referencing
   // this exact invoice ID or official number BEFORE building a deposit.
   const linkedTreasury=(await client.query(
     "SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'transactions')='array' THEN value->'transactions' ELSE '[]'::jsonb END) tx WHERE tx->>'referenceId'=ANY($2::text[]) OR tx->>'voucherNumber'=$3) LIMIT 1",
     [workspace,[original.id,original.invoiceNumber,'TEMP-'+original.id],original.invoiceNumber]
   )).rows;
   if(linkedTreasury.length)
     fail('INITIAL_POSTING_PREEXISTING_TREASURY_PAYMENT_REQUIRES_REVIEW');
 }
 const saleIds=unique(original.items.map(line=>line.itemId));
 if(!saleIds.length||saleIds.length>55)
   fail('INITIAL_POSTING_ITEM_LIMIT_REVIEW');
 const source=await queryRows(client,workspace,'inventory',saleIds);
 const catalog=new Map(source.filter(r=>r.value&&!r.value._deleted).map(r=>[r.record_id,r]));
 if(saleIds.some(id=>!catalog.has(id)))fail('INITIAL_POSTING_ITEM_NOT_FOUND');
 const materialIds=unique(source.flatMap(r=>(r.value?.productionCostVersions||[]).flatMap(
   ver=>(ver.components||[]).map(component=>component.itemId))))
   .filter(id=>!catalog.has(id));
 if(materialIds.length+saleIds.length>70)fail('INITIAL_POSTING_PRODUCTION_SCOPE_LIMIT');
 const materials=await queryRows(client,workspace,'inventory',materialIds);
 for(const row of materials)if(row.value&&!row.value._deleted)catalog.set(row.record_id,row);
 if(materialIds.some(id=>!catalog.has(id)))fail('INITIAL_POSTING_PRODUCTION_MATERIAL_MISSING');
 const partyIds=unique([original.customerId,original.subCustomerId]);
 const parties=await queryRows(client,workspace,'parties',partyIds);
 const versions=new Map([...catalog.values()].map(r=>['inventory\u001f'+r.record_id,r]));
 for(const row of parties)versions.set('parties\u001f'+row.record_id,row);
 const makeView=(entity,row)=>({id:row.record_id,version:Number(row.version),
   value:row.value,pending:false});
 const now=new Date().toISOString();
 const overallDiscount=(amount(original.discountTotal)-original.items.reduce(
   (sum,line)=>sum+amount(line.discount),0))/100;
 if(overallDiscount<0)fail('INITIAL_POSTING_DISCOUNT_REVIEW');
 const lines=original.items.map(line=>{
   const item=catalog.get(line.itemId)?.value;
   if(!item||line.category&&line.category!==item.category)
     fail('INITIAL_POSTING_ITEM_CLASSIFICATION_CHANGED_REVIEW');
   return {item:{...item,id:line.itemId},itemName:line.itemName,
     quantity:line.quantity,unitPrice:line.unitPrice,discount:line.discount||0,
     description:line.description,notes:line.notes,unit:line.unit,
     hasDimensions:line.hasDimensions,length:line.length,width:line.width,
     count:line.count,attachments:line.attachments,imageThumbnail:line.imageThumbnail};
 });
 let built;
 try{
   built=buildNewAtomicPosSale({
     invoiceId:original.id,commandId,createdAt:now,
     items:lines,customerId:original.customerId,customerName:original.customerName,
     paymentMethod:original.paymentMethod||'credit',notes:original.notes,
     vatRate:Number(original.taxRate||0),
     inventory:[...catalog.values()].map(r=>makeView('inventory',r)),
     parties:parties.map(r=>makeView('parties',r)),
     options:{
       workflowStatus:proposed.workflowStatus,date:original.date,
       counterpartyType:original.counterpartyType||'customer',
       counterpartyId:original.counterpartyId||original.customerId,
       exchangeRate:Number(original.exchangeRate||1),
       currency:original.currency||'ILS',currencySymbol:original.currencySymbol,
       taxRate:Number(original.taxRate||0),overallDiscount,
       additionalCharges:Number(original.additionalCharges||0),
       ...tender,
       subCustomerId:original.subCustomerId,subCustomerName:original.subCustomerName,
       subCustomerPhone:original.subCustomerPhone,
       customCustomerText:original.customCustomerText,
       warehouse:original.warehouse,branch:original.branch,branchId:original.branchId,
       representative:original.representative,userId:original.userId,userName:original.userName,
       paymentNotes:original.paymentNotes
     }
   });
 }catch(e){fail('INITIAL_POSTING_CATALOG_OR_VALUATION_REVIEW:'+String(e.message));}
 for(const field of ['subtotal','discountTotal','taxAmount','totalAmount',
  'paidAmount','remainingAmount','baseTotalAmount','basePaidAmount','baseRemainingAmount']){
   if(original[field]!==undefined&&amount(original[field])!==amount(built.invoice[field]))
     fail('INITIAL_POSTING_STORED_TOTAL_MISMATCH:'+field);
 }
 if(original.subCustomerId&&built.invoice.subCustomerId!==original.subCustomerId)
   fail('INITIAL_POSTING_SUBCUSTOMER_ID_CHANGED');
 for(let i=0;i<original.items.length;i++){
   const row=original.items[i],next=built.invoice.items[i];
   for(const field of ['itemId','quantity','unitPrice','discount','tax','total']){
     const same=field==='itemId'?row[field]===next[field]:
       field==='quantity'?Math.abs(Number(row[field])-Number(next[field]))<0.000001:
       amount(row[field])===amount(next[field]);
     if(!same)fail('INITIAL_POSTING_INVOICE_LINE_CHANGED:'+field);
   }
 }
 const warehouses=(await client.query(
  "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='warehouses' AND value IS NOT NULL",
  [workspace])).rows.map(row=>({
    id:row.record_id,name:row.value?.name,branchId:row.value?.branchId,
    status:row.value?.status
  }));
 const warehousePlans=new Map();
 if(warehouses.length>1 && built.posting.stockMovements.length){
   // For each unique physical item (including production raw material),
   // require complete, PostgreSQL-proven warehouse partitions before any
   // SQL writes. No default or first-warehouse allocation is assumed.
   for(const movement of built.posting.stockMovements){
     const itemId=movement.value?.itemId;
     const inventory=catalog.get(itemId)?.value;
     if(!inventory)fail('INITIAL_POSTING_MATERIAL_NOT_FOUND');
     if(warehousePlans.has(itemId))
       fail('INITIAL_POSTING_DUPLICATE_STOCK_MOVEMENT_REVIEW');
     warehousePlans.set(itemId,planInitialSaleWarehouseStock(
       original,warehouses,inventory,Number(movement.value.quantity)));
   }
 }
 const log={id:'st-initial-post-'+commandId,userId:actorId,
   userName:actorName,date:now.slice(0,10),time:now.slice(11,19),
   previousStatus:original.workflowStatus||'new',newStatus:proposed.workflowStatus,
   notes:String(pendingHistory.at(-1)?.notes||'').slice(0,1000),createdAt:now};
 const editable=['workflowStatus','notes','representative','customerName',
  'customCustomerText','userName','paymentNotes','printStartedAt','printStartedBy',
  'printFinishedAt','printFinishedBy','deliveredAt','deliveredBy'];
 const invoice={...original};
 for(const field of editable)if(Object.hasOwn(proposed,field))invoice[field]=proposed[field];
 Object.assign(invoice,{
   isAccountingPosted:true,postedAt:now,updatedAt:now,
   costPostingEvidence:built.invoice.costPostingEvidence,
   ...(built.invoice.productionCostBasis?
      {productionCostBasis:built.invoice.productionCostBasis}:{}),
   ...(built.invoice.subCustomerId?{subCustomerId:built.invoice.subCustomerId,
     subCustomerName:built.invoice.subCustomerName}:{}),
   ...(original.baseTotalAmount===undefined?
      {baseTotalAmount:built.invoice.baseTotalAmount}:{}),
   ...(original.basePaidAmount===undefined?
      {basePaidAmount:built.invoice.basePaidAmount}:{}),
   ...(original.baseRemainingAmount===undefined?
      {baseRemainingAmount:built.invoice.baseRemainingAmount}:{}),
   ...(tender.paidAmount>0?Object.fromEntries(
     ['cashCurrency','bankCurrency','cashExchangeRate','bankExchangeRate',
      'cashBaseAmount','bankBaseAmount','cashTreasuryCode','bankTreasuryCode',
      'treasuryAccountCode'].filter(field=>original[field]===undefined&&
       built.invoice[field]!==undefined).map(field=>[field,built.invoice[field]])
    ):{}),
   statusHistory:[...previousHistory,log]
 });
 if(proposed.workflowStatus==='delivered'){
   invoice.deliveredAt=invoice.deliveredAt||now;
   invoice.deliveredBy=invoice.deliveredBy||actorName;
 }
 const originalNumber=original.invoiceNumber,tempNumber=built.invoice.invoiceNumber;
 const effects=[
  ...built.posting.journals.map(row=>({
    ...row,value:{...row.value,
      description:String(row.value.description||'').replace(tempNumber,originalNumber)}
  })),
  ...built.posting.stockMovements.map(row=>{
    const plan=warehousePlans.get(row.value.itemId);
    return {...row,value:{...row.value,referenceNumber:originalNumber,
      ...(plan?{warehouseId:plan.warehouseId,
        warehouseName:plan.warehouseName,
        warehouseBalanceBefore:plan.warehouseBalanceBefore,
        warehouseBalanceAfter:plan.warehouseBalanceAfter}:{})}};
  }),
  ...built.posting.partyChanges,...built.posting.inventoryChanges
 ];
 const changes=[
   {entity:'invoices',id:original.id,expectedVersion,value:invoice},
   ...effects.map(row=>versioned(row,versions))
 ];
 if(changes.length>80||
    new Set(changes.map(c=>c.entity+'\u001f'+c.id)).size!==changes.length)
   fail('INITIAL_POSTING_BUNDLE_LIMIT_OR_DUPLICATE');
 return changes;
}
