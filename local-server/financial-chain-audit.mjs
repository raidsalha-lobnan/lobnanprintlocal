// Evidence-based, read-only audit across the accounting document lifecycle.
// Invoices, stock, AR, receipts, GL cards, suppliers and payroll. No write path.
import {proveAmendmentHistory} from './voucher-amendment-plan.mjs';
import {proveVoucherTreasuryRoute} from './voucher-treasury-revision.mjs';
import {verifiedEmployeeReclassification,verifiedZeroCostSnapshot} from './invoice-historical-review.mjs';
const val=r=>r?.value??r??{};
const id=r=>r?.record_id??val(r).id;
const cents=n=>{
 const a=Number(n);
 return Number.isFinite(a)&&Number.isSafeInteger(Math.round(a*100))&&
   Math.abs(Math.round(a*100)-a*100)<0.00001?Math.round(a*100):null;
};
const money=x=>Number((x/100).toFixed(2));
const side=type=>['asset','expense'].includes(type)?1:-1;
const lines=j=>Array.isArray(val(j).lines)?val(j).lines:[];
const isCustomer=p=>['customer','both'].includes(val(p).type);
const stockKey=i=>String(val(i).id||id(i));

/**
 * Returns anomalies with immutable record IDs, not inferred invoice numbers.
 * 'review' means evidence is incomplete; never auto-create missing journals or
 * reverse historical stock from this diagnostic.
 */
export function assessFinancialChains(data){
 const isLive=r=>r!=null&&r.value!==null&&r.value?._deleted!==true&&r._deleted!==true;
 const read=k=>(data[k]||[]).filter(isLive);
 const invoices=read('invoices'),journals=read('journalEntries'),
  inventory=read('inventory'),stock=read('stockMovements'),parties=read('parties'),
  accounts=read('accounts'),treasuries=read('treasuries'),vouchers=read('vouchers'),
  employees=read('employees'),payrolls=read('payrollSheets'),
  purchases=read('purchases'),expenses=read('expenses'),
  advances=read('employeeAdvances'),deductions=read('employeeDeductions'),
  incentives=read('employeeIncentives');
 const problems=[];
 const provedMovements=new Set((data.verifiedDeletedInvoices||[]).flatMap(p=>p.movementIds));
 const verifiedEmbeddedPurchaseVouchers=[];
 const report=(kind,entity,recordId,detail,level='review')=>
   problems.push({kind,level,entity,recordId,detail});
 const invoicesById=new Map(invoices.map(r=>[id(r),r])),
   journalsByReference=new Map(),stockByInvoice=new Map(),
   accountsByCode=new Map(accounts.map(r=>[String(val(r).code),r])),
   partiesById=new Map(parties.map(r=>[id(r),r])),
   employeeIds=new Set(employees.map(r=>id(r))),
   inventoryIds=new Set(inventory.map(r=>id(r))),
   treasuryByCode=new Map(treasuries.map(r=>[String(val(r).accountCode),r])),
   journalAccountTotals=new Map();
 for(const row of journals){
  const j=val(row),ref=String(j.referenceId||'');
  if(ref){const list=journalsByReference.get(ref)||[];list.push(row);journalsByReference.set(ref,list)}
  let net=0;
  for(const l of lines(row)){
   const dr=cents(l.debit??0),cr=cents(l.credit??0);
   if(dr===null||cr===null||dr<0||cr<0){
    report('INVALID_LEDGER_LINE','journalEntries',id(row),String(l.accountCode),'high');continue;
   }
   net+=dr-cr;
   const code=String(l.accountCode||'');
   if(!code){report('LEDGER_ACCOUNT_CODE_MISSING','journalEntries',id(row),'', 'high');continue}
   journalAccountTotals.set(code,(journalAccountTotals.get(code)||0)+dr-cr);
  }
  if(net!==0)report('UNBALANCED_JOURNAL','journalEntries',id(row),{delta:money(net)},'high');
 }
 for(const [code,net] of journalAccountTotals){
  if(!accountsByCode.has(code))report('JOURNAL_UNKNOWN_ACCOUNT','accounts',code,
   {signed:money(net)},'high');
 }
 for(const row of accounts){
  const a=val(row),code=String(a.code||''),stored=cents(a.balance);
  const should=(journalAccountTotals.get(code)||0)*side(a.type);
  if(stored===null)report('ACCOUNT_CARD_INVALID','accounts',id(row),code,'high');
  else if(stored!==should)report('GL_CARD_DISCREPANCY','accounts',id(row),
   {code,stored:money(stored),fromJournals:money(should),
    diff:money(stored-should)},'high');
 }
 for(const movement of stock){
  const m=val(movement);
  if(m.itemId&&!inventoryIds.has(m.itemId))
   report('STOCK_ITEM_MISSING','stockMovements',id(movement),m.itemId,'high');
  if(m.sourceInvoiceId){
   if(!invoicesById.has(m.sourceInvoiceId)){
    if(!provedMovements.has(id(movement)))report('STOCK_SOURCE_INVOICE_MISSING','stockMovements',id(movement),
     m.sourceInvoiceId,'high');}
   else {
    const list=stockByInvoice.get(m.sourceInvoiceId)||[];
    list.push(movement);stockByInvoice.set(m.sourceInvoiceId,list);
   }
  }
 }
 for(const row of invoices){
  const i=val(row),invoiceId=id(row),related=journalsByReference.get(invoiceId)||[];
  const revenue=related.filter(j=>val(j).referenceType==='pos_invoice'),
   costs=related.filter(j=>val(j).referenceType==='cogs');
  if(i.isAccountingPosted===true&&revenue.length!==1)
   report('INVOICE_SALES_JOURNAL_CARDINALITY','invoices',invoiceId,
    {invoice:i.invoiceNumber,count:revenue.length},'high');
  if(costs.length>1)report('INVOICE_COGS_JOURNAL_DUPLICATE','invoices',invoiceId,
   {invoice:i.invoiceNumber,count:costs.length},'high');
  const salesAndCorrections=related.filter(j=>['pos_invoice','invoice_correction'].includes(val(j).referenceType));
  const credited=salesAndCorrections.flatMap(lines).reduce((n,l)=>
   n+( ['4101','4102','4103','4201','2103','2104'].includes(String(l.accountCode))
    ?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
  const amount=cents(i.baseTotalAmount??i.totalAmount);
  if(i.isAccountingPosted&&amount!==null&&credited!==amount)
   report('INVOICE_REVENUE_MISMATCH','invoices',invoiceId,
    {invoice:i.invoiceNumber,total:money(amount),journal:money(credited)},'high');
  const payerId=i.counterpartyId||i.customerId;
  if(payerId&&!partiesById.has(payerId)&&!employeeIds.has(payerId))
   report('INVOICE_COUNTERPARTY_NOT_FOUND','invoices',invoiceId,
    {invoice:i.invoiceNumber,payerId},'high');
  if(!i.counterpartyType&&employeeIds.has(i.customerId)&&!verifiedEmployeeReclassification(i,related))
   report('INVOICE_EMPLOYEE_TYPE_IMPLICIT','invoices',invoiceId,
    {invoice:i.invoiceNumber,employeeId:i.customerId});
  for(const item of i.items||[]){
   if(item.itemId&&!inventoryIds.has(item.itemId)&&
      !['srv-delivery','srv-delivery-mobile'].includes(item.itemId))
    report('INVOICE_ITEM_NOT_FOUND','invoices',invoiceId,
     {invoice:i.invoiceNumber,itemId:item.itemId});
  }
  const physical=(i.items||[]).filter(x=>x.itemId&&
    !['srv-delivery','srv-delivery-mobile'].includes(x.itemId)&&
    !['services','copy_scan'].includes(x.category));
  if(i.isAccountingPosted===true&&physical.length&&costs.length===0){
   const linked=stockByInvoice.get(invoiceId)||[];
   if(verifiedZeroCostSnapshot(i,linked,costs))continue;
   const costFromStock=linked.reduce((n,row)=>n+Number(val(row).totalValue||0),0);
   report(linked.length&&Math.abs(costFromStock)<0.005?
    'ZERO_COST_PHYSICAL_INVOICE':'HISTORICAL_COGS_EVIDENCE_INCOMPLETE',
    'invoices',invoiceId,{invoice:i.invoiceNumber,physicalLines:physical.length,
    explicitStockMovements:linked.length,linkedStockCost:costFromStock});
  }
 }
 const treasuryMovements=new Map();
 for(const t of treasuries)for(const m of val(t).transactions||[]){
  if(m.referenceId){
   const arr=treasuryMovements.get(m.referenceId)||[];
   arr.push({treasury:t,movement:m});
   treasuryMovements.set(m.referenceId,arr);
  }
 }
 // An immediate purchase payment is part of the purchase journal, not a
 // second AP settlement. Verify the entire bundle before accepting it.
 const embedded=new Set();
 for(const prow of purchases){
  const p=val(prow),pid=id(prow),related=vouchers.filter(r=>val(r).relatedDocType==='purchase'&&val(r).relatedDocId===pid);
  if(!related.length)continue;
  const js=(journalsByReference.get(pid)||[]).filter(r=>val(r).referenceType==='purchase');
  if(js.length!==1)continue;
  const totalPaid=cents(p.basePaidAmount??Number(p.paidAmount||0)*Number(p.exchangeRate||1)),laterPaid=cents(p.paymentVoucherTotalBase??0);
  const paid=totalPaid===null||laterPaid===null||laterPaid<0?null:totalPaid-laterPaid;
  if(paid===null||paid<=0)continue;
  const amounts=new Map();let total=0,valid=true;
  for(const r of related){
   const v=val(r),vid=id(r),kind=v.paymentMethod==='cash'?'cash':'bank',code=kind==='cash'?'1101':'1102';
   const n=cents(v.baseAmount??v.amount),partyId=p.counterpartyId||p.supplierId;
   if(v.type!=='payment'||v.partyId!==partyId||v.postingVersion===2||v.employeePostingVersion===3||n===null||n<=0||amounts.has(code)||!['cash','bank_transfer','e_wallet','cheque'].includes(v.paymentMethod)||!(vid==='vch-'+pid+'-'+kind||pid.startsWith('pur-mini-')&&vid==='vch-mini-'+pid.slice(9)+'-'+kind)|| (journalsByReference.get(vid)||[]).length){valid=false;break}
   const legs=(treasuryMovements.get(pid)||[]).filter(({treasury,movement:m})=>val(treasury).accountCode===v.treasuryAccountCode&&m.voucherNumber===v.voucherNumber);
   if(legs.length!==1){valid=false;break}
   const {treasury,movement:m}=legs[0];
   if((val(treasury).type==='cash_box')!==(kind==='cash')||m.referenceType!=='purchase'||m.type!=='withdrawal'||cents(m.baseAmount)!==-n||cents(m.actualAmount??m.amount)!==cents(v.amount)||m.currency!==v.currency||Number(m.exchangeRate)!==Number(v.exchangeRate)){valid=false;break}
   amounts.set(code,n);total+=n;
  }
  const j=lines(js[0]);
  if(!valid||total!==paid||j.reduce((n,l)=>n+(cents(l.debit??0)||0)-(cents(l.credit??0)||0),0)!==0)continue;
  if(['1101','1102'].some(code=>j.filter(l=>l.accountCode===code).reduce((n,l)=>n+(cents(l.credit??0)||0)-(cents(l.debit??0)||0),0)!==(amounts.get(code)||0)))continue;
  for(const r of related){embedded.add(id(r));verifiedEmbeddedPurchaseVouchers.push({id:id(r),purchaseId:pid,amount:val(r).baseAmount??val(r).amount});}
 }
 // Embedded sales receipts require the exact source journal and treasury leg,
 // not a second receipt journal. Any unmatched or duplicated evidence stays flagged.
 for(const row of invoices){
  const i=val(row),iid=id(row);
  const related=vouchers.filter(r=>val(r).relatedDocType==='sale'&&val(r).relatedDocId===iid);
  if(!related.length||!iid.startsWith('inv-pos-'))continue;
  const js=(journalsByReference.get(iid)||[]).filter(r=>val(r).referenceType==='pos_invoice');
  if(js.length!==1)continue;
  const totals=new Map();let valid=true;
  for(const r of related){
   const v=val(r),vid=id(r),kind=v.paymentMethod==='cash'?'cash':'bank',code=kind==='cash'?'1101':'1102';
   const n=cents(v.baseAmount??v.amount);
   if(v.type!=='receipt'||v.partyId!==i.customerId||v.accountCode!=='4101'||v.currency!=='ILS'||Number(v.exchangeRate??1)!==1||n===null||n<=0||cents(v.amount)!==n||totals.has(code)||vid!=='vch-mini-'+iid.slice(8)+'-'+kind||(journalsByReference.get(vid)||[]).length){valid=false;break;}
   const legs=(treasuryMovements.get(iid)||[]).filter(({treasury,movement:m})=>val(treasury).accountCode===v.treasuryAccountCode&&m.id==='tx-mini-'+iid.slice(8)+'-'+kind&&m.referenceType==='sale');
   if(legs.length!==1){valid=false;break;}
   const {treasury,movement:m}=legs[0];
   if((val(treasury).type==='cash_box')!==(kind==='cash')||m.type!=='deposit'||m.currency!=='ILS'||cents(m.baseAmount)!==n||cents(m.amount)!==n){valid=false;break;}
   totals.set(code,n);
  }
  const j=lines(js[0]);
  if(!valid||j.reduce((n,l)=>n+(cents(l.debit??0)||0)-(cents(l.credit??0)||0),0)!==0)continue;
  if(['1101','1102'].some(code=>j.filter(l=>l.accountCode===code).reduce((n,l)=>n+(cents(l.debit??0)||0)-(cents(l.credit??0)||0),0)!==(totals.get(code)||0)))continue;
  for(const r of related)embedded.add(id(r));
 }
 // Invoice-revision receipt/payment evidence must match its exact correction
 // group and the signed change in the selected treasury. Never hide a missing ledger.
 for(const r of vouchers){
  const v=val(r),vid=id(r),iid=v.relatedDocId;
  if(v.relatedDocType!=='invoice_revision'||!iid||!invoicesById.has(iid)||(journalsByReference.get(vid)||[]).length)continue;
  const suffix='-'+v.treasuryAccountCode;
  if(!vid.startsWith('vch-revision-')||!vid.endsWith(suffix))continue;
  const command=vid.slice('vch-revision-'.length,-suffix.length),group='revision-'+command;
  const n=cents(v.baseAmount??v.amount),signed=v.type==='receipt'?n:v.type==='payment'?-n:null;
  if(n===null||n<=0||signed===null||v.currency!=='ILS'||Number(v.exchangeRate??1)!==1||cents(v.amount)!==n)continue;
  const legs=(treasuryMovements.get(iid)||[]).filter(({treasury,movement:m})=>val(treasury).accountCode===v.treasuryAccountCode&&m.id==='tt-'+command+suffix&&m.referenceType==='invoice'&&m.notes===group);
  const js=(journalsByReference.get(iid)||[]).filter(x=>val(x).referenceType==='invoice_correction'&&val(x).correctionGroupId===group&&val(x).correctionKind==='financial'&&val(x).approvedRevision===true&&val(x).internalCorrection===true);
  // A cross-party revision may have TWO authorized financial journals:
  // the debtor transfer and the settlement. The transfer is not a second
  // receipt. Require exact identities, debtor sides and party ownership.
  const settlements=js.filter(x=>!val(x).counterpartyTransfer);
  const transfers=js.filter(x=>!!val(x).counterpartyTransfer);
  if(legs.length!==1||settlements.length!==1||transfers.length>1)continue;
  if(transfers.length){
   const transfer=transfers[0],meta=val(transfer).counterpartyTransfer;
   const debtorCodes={customer:'1201',supplier:'2101',employee:'1104'};
   const from=debtorCodes[meta?.fromType],to=debtorCodes[meta?.toType],nTransfer=cents(meta?.outstandingTransferred);
   const transferLines=lines(transfer);
   if(id(transfer)!=='je-'+command+'-counterparty'||
      id(settlements[0])!=='je-'+command+'-financial'||
      !from||!to||from===to||nTransfer===null||nTransfer<=0||
      !meta?.fromId||!meta?.toId||v.partyId!==meta.toId||
      v.partyType!==meta.toType||v.accountCode!==to||
      transferLines.length!==2||
      transferLines.filter(l=>l.accountCode===to&&cents(l.debit??0)===nTransfer&&cents(l.credit??0)===0).length!==1||
      transferLines.filter(l=>l.accountCode===from&&cents(l.debit??0)===0&&cents(l.credit??0)===nTransfer).length!==1)continue;
  }
  const {treasury,movement:m}=legs[0],code=val(treasury).type==='cash_box'?'1101':'1102';
  if(m.type!==(signed>0?'deposit':'withdrawal')||cents(m.amount)!==n||Math.abs(cents(m.baseAmount))!==n||m.currency!=='ILS')continue;
  const siblings=vouchers.filter(x=>val(x).relatedDocType==='invoice_revision'&&val(x).relatedDocId===iid&&id(x).startsWith('vch-revision-'+command+'-')&&val(x).treasuryAccountCode===v.treasuryAccountCode);
  if(siblings.length!==1)continue;
  const ledger=lines(settlements[0]).filter(l=>l.accountCode===code).reduce((a,l)=>a+(cents(l.debit??0)||0)-(cents(l.credit??0)||0),0);
  if(ledger===signed)embedded.add(vid);
 }
 for(const vrow of vouchers){
  const v=val(vrow),voucherId=id(vrow),related=journalsByReference.get(voucherId)||[];
  let matched=related.filter(j=>val(j).referenceType===v.type);
  let movements=treasuryMovements.get(voucherId)||[];
  let routeJournals=matched;
  if(v.voucherRevisionHistory){
   try{
    const wrapped=r=>({record_id:id(r),value:val(r),version:r.version});
    const reversalJournal=related.filter(r=>val(r).referenceType==='voucher_reversal');
    const reversals=movements.filter(m=>m.movement.referenceType==='voucher_reversal');
    const reversed=v.status==='reversed';
    if((reversed?1:0)!==reversalJournal.length||(reversed?1:0)!==reversals.length)throw Error('REVERSAL_CARDINALITY');
    const sourceRows=[...new Map(movements.map(m=>[id(m.treasury),m.treasury])).values()].map(wrapped).map(r=>({...r,value:{...r.value,transactions:(r.value.transactions||[]).filter(t=>!(t.referenceId===voucherId&&t.referenceType==='voucher_reversal'))}}));
    const proof=proveAmendmentHistory(v,related.filter(r=>val(r).referenceType!=='voucher_reversal').map(wrapped),sourceRows);
    if(reversed){
     const rev=reversals[0],m=rev.movement,j=val(reversalJournal[0]),original=proof.original.value;
     const expected=original.lines.map(l=>({accountCode:l.accountCode,debit:cents(l.credit),credit:cents(l.debit),counterpartyId:l.counterpartyId,counterpartyType:l.counterpartyType}));
     const actual=lines(reversalJournal[0]).map(l=>({accountCode:l.accountCode,debit:cents(l.debit),credit:cents(l.credit),counterpartyId:l.counterpartyId,counterpartyType:l.counterpartyType}));
     if(m.originalTransactionId!==proof.current.tx.id||id(rev.treasury)!==proof.current.row.record_id||cents(m.baseAmount)!==-cents(proof.current.tx.baseAmount)||cents(m.amount)!==cents(v.amount)||m.currency!==(v.currency||'ILS')||j.reversesJournalId!==proof.original.record_id||JSON.stringify(actual)!==JSON.stringify(expected))throw Error('REVERSAL_EVIDENCE');
    }
    matched=[proof.original];routeJournals=matched;
    movements=[{treasury:proof.current.row,movement:proof.current.tx}];
   }catch(e){report('VOUCHER_AMENDMENT_CHAIN_INVALID','vouchers',voucherId,{voucher:v.voucherNumber,reason:e.message},'high');
     // Do not allow an invalid chain to masquerade as a valid original posting.
     matched=[];routeJournals=[];}
  }else if(Array.isArray(v.treasuryRevisionHistory)&&v.treasuryRevisionHistory.length){
   try{
    // Validate the complete original/correction graph, not a last-movement
    // heuristic. A reversed voucher is kept for historical audit.
    const wrapped=r=>({record_id:id(r),value:val(r),version:r.version});
    const reversalJournal=related.filter(r=>val(r).referenceType==='voucher_reversal');
    const reversals=movements.filter(m=>m.movement.referenceType==='voucher_reversal');
    const reversed=v.status==='reversed';
    if((reversed?1:0)!==reversalJournal.length||(reversed?1:0)!==reversals.length)throw Error('REVERSAL_CARDINALITY');
    const route=related.filter(r=>val(r).referenceType!=='voucher_reversal');
    const sourceRows=[...new Map(movements.map(m=>[id(m.treasury),m.treasury])).values()].map(wrapped).map(r=>({...r,value:{...r.value,transactions:(r.value.transactions||[]).filter(t=>!(t.referenceId===voucherId&&t.referenceType==='voucher_reversal'))}}));
    const proof=proveVoucherTreasuryRoute(v,sourceRows,route.map(wrapped));
    if(reversed){
     const rev=reversals[0],m=rev.movement,j=val(reversalJournal[0]),base=cents(v.baseAmount);
     const effectiveAmount=cents(proof.current.tx.baseAmount);
     const signed=lines(reversalJournal[0]).reduce((n,l)=>n+(['1101','1102'].includes(l.accountCode)?(cents(l.debit??0)||0)-(cents(l.credit??0)||0):0),0);
     if(m.originalTransactionId!==proof.current.tx.id||val(rev.treasury).accountCode!==v.treasuryAccountCode||
        cents(m.baseAmount)!==-effectiveAmount||cents(m.amount)!==cents(v.amount)||m.currency!==(v.currency||'ILS')||
        j.reversesJournalId!==proof.original.record_id||signed!==-effectiveAmount||base===null)
       throw Error('REVERSAL_EVIDENCE');
    }
    movements=[{treasury:proof.current.row,movement:proof.current.tx}];
    routeJournals=route;
   }catch(e){report('VOUCHER_TREASURY_CORRECTION_CHAIN_INVALID','vouchers',voucherId,{voucher:v.voucherNumber,reason:e.message},'high');}
  }
  if(matched.length!==1&&!embedded.has(voucherId))report('VOUCHER_JOURNAL_CARDINALITY','vouchers',voucherId,
   {voucher:v.voucherNumber,type:v.type,count:matched.length},'high');
  // A later supplier payment linked to a purchase is a NEW standalone
  // financial operation. A relatedDocId alone never proves a treasury leg.
  // Verified immediate purchase/sale/revision payments are already embedded
  // above and continue to use their original source-document evidence.
  const standaloneSupplierSettlement=v.type==='payment'&&
   v.partyType==='supplier'&&v.postingVersion===2;
  if(movements.length!==1&&(!v.relatedDocId||
   v.employeePostingVersion===3||standaloneSupplierSettlement)&&
   !embedded.has(voucherId))
   report('VOUCHER_TREASURY_CARDINALITY','vouchers',voucherId,
    {voucher:v.voucherNumber,count:movements.length},'high');
  // A balanced journal is NOT enough: the actual cash/bank movement must
  // match the voucher and the journal's liquid-account leg, in both native
  // and base currency. This is read-only; it never corrects a stored amount.
  const customerReceipt=v.type==='receipt'&&v.accountCode==='1201'&&
   v.employeePostingVersion!==3&&v.expensePostingVersion!==1;
  const supplierPayment=standaloneSupplierSettlement;
  if((customerReceipt||supplierPayment)&&!embedded.has(voucherId)&&
   matched.length===1&&movements.length===1){
   const {treasury,movement:m}=movements[0];
   const expectedNative=cents(v.amount);
   const bookAmount=cents(supplierPayment?
    (v.cashBookAmount??v.baseAmount??v.amount):(v.baseAmount??v.amount));
   const actualNative=cents(m.actualAmount??m.amount);
   const actualBook=cents(m.baseAmount);
   const direction=customerReceipt?1:-1;
   const cashLedgerCode=val(treasury).type==='cash_box'?'1101':'1102';
   const journalBook=routeJournals.flatMap(lines).reduce((n,l)=>l.accountCode===cashLedgerCode?
    n+(cents(l.debit??0)||0)-(cents(l.credit??0)||0):n,0);
   if(expectedNative===null||expectedNative<=0||bookAmount===null||
      bookAmount<=0||actualNative!==expectedNative||
      actualBook!==direction*bookAmount||
      m.type!==(customerReceipt?'deposit':'withdrawal')||
      m.referenceType!==v.type||m.referenceId!==voucherId||
      m.currency!==(v.currency||'ILS')||
      Number(m.exchangeRate)!==Number(v.exchangeRate??1)||
      val(treasury).accountCode!==v.treasuryAccountCode||
      journalBook!==direction*bookAmount)
    report('VOUCHER_TREASURY_POSTING_MISMATCH','vouchers',voucherId,{
     voucher:v.voucherNumber,expectedNative:expectedNative===null?null:money(expectedNative),
     postedNative:actualNative===null?null:money(actualNative),
     expectedBook:bookAmount===null?null:money(direction*bookAmount),
     postedBook:actualBook===null?null:money(actualBook),
     journalBook:money(journalBook),treasury:val(treasury).accountCode},'high');
   // A GL journal can balance yet allocate the receivable/payable to an
   // unrelated party. Verify explicit party attribution when it is recorded.
   const subledger=customerReceipt?'1201':'2101';
   const owners=lines(matched[0]).filter(l=>l.accountCode===subledger&&l.counterpartyId);
   if(owners.some(l=>l.counterpartyId!==v.partyId))
    report('VOUCHER_PARTY_ALLOCATION_MISMATCH','vouchers',voucherId,
     {voucher:v.voucherNumber,expectedPartyId:v.partyId,
      journalPartyIds:[...new Set(owners.map(l=>l.counterpartyId))]},'high');
  }
  const amount=cents(v.baseAmount??v.amount);
  if(v.type==='receipt'&&v.employeePostingVersion!==3&&v.expensePostingVersion!==1&&matched.length===1&&amount!==null){
   const ar=lines(matched[0]).reduce((n,l)=>n+
    (l.accountCode==='1201'?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   const discount=cents(v.baseDiscountAmount??((v.discountAmount||0)*(v.exchangeRate||1)));
   const discountDebit=lines(matched[0]).reduce((n,l)=>n+(l.accountCode==='5299'?(cents(l.debit??0)||0)-(cents(l.credit??0)||0):0),0);
   const relief=cents(v.receivableReliefBase??v.baseAmount??v.amount);
   const fxNet=lines(matched[0]).reduce((n,l)=>n+(['4198','5298'].includes(l.accountCode)?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   if(discount===null||discount<0||relief===null||discountDebit!==discount||ar!==relief+discount||fxNet!==amount-relief)report('RECEIPT_AR_MISMATCH','vouchers',voucherId,
    {voucher:v.voucherNumber,amount:money(amount),discount:discount===null?null:money(discount),arCredit:money(ar)},'high');
  }
  if(v.type==='payment'&&v.partyType==='supplier'&&matched.length===1&&amount!==null){
   const discount=cents(v.baseDiscountAmount??((v.discountAmount||0)*(v.exchangeRate||1)));
   const ap=lines(matched[0]).reduce((n,l)=>n+(l.accountCode==='2101'?(cents(l.debit??0)||0)-(cents(l.credit??0)||0):0),0);
   const earned=lines(matched[0]).reduce((n,l)=>n+(l.accountCode==='4299'?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   const cash=lines(matched[0]).reduce((n,l)=>n+(['1101','1102'].includes(l.accountCode)?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   const relief=cents(v.payableReliefBase??v.baseAmount??v.amount),book=cents(v.cashBookAmount??v.baseAmount??v.amount);
   const fxNet=lines(matched[0]).reduce((n,l)=>n+(['4198','5298'].includes(l.accountCode)?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   if(discount===null||discount<0||relief===null||book===null||ap!==relief+discount||earned!==discount||cash!==book||fxNet!==relief-book)report('PAYMENT_SETTLEMENT_MISMATCH','vouchers',voucherId,{voucher:v.voucherNumber,amount:money(amount),discount:discount===null?null:money(discount),apDebit:money(ap),cashCredit:money(cash),discountCredit:money(earned)},'high');
  }
  if(v.partyId&&v.partyId!=='payroll-batch'&&
    !partiesById.has(v.partyId)&&!employeeIds.has(v.partyId))
   report('VOUCHER_PARTY_MISSING','vouchers',voucherId,
    {voucher:v.voucherNumber,partyId:v.partyId},'high');
  if(v.treasuryAccountCode&&!treasuryByCode.has(v.treasuryAccountCode))
   report('VOUCHER_TREASURY_MISSING','vouchers',voucherId,
    {voucher:v.voucherNumber,treasury:v.treasuryAccountCode},'high');
 }
 // Individual customer-card reconciliation is allowed only when complete
 // invoice, receipt and treasury evidence exists, with no competing document
 // types or parent/child allocations. Never substitute the customer cache as
 // proof of cash payments, and never treat a negative balance as an error.
 const receiptsByParty=new Map(),invoicesByParty=new Map();
 for(const r of invoices){
  const i=val(r),key=i.customerId;
  if(key){const a=invoicesByParty.get(key)||[];a.push(r);invoicesByParty.set(key,a)}
 }
 for(const r of vouchers){
  const v=val(r),key=v.partyId;
  if(key){const a=receiptsByParty.get(key)||[];a.push(r);receiptsByParty.set(key,a)}
 }
 const external=[...read('purchases'),...read('purchaseReturns'),
  ...read('salesReturns'),...read('debtClearings'),...read('expenses')];
 for(const row of parties){
  const p=val(row),pid=id(row);
  if(p.type!=='customer'||p.code==='CUST-0001'||p.isSubCustomer||
    Number(p.openingBalance||0)!==0||p.payments?.length||
    p.receiptHistory?.length||p.paymentHistory?.length||
    parties.some(ch=>val(ch).isSubCustomer&&
      (val(ch).parentPartyId===pid||val(ch).parentCustomerId===pid))||
    external.some(d=>['partyId','customerId','supplierId','counterpartyId'].some(k=>val(d)[k]===pid))||
    read('printOrders').some(d=>val(d).customerId===pid))continue;
  const owned=invoicesByParty.get(pid)||[];
  if(!owned.length)continue;
  let due=0,verified=true;
  for(const r of owned){
   const i=val(r),v=cents(i.baseTotalAmount??i.totalAmount);
   if(i.isAccountingPosted!==true||i.subCustomerId||i.counterpartyType&&i.counterpartyType!=='customer'||
     ![undefined,'ILS','₪'].includes(i.currency)||Number(i.exchangeRate||1)!==1||
     v===null||v<0||cents(i.remainingAmount)!==v||
     Number(i.paidAmount||0)!==0||Number(i.basePaidAmount||0)!==0){verified=false;break}
   const matched=(journalsByReference.get(id(r))||[]).filter(j=>
     ['pos_invoice','invoice_correction'].includes(val(j).referenceType));
   if(matched.filter(j=>val(j).referenceType==='pos_invoice').length!==1){verified=false;break}
   const ar=matched.flatMap(lines).reduce((n,l)=>n+
     (l.accountCode==='1201'?(cents(l.debit??0)||0)-(cents(l.credit??0)||0):0),0);
   if(ar!==v){verified=false;break}
   due+=v;
  }
  if(!verified)continue;
  for(const r of receiptsByParty.get(pid)||[]){
   const v=val(r),amount=cents(v.baseAmount??v.amount);
   if(v.type!=='receipt'||v.status==='reversed'||v.relatedDocId||v.referenceInvoiceId||v.subCustomerId||
     ![undefined,'ILS'].includes(v.currency)||Number(v.exchangeRate||1)!==1||
     amount===null||amount<=0){verified=false;break}
   const matched=(journalsByReference.get(id(r))||[]).filter(j=>val(j).referenceType==='receipt');
   if(matched.length!==1){verified=false;break}
   const ar=lines(matched[0]).reduce((n,l)=>n+
    (l.accountCode==='1201'?(cents(l.credit??0)||0)-(cents(l.debit??0)||0):0),0);
   const discount=cents(v.baseDiscountAmount??((v.discountAmount||0)*(v.exchangeRate||1)));
   const discountDebit=lines(matched[0]).reduce((n,l)=>n+(l.accountCode==='5299'?(cents(l.debit??0)||0)-(cents(l.credit??0)||0):0),0);
   if(discount===null||discount<0||discountDebit!==discount||ar!==amount+discount){verified=false;break}
   const tx=treasuryMovements.get(id(r))||[];
   if(tx.length!==1||val(tx[0].treasury).accountCode!==v.treasuryAccountCode||
     cents(tx[0].movement.baseAmount??tx[0].movement.amount)!==amount){verified=false;break}
   due-=amount+discount;
  }
  if(!verified)continue;
  const stored=cents(p.balance);
  if(stored!==null&&stored!==due)report('CUSTOMER_CARD_DISCREPANCY','parties',pid,
   {code:p.code,stored:money(stored),fromPostedDocuments:money(due),
    diff:money(stored-due),sourceInvoices:owned.length,
    sourceReceipts:(receiptsByParty.get(pid)||[]).length},'high');
 }
 for(const r of purchases){
  const v=val(r),pid=v.supplierId||v.counterpartyId;
  if(pid&&!partiesById.has(pid))report('PURCHASE_SUPPLIER_NOT_FOUND','purchases',id(r),pid,'high');
  if(!journalsByReference.get(id(r))?.some(j=>val(j).referenceType==='purchase'))
   report('PURCHASE_JOURNAL_NOT_FOUND','purchases',id(r),v.invoiceNumber,'high');
 }
 for(const r of expenses){
  const v=val(r);
  if(v.expensePostingVersion===1){
   const gross=cents(v.baseAmount),cashPaid=(v.settlements||[]).reduce((n,x)=>n+(cents(x.baseAmount)||0),0),clearingEvents=v.expenseClearings||[];
   let cleared=0,nativeCleared=0;
   for(const x of clearingEvents){
    const c=read('debtClearings').find(r=>id(r)===x.id),doc=val(c),js=journalsByReference.get(x.id)||[],sign=x.reversesId?-1:1,n=cents(x.baseAmount),native=cents(x.amount);
    const original=x.reversesId?clearingEvents.find(z=>z.id===x.reversesId&&!z.reversesId):null;
    if(!c||doc.targetType!=='expense'||doc.targetId!==v.id||doc.sourceType!=='customer'||doc.balanceSide!==(sign===1?'debit':'credit')||cents(doc.amount)!==n||cents(doc.expenseNativeAmount)!==native||doc.expenseCurrency!==x.currency||x.currency!==(v.currency||'ILS')||doc.reversesId!==x.reversesId||n===null||n<=0||native===null||native<=0||js.length!==1||lines(js[0]).filter(l=>l.accountCode==='2190'&&l.counterpartyId===v.id).reduce((sum,l)=>sum+(cents(l.debit??0)||0)-(cents(l.credit??0)||0),0)!==sign*n||(x.reversesId&&(!original||original.amount!==x.amount||original.baseAmount!==x.baseAmount||clearingEvents.filter(z=>z.reversesId===x.reversesId).length!==1)))report('EXPENSE_CLEARING_EVIDENCE_MISSING','expenses',id(r),x.id,'high');
    cleared+=sign*(n||0);nativeCleared+=sign*(native||0);
   }
   const paid=cashPaid+cleared;
   if(clearingEvents.length&&cents(v.paidAmount)!==(v.settlements||[]).reduce((n,x)=>n+(cents(x.amount)||0),0)+nativeCleared)report('EXPENSE_CLEARING_NATIVE_BALANCE_MISMATCH','expenses',id(r),v.journalEntryId,'high');
   if(gross===null||paid>gross||paid!==cents(v.basePaidAmount)||cents(v.baseRemainingAmount)!==(v.status==='reversed'?0:gross-paid))report('EXPENSE_SETTLEMENT_BALANCE_MISMATCH','expenses',id(r),v.journalEntryId,'high');
   for(const st of v.settlements||[]){
    const voucher=vouchers.find(x=>id(x)===st.id);
    if(!voucher||val(voucher).relatedDocId!==v.id||cents(val(voucher).amount)!==cents(st.amount)||cents(val(voucher).baseAmount)!==cents(st.actualBaseAmount??st.baseAmount)||val(voucher).currency!==v.currency)report('EXPENSE_SETTLEMENT_EVIDENCE_MISSING','expenses',id(r),st.id,'high');
   }
  }
  if(!journalsByReference.get(id(r))?.some(j=>val(j).referenceType==='expense'))
   report('EXPENSE_JOURNAL_NOT_FOUND','expenses',id(r),v.description,'high');
 }
 for(const r of payrolls){
  const v=val(r);
  if(v.status!=='approved')continue;
  const ref=v.voucherNumber;
  if(v.employeePostingVersion===3){
   const posted=journalsByReference.get('salary-'+v.id)||[];
   if(posted.length!==1)report('PAYROLL_JOURNAL_MISSING','payrollSheets',id(r),ref,'high');
   const recovered=(v.items||[]).filter(i=>i.isIncluded).flatMap(i=>i.advanceAllocations||[]);
   for(const allocation of recovered){
    const a=advances.find(a=>id(a)===allocation.advanceId);
    if(!a||!(val(a).recoveryEntries||[]).some(e=>e.kind==='payroll'&&e.payrollSheetId===v.id&&e.amount===allocation.amount))report('PAYROLL_ADVANCE_ALLOCATION_MISSING','payrollSheets',id(r),allocation.advanceId,'high');
   }
  }
  if(!v.items?.length)report('PAYROLL_APPROVED_WITHOUT_ITEMS','payrollSheets',id(r),ref,'high');
  for(const entry of v.items||[]){
   if(entry.isIncluded&&!employeeIds.has(entry.employeeId))
    report('PAYROLL_EMPLOYEE_MISSING','payrollSheets',id(r),entry.employeeId,'high');
  }
  if((!v.voucherNumber&&!(v.employeePostingVersion===3&&v.totalNet===0))||!v.disbursedAt)
   report('APPROVED_PAYROLL_WITHOUT_PAYMENT_EVIDENCE','payrollSheets',id(r),ref,'high');
 }
 for(const [name,rows] of [['employeeAdvances',advances],['employeeDeductions',deductions],['employeeIncentives',incentives]]){
  for(const r of rows)if(!employeeIds.has(val(r).employeeId))
   report('EMPLOYEE_ADJUSTMENT_OWNER_MISSING',name,id(r),val(r).employeeId,'high');
 }
 for(const row of advances){
  const a=val(row);if(a.employeePostingVersion!==3)continue;
  const entries=a.recoveryEntries||[],recovered=entries.reduce((n,e)=>n+(cents(e.amount)||0),0),original=cents(a.amount)||0;
  if(recovered<0||recovered>original||cents(a.recoveredAmount)!==recovered||cents(a.remainingAmount)!==(a.disbursedImmediately?original-recovered:0)||new Set(entries.map(e=>e.id)).size!==entries.length)report('ADVANCE_RECOVERY_BALANCE_MISMATCH','employeeAdvances',id(row),{recovered:money(recovered)},'high');
  if(a.disbursedImmediately){
   const v=vouchers.find(v=>val(v).relatedDocType==='employee_advance'&&val(v).relatedDocId===a.id);
   if(!v||cents(val(v).amount)!==original)report('ADVANCE_DISBURSEMENT_VOUCHER_MISSING','employeeAdvances',id(row),a.voucherNumber,'high');
  }
 }
 // Reconcile control accounts with the actual party cards, independently
 // of the journal-balance check. Opening balances can be absent from GL
 // while every posted journal is individually balanced.
 if(Array.isArray(data.parties)&&Array.isArray(data.accounts)){
  const live=parties.map(val).filter(p=>!p._deleted);
  if(live.some(p=>p.type==='both'&&Number(p.balance||0)!==0))
   report('PARTY_CONTROL_CLASSIFICATION_REVIEW','parties','both',{reason:'Nonzero dual-role balance requires explicit allocation'},'review');
  else for(const [code,type,sign] of [['1201','customer',1],['2101','supplier',-1]]){
   const a=accountsByCode.get(code),ps=live.filter(p=>p.type===type);
   if(!a||ps.some(p=>cents(p.balance)===null)||cents(val(a).balance)===null)continue;
   const cardTotal=ps.reduce((n,p)=>n+cents(p.balance),0)*sign,ledger=cents(val(a).balance);
   if(cardTotal!==ledger)report('PARTY_CONTROL_ACCOUNT_MISMATCH','accounts',id(a),{code,type,partyTotal:money(cardTotal),ledgerBalance:money(ledger),difference:money(cardTotal-ledger)},'high');
  }
 }
 const byType={},byLevel={};
 for(const p of problems){byType[p.kind]=(byType[p.kind]||0)+1;byLevel[p.level]=(byLevel[p.level]||0)+1;}
 return {counts:{invoices:invoices.length,journals:journals.length,stock:stock.length,
  parties:parties.length,vouchers:vouchers.length,treasuries:treasuries.length,
  employees:employees.length,payrolls:payrolls.length,purchases:purchases.length,
  expenses:expenses.length},verifiedEmbeddedPurchaseVouchers,issueCount:problems.length,byType,byLevel,problems};
}

