import crypto from 'node:crypto';
import {InputError,validId,validateJournal} from './sync-domain.mjs';
import {validateProposedInvoice} from './invoice-revision-arithmetic.mjs';
import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';

const v = row => row?.value ?? row;
const fail = code => { throw new Error('CONFIRMED_QUANTITY_STOP_'+code); };
const need = (condition,code) => { if(!condition)fail(code); };
const minor = value => {
  const n=Number(value);
  if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>0.00001)fail('INVALID_MONEY');
  return Math.round(n*100);
};
const money = value => value/100;
const same = (a,b) => JSON.stringify(a??null)===JSON.stringify(b??null);
const net = (journal,code) => (journal.lines||[]).reduce((sum,line) =>
  sum+(line.accountCode===code?minor(line.debit||0)-minor(line.credit||0):0),0);
const unique = items => new Set(items.map(x=>x.itemId)).size===items.length;
const quantitiesMatch = (invoice,proposed) => {
  if(!Array.isArray(invoice?.items)||!Array.isArray(proposed?.items)||
     invoice.items.length!==proposed.items.length||
     !unique(invoice.items)||!unique(proposed.items))return false;
  const byId=new Map(invoice.items.map(x=>[x.itemId,x]));
  for(const p of proposed.items) {
    const a=byId.get(p.itemId);
    if(!a||Number(p.quantity)!==Number(a.quantity)||
       minor(p.unitPrice)!==minor(a.unitPrice)||
       minor(p.total)!==minor(a.total))return false;
  }
  return minor(invoice.totalAmount)===minor(proposed.totalAmount) &&
    minor(invoice.remainingAmount)===minor(proposed.remainingAmount);
};

/** Only a confirmed QUANTITY change may be posted; reject edits to price,
 * customer, payment, date, warehouse or line identity. Accept harmless
 * dimension-display metadata but never derive a quantity from 70 x 100.
 */
export function validateConfirmedQuantityProposal(invoice,proposed,{unchanged=false}={}) {
  need(invoice&&proposed&&invoice.id===proposed.id&&
    invoice.invoiceNumber===proposed.invoiceNumber &&
    invoice.customerId===proposed.customerId &&
    (invoice.counterpartyId||invoice.customerId)===(proposed.counterpartyId||proposed.customerId) &&
    (invoice.counterpartyType||'customer')===(proposed.counterpartyType||'customer') &&
    !invoice.subCustomerId&&!proposed.subCustomerId &&
    invoice.date===proposed.date && invoice.warehouse===proposed.warehouse &&
    (invoice.branchId===proposed.branchId ||
      (!invoice.branchId && !!proposed.branchId &&
        !!invoice.branch && invoice.branch===proposed.branch)) &&
    (invoice.currency||'ILS')===(proposed.currency||'ILS') &&
    Number(invoice.exchangeRate||1)===Number(proposed.exchangeRate||1) &&
    invoice.paymentMethod===proposed.paymentMethod &&
    invoice.workflowStatus===proposed.workflowStatus &&
    (invoice.notes||'')===(proposed.notes||'') &&
    (invoice.paymentNotes||'')===(proposed.paymentNotes||''),
    'IDENTITY_OR_OTHER_FINANCIAL_EDITS');
  const zero=['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount',
    'cashBaseAmount','bankBaseAmount','discountTotal','taxAmount','additionalCharges'];
  need(zero.every(key=>minor(invoice[key]||0)===0&&minor(proposed[key]||0)===0) &&
    Number(invoice.taxRate||0)===0 && Number(proposed.taxRate||0)===0 &&
    Number(invoice.exchangeRate||1)===1 && invoice.paymentMethod==='credit',
    'PAYMENT_TAX_DISCOUNT_OR_FX_REQUIRES_REVIEW');
  need(Array.isArray(invoice.items)&&Array.isArray(proposed.items)&&
    invoice.items.length>0&&invoice.items.length<=80&&
    invoice.items.length===proposed.items.length&&
    unique(invoice.items)&&unique(proposed.items),'LINE_SET_CHANGED');
  const reference=new Map(invoice.items.map(line=>[line.itemId,line]));
  let changed=0,newTotalMinor=0;
  const lines=proposed.items.map(line=>{
    const old=reference.get(line.itemId);
    need(old&&line.itemId&&Number.isSafeInteger(Number(line.quantity))&&
      Number(line.quantity)>0&&Number.isSafeInteger(Number(old.quantity))&&
      Number(old.quantity)>0,'INVALID_OR_NEW_LINE');
    for(const field of ['unitPrice','discount','tax','taxRate'])
      need(minor(line[field]||0)===minor(old[field]||0),'LINE_PRICE_OR_TAX_CHANGED');
    for(const field of ['itemCode','itemName','category','notes','description','unit'])
      need((line[field]||'')===(old[field]||''),'LINE_DETAILS_CHANGED');
    for(const field of ['attachments','barcode','imageThumbnail'])
      need(same(line[field]||'',old[field]||''),'LINE_ATTACHMENT_CHANGED');
    need(minor(old.total)===minor(old.unitPrice)*Number(old.quantity),
      'ORIGINAL_LINE_ARITHMETIC_UNVERIFIED');
    const subtotal=minor(old.unitPrice)*Number(line.quantity);
    need(Number.isSafeInteger(subtotal)&&subtotal>=0&&
      minor(line.total)===subtotal,'CONFIRMED_LINE_TOTAL_MISMATCH');
    if(Number(line.quantity)!==Number(old.quantity))changed++;
    newTotalMinor+=subtotal;
    // A selected number of pieces must never be multiplied by dimensions.
    return {...old,quantity:Number(line.quantity),total:money(subtotal),
      ...(Number(line.quantity)!==Number(old.quantity)?{hasDimensions:false}:{})};
  });
  need(unchanged||changed>0,'NO_QUANTITY_CHANGE');
  need(Number.isSafeInteger(newTotalMinor)&&
    ['subtotal','totalAmount','remainingAmount','baseTotalAmount'].every(key=>
      minor(proposed[key]??proposed.totalAmount)===newTotalMinor),
    'PROPOSED_TOTAL_MISMATCH');
  return {lines,newTotalMinor,changed};
}
function correction(id,invoice,kind,from,to,delta,now) {
  if(!delta)return null;
  const amount=money(Math.abs(delta));
  const description='تسوية كميات مؤكدة للفـاتورة '+invoice.invoiceNumber+
    ' بناءً على حركات المخزون والقيود الموثقة؛ دون صرف مخزون جديد';
  const debitCode=delta>0?from:to,creditCode=delta>0?to:from;
  const entry={id,date:now.slice(0,10),createdAt:now,
    description,referenceId:invoice.id,referenceType:'invoice_correction',
    correctionGroupId:'quantity-'+id.replace(/-(financial|cogs)$/,''),
    correctionKind:kind,approvedRevision:true,internalCorrection:true,
    lines:[{accountCode:debitCode,debit:amount,credit:0,description},
      {accountCode:creditCode,debit:0,credit:amount,description}]};
  validateJournal(entry);
  return entry;
}

/** Conservative historical exception. It is NOT a general revision bypass.
 * Exactly one immutable sales journal, one COGS journal, and exactly one
 * physically-owned movement per invoice line must prove the requested
 * quantity and original cost, with zero paid/returns/related documents.
 * Customer cached balance and physical inventory remain untouched.
 */
export function planConfirmedQuantityRepair({workspace,commandId,invoiceRow,
    journalRows=[],movementRows=[],partyRow=null,relatedDocuments=0,
    priorRevisions=0,proposed,actorId,now=new Date().toISOString()}) {
  const invoice=invoiceRow?.value;
  need(invoice&&invoiceRow?.record_id===invoice.id&&
    Number.isSafeInteger(Number(invoiceRow.version))&&Number(invoiceRow.version)>0 &&
    invoice.isOfficial===true&&invoice.isAccountingPosted===true &&
    !invoice.productionCostBasis&&!invoice.legacyStockBasis&&!invoice.costPostingEvidence,
    'SOURCE_INVOICE_UNVERIFIED');
  const edit=validateConfirmedQuantityProposal(invoice,proposed);
  need(minor(invoice.subtotal)===minor(invoice.totalAmount)&&
    minor(invoice.baseTotalAmount??invoice.totalAmount)===minor(invoice.totalAmount)&&
    minor(invoice.remainingAmount)===minor(invoice.totalAmount)&&
    minor(invoice.baseRemainingAmount??invoice.remainingAmount)===minor(invoice.totalAmount)&&
    minor(invoice.totalAmount)===invoice.items.reduce((x,l)=>x+minor(l.total),0),
    'ORIGINAL_INVOICE_AMOUNT_UNVERIFIED');
  need(relatedDocuments===0&&priorRevisions===0,'RELATED_DOCS_OR_PRIOR_REVISIONS');
  need(partyRow?.record_id===invoice.customerId&&
    Number.isFinite(Number(partyRow.value?.balance))&&
    Number.isFinite(Number(partyRow.value?.openingBalance)),
    'PARTY_CACHE_UNVERIFIED');
  need(journalRows.length===2,'UNEXPECTED_POSTED_JOURNALS');
  const sales=journalRows.filter(x=>v(x).referenceType==='pos_invoice');
  const cogs=journalRows.filter(x=>v(x).referenceType==='cogs');
  need(sales.length===1&&cogs.length===1,'JOURNAL_TYPES_CHANGED');
  for(const row of journalRows){
    const j=v(row);
    need(j.referenceId===invoice.id&&Array.isArray(j.lines)&&j.lines.length===2,
      'JOURNAL_OWNER_OR_STRUCTURE');
    validateJournal(j);
  }
  const [sale,cost]=[v(sales[0]),v(cogs[0])];
  const originalRevenue=minor(invoice.totalAmount);
  const originalCost=net(cost,'5101');
  need(sale.lines.every(l=>['1201','4101'].includes(l.accountCode)) &&
    cost.lines.every(l=>['5101','1301'].includes(l.accountCode)) &&
    net(sale,'1201')===originalRevenue&&net(sale,'4101')===-originalRevenue &&
    net(cost,'1301')===-originalCost&&originalCost>=0,
    'ORIGINAL_ACCOUNTING_JOURNALS_CHANGED');
  need(movementRows.length===invoice.items.length,'STOCK_MOVEMENTS_COUNT_UNVERIFIED');
  const desired=new Map(edit.lines.map(l=>[l.itemId,Number(l.quantity)]));
  const used=new Set();
  let physicalCost=0;
  for(const row of movementRows) {
    const m=v(row);
    need(m?.type==='out_sale'&&(m.sourceInvoiceId||m.referenceId)===invoice.id &&
      desired.has(m.itemId)&&!used.has(m.itemId)&&
      Number(m.quantity)===desired.get(m.itemId)&&
      Number(m.quantity)>0 &&
      minor(m.totalValue)===minor(Number(m.quantity)*Number(m.unitPrice)),
      'OWNED_MOVEMENT_QUANTITIES_OR_COST_UNVERIFIED');
    used.add(m.itemId);physicalCost+=minor(m.totalValue);
  }
  need(used.size===desired.size&&physicalCost>=0,'PHYSICAL_COGS_UNVERIFIED');
  const amended={...invoice,items:edit.lines,
    subtotal:money(edit.newTotalMinor),totalAmount:money(edit.newTotalMinor),
    baseTotalAmount:money(edit.newTotalMinor),
    remainingAmount:money(edit.newTotalMinor),
    baseRemainingAmount:money(edit.newTotalMinor),updatedAt:now,
    statusHistory:[...(invoice.statusHistory||[]),{
      id:'quantity-'+commandId,date:now.slice(0,10),createdAt:now,
      userId:actorId,userName:'تأكيد الكميات',
      previousStatus:invoice.workflowStatus||'new',
      newStatus:invoice.workflowStatus||'new',
      notes:'تصحيح محاسبي معتمد بناءً على تأكيد كميات الفاتورة وأدلة المخزون',
      revisionChanges:{items:{quantityConfirmed:true},
        sourceInvoiceVersion:Number(invoiceRow.version)}}],
    quantityCorrectionProof:{commandId,sourceVersion:Number(invoiceRow.version),
      actorId,confirmedAt:now,stockMovementsUnchanged:true,
      customerBalanceNotModified:true}};
  validateProposedInvoice(amended,{original:invoice});
  const revenueDelta=originalRevenue-edit.newTotalMinor;
  const costDelta=originalCost-physicalCost;
  const journals=[
    correction('je-'+commandId+'-financial',invoice,'financial',
      '4101','1201',revenueDelta,now),
    correction('je-'+commandId+'-cogs',invoice,'cogs',
      '1301','5101',costDelta,now)
  ].filter(Boolean);
  verifyInvoiceRevisionBaseline({invoice:amended,proposed:amended,
    journals:[...journalRows,...journals.map(value=>({value}))],
    movements:movementRows});
  return {
    command:{id:commandId,workspaceId:workspace,changes:[
      {entity:'invoices',id:invoice.id,expectedVersion:Number(invoiceRow.version),value:amended},
      ...journals.map(entry=>({entity:'journalEntries',id:entry.id,
        expectedVersion:0,value:entry}))]},
    audit:{invoiceId:invoice.id,invoiceNumber:invoice.invoiceNumber,
      sourceVersion:Number(invoiceRow.version),confirmedQuantities:edit.lines.map(l=>({
        itemId:l.itemId,quantity:Number(l.quantity),unitPrice:Number(l.unitPrice),
        total:Number(l.total)})),
      originalTotal:money(originalRevenue),correctedTotal:money(edit.newTotalMinor),
      postedCOGS:money(originalCost),physicalCOGS:money(physicalCost),
      physicalMovements:movementRows.map(m=>m.record_id),sourceJournals:journalRows.map(j=>j.record_id),
      journalAdjustments:journals.map(j=>j.id),
      inventoryUnchanged:true,partyBalanceUnchanged:true}
  };
}

function trustPreviouslyCorrected({invoiceRow,request,journalRows,movementRows,revisions}){
  const invoice=invoiceRow.value;
  if(Number(invoiceRow.version)!==Number(request.expectedVersion)+1)return null;
  if(!invoice.isOfficial||!invoice.isAccountingPosted)return null;
  try {
    validateConfirmedQuantityProposal(invoice,request.proposed,{unchanged:true});
    if(!quantitiesMatch(invoice,request.proposed))return null;
    verifyInvoiceRevisionBaseline({invoice,proposed:invoice,
      journals:journalRows,movements:movementRows});
    const approved=revisions.find(r=>{
      const proof=r.receipt?.confirmedQuantityAudit||r.receipt?.oneCaseRepairAudit;
      return !!proof && (proof.invoiceId===invoice.id||
        (proof.case===invoice.invoiceNumber&&proof.invoiceId===invoice.id)) &&
        Number(proof.correctedTotal)===Number(invoice.totalAmount) &&
        (Number(proof.sourceVersion??proof.invoiceVersion)===Number(request.expectedVersion));
    });
    if(!approved)return null;
    return {status:'already-corrected',invoiceVersion:Number(invoiceRow.version),
      sourceInvoiceVersion:Number(request.expectedVersion),
      auditRequestId:approved.request_id};
  }catch{return null;}
}

/** Authorized one-button workflow, rejecting anything without a complete
 * verified GL/physical-stock baseline. No arbitrary financial deltas from UI.
 */
export async function confirmInvoiceQuantities(service,workspace,request,actorId,access) {
  if(!request||request.confirmed!==true||
    !validId(request.pendingCommandId)||!validId(request.invoiceId)||
    !Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||
    !request.proposed||typeof request.proposed!=='object'||Array.isArray(request.proposed))
    throw new InputError('CONFIRMED_QUANTITY_INVALID_REQUEST',422);
  const commandId='quantity-repair-'+request.pendingCommandId;
  if(!validId(commandId))throw new InputError('CONFIRMED_QUANTITY_INVALID_ID',422);
  const hash=crypto.createHash('sha256').update(JSON.stringify({
    invoiceId:request.invoiceId,expectedVersion:request.expectedVersion,
    proposed:request.proposed,confirmed:true})).digest('hex');
  return service.withTx(async client=>{
    await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
    await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
    const rows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 AND value IS NOT NULL FOR UPDATE",
      [workspace,request.invoiceId])).rows;
    const invoiceRow=rows[0];
    if(!invoiceRow?.value)throw new InputError('CONFIRMED_QUANTITY_NOT_FOUND',404);
    if(!access?.canReviseInvoice?.(invoiceRow.value,request.proposed))
      throw new InputError('CONFIRMED_QUANTITY_PERMISSION_DENIED',403);
    if(invoiceRow.value.id!==request.invoiceId)
      throw new InputError('CONFIRMED_QUANTITY_INVOICE_ID_MISMATCH',422);
    const earlier=(await client.query(
      'SELECT request_id,request_fingerprint,actor_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',
      [workspace,commandId])).rows[0];
    if(earlier){
      if(earlier.request_fingerprint!==hash||
         earlier.actor_id!==actorId)
        throw new InputError('CONFIRMED_QUANTITY_REPLAY_MISMATCH',409);
      if(!earlier.receipt?.quantityConfirmationResult)
        throw new InputError('CONFIRMED_QUANTITY_REPLAY_PROOF_MISSING',409);
      return earlier.receipt.quantityConfirmationResult;
    }
    const journalRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 FOR UPDATE",
      [workspace,request.invoiceId])).rows;
    const numbers=[invoiceRow.value.invoiceNumber,
      invoiceRow.value.tempInvoiceNumber,'TEMP-'+request.invoiceId].filter(Boolean);
    const movementRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$2 OR value->>'referenceId'=$2 OR value->>'referenceNumber'=ANY($3::text[])) FOR UPDATE",
      [workspace,request.invoiceId,numbers])).rows;
    const revisions=(await client.query(
      'SELECT request_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2',
      [workspace,request.invoiceId])).rows;
    if(Number(invoiceRow.version)!==request.expectedVersion){
      const previously=trustPreviouslyCorrected({
        invoiceRow,request,journalRows,movementRows,revisions});
      if(!previously)
        throw new InputError('CONFIRMED_QUANTITY_VERSION_CHANGED_NEEDS_REVIEW',409);
      return {...previously,invoiceId:request.invoiceId,
        invoiceNumber:invoiceRow.value.invoiceNumber,
        confirmedItems:invoiceRow.value.items.map(l=>({itemId:l.itemId,
          quantity:Number(l.quantity),unitPrice:Number(l.unitPrice),total:Number(l.total)})),
        totalAmount:Number(invoiceRow.value.totalAmount),record:{
          entity:'invoices',id:request.invoiceId,
          version:Number(invoiceRow.version),value:invoiceRow.value}};
    }
    const partyRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2 FOR UPDATE",
      [workspace,invoiceRow.value.customerId])).rows;
    const links=(await client.query(
      "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity IN ('vouchers','treasuryTransactions','salesReturns','debtClearings','printOrders','purchaseReturns') AND value IS NOT NULL AND (value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'associatedInvoiceId'=$2 OR value->>'referenceId'=$2) LIMIT 2",
      [workspace,request.invoiceId])).rows;
    let plan;
    try {
      plan=planConfirmedQuantityRepair({
        workspace,commandId,invoiceRow,journalRows,movementRows,
        partyRow:partyRows[0]||null,relatedDocuments:links.length,
        priorRevisions:revisions.length,proposed:request.proposed,actorId
      });
    }catch(error){
      throw new InputError('CONFIRMED_QUANTITY_EVIDENCE_NEEDS_REVIEW',409,{
        reason:String(error?.message||error)});
    }
    const originalParty=JSON.stringify(partyRows[0]);
    const originalMovementIds=movementRows.map(x=>x.record_id).sort();
    const receipt=await service.pushInTx(workspace,plan.command,actorId,client,request.invoiceId);
    if(receipt.changes.some(row=>!['invoices','journalEntries','accounts'].includes(row.entity)))
      throw new InputError('CONFIRMED_QUANTITY_UNEXPECTED_FINANCIAL_CHANGE',409);
    const afterInvoice=(await client.query(
      "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
      [workspace,request.invoiceId])).rows[0];
    if(Number(afterInvoice?.version)!==request.expectedVersion+1 ||
       Number(afterInvoice?.value?.totalAmount)!==plan.audit.correctedTotal)
      throw new InputError('CONFIRMED_QUANTITY_POSTCHECK_INVOICE_FAILED',409);
    const afterJournals=(await client.query(
      "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
      [workspace,request.invoiceId])).rows;
    verifyInvoiceRevisionBaseline({invoice:afterInvoice.value,
      proposed:afterInvoice.value,journals:afterJournals,movements:movementRows});
    const partyAfter=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
      [workspace,invoiceRow.value.customerId])).rows[0];
    if(JSON.stringify(partyAfter)!==originalParty)
      throw new InputError('CONFIRMED_QUANTITY_CUSTOMER_CACHE_CHANGED',409);
    const afterMovementIds=(await client.query(
      "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$2 OR value->>'referenceId'=$2 OR value->>'referenceNumber'=ANY($3::text[]))",
      [workspace,request.invoiceId,numbers])).rows.map(x=>x.record_id).sort();
    if(JSON.stringify(afterMovementIds)!==JSON.stringify(originalMovementIds))
      throw new InputError('CONFIRMED_QUANTITY_STOCK_MOVEMENTS_CHANGED',409);
    const result={status:'applied',invoiceId:request.invoiceId,
      invoiceNumber:afterInvoice.value.invoiceNumber,
      invoiceVersion:Number(afterInvoice.version),
      sourceInvoiceVersion:request.expectedVersion,
      confirmedItems:plan.audit.confirmedQuantities,
      totalAmount:plan.audit.correctedTotal,
      record:{entity:'invoices',id:request.invoiceId,
        version:Number(afterInvoice.version),value:afterInvoice.value},
      postedCorrectionCount:plan.audit.journalAdjustments.length};
    await client.query(
      'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
      [workspace,commandId,request.invoiceId,hash,actorId,
        JSON.stringify({...receipt,confirmedQuantityAudit:plan.audit,
          quantityConfirmationResult:result})]);
    return result;
  });
}
