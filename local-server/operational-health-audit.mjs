import {assessSalesDiscounts} from './sales-discount-audit.mjs';
import {assessFinancialChains} from './financial-chain-audit.mjs';
import {loadDeletedInvoiceAuditProof} from './deleted-invoice-audit-proof.mjs';
/**
 * Read-only preflight of the accounting workspace.
 * Never auto-fix financial postings, delete pending commands, or derive ownership
 * from an invoice's printable number alone.
 */
const cents=n=>Math.round(Number(n)*100);
const validMoney=n=>typeof n==='number'&&Number.isFinite(n);
const code=s=>String(s??'').trim().toUpperCase();
const record=r=>r?.value??r??{};
const id=r=>r?.record_id??r?.id??record(r).id;
export function assessWorkspaceRecords(entities){
  const isLive=r=>r!=null&&r.value!==null&&r.value?._deleted!==true&&r._deleted!==true;
  const get=name=>(entities[name]||[]).filter(isLive);
  const issues=[];
  const add=(severity,type,entity,recordId,info={})=>
    issues.push({severity,type,entity,id:String(recordId||''),...info});
  const entityNames=['parties','inventory','employees','accounts','treasuries'];
  const uniqueCodes={parties:'code',inventory:'code',treasuries:'code',accounts:'code',employees:'code'};
  for(const entity of entityNames){
    const seen=new Map();
    for(const row of get(entity)){
      const value=record(row),k=code(value[uniqueCodes[entity]]);
      if(!k)continue;
      if(seen.has(k)&&seen.get(k)!==id(row))add('high','DUPLICATE_BUSINESS_CODE',entity,id(row),{relatedId:seen.get(k),code:k});
      else seen.set(k,id(row));
    }
  }
  const invoices=get('invoices'),journals=get('journalEntries'),movements=get('stockMovements');
  const partyIds=new Set(get('parties').map(id));
  const employeeIds=new Set(get('employees').map(id));
  const inventoryIds=new Set(get('inventory').map(id));
  const invoiceIds=new Set(invoices.map(id));
  const provedJournals=new Set((entities.verifiedDeletedInvoices||[]).flatMap(p=>p.journalIds));
  const provedMovements=new Set((entities.verifiedDeletedInvoices||[]).flatMap(p=>p.movementIds));
  const invoiceNumbers=new Map(),journalByInvoice=new Map();
  for(const row of invoices){
    const v=record(row),num=code(v.invoiceNumber),rec=id(row);
    if(num){
      if(invoiceNumbers.has(num)&&invoiceNumbers.get(num)!==rec)
        add('high','DUPLICATE_INVOICE_NUMBER','invoices',rec,{relatedId:invoiceNumbers.get(num),code:num});
      else invoiceNumbers.set(num,rec);
    }
    if(!validMoney(v.totalAmount)||Number(v.totalAmount)<0)
      add('high','INVALID_INVOICE_TOTAL','invoices',rec);
    if(!validMoney(v.subtotal)||Number(v.subtotal)<0)
      add('high','INVALID_INVOICE_SUBTOTAL','invoices',rec);
    if(Number.isFinite(Number(v.subtotal))&&Array.isArray(v.items)){
      const total=v.items.reduce((sum,item)=>sum+Number(item.total||0),0);
      const lineDiscount=v.items.reduce((sum,item)=>sum+Number(item.discount||0),0);
      const difference=cents(total)-cents(v.subtotal);
      // Legacy rows may store gross line totals; newer rows may store net line totals.
      // Accept the net convention only when the line discount and header arithmetic agree.
      const headerOk=Number.isFinite(Number(v.totalAmount))&&Math.abs(cents(v.subtotal)-cents(v.discountTotal||0)+cents(v.taxAmount||0)+cents(v.additionalCharges||0)-cents(v.totalAmount))<=1;
      if(Math.abs(difference)>1&&!(headerOk&&lineDiscount>=0&&lineDiscount<=Number(v.discountTotal||0)&&Math.abs(difference+cents(lineDiscount))<=1))
        add('high','INVOICE_ITEM_SUM_DIFFERS_FROM_SUBTOTAL','invoices',rec,{differenceCents:difference});
      if(!headerOk)add('high','INVOICE_HEADER_TOTAL_MISMATCH','invoices',rec);
    }
    if(v.customerId&&!partyIds.has(v.customerId)&&!employeeIds.has(v.customerId)){
      add('review','INVOICE_PARTY_REFERENCE_NOT_IN_PARTIES_OR_EMPLOYEES','invoices',rec,{relatedId:v.customerId});
    }
    for(const item of v.items||[]){
      const itemId=item.itemId||item.inventoryItemId;
      if(itemId&&String(itemId).startsWith('inv-')&&!inventoryIds.has(itemId))
        add('review','INVOICE_PRODUCT_REFERENCE_NOT_FOUND','invoices',rec,{relatedId:itemId});
    }
  }
  for(const row of journals){
    const j=record(row),rec=id(row),lines=Array.isArray(j.lines)?j.lines:[];
    const debit=lines.reduce((sum,l)=>sum+Number(l.debit||0),0);
    const credit=lines.reduce((sum,l)=>sum+Number(l.credit||0),0);
    if(!lines.length||!Number.isFinite(debit)||!Number.isFinite(credit))
      add('high','INVALID_JOURNAL_LINES','journalEntries',rec);
    else if(Math.abs(cents(debit)-cents(credit))>1)
      add('high','UNBALANCED_JOURNAL','journalEntries',rec,{differenceCents:cents(debit)-cents(credit)});
    if(['pos_invoice','cogs'].includes(j.referenceType)){
      if(!j.referenceId||!invoiceIds.has(j.referenceId))
        {if(!provedJournals.has(rec))add('review','JOURNAL_INVOICE_ID_NOT_FOUND','journalEntries',rec,{referenceType:j.referenceType,relatedId:j.referenceId});}
      else{
        const current=journalByInvoice.get(j.referenceId)||{pos_invoice:0,cogs:0};
        current[j.referenceType]++;
        journalByInvoice.set(j.referenceId,current);
      }
    }
  }
  for(const row of invoices){
    const v=record(row),rec=id(row),j=journalByInvoice.get(rec)||{pos_invoice:0,cogs:0};
    if(v.isAccountingPosted===true&&j.pos_invoice===0)
      add('review','POSTED_INVOICE_WITHOUT_LINKED_REVENUE','invoices',rec);
    if(j.pos_invoice>1)add('review','MULTIPLE_SALES_JOURNALS_NEED_NET_RECONCILIATION','invoices',rec,{count:j.pos_invoice});
    if(j.cogs>1)add('review','MULTIPLE_COGS_JOURNALS_NEED_NET_RECONCILIATION','invoices',rec,{count:j.cogs});
  }
  for(const row of movements){
    const v=record(row),rec=id(row);
    if(v.itemId&&!inventoryIds.has(v.itemId))
      add('review','STOCK_ITEM_REFERENCE_MISSING','stockMovements',rec,{relatedId:v.itemId});
    if(!Number.isFinite(Number(v.quantity))||Number(v.quantity)<0)
      add('high','INVALID_STOCK_QUANTITY','stockMovements',rec);
    if(v.sourceInvoiceId&&!invoiceIds.has(v.sourceInvoiceId)&&!provedMovements.has(rec))
      add('review','EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING','stockMovements',rec,{relatedId:v.sourceInvoiceId});
  }
  const byType={};const bySeverity={};
  for(const issue of issues){
    byType[issue.type]=(byType[issue.type]||0)+1;
    bySeverity[issue.severity]=(bySeverity[issue.severity]||0)+1;
  }
  return {snapshotAt:new Date().toISOString(),
    counts:Object.fromEntries(Object.entries(entities).map(([name,rows])=>[name,rows.length])),
    issueCount:issues.length,bySeverity,byType,issues,salesDiscountReview:assessSalesDiscounts(invoices)};
}
/**
 * Count-only classification of missing invoice references, with no IDs in
 * the result. A tombstone is not proof of a balanced reversal.
 */
export function classifyMissingInvoiceReferenceEvidence(entities,proofs=[]){
  const invoices=entities.invoices||[];
  const active=new Set(invoices.filter(r=>r.value&&!r.value._deleted).map(r=>r.record_id));
  const tombstones=new Set(invoices.filter(r=>r.value===null).map(r=>r.record_id));
  const softDeleted=new Set(invoices.filter(r=>r.value?._deleted===true).map(r=>r.record_id));
  const proven=new Set(proofs.map(p=>p.invoiceId));
  const refs=new Set();
  for(const row of entities.journalEntries||[]){
    const j=row.value;
    if(j&&!j._deleted&&['pos_invoice','cogs'].includes(j.referenceType)&&
      typeof j.referenceId==='string'&&j.referenceId&&!active.has(j.referenceId))
      refs.add(j.referenceId);
  }
  for(const row of entities.stockMovements||[]){
    const m=row.value;
    if(m&&!m._deleted&&typeof m.sourceInvoiceId==='string'&&
      m.sourceInvoiceId&&!active.has(m.sourceInvoiceId))
      refs.add(m.sourceInvoiceId);
  }
  const counts={
    unverifiedTombstoneRefs:0,unverifiedSoftDeletedRefs:0,
    noInvoiceRecordRefs:0
  };
  for(const ref of refs){
    if(proven.has(ref))continue;
    if(tombstones.has(ref))counts.unverifiedTombstoneRefs++;
    else if(softDeleted.has(ref))counts.unverifiedSoftDeletedRefs++;
    else counts.noInvoiceRecordRefs++;
  }
  return counts;
}

export async function runWorkspaceReadOnlyAudit(pool,workspace){
  const client=await pool.connect();
  try{
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const entities={};
    for(const entity of ['invoices','journalEntries','stockMovements','parties','inventory','printOrders','employees','accounts','treasuries','vouchers','users','roles','settings','warehouses','payrollSheets','employeeAdvances','employeeDeductions','employeeIncentives','purchases','expenses','purchaseReturns','salesReturns','debtClearings']){
      entities[entity]=(await client.query('SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=$2',[workspace,entity])).rows;
    }
    // Only a documented deletion with an immutable tombstone, original
    // financial lines and exact reversing evidence may be classified as
    // verified. The proof loader is read-only and stays in this snapshot.
    // Exclude tombstoned invoices from its "present invoice" identity set.
    const proofInput={...entities,
      invoices:(entities.invoices||[]).filter(r=>r.value&&!r.value._deleted)};
    const verifiedDeletedInvoices=await loadDeletedInvoiceAuditProof(
      client,workspace,proofInput);
    entities.verifiedDeletedInvoices=verifiedDeletedInvoices;
    const missingInvoiceEvidence=classifyMissingInvoiceReferenceEvidence(
      entities,verifiedDeletedInvoices);
    const records=assessWorkspaceRecords(entities);
    const commandStats=(await client.query("SELECT count(*)::int AS committed_commands, count(DISTINCT command_id)::int AS distinct_commands FROM sync_commands WHERE workspace=$1",[workspace])).rows[0];
    const eventStats=(await client.query("SELECT count(*)::bigint AS count, max(sequence)::bigint AS max_sequence FROM sync_events WHERE workspace=$1",[workspace])).rows[0];
    await client.query('COMMIT');
    return {...records,financialChains:assessFinancialChains(entities),
      verifiedDeletedInvoiceCount:verifiedDeletedInvoices.length,
      missingInvoiceEvidence,commandStats,eventStats};
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error}
  finally{client.release()}
}
