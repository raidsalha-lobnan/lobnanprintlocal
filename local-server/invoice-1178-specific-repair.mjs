import {validateProposedInvoice} from './invoice-revision-arithmetic.mjs';
import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';
import {validateJournal} from './sync-domain.mjs';

// One evidenced 2026 historical incident, never a general-purpose financial
// write bypass. Neither the party balance nor any stock movement is changed.
export const INVOICE_1178_CASE = Object.freeze({
  workspace:'lobnan_main',
  invoiceId:'inv-pos-1797198120234-pj9yg',
  invoiceNumber:'INV-00001178',
  customerId:'pt-1791153567101',
  posterId:'inv-1791053010826',
  quantities:Object.freeze({
    'inv-1790637265942':28,
    'inv-1791053010826':15,
    'inv-1791059489235':2
  }),
  physicalCosts:Object.freeze({
    'inv-1790637265942':28,
    'inv-1791053010826':225,
    'inv-1791059489235':0.8
  }),
  originalInvoiceTotal:210090,
  correctedTotal:540,
  originalCOGS:105028.8,
  physicalCOGS:253.8,
  commandId:'repair-inv-00001178-qty-7000-to-15-v1'
});
const fail=code=>{throw Error('INVOICE_1178_REPAIR_STOP_'+code);};
const v=row=>row?.value||row;
const cents=value=>{
  const n=Number(value);
  if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
     Math.abs(n*100-Math.round(n*100))>0.00001)fail('INVALID_MONEY');
  return Math.round(n*100);
};
const ensure=(condition,code)=>{if(!condition)fail(code);};
const c=INVOICE_1178_CASE;
const totalLines=items=>items.reduce((s,i)=>s+cents(i.total),0);
function accountNet(journal,code){
  return journal.lines.reduce((sum,line)=>sum+(line.accountCode===code?
    cents(line.debit||0)-cents(line.credit||0):0),0);
}
const correctionJournal=(id,invoice,kind,debitCode,creditCode,amount,now)=>{
  const description='مواءمة موثقة لكمية الفاتورة '+c.invoiceNumber+
    ' مع المخزون المصروف أصلًا، دون حركة مخزون أو تسوية رصيد عميل آلية';
  const entry={id,date:now.slice(0,10),createdAt:now,
    description,referenceId:invoice.id,referenceType:'invoice_correction',
    correctionGroupId:'revision-'+c.commandId,correctionKind:kind,
    approvedRevision:true,internalCorrection:true,
    lines:[{accountCode:debitCode,debit:amount,credit:0,description},
           {accountCode:creditCode,debit:0,credit:amount,description}]};
  validateJournal(entry);
  return entry;
};
export function prepareInvoice1178Repair({
  invoiceRow,journalRows=[],movementRows=[],partyRow=null,
  linkedDocuments=0,priorRevisions=0,now=new Date().toISOString()
}){
  ensure(invoiceRow?.record_id===c.invoiceId&&Number(invoiceRow.version)===1,
    'INVOICE_ID_OR_VERSION_CHANGED');
  const invoice=invoiceRow.value;
  ensure(invoice&&invoice.id===c.invoiceId&&
    invoice.invoiceNumber===c.invoiceNumber&&
    invoice.customerId===c.customerId&&
    !invoice.subCustomerId&&
    (invoice.counterpartyId===undefined||invoice.counterpartyId===c.customerId)&&
    (!invoice.counterpartyType||invoice.counterpartyType==='customer')&&
    invoice.isOfficial===true&&invoice.isAccountingPosted===true,
    'INVOICE_IDENTITY_OR_POSTING_UNVERIFIED');
  ensure(!invoice.productionCostBasis&&!invoice.legacyStockBasis&&
    !invoice.costPostingEvidence, 'UNREVIEWED_COST_BASIS');
  ensure(['ILS','₪',undefined].includes(invoice.currency)&&
    Number(invoice.exchangeRate??1)===1&&
    invoice.paymentMethod==='credit'&&
    cents(invoice.totalAmount)===cents(c.originalInvoiceTotal)&&
    cents(invoice.subtotal)===cents(c.originalInvoiceTotal)&&
    cents(invoice.baseTotalAmount??invoice.totalAmount)===cents(c.originalInvoiceTotal)&&
    cents(invoice.paidAmount||0)===0&&
    cents(invoice.basePaidAmount||0)===0&&
    cents(invoice.cashPaidAmount||0)===0&&
    cents(invoice.bankPaidAmount||0)===0&&
    cents(invoice.cashBaseAmount||0)===0&&
    cents(invoice.bankBaseAmount||0)===0&&
    cents(invoice.remainingAmount)===cents(c.originalInvoiceTotal)&&
    cents(invoice.baseRemainingAmount??invoice.remainingAmount)===cents(c.originalInvoiceTotal)&&
    cents(invoice.discountTotal||0)===0&&cents(invoice.taxAmount||0)===0&&
    cents(invoice.additionalCharges||0)===0,
    'INVOICE_AMOUNT_PAYMENT_OR_CURRENCY_CHANGED');
  ensure(Array.isArray(invoice.items)&&invoice.items.length===3&&
    totalLines(invoice.items)===cents(c.originalInvoiceTotal),
    'INVOICE_LINES_UNVERIFIED');
  const seen=new Set();
  for(const line of invoice.items){
    ensure(line?.itemId&&Object.hasOwn(c.quantities,line.itemId)&&
      !seen.has(line.itemId), 'INVOICE_ITEM_ID_CHANGED');
    seen.add(line.itemId);
    const qty=line.itemId===c.posterId?7000:c.quantities[line.itemId];
    ensure(Number(line.quantity)===qty&&
      cents(Number(line.quantity)*Number(line.unitPrice))===cents(line.total)&&
      cents(line.discount||0)===0&&cents(line.tax||0)===0,
      'INVOICE_LINE_ARITHMETIC_CHANGED');
  }
  const poster=invoice.items.find(x=>x.itemId===c.posterId);
  ensure(Number(poster.unitPrice)===30&&
    Number(poster.length)===100&&Number(poster.width)===70&&
    Number(poster.count??1)===1&&poster.hasDimensions===true&&
    cents(poster.total)===cents(210000),'POSTER_ORIGINAL_EVIDENCE_CHANGED');
  ensure(journalRows.length===2,'UNEXPECTED_LINKED_JOURNALS');
  const saleRows=journalRows.filter(x=>v(x).referenceType==='pos_invoice');
  const costRows=journalRows.filter(x=>v(x).referenceType==='cogs');
  ensure(saleRows.length===1&&costRows.length===1,'JOURNAL_TYPES_CHANGED');
  for(const row of journalRows){
    const j=v(row);
    ensure(j.referenceId===c.invoiceId&&Array.isArray(j.lines)&&
      j.lines.length===2,'JOURNAL_OWNER_OR_LINES_CHANGED');
    validateJournal(j);
  }
  const sale=v(saleRows[0]),cost=v(costRows[0]);
  ensure(accountNet(sale,'1201')===cents(c.originalInvoiceTotal)&&
    accountNet(sale,'4101')===-cents(c.originalInvoiceTotal)&&
    accountNet(cost,'5101')===cents(c.originalCOGS)&&
    accountNet(cost,'1301')===-cents(c.originalCOGS)&&
    sale.lines.every(l=>['1201','4101'].includes(l.accountCode))&&
    cost.lines.every(l=>['5101','1301'].includes(l.accountCode)),
    'ORIGINAL_LEDGER_CHANGED');
  ensure(movementRows.length===3,'UNEXPECTED_STOCK_MOVEMENTS');
  const owned=new Set();
  let stockCost=0;
  for(const row of movementRows){
    const m=v(row);
    ensure((m.sourceInvoiceId||m.referenceId)===c.invoiceId&&
      m.type==='out_sale'&&Object.hasOwn(c.quantities,m.itemId)&&
      !owned.has(m.itemId)&&
      Number(m.quantity)===c.quantities[m.itemId]&&
      cents(m.totalValue)===cents(c.physicalCosts[m.itemId])&&
      cents(m.quantity*m.unitPrice)===cents(m.totalValue),
      'PHYSICAL_STOCK_EVIDENCE_CHANGED');
    owned.add(m.itemId);stockCost+=cents(m.totalValue);
  }
  ensure(stockCost===cents(c.physicalCOGS),'STOCK_COST_SUM_CHANGED');
  ensure(partyRow?.record_id===c.customerId&&v(partyRow)?.type==='customer'&&
    Number.isFinite(Number(v(partyRow)?.balance))&&
    Number.isFinite(Number(v(partyRow)?.openingBalance)),
    'CUSTOMER_CACHE_NOT_IDENTIFIED');
  // The cached customer balance has other activity. Never subtract the
  // historical 209550 from it: no cash, party or inventory writes are in
  // this repair command. An independent subledger reconciliation remains due.
  ensure(linkedDocuments===0&&priorRevisions===0,
    'RELATED_DOCUMENT_OR_PRIOR_CORRECTION_PRESENT');
  ensure(typeof now==='string'&&!Number.isNaN(Date.parse(now)),
    'INVALID_AUDIT_TIMESTAMP');
  const changed=invoice.items.map(line=>line.itemId===c.posterId?
    {...line,quantity:15,total:450,hasDimensions:false}:line);
  const amended={...invoice,items:changed,subtotal:540,totalAmount:540,
    baseTotalAmount:540,remainingAmount:540,baseRemainingAmount:540,
    updatedAt:now,statusHistory:[...(invoice.statusHistory||[]),{
      id:'revision-'+c.commandId,date:now.slice(0,10),createdAt:now,
      userName:'معالجة مركزية موثقة',
      previousStatus:invoice.workflowStatus||'new',
      newStatus:invoice.workflowStatus||'new',
      notes:'اعتماد تعديل الفاتورة محاسبيًا - revision-'+c.commandId+
        ' | إصلاح تاريخي خاص: البوستر 7000 إلى 15، لا تغيير بالمخزون أو رصيد العميل',
      revisionChanges:{items:{previousPosterQuantity:7000,currentPosterQuantity:15},
        quantityReason:'Excel size 70x100 misinterpreted as an area'}
    }]};
  validateProposedInvoice(amended,{original:invoice});
  const revenueDifference=c.originalInvoiceTotal-c.correctedTotal;
  const costDifference=c.originalCOGS-c.physicalCOGS;
  const journals=[
    correctionJournal('je-'+c.commandId+'-financial',invoice,'financial',
      '4101','1201',revenueDifference,now),
    correctionJournal('je-'+c.commandId+'-cogs',invoice,'cogs',
      '1301','5101',costDifference,now)
  ];
  // Refuse a repair that does not make the ordinary revision baseline
  // verify, BEFORE any database writes or event publication.
  verifyInvoiceRevisionBaseline({
    invoice:amended,proposed:amended,
    journals:[...journalRows,...journals.map(value=>({value}))],
    movements:movementRows
  });
  const changes=[
    {entity:'invoices',id:c.invoiceId,expectedVersion:1,value:amended},
    ...journals.map(value=>({entity:'journalEntries',id:value.id,
      expectedVersion:0,value}))
  ];
  return {command:{id:c.commandId,workspaceId:c.workspace,changes},
    audit:{case:c.invoiceNumber,invoiceId:c.invoiceId,invoiceVersion:1,
      originalTotal:c.originalInvoiceTotal,correctedTotal:c.correctedTotal,
      revenueDifference,originalCOGS:c.originalCOGS,physicalCOGS:c.physicalCOGS,
      costDifference,physicalIssuesUnchanged:true,partyCacheUnchanged:true,
      originalStockMovementIds:movementRows.map(m=>m.record_id),
      originalJournalIds:journalRows.map(j=>j.record_id),
      customerCacheNeedsIndependentReconciliation:true}};
}