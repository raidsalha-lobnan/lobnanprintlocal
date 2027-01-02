import {partitionSourceSettlement,reattachSourceSettlement} from './voucher-amendment-linked.mjs';
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {InputError,validId,validateJournal} from './sync-domain.mjs';
import {accountMap,minor} from './invoice-revision-ledger.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {buildPurchaseDeletion,validateWarehouse} from './purchase-deletion-service.mjs';
import {readEffectiveCashierPosting} from './cashier-revision-evidence.mjs';
import {calculateCashierPurchase,buildPurchasePostingChanges} from './purchase-revision-core.compiled.mjs';
import {buildReturnEffectsFromSnapshot} from './atomic-return-validation.mjs';

const kinds={purchases:'purchase',salesReturns:'sales_return',purchaseReturns:'purchase_return'};
const fail=(reason,status=409)=>{throw new InputError('CASHIER_REVISION_'+reason,status);};
const cash=n=>minor(n)/100;
const round=n=>Math.round(n*100)/100;
const quantity=n=>{if(!Number.isFinite(n)||Math.abs(n)>1e9)fail('QUANTITY_INVALID');return Number(n.toFixed(6));};
const key=(e,id)=>e+'\u001f'+id;
const clean=o=>JSON.parse(JSON.stringify(o));
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>isDeepStrictEqual(canonical(a),canonical(b));
const mapEqual=(a,b)=>[...new Set([...a.keys(),...b.keys()])].every(k=>(a.get(k)||0)===(b.get(k)||0));
const ledgerFor=type=>type==='employee'?'1104':type==='customer'?'1201':'2101';
const partyOf=d=>d.counterpartyId||d.supplierId||d.customerId;
const numberOf=d=>d.returnNumber||d.invoiceNumber;
const change=(r,value)=>({entity:r.entity,id:r.id,expectedVersion:Number(r.version),value});
const active=r=>r?.value&&!r.value._deleted;
const rowValues=(rows,e)=>rows.filter(r=>r.entity===e&&active(r)).map(r=>r.value);
const must=(r,reason)=>{if(!active(r))fail(reason);return r;};
const newEffect=(entity,id,value)=>({entity,id,expectedVersion:0,value:{...value,id}});
const dateValid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const text=(v,limit=4000)=>{if(v===undefined)return '';if(typeof v!=='string'||v.length>limit)fail('TEXT_INVALID',422);return v;};
function financialMovements(rows,doc,entity,effective){
 const number=numberOf(doc),refs=[number,doc.tempInvoiceNumber,doc.tempReturnNumber].filter(Boolean);
 const journals=rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceId===doc.id);
 const movements=rows.filter(r=>r.entity==='stockMovements'&&(r.value.referenceId===doc.id||r.value.sourcePurchaseId===doc.id||refs.includes(r.value.referenceNumber)));
 const treasuries=rows.filter(r=>r.entity==='treasuries'&&(r.value.transactions||[]).some(t=>effective?effective.transactionIds.includes(t.id):t.referenceId===doc.id||(!t.referenceId&&refs.includes(t.voucherNumber))));
 const vouchers=rows.filter(r=>r.entity==='vouchers'&&(r.value.relatedDocId===doc.id||r.value.referenceInvoiceId===doc.id||r.value.referenceId===doc.id));
 const result={journals:effective?journals.filter(r=>r.id===effective.journalId):journals,movements:effective?movements.filter(r=>effective.movementIds.includes(r.id)):movements,treasuries,vouchers};
 if(effective&&(result.journals.length!==1||result.movements.length!==effective.movementIds.length||result.vouchers.length!==effective.voucherIds.length||result.vouchers.some(v=>!effective.voucherIds.includes(v.id))))fail('EFFECTIVE_POSTING_MISSING');
 const transactions=treasuries.flatMap(r=>(r.value.transactions||[]).filter(t=>effective?effective.transactionIds.includes(t.id):t.referenceId===doc.id||(!t.referenceId&&refs.includes(t.voucherNumber))).map(t=>({row:r,tx:t})));
 if(effective&&transactions.length!==effective.transactionIds.length)fail('EFFECTIVE_TREASURY_MISSING');
 return {...result,transactions};
}
function verifyPurchase({doc,row,rows,evidence,posting,commandId,now}){
 const {journals,movements,treasuries,vouchers}=evidence;
 if(rows.some(r=>r.entity==='journalEntries'&&vouchers.some(v=>v.id===r.value.referenceId)))fail('LINKED_SETTLEMENT_EXISTS');
 return buildPurchaseDeletion({invoice:doc,invoiceVersion:Number(row.version),journals,movements,
  inventory:rows.filter(r=>r.entity==='inventory'&&doc.items.some(i=>i.itemId===r.id)),
  warehouses:rowValues(rows,'warehouses'),party:rows.find(r=>r.entity==='parties'&&r.id===partyOf(doc)),treasuries,vouchers,commandId,now,effectivePosting:posting});
}
function reverseReturn({entity,doc,row,rows,evidence,commandId,now,source}){
 const sale=entity==='salesReturns',kind=kinds[entity],sign=sale?1:-1,rate=Number(doc.exchangeRate||1);
 if(doc.postingVersion!==2||!doc.returnNumber||!source||!doc.items?.length||!Number.isFinite(rate)||rate<=0||!['credit_balance','cash_refund','bank_refund'].includes(doc.settlementType))fail('RETURN_BASELINE_INVALID');
 if(evidence.journals.length!==1||evidence.journals[0].value.referenceType!==kind||evidence.vouchers.length)fail('RETURN_JOURNAL_NOT_UNIQUE');
 const journal=evidence.journals[0].value;validateJournal(journal);
 const map=accountMap([journal]),total=minor(doc.baseTotalAmount),net=Math.abs(map.get(sale?'4101':source.inventoryLedgerAccountCode||'1301')||0),tax=total-net;
 if(total<=0||net<0||tax<0||Math.abs(net-Math.round(Number(doc.subtotal)*rate*100))>1||Math.abs(tax-Math.round(Number(doc.taxAmount||0)*rate*100))>1)fail('RETURN_TOTALS_NOT_PROVEN');
 const type=sale?'customer':doc.counterpartyType||'supplier',partyId=partyOf(doc),ledger=ledgerFor(type);
 const expected=new Map([[sale?'4101':source.inventoryLedgerAccountCode||'1301',sign*net],['2103',sign*tax]]);
 const cost=sale?minor(doc.originalCost):net;
 if(sale){expected.set('1301',cost);expected.set('5101',-cost);}
 const settlement=doc.settlementType,paid=settlement!=='credit_balance';
 expected.set(paid?(settlement==='cash_refund'?'1101':'1102'):ledger,-sign*total);
 if(!mapEqual(map,expected))fail('RETURN_LEDGER_NOT_PROVEN');
 const warehouses=rowValues(rows,'warehouses'),wh=warehouses.find(w=>w.id===doc.warehouseId&&w.branchId===doc.branchId&&w.status==='active');
 if(!wh)fail('RETURN_WAREHOUSE_NOT_PROVEN');
 const grouped=new Map();for(const i of doc.items){if(!i.itemId||!Number.isFinite(i.quantity)||i.quantity<=0||grouped.has(i.itemId))fail('RETURN_ITEMS_NOT_PROVEN');if(sale&&source.productionCostBasis&&source.productionCostBasis[i.itemId]?.kind!=='direct'){if(!i.stockDisposition||Number(i.originalCost||0)!==0)fail('PRODUCTION_RETURN_DISPOSITION_NOT_PROVEN');continue;}grouped.set(i.itemId,i.quantity);}
 const changes=[],seen=new Set();let movementCost=0;
 for(const m of evidence.movements){
  const v=m.value,q=grouped.get(v.itemId);
  if(!q||seen.has(v.itemId)||v.referenceType!=='return'||v.type!==(sale?'in_return':'out_return')||v.warehouseId!==wh.id||Math.abs(v.quantity-q)>1e-6)fail('RETURN_STOCK_NOT_PROVEN');
  seen.add(v.itemId);const costMinor=minor(v.totalValue);if(costMinor<0)fail('RETURN_STOCK_NOT_PROVEN');movementCost+=costMinor;
  const item=must(rows.find(r=>r.entity==='inventory'&&r.id===v.itemId),'ITEM_NOT_FOUND');
  const s=validateWarehouse(item.value,wh,warehouses,sign*q);
  changes.push(change(item,{...item.value,stockQuantity:s.stockQuantity,warehouseStock:s.warehouseStock,warehouseStocks:s.warehouseStocks,lastMovementDate:now.slice(0,10)}));
  const id='sm-return-reverse-'+commandId+'-'+seen.size;
  changes.push(newEffect('stockMovements',id,{...v,type:sale?'out_adjustment':'in_adjustment',date:now.slice(0,10),time:now.slice(11,16),referenceType:kind+'_correction',referenceId:doc.id,referenceNumber:numberOf(doc),balanceBefore:s.total,balanceAfter:s.stockQuantity,warehouseBalanceBefore:s.before,warehouseBalanceAfter:s.after,originalMovementId:m.id,internalCorrection:true,cashierRevisionId:commandId}));
 }
 if(seen.size!==grouped.size||movementCost!==cost)fail('RETURN_STOCK_VALUE_NOT_PROVEN');
 if(!paid&&type!=='employee'){
  const p=must(rows.find(r=>r.entity==='parties'&&r.id===partyId),'PARTY_NOT_FOUND');
  changes.push(change(p,{...p.value,balance:(minor(p.value.balance)+sign*total)/100}));
 }
 if(evidence.transactions.length!==(paid?1:0))fail('RETURN_TREASURY_NOT_PROVEN');
 if(paid){
  const {row:t,tx}=evidence.transactions[0],v=t.value,amount=minor(doc.totalAmount);
  if(v.status!=='active'||v.accountCode!==doc.treasuryAccountCode||tx.referenceType!==kind||tx.referenceId!==doc.id||tx.treasuryId!==t.id||tx.type!==(sale?'withdrawal':'deposit')||tx.currency!==(doc.currency||'ILS')||minor(tx.amount)!==amount||minor(tx.baseAmount)!==-sign*total)fail('RETURN_TREASURY_NOT_PROVEN');
  const balances=nativeBalances(v),balance=(minor(v.balance)+sign*total)/100,next=(minor(balances[tx.currency]??0)+sign*amount)/100;
  balances[tx.currency]=next;
  const reversal={...tx,id:'tx-return-reverse-'+commandId,date:now.slice(0,10),type:sale?'deposit':'withdrawal',baseAmount:sign*total/100,balanceAfter:balance,balanceAfterCurrency:next,referenceType:kind+'_correction',originalTransactionId:tx.id,cashierRevisionId:commandId};
  changes.push(change(t,{...v,balance,currencyBalances:balances,transactions:[reversal,...v.transactions]}));
 }
 changes.push(newEffect('journalEntries','je-return-reverse-'+commandId,{...journal,date:now.slice(0,10),createdAt:now,referenceType:kind+'_correction',referenceId:doc.id,originalJournalId:evidence.journals[0].id,internalCorrection:true,cashierRevisionId:commandId,description:'عكس قيد المرتجع للتعديل '+numberOf(doc),lines:journal.lines.map(l=>({accountCode:l.accountCode,accountName:l.accountName||l.accountCode,debit:Number(l.credit||0),credit:Number(l.debit||0),description:'عكس '+numberOf(doc)}))}));
 return {changes,voucherIds:[]};
}
function newPurchase(doc,proposed,rows,now,access){
 const by=(e,id)=>rows.find(r=>r.entity===e&&r.id===id),values=e=>rowValues(rows,e);
 const type=proposed.counterpartyType||doc.counterpartyType||'supplier',partyId=proposed.counterpartyId||partyOf(doc);
 if(!['supplier','customer','employee'].includes(type))fail('PARTY_INVALID',422);
 const target=must(by(type==='employee'?'employees':'parties',partyId),'PARTY_NOT_FOUND').value;
 if(type!=='employee'&&![type,'both'].includes(target.type)||type==='employee'&&target.status==='terminated'||!access.canRead(type==='employee'?'employees':'parties',target,partyId))fail('PARTY_PERMISSION_DENIED',403);
 if(type==='customer'&&(target.code==='CUST-0001'||['pt-cust-1','cust-0001','c-0001','1'].includes(partyId)))fail('CASH_CUSTOMER_INVALID');
 const branch=must(by('branches',doc.branchId),'BRANCH_NOT_FOUND').value;
 const wh=must(by('warehouses',proposed.warehouseId||doc.warehouseId),'WAREHOUSE_NOT_FOUND').value;
 if(branch.status!=='active'||wh.status!=='active'||wh.branchId!==branch.id||!access.canRead('warehouses',wh,wh.id))fail('WAREHOUSE_PERMISSION_DENIED',403);
 const currencies=values('settings').find(s=>Array.isArray(s.currencies))?.currencies||[];
 const currency=proposed.currency||doc.currency||'ILS',rate=Number(proposed.exchangeRate??doc.exchangeRate??1);
 if(!/^[A-Z]{3}$/.test(currency)||currency!=='ILS'&&!currencies.some(c=>c.code===currency)||!Number.isFinite(rate)||rate<=0||currency==='ILS'&&rate!==1)fail('CURRENCY_INVALID',422);
 if(!Array.isArray(proposed.items)||!proposed.items.length||proposed.items.length>25)fail('ITEMS_INVALID',422);
 const rowsInput=proposed.items.map(i=>{
  const item=must(by('inventory',i.itemId),'ITEM_NOT_FOUND').value;
  if(!access.canRead('inventory',item,item.id))fail('ITEM_PERMISSION_DENIED',403);
  if(typeof i.quantity!=='number'||typeof i.unitPrice!=='number'||typeof i.discount!=='number'||i.quantity<=0||i.unitPrice<0)fail('ITEMS_INVALID',422);
  return {itemId:item.id,itemName:item.name,itemCode:item.code,barcode:item.barcode,unit:item.unit,quantity:quantity(i.quantity),unitPrice:i.unitPrice,discount:i.discount,notes:text(i.notes),...(i.hasDimensions?{hasDimensions:true,length:i.length,width:i.width,count:i.count}:{})};
 });
 const calc=calculateCashierPurchase(rowsInput,Number(proposed.taxRate??doc.taxRate??0),Number(proposed.overallDiscount||0),proposed.discountType==='percent'?'percent':'amount',Number(proposed.additionalCharges||0));
 if(calc.totalAmount<=0)fail('TOTAL_INVALID');
 const baseTotalAmount=round(calc.totalAmount*rate),baseSubtotal=round(calc.subtotal*rate),baseTaxAmount=round(baseTotalAmount-baseSubtotal);
 const groups=new Map();for(const i of calc.items){const old=groups.get(i.itemId)||{quantity:0,netCost:0};groups.set(i.itemId,{quantity:quantity(old.quantity+i.quantity),netCost:round(old.netCost+i.total)});}
 const stockValuesBase=new Map();let allocated=0,idx=0;
 const lineNet=round(calc.items.reduce((n,i)=>n+i.total,0)),extra=Number(proposed.additionalCharges||0),totalQty=[...groups.values()].reduce((n,i)=>n+i.quantity,0);
 for(const [id,g] of groups){const v=++idx===groups.size?round(baseSubtotal-allocated):round((g.netCost+extra*(lineNet?g.netCost/lineNet:g.quantity/totalQty))*rate);if(v<0)fail('STOCK_COST_INVALID');stockValuesBase.set(id,v);allocated=round(allocated+v);}
 const payments=[];
 for(const kind of ['cash','bank']){
  const leg=proposed[kind]||{},amount=cash(leg.amount||0),cc=leg.currency||currency,rr=Number(leg.rate??rate);
  if(amount<0||!Number.isFinite(rr)||rr<=0||cc==='ILS'&&rr!==1||cc!=='ILS'&&!currencies.some(c=>c.code===cc))fail('PAYMENT_INVALID',422);
  if(amount===0)continue;
  const treasury=values('treasuries').find(t=>t.accountCode===leg.code&&t.status==='active');
  if(!treasury||kind==='cash'&&(treasury.id!=='treasury-cash-main'||treasury.accountCode!=='CASH-1101'||treasury.type!=='cash_box')||kind==='bank'&&treasury.type==='cash_box'||!access.canRead('treasuries',treasury,treasury.id))fail('TREASURY_PERMISSION_OR_IDENTITY_INVALID',403);
  payments.push({kind,amount,rate:rr,currency:cc,treasuryCode:treasury.accountCode,base:round(amount*rr),treasury});
 }
 const paid=round(payments.reduce((n,l)=>n+l.base,0)),unpaidBase=round(baseTotalAmount-paid);
 if(unpaidBase<0||partyId==='pt-cash-supplier'&&unpaidBase!==0)fail('PAYMENT_EXCEEDS_TOTAL_OR_CASH_SUPPLIER');
 const leg=k=>payments.find(l=>l.kind===k),c=leg('cash'),b=leg('bank');
 const next=clean({...doc,date:proposed.date||doc.date,counterpartyType:type,counterpartyId:partyId,counterpartyName:target.name,supplierId:type==='supplier'?partyId:'',supplierName:target.name,customerId:type==='customer'?partyId:undefined,employeeId:type==='employee'?partyId:undefined,warehouseId:wh.id,warehouseName:wh.name,warehouse:wh.name,items:calc.items,subtotal:calc.subtotal,taxAmount:calc.taxAmount,taxRate:Number(proposed.taxRate??doc.taxRate??0),totalAmount:calc.totalAmount,baseTotalAmount,basePaidAmount:paid,paidAmount:unpaidBase===0?calc.totalAmount:round(paid/rate),status:unpaidBase===0?'paid':paid?'partial':'unpaid',currency,currencySymbol:currencies.find(x=>x.code===currency)?.symbol||(currency==='ILS'?'₪':currency),exchangeRate:rate,overallDiscountAmount:calc.overallDiscountAmount,overallDiscountPercent:proposed.discountType==='percent'?Number(proposed.overallDiscount||0):undefined,additionalCharges:extra,notes:text(proposed.notes),paymentReceiptNote:text(proposed.paymentNotes),supplierInvoiceNumber:text(proposed.supplierInvoiceNumber??doc.supplierInvoiceNumber,150),paymentMethod:b?'bank_transfer':c?'cash':'credit',treasuryAccountCode:b?.treasuryCode||c?.treasuryCode,cashPaidAmount:c?.amount||0,cashPaymentCurrency:c?.currency||currency,cashPaymentExchangeRate:c?.rate||rate,cashTreasuryAccountCode:c?.treasuryCode,cashBasePaidAmount:c?.base||0,bankPaidAmount:b?.amount||0,bankPaymentCurrency:b?.currency||currency,bankPaymentExchangeRate:b?.rate||rate,bankTreasuryAccountCode:b?.treasuryCode,bankBasePaidAmount:b?.base||0});
 const accounts=values('accounts'),accountIds=new Map(rows.filter(r=>r.entity==='accounts').map(r=>[r.value.code,r.id]));
 const effects=buildPurchasePostingChanges({newPur:next,groupedItems:groups,stockValuesBase,inventory:values('inventory'),parties:values('parties'),accounts,accountIds,currencies,verifiedPayments:payments,baseTotalAmount,baseSubtotal,baseTaxAmount,unpaidBase,now,warehouses:values('warehouses')});
 // Existing purchases may use legacy inventory ledger 1302; do not silently move balances between ledgers.
 const code=doc.inventoryLedgerAccountCode||'1301';if(code!=='1301')fail('LEGACY_INVENTORY_LEDGER_REVIEW');
 return {document:next,effects};
}

async function newReturn(entity,doc,proposed,rows,now){
 if(!Array.isArray(proposed.items)||!proposed.items.length||proposed.items.length>25||proposed.items.some(i=>!validId(i.itemId)||typeof i.quantity!=='number'||!Number.isFinite(i.quantity)||i.quantity<=0)||new Set(proposed.items.map(i=>i.itemId)).size!==proposed.items.length)fail('RETURN_ITEMS_INVALID',422);
 const settlement=proposed.settlementType||doc.settlementType;
 if(!['credit_balance','cash_refund','bank_refund'].includes(settlement))fail('RETURN_SETTLEMENT_INVALID',422);
 const code=settlement==='credit_balance'?undefined:proposed.treasuryAccountCode;
 const input={...doc,date:proposed.date||doc.date,createdAt:now,items:proposed.items.map(i=>({itemId:i.itemId,quantity:quantity(i.quantity)})),settlementType:settlement,treasuryAccountCode:code,notes:text(proposed.notes)};
 const snapshot=rows.filter(r=>!(r.entity===entity&&r.id===doc.id)).map(r=>({entity:r.entity,record_id:r.id,version:r.version,value:r.value}));
 const {expected:effects}=await buildReturnEffectsFromSnapshot({query:async()=>({rows:snapshot})},'virtual',{entity,id:doc.id,value:input});
 const computed=effects.find(c=>c.entity===entity&&c.id===doc.id)?.value;
 if(!computed||computed.branchId!==doc.branchId||computed.warehouseId!==doc.warehouseId||partyOf(computed)!==partyOf(doc))fail('RETURN_SOURCE_CHANGED');
 return {document:clean({...doc,...computed,createdAt:doc.createdAt,returnNumber:doc.returnNumber,tempReturnNumber:doc.tempReturnNumber,isOfficial:doc.isOfficial,treasuryAccountCode:code}),effects};
}
const stockSignature=movements=>movements.map(m=>[m.value.itemId,m.value.warehouseId,m.value.type,quantity(m.value.quantity),minor(m.value.totalValue)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
const tenderSignature=(transactions,doc)=>transactions.map(({row,tx})=>[row.value.accountCode,tx.type,tx.currency,minor(tx.amount),minor(tx.baseAmount),Number(tx.exchangeRate),partyOf(doc)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
const replaceNumber=(v,temp,actual)=>{const rewrite=t=>typeof t==='string'&&temp&&temp!==actual?t.split(temp).join(actual):t;return {...v,...Object.fromEntries(['entryNumber','description','reason','referenceNumber','voucherNumber'].filter(k=>v[k]!==undefined).map(k=>[k,rewrite(v[k])])),...(Array.isArray(v.lines)?{lines:v.lines.map(l=>({...l,description:rewrite(l.description)}))}:{})};};
function virtualRows(rows,reverse){
 const values=new Map(rows.map(r=>[key(r.entity,r.id),r]));
 for(const c of reverse){
  const k=key(c.entity,c.id),r=values.get(k);
  if(['inventory','parties','treasuries'].includes(c.entity)&&r)values.set(k,{...r,value:c.value});
  if(c.entity==='vouchers'&&c.value===null)values.delete(k);
 }
 return [...values.values()];
}
export async function buildCashierRevisionPlan({row,rows,proposed,effectivePosting,commandId,now,access}){
 const entity=row.entity,kind=kinds[entity],id=row.value.id;let doc=row.value;
 if(!dateValid(proposed.date||doc.date))fail('DATE_INVALID',422);
 if(!kind||!validId(id)||!numberOf(doc)||String(numberOf(doc)).startsWith('TEMP-'))fail('NOT_OFFICIAL');
 if(doc.isOfficial!==true&&(entity==='purchases'||doc.postingVersion!==2))fail('NOT_OFFICIAL');
 if(proposed.mode==='notes'){
  // No journal, stock, party, settlement, or date field may enter this branch.
  if(Object.keys(proposed).some(k=>!['mode','notes','paymentNotes','supplierInvoiceNumber'].includes(k)))fail('NOTES_FIELDS_INVALID',422);
  const next={...doc,notes:text(proposed.notes)};
  if(entity==='purchases'){
   if(proposed.paymentNotes!==undefined)next.paymentReceiptNote=text(proposed.paymentNotes);
   if(proposed.supplierInvoiceNumber!==undefined)next.supplierInvoiceNumber=text(proposed.supplierInvoiceNumber,150);
  }
  if(entity!=='purchases'&&(proposed.paymentNotes!==undefined||proposed.supplierInvoiceNumber!==undefined))fail('NOTES_FIELDS_INVALID',422);
  return {changes:[change(row,next)],document:next,voucherIds:[]};
 }
 let sourceSettlement=null;
 if(Number(doc.paymentVoucherTotalBase||0)>0){
  if(entity!=='purchases')fail('LINKED_SETTLEMENT_REVIEW_REQUIRED');
  const wrap=r=>({record_id:r.id,version:r.version,value:r.value});
  const related=rows.filter(r=>r.entity==='vouchers'&&(r.value.relatedDocId===id||r.value.referenceInvoiceId===id));
  const journals=rows.filter(r=>r.entity==='journalEntries'&&[id,...related.map(v=>v.id)].includes(r.value.referenceId));
  if(related.some(r=>!access.canRead('vouchers',r.value,r.id))||journals.some(r=>!access.canRead('journalEntries',r.value,r.id)))fail('LINKED_SETTLEMENT_PERMISSION_DENIED',403);
  sourceSettlement=partitionSourceSettlement({documentRow:wrap(row),voucherRows:related.map(wrap),journalRows:journals.map(wrap),
   hasReturns:rows.some(r=>r.entity==='purchaseReturns'&&[r.value.purchaseInvoiceId,r.value.originalPurchaseId,r.value.sourcePurchaseId].includes(id))});
  doc=sourceSettlement.direct;row={...row,value:doc};
  // The existing purchase engine must never treat an independent later
  // payment as its original embedded voucher or reverse/delete it.
  rows=rows.filter(r=>!(r.entity==='vouchers'&&sourceSettlement.allIds.includes(r.id))&&
   !(r.entity==='journalEntries'&&sourceSettlement.allIds.includes(r.value.referenceId)));
 }
 if(rows.some(r=>['debtClearings','treasuryTransactions','printOrders'].includes(r.entity)&&[r.value.referenceInvoiceId,r.value.invoiceId,r.value.purchaseInvoiceId,r.value.relatedDocId,r.value.referenceId,r.value.sourcePurchaseId].includes(id)))fail('LINKED_DOCUMENTS_EXIST');
 if(entity==='purchases'&&rows.some(r=>r.entity==='purchaseReturns'&&r.value.purchaseInvoiceId===id))fail('LINKED_RETURNS_EXIST');
 const source=entity==='purchases'?null:rows.find(r=>r.entity===(entity==='salesReturns'?'invoices':'purchases')&&r.id===(entity==='salesReturns'?doc.invoiceId:doc.purchaseInvoiceId))?.value;
 if(source&&!access.canRead(entity==='salesReturns'?'invoices':'purchases',source,source.id))fail('SOURCE_PERMISSION_DENIED',403);
 const evidence=financialMovements(rows,doc,entity,effectivePosting);
 const reversed=entity==='purchases'?verifyPurchase({doc,row,rows,evidence,posting:effectivePosting,commandId,now}):reverseReturn({entity,doc,row,rows,evidence,commandId,now,source});
 const reverse=reversed.changes.filter(c=>c.entity!==entity).map(c=>{
  if(c.entity==='treasuries'){
   const tx=c.value.transactions[0];
   return {...c,value:{...c.value,transactions:[{...tx,referenceType:kind+'_correction',cashierRevisionId:commandId,description:'عكس تسوية '+numberOf(doc)+' للتعديل'},...c.value.transactions.slice(1)]}};
  }
  if(['journalEntries','stockMovements'].includes(c.entity))return {...c,value:{...c.value,cashierRevisionId:commandId,referenceType:kind+'_correction',reason:c.entity==='stockMovements'?'عكس حركة '+numberOf(doc)+' للتعديل':c.value.reason,description:c.entity==='journalEntries'?'عكس قيد '+numberOf(doc)+' للتعديل':c.value.description}};
  return c;
 });
 const virtual=virtualRows(rows,reverse);
 const next=entity==='purchases'?newPurchase(doc,proposed,virtual,now,access):await newReturn(entity,doc,proposed,virtual,now);
 const restoredDocument=sourceSettlement?reattachSourceSettlement(sourceSettlement,next.document):null;
 if(proposed.expectedTotal!==undefined&&(!Number.isFinite(proposed.expectedTotal)||minor(proposed.expectedTotal)!==minor(next.document.totalAmount)))fail('TOTAL_CHANGED');
 if(!access.canRead(entity,next.document,id))fail('DOCUMENT_PERMISSION_DENIED',403);
 const newJournal=next.effects.filter(c=>c.entity==='journalEntries');
 if(newJournal.length!==1)fail('NEW_JOURNAL_NOT_UNIQUE');
 const newMoves=next.effects.filter(c=>c.entity==='stockMovements');
 const newPayments=next.effects.filter(c=>c.entity==='treasuries').map(c=>({row:{id:c.id,value:c.value},tx:c.value.transactions[0]}));
 const samePayment=eq(tenderSignature(evidence.transactions,doc),tenderSignature(newPayments,next.document));
 const sameFinancial=mapEqual(accountMap(evidence.journals),accountMap(newJournal))&&eq(stockSignature(evidence.movements),stockSignature(newMoves))&&samePayment&&partyOf(doc)===partyOf(next.document)&&(doc.counterpartyType||'supplier')===(next.document.counterpartyType||'supplier')&&doc.date===next.document.date&&(doc.currency||'ILS')===(next.document.currency||'ILS')&&Number(doc.exchangeRate||1)===Number(next.document.exchangeRate||1);
 if(sameFinancial){
  if(entity==='purchases'&&!Number(proposed.overallDiscount||0)&&eq(doc.items.map(i=>[i.itemId,i.quantity,i.unitPrice,i.discount||0]),next.document.items.map(i=>[i.itemId,i.quantity,i.unitPrice,i.discount||0]))){next.document.overallDiscountAmount=doc.overallDiscountAmount;next.document.overallDiscountPercent=doc.overallDiscountPercent;}
  next.document=clean(sourceSettlement?reattachSourceSettlement(sourceSettlement,next.document):next.document);return {changes:[change(row,next.document)],document:next.document,voucherIds:[]};
 }
 if(!samePayment&&(evidence.transactions.length||newPayments.length)){
  if(!access.can(entity==='purchaseReturns'?'create_receipt':'create_payment'))fail('SETTLEMENT_PERMISSION_DENIED',403);
  for(const {row:t} of [...evidence.transactions,...newPayments])if(!access.canRead('treasuries',t.value,t.id))fail('TREASURY_PERMISSION_DENIED',403);
 }
 const merged=new Map(),forward=new Map();
 const original=new Map(rows.map(r=>[key(r.entity,r.id),r]));
 const mutable=new Set(['inventory','parties','treasuries']);
 for(const c of reverse){
  if(samePayment&&['treasuries','vouchers'].includes(c.entity))continue;
  merged.set(key(c.entity,c.id),c);
 }
 const actualNumber=numberOf(doc);
 const tempNumber=next.effects.find(c=>c.entity===entity)?.value?.returnNumber||actualNumber;
 const nextPosting={journalId:'',movementIds:[],transactionIds:[],voucherIds:[]};
 let stockIndex=0,paymentIndex=0,voucherIndex=0;
 for(const c of next.effects){
  if(c.entity===entity||c.entity==='accounts'||samePayment&&['treasuries','vouchers'].includes(c.entity))continue;
  const prior=original.get(key(c.entity,c.id));
  if(mutable.has(c.entity)){
   if(!prior)fail('BASELINE_NOT_FOUND');
   let value=c.value;
   if(c.entity==='inventory')value={...value,purchasePrice:prior.value.purchasePrice,lastMovementDate:now.slice(0,10)};
   if(c.entity==='treasuries'){
    const tx=value.transactions[0],txId='tx-cashier-revision-'+commandId+'-'+(++paymentIndex);
    const updated=replaceNumber({...tx,id:txId,date:now.slice(0,10),cashierRevisionId:commandId},tempNumber,actualNumber);
    value={...value,transactions:[updated,...value.transactions.slice(1)]};nextPosting.transactionIds.push(txId);
   }
   merged.set(key(c.entity,c.id),change(prior,value));
   continue;
  }
  if(c.entity==='journalEntries'){
   const jid='je-cashier-revision-'+commandId;
   nextPosting.journalId=jid;
   forward.set(key(c.entity,jid),newEffect(c.entity,jid,replaceNumber({...c.value,date:now.slice(0,10),createdAt:now,entryNumber:'JE-REV-'+actualNumber+'-'+commandId.slice(-8),cashierRevisionId:commandId,approvedRevision:true},tempNumber,actualNumber)));
  }else if(c.entity==='stockMovements'){
   const mid='sm-cashier-revision-'+commandId+'-'+(++stockIndex);nextPosting.movementIds.push(mid);
   forward.set(key(c.entity,mid),newEffect(c.entity,mid,replaceNumber({...c.value,date:now.slice(0,10),time:now.slice(11,16),referenceId:id,cashierRevisionId:commandId,approvedRevision:true},tempNumber,actualNumber)));
  }else if(c.entity==='vouchers'){
   const vid='vch-cashier-revision-'+commandId+'-'+(++voucherIndex);nextPosting.voucherIds.push(vid);
   forward.set(key(c.entity,vid),newEffect(c.entity,vid,replaceNumber({...c.value,cashierRevisionId:commandId},tempNumber,actualNumber)));
  }else fail('UNEXPECTED_POSTING_EFFECT');
 }
 if(samePayment){nextPosting.transactionIds=evidence.transactions.map(t=>t.tx.id);nextPosting.voucherIds=evidence.vouchers.map(v=>v.id);}
 if(!nextPosting.journalId||!nextPosting.movementIds.length)fail('NEW_EFFECTIVE_POSTING_MISSING');
 if(restoredDocument)next.document=restoredDocument;
 const changes=[change(row,next.document),...merged.values(),...forward.values()].map(clean);
 if(changes.length>80)fail('TOO_MANY_AFFECTED_RECORDS');
 return {changes,document:next.document,voucherIds:samePayment?[]:reversed.voucherIds,effectivePosting:nextPosting};
}
export async function reviseCashierDocument(service,workspace,request,actorId,access){
 if(!request||!kinds[request.entity]||!validId(request.documentId)||!validId(request.commandId)||request.commandId.length>65||!Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||request.confirmed!==true||!request.proposed||typeof request.proposed!=='object'||Array.isArray(request.proposed))fail('REQUEST_INVALID',422);
 if(!actorId||!access?.can?.('edit'))fail('PERMISSION_DENIED',403);
 const hash=crypto.createHash('sha256').update(JSON.stringify(canonical({entity:request.entity,id:request.documentId,version:request.expectedVersion,proposed:request.proposed}))).digest('hex');
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const duplicate=(await client.query('SELECT request_fingerprint,actor_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',[workspace,request.commandId])).rows[0];
  if(duplicate){if(duplicate.request_fingerprint!==hash||duplicate.actor_id!==actorId)fail('REQUEST_REUSED');const {cashierRevisionAudit,...receipt}=duplicate.receipt;return receipt;}
  const row=(await client.query('SELECT entity,record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,request.entity,request.documentId])).rows[0];
  if(!active(row))fail('DOCUMENT_NOT_FOUND',404);
  if(!access.canRead(row.entity,row.value,row.id))fail('PERMISSION_DENIED',403);
  if(Number(row.version)!==request.expectedVersion)throw new InputError('VERSION_CONFLICT',409);
  const posting=await readEffectiveCashierPosting(client,workspace,row.entity,row.id);
  const rows=request.proposed.mode==='notes'?[]:(await client.query("SELECT entity,record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,['invoices','purchases','salesReturns','purchaseReturns','inventory','stockMovements','journalEntries','warehouses','branches','accounts','parties','treasuries','settings','employees','vouchers','debtClearings','treasuryTransactions','printOrders']])).rows.filter(active);
  const now=new Date().toISOString();
  const plan=await buildCashierRevisionPlan({row,rows,proposed:request.proposed,effectivePosting:posting,commandId:request.commandId,now,access});
  const scope={entity:row.entity,id:row.id,kind:kinds[row.entity]};
  const voucherScope=row.entity==='purchases'?{entity:row.entity,id:row.id,posted:false,voucherIds:plan.voucherIds,branchId:row.value.branchId,companyId:row.value.companyId}:null;
  const receipt=await service.pushInTx(workspace,{id:request.commandId,workspaceId:workspace,changes:plan.changes},actorId,client,row.id,false,null,voucherScope,scope);
  const cashierRevisionAudit={entity:row.entity,before:row.value,after:plan.document,actorId,actorName:access.profile?.fullName||access.profile?.username||actorId,approvedAt:now,previousVersion:Number(row.version),...(plan.effectivePosting?{effectivePosting:plan.effectivePosting}:{})};
  await client.query('INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',[workspace,request.commandId,row.id,hash,actorId,JSON.stringify({...receipt,cashierRevisionAudit})]);
  return receipt;
 });
}
