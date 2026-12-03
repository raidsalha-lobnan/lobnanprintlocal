import {readEffectiveCashierPosting} from './cashier-revision-evidence.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import crypto from 'node:crypto';
import {InputError,validId,validateJournal} from './sync-domain.mjs';
import {minor,accountMap} from './invoice-revision-ledger.mjs';
const fail=(reason)=>{throw new InputError('PURCHASE_DELETE_REVIEW_REQUIRED',409,{reason});};
const money=n=>n/100;
const qty=n=>{if(!Number.isFinite(n)||Math.abs(n)>1e9)fail('INVALID_QUANTITY');return Number(n.toFixed(6));};
const same=(a,b)=>Math.abs(a-b)<0.000001;
const change=(entity,row,value)=>({entity,id:row.id,expectedVersion:Number(row.version),value});
export function validateWarehouse(item,warehouse,warehouses,amount){
 const total=qty(Number(item.stockQuantity)),ids=new Map(warehouses.map(w=>[w.id,w]));
 const byId={...(item.warehouseStock||{})},byName={...(item.warehouseStocks||{})};
 const keys=Object.keys(byId),names=Object.keys(byName);
 if(keys.some(k=>!ids.has(k)))fail('UNKNOWN_WAREHOUSE');
 if(!keys.length){
  if(warehouses.length===1)byId[warehouse.id]=total;
  else if(names.length&&new Set(warehouses.map(w=>w.name)).size===warehouses.length){
   for(const name of names){const w=warehouses.find(w=>w.name===name);if(!w)fail('UNKNOWN_WAREHOUSE_NAME');byId[w.id]=qty(Number(byName[name]));}
  }else if(total!==0)fail('UNPROVEN_WAREHOUSE_BALANCE');
 }
 if(!same(Object.values(byId).reduce((s,n)=>s+qty(Number(n)),0),total)){
  if(warehouses.length===1)byId[warehouse.id]=total;else fail('WAREHOUSE_TOTAL_MISMATCH');
 }
 if(names.length&&warehouses.length>1){
  for(const name of names){const w=warehouses.filter(w=>w.name===name);if(w.length!==1||!same(Number(byName[name]),Number(byId[w[0].id]||0)))fail('WAREHOUSE_CACHE_MISMATCH');}
 }
 const before=qty(Number(byId[warehouse.id]||0)),after=qty(before-amount);
 // An erroneous receipt can be reversed even when sales since then leave negative stock.
 byId[warehouse.id]=after;
 if(warehouses.length===1){for(const name of names)delete byName[name];}
 byName[warehouse.name]=after;
 return {before,after,total,stockQuantity:qty(total-amount),warehouseStock:byId,warehouseStocks:byName};
}
/** Only authoritative, uniquely linked purchase evidence may be reversed. */
export function buildPurchaseDeletion({invoice,invoiceVersion,journals,movements,inventory,warehouses,party,treasuries,vouchers,commandId,now,effectivePosting}){
 if(!invoice?.id||!invoice.isOfficial||!/^PUR-/.test(invoice.invoiceNumber)||!Array.isArray(invoice.items)||!invoice.items.length)fail('SOURCE_NOT_OFFICIAL');
 const rate=Number(invoice.exchangeRate||1);
 if(!Number.isFinite(rate)||rate<=0)fail('INVALID_RATE');
 const total=minor(invoice.baseTotalAmount??Number(invoice.totalAmount)*rate),paid=minor(invoice.basePaidAmount??Number(invoice.paidAmount||0)*rate);
 const subtotal=Math.round(Number(invoice.subtotal)*rate*100),tax=total-subtotal;
 if(!Number.isSafeInteger(subtotal)||subtotal<=0||tax<0||paid<0||paid>total||Math.abs(Math.round(Number(invoice.taxAmount||0)*rate*100)-tax)>1)fail('INVALID_TOTALS');
 const type=invoice.counterpartyType||'supplier',partyId=invoice.counterpartyId||invoice.supplierId;
 if(!['supplier','customer','employee'].includes(type)||!partyId)fail('COUNTERPARTY_INVALID');
 const ledger=type==='supplier'?'2101':type==='employee'?'1104':'1201',inventoryLedger=invoice.inventoryLedgerAccountCode||'1301';
 if(!['1301','1302'].includes(inventoryLedger))fail('INVENTORY_LEDGER_INVALID');
 if(journals.length!==1||journals[0].value?.referenceType!=='purchase'||journals[0].value.referenceId!==invoice.id)fail('JOURNAL_NOT_UNIQUE');
 const journal=journals[0].value;validateJournal(journal);
 const posted=accountMap(journals),expected=new Map([[inventoryLedger,subtotal],['2103',tax],[ledger,-(total-paid)]]);
 const paymentLegs=new Map();
 for(const code of ['1101','1102']){
  const value=-(posted.get(code)||0);if(value<0)fail('PAYMENT_LEDGER_INVALID');if(value)paymentLegs.set(code,value);
 }
 if([...paymentLegs.values()].reduce((s,n)=>s+n,0)!==paid)fail('PAYMENT_TOTAL_MISMATCH');
 for(const [code,value] of paymentLegs)expected.set(code,-value);
 if([...new Set([...expected.keys(),...posted.keys()])].some(code=>(expected.get(code)||0)!==(posted.get(code)||0)))fail('JOURNAL_BASELINE_MISMATCH');
 const groups=new Map();
 for(const line of invoice.items){
  const q=Number(line.quantity);if(!line.itemId||!Number.isFinite(q)||q<=0)fail('INVALID_ITEM');
  groups.set(line.itemId,qty((groups.get(line.itemId)||0)+q));
 }
 if(movements.length!==groups.size)fail('MOVEMENT_NOT_UNIQUE');
 const warehouse=warehouses.find(w=>w.id===invoice.warehouseId)||(!invoice.warehouseId&&warehouses.length===1?warehouses[0]:null);
 if(!warehouse||warehouse.status!=='active'||invoice.branchId&&warehouse.branchId!==invoice.branchId)fail('WAREHOUSE_NOT_PROVEN');
 const changes=[{entity:'purchases',id:invoice.id,expectedVersion:invoiceVersion,value:null}];
 let historicalStockValue=0;
 const seenItems=new Set();
 for(const row of movements){
  const m=row.value,amount=groups.get(m.itemId);
  if(m.type!=='in_purchase'||m.referenceType!=='purchase'||(m.sourcePurchaseId||m.referenceId)!==invoice.id||seenItems.has(m.itemId)||
    !amount||!same(amount,Number(m.quantity))||m.warehouseId&&m.warehouseId!==warehouse.id||!Number.isFinite(Number(m.unitPrice))||Number(m.unitPrice)<0)fail('MOVEMENT_BASELINE_MISMATCH');
  const cost=minor(m.totalValue);if(cost<0||Math.abs(Math.round(Number(m.unitPrice)*amount*100)-cost)>1)fail('MOVEMENT_COST_MISMATCH');
  historicalStockValue+=cost;seenItems.add(m.itemId);
  const item=inventory.find(r=>r.id===m.itemId);
  if(!item?.value)fail('ITEM_NOT_FOUND');
  const s=validateWarehouse(item.value,warehouse,warehouses,amount);
  // Catalog purchasePrice is separate from immutable historical invoice cost.
  changes.push(change('inventory',item,{...item.value,stockQuantity:s.stockQuantity,warehouseStock:s.warehouseStock,warehouseStocks:s.warehouseStocks,lastMovementDate:now.slice(0,10)}));
  const id='sm-purchase-delete-'+commandId+'-'+m.itemId;
  changes.push({entity:'stockMovements',id,expectedVersion:0,value:{id,itemId:m.itemId,itemCode:item.value.code,itemName:item.value.name,category:item.value.category,type:'out_adjustment',
   quantity:amount,unitPrice:Number(m.unitPrice),totalValue:money(cost),date:now.slice(0,10),time:now.slice(11,16),
   balanceBefore:s.total,balanceAfter:s.stockQuantity,warehouseId:warehouse.id,warehouseName:warehouse.name,warehouseBalanceBefore:s.before,warehouseBalanceAfter:s.after,
   branchId:invoice.branchId||warehouse.branchId,referenceType:'purchase_correction',referenceId:invoice.id,sourcePurchaseId:invoice.id,referenceNumber:invoice.invoiceNumber,
   reason:'إلغاء فاتورة مشتريات '+invoice.invoiceNumber,originalMovementId:m.id,approvedRevision:true,internalCorrection:true}});
 }
 if(historicalStockValue!==subtotal)fail('STOCK_VALUE_NOT_RECONCILED');
 if(total>paid&&type!=='employee'){
  if(!party?.value||party.id!==partyId||!Number.isFinite(Number(party.value.balance)))fail('PARTY_NOT_FOUND');
  changes.push(change('parties',party,{...party.value,balance:money(minor(party.value.balance)+total-paid)}));
 }
 const reversed={id:'je-purchase-delete-'+commandId,date:now.slice(0,10),createdAt:now,referenceType:'purchase_correction',referenceId:invoice.id,
  description:'إلغاء فاتورة مشتريات '+invoice.invoiceNumber,branchId:invoice.branchId||warehouse.branchId,originalJournalId:journal.id,approvedRevision:true,internalCorrection:true,
  lines:journal.lines.map(l=>({accountCode:l.accountCode,accountName:l.accountName||l.accountCode,debit:Number(l.credit||0),credit:Number(l.debit||0),description:'عكس '+invoice.invoiceNumber}))};
 validateJournal(reversed);
 changes.push({entity:'journalEntries',id:reversed.id,expectedVersion:0,value:reversed});
 const voucherIds=[],matchedLegs=new Set();
 for(const row of treasuries){
  const t=row.value,linked=(t.transactions||[]).filter(x=>effectivePosting?effectivePosting.transactionIds.includes(x.id):(x.referenceId===invoice.id||(!x.referenceId&&x.voucherNumber===invoice.invoiceNumber)));
  if(!linked.length)continue;
  const kind=t.type==='cash_box'?'cash':'bank',code=kind==='cash'?'1101':'1102';
  const required=kind==='cash'?(invoice.cashTreasuryAccountCode||invoice.treasuryAccountCode||'CASH-1101'):(invoice.bankTreasuryAccountCode||invoice.treasuryAccountCode);
  const base=paymentLegs.get(code);
  if(!base||matchedLegs.has(code)||linked.length!==1||t.accountCode!==required||t.status!=='active')fail('PAYMENT_TREASURY_AMBIGUOUS');
  const tx=linked[0];
  const ids=['tx-'+invoice.id+'-'+kind,...(invoice.id.startsWith('pur-mini-')?['tx-mini-'+invoice.id.slice(9)+'-'+kind]:[])];
  if(!(effectivePosting?effectivePosting.transactionIds.includes(tx.id):ids.includes(tx.id))||tx.referenceType!=='purchase'||tx.type!=='withdrawal'||tx.referenceId!==invoice.id||tx.treasuryId!==row.id||minor(tx.baseAmount)!==-base)fail('PAYMENT_SOURCE_MISMATCH');
  const amount=minor(tx.actualAmount??tx.amount),currency=tx.currency,rate=Number(tx.exchangeRate);
  if(amount<=0||!Number.isFinite(rate)||rate<=0||!/^[A-Z]{3}$/.test(currency||'')||Math.abs(Math.round(amount*rate)-base)>1)fail('PAYMENT_CURRENCY_MISMATCH');
  const matches=vouchers.filter(v=>v.value?.treasuryAccountCode===t.accountCode);
  if(matches.length!==1)fail('PAYMENT_VOUCHER_NOT_UNIQUE');
  const voucher=matches[0],v=voucher.value;
  const expectedIds=['vch-'+invoice.id+'-'+kind,...(invoice.id.startsWith('pur-mini-')?['vch-mini-'+invoice.id.slice(9)+'-'+kind]:[])];
  if(!(effectivePosting?effectivePosting.voucherIds.includes(voucher.id):expectedIds.includes(voucher.id))||v.type!=='payment'||v.relatedDocType!=='purchase'||v.relatedDocId!==invoice.id||
    v.partyId!==partyId||(v.branchId&&invoice.branchId&&v.branchId!==invoice.branchId)||minor(v.baseAmount??v.amount)!==base||v.postingVersion===2||v.employeePostingVersion===3)fail('VOUCHER_SOURCE_MISMATCH');
  const balances=nativeBalances(t),before=minor(balances[currency]??0),next=minor(t.balance)+base;
  balances[currency]=money(before+amount);
  const reversal={id:'tx-purchase-delete-'+commandId+'-'+kind,treasuryId:row.id,treasuryName:t.name,date:now.slice(0,10),type:'deposit',
   amount:money(amount),actualAmount:money(amount),currency,currencySymbol:tx.currencySymbol||currency,exchangeRate:rate,
   baseCurrency:'ILS',baseAmount:money(base),balanceAfter:money(next),balanceAfterCurrency:balances[currency],
   referenceType:'purchase_delete',referenceId:invoice.id,voucherNumber:invoice.invoiceNumber,originalTransactionId:tx.id,description:'إلغاء سداد مشتريات '+invoice.invoiceNumber};
  changes.push(change('treasuries',row,{...t,balance:money(next),currencyBalances:balances,transactions:[reversal,...t.transactions]}));
  changes.push(change('vouchers',voucher,null));voucherIds.push(voucher.id);matchedLegs.add(code);
 }
 if(matchedLegs.size!==paymentLegs.size||voucherIds.length!==vouchers.length)fail('PAYMENT_DOCUMENTS_NOT_RECONCILED');
 return {changes,voucherIds};
}
export async function deletePostedPurchase(service,workspace,request,actorId,access){
 if(!request||!validId(request.commandId)||!validId(request.invoiceId)||!Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||request.confirmed!==true||request.proposed!==undefined)
  throw new InputError('INVALID_PURCHASE_DELETE_REQUEST',422);
 const hash=crypto.createHash('sha256').update(JSON.stringify({kind:'purchaseDelete',id:request.invoiceId,version:request.expectedVersion})).digest('hex');
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const duplicate=(await client.query('SELECT request_fingerprint,actor_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',[workspace,request.commandId])).rows[0];
  if(duplicate){
   if(duplicate.request_fingerprint!==hash||duplicate.actor_id!==actorId)throw new InputError('PURCHASE_DELETE_REQUEST_REUSED',409);
   const {deletionAudit,...receipt}=duplicate.receipt;return receipt;
  }
  const id=request.invoiceId;
  const row=(await client.query("SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='purchases' AND record_id=$2",[workspace,id])).rows[0];
  if(!row?.value)throw new InputError('PURCHASE_DELETE_NOT_FOUND',404);
  if(!access?.canDeletePurchase?.(row.value))throw new InputError('PURCHASE_DELETE_PERMISSION_DENIED',403);
  if(Number(row.version)!==request.expectedVersion)throw new InputError('VERSION_CONFLICT',409);
  const invoice=row.value;
  const refs=(await client.query("SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND value IS NOT NULL AND entity IN ('purchaseReturns','debtClearings','treasuryTransactions','printOrders') AND (value->>'purchaseInvoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'referenceId'=$2 OR value->>'sourcePurchaseId'=$2) LIMIT 1",[workspace,id])).rows;
  if(refs.length)fail('LINKED_DOCUMENTS_EXIST');
  const read=async(entity,clause='',args=[]) => (await client.query("SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND value IS NOT NULL "+clause,[workspace,entity,...args])).rows;
  const [journals,movements,inventory,warehouseRows,partyRows,treasuries,vouchers]=[
   await read('journalEntries',"AND value->>'referenceId'=$3",[id]),
   await read('stockMovements',"AND (value->>'referenceId'=$3 OR value->>'sourcePurchaseId'=$3 OR value->>'referenceNumber'=ANY($4::text[]))",[id,[invoice.invoiceNumber,invoice.tempInvoiceNumber].filter(Boolean)]),
   await read('inventory',"AND record_id=ANY($3::text[])",[Array.isArray(invoice.items)?invoice.items.map(x=>x.itemId):[]]),
   await read('warehouses'),await read('parties',"AND record_id=$3",[invoice.counterpartyId||invoice.supplierId||'']),
   await read('treasuries',"AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'transactions')='array' THEN value->'transactions' ELSE '[]'::jsonb END) tx WHERE tx->>'referenceId'=$3 OR ((tx->>'referenceId' IS NULL OR tx->>'referenceId'='') AND tx->>'voucherNumber'=$4))",[id,invoice.invoiceNumber]),
   await read('vouchers',"AND (value->>'relatedDocId'=$3 OR value->>'referenceInvoiceId'=$3 OR value->>'referenceId'=$3)",[id])
  ];
  if(vouchers.length){const rows=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) LIMIT 1",[workspace,vouchers.map(v=>v.id)])).rows;if(rows.length)fail('VOUCHER_HAS_SEPARATE_POSTING');}
  const effectivePosting=await readEffectiveCashierPosting(client,workspace,'purchases',id);
  const {changes,voucherIds}=buildPurchaseDeletion({invoice,invoiceVersion:Number(row.version),journals:effectivePosting?journals.filter(r=>r.id===effectivePosting.journalId):journals,movements:effectivePosting?movements.filter(r=>effectivePosting.movementIds.includes(r.id)):movements,inventory,warehouses:warehouseRows.map(r=>r.value),party:partyRows[0],treasuries,vouchers,commandId:request.commandId,now:new Date().toISOString(),effectivePosting});
  const command={id:request.commandId,workspaceId:workspace,changes};
  const receipt=await service.pushInTx(workspace,command,actorId,client,id,false,null,{entity:'purchases',id,posted:true,voucherIds,branchId:invoice.branchId,companyId:invoice.companyId});
  const deletionAudit={invoice,vouchers:vouchers.map(v=>v.value),actorId,actorName:access.profile?.fullName||access.profile?.username||actorId,deletedAt:new Date().toISOString(),reason:'user-confirmed purchase deletion'};
  await client.query('INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',[workspace,request.commandId,id,hash,actorId,JSON.stringify({...receipt,deletionAudit})]);
  return receipt;
 });
}
