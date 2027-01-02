import {isDeepStrictEqual} from 'node:util';
import {InputError,validateJournal,validId} from './sync-domain.mjs';
import {proveVoucherTreasuryRoute,verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';
import {isInvoicePaymentEvidence} from './invoice-payment-evidence.compiled.mjs';
import {voucherMoney,moneyEffects,validRate,convert,paymentBook,currencySymbol,linkedId} from './voucher-amendment-money.mjs';
import {FX_GAIN_NAME,FX_LOSS_NAME} from './linked-receipt-fx.mjs';
import {planLinkedAmendment} from './voucher-amendment-linked.mjs';

// Planning only. This module deliberately has no database or sync writes.
// The integration must lock all source rows, enforce period/branch policy,
// record a command receipt, validate the new evidence graph and commit once.
const fail=(code,status=409)=>{throw new InputError('VOUCHER_AMEND_'+code,status);};
const minor=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>1e-5)fail('MONEY_INVALID',422);
 return Math.round(n*100);
};
const money=n=>n/100;
const date=v=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||
    !Number.isFinite(Date.parse(v+'T00:00:00Z'))||
    new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail('DATE_INVALID',422);
 return v;
};
const one=(rows,fn,code)=>{
 const found=rows.filter(fn);if(found.length!==1)fail(code);return found[0];
};
const rowOK=r=>r?.value&&validId(r.record_id)&&Number.isSafeInteger(Number(r.version))&&Number(r.version)>0&&!r.value._deleted&&!r.value.deletedAt;
const ledger=c=>c==='CASH-1101'?'1101':'1102';
const signed=l=>minor(l.debit)-minor(l.credit);
const cashDirection=t=>t==='receipt'?1:-1;
const validCode=c=>typeof c==='string'&&/^CASH-\d{4,}$/.test(c);
const add=(m,k,n)=>{
 const total=(m.get(k)||0)+n;if(!Number.isSafeInteger(total))fail('MONEY_INVALID');
 m.set(k,total);
};
const asObject=m=>Object.fromEntries([...m].map(([k,v])=>[k,money(v)]));
const note=v=>{
 if(typeof v!=='string'||v.length>1000)fail('TEXT_INVALID',422);return v.trim();
};
const accountKind={1101:'asset',1102:'asset',1201:'asset',2101:'liability',5299:'expense',4299:'revenue',4198:'revenue',5298:'expense'};
const special=v=>isInvoicePaymentEvidence(v)||((v.relatedDocId||v.relatedDocType||v.referenceInvoiceId)&&!linkedId(v))||
 v.workshopOrderId||v.workshopAdvanceVersion||v.employeeId||v.employeePostingVersion||
 v.expensePostingVersion||v.expensePaymentOrigin||v.paymentPurpose||v.chequeNumber&&v.paymentMethod!=='cheque'||
 v.reversalCommandId||v.status==='reversed'||v.reversedAt||
 v.subCustomerId||v.subCustomerName;
function proveParty(rows,id,type){
 const r=one(rows,x=>rowOK(x)&&x.record_id===id&&x.value.id===id,'PARTY_NOT_PROVEN');
 if(r.value.isSubCustomer||r.value.status==='inactive'||![type,'both'].includes(r.value.type)||
    typeof r.value.name!=='string'||!r.value.name.trim())fail('PARTY_NOT_PROVEN');
 if(r.record_id==='pt-cash-supplier'||r.record_id==='pt-cust-1'||['CUST-0001','SUPP-0001'].includes(r.value.code))fail('PERMANENT_CASH_PARTY_REQUIRES_DOMAIN_REVISION');
 minor(r.value.balance);return r;
}
function makeLine(account,amount,partyId,partyType){
 const line={accountCode:account.code,accountName:account.name,debit:money(Math.max(amount,0)),
  credit:money(Math.max(-amount,0))};
 if(partyId){line.counterpartyId=partyId;line.counterpartyType=partyType;}
 return line;
}
function reverseLine(l){
 const out={...l,debit:l.credit,credit:l.debit};
 if(l.debitMinor!==undefined||l.creditMinor!==undefined){
  out.debitMinor=l.creditMinor??minor(l.credit);
  out.creditMinor=l.debitMinor??minor(l.debit);
 }
 return out;
}

// Snapshot only financial facts, never a recursively nested voucher history.
export function amendmentFacts(v){
 const keys=['id','type','voucherNumber','date','partyId','partyType','partyName','amount','baseAmount',
  'discountAmount','baseDiscountAmount','currency','exchangeRate','accountCode','treasuryAccountCode','paymentMethod',
  'cashBookAmount','receivableReliefBase','payableReliefBase','fxRealizedAmount','treasuryRevisionHistory',
  'referenceInvoiceId','relatedDocId','relatedDocType','fxLinkedReceiptVersion','fxLinkedPaymentVersion','chequeNumber','chequeBank','chequeDueDate','chequeCorrectionReference'];
 return Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));
}
const sameFacts=(a,b)=>isDeepStrictEqual(amendmentFacts(a),amendmentFacts(b));
const journalMatches=(j,v)=>{
 const expected=moneyEffects(v);
 if(j.referenceId!==v.id||j.date!==v.date||j.lines.length!==expected.size||
    new Set(j.lines.map(l=>l.accountCode)).size!==expected.size||
    j.lines.some(l=>expected.get(l.accountCode)!==signed(l)||
      l.accountCode===v.accountCode&&(l.counterpartyId!==v.partyId||
       l.counterpartyType!==undefined&&l.counterpartyType!==(v.partyType??'customer'))))
  fail('REPLACEMENT_LEDGER_NOT_PROVEN');
 validateJournal(j);
};
const movementMatches=(m,v)=>{
 const t=m.tx,s=cashDirection(v.type),f=voucherMoney(v);
 if(t.referenceId!==v.id||t.voucherNumber!==v.voucherNumber||t.referenceType!==v.type||
    t.date!==v.date||m.row.value.accountCode!==v.treasuryAccountCode||t.treasuryId!==m.row.record_id||
    (t.currency||'ILS')!==f.currency||Number(t.exchangeRate??1)!==f.rate||minor(t.amount)!==f.native||
    minor(t.baseAmount)!==s*f.book||t.actualBaseAmount!==undefined&&minor(t.actualBaseAmount)!==s*f.base||t.type!==(s>0?'deposit':'withdrawal'))fail('REPLACEMENT_MOVEMENT_NOT_PROVEN');
};

/** Verify the complete immutable graph. The first revision cancels the
 * legacy route, subsequent revisions cancel only the last effective post.
 * Missing, duplicate or unrecognized evidence is never silently ignored. */
export function proveAmendmentHistory(v,journalRows,treasuryRows){
 const history=v.voucherRevisionHistory;
 if(!Array.isArray(history)||!history.length||history.length>100)fail('HISTORY_NOT_PROVEN');
 const related=treasuryRows.flatMap(row=>(row.value.transactions||[]).filter(t=>t.referenceId===v.id).map(tx=>({row,tx})));
 if(new Set(related.map(x=>x.tx.id)).size!==related.length||new Set(journalRows.map(r=>r.record_id)).size!==journalRows.length)
  fail('HISTORY_NOT_PROVEN');
 const usedJ=new Set(),usedT=new Set();
 const pickJ=id=>{const r=one(journalRows,x=>rowOK(x)&&x.record_id===id&&x.value.id===id,'HISTORY_JOURNAL_MISSING');
  if(usedJ.has(id))fail('HISTORY_DUPLICATE');usedJ.add(id);return r;};
 const pickT=id=>{const r=one(related,x=>rowOK(x.row)&&x.tx.id===id,'HISTORY_MOVEMENT_MISSING');
  if(usedT.has(id))fail('HISTORY_DUPLICATE');usedT.add(id);return r;};
 let prev,activeJ,activeT;
 for(const h of history){
  if(!h||!/^vam-[a-zA-Z0-9-]{1,100}$/.test(h.commandId||'')||!h.before||!h.after||
     h.before.id!==v.id||h.after.id!==v.id||h.before.type!==v.type||h.after.type!==v.type||
     h.before.voucherNumber!==v.voucherNumber||h.after.voucherNumber!==v.voucherNumber||
     (prev&&!sameFacts(prev,h.before)))fail('HISTORY_NOT_PROVEN');
  let sourcesJ,sourcesT;
  if(!prev){
   const legacyJ=journalRows.filter(r=>r.value.referenceType!== 'voucher_amendment');
   const legacyTreasury=treasuryRows.map(r=>({...r,value:{...r.value,transactions:(r.value.transactions||[]).filter(t=>!t.amendmentId)}}));
   const route=proveVoucherTreasuryRoute(h.before,legacyTreasury,legacyJ);
   const initial={...h.before,treasuryAccountCode:route.historical[0]?.from??h.before.treasuryAccountCode};
   // Legacy treasury route journals use their recording date. The original
   // posting must still have the correct signed counterparty lines.
   journalMatches(route.original.value,initial);
   sourcesJ=legacyJ.map(r=>pickJ(r.record_id));
   sourcesT=related.filter(x=>!x.tx.amendmentId).map(x=>pickT(x.tx.id));
  }else{sourcesJ=[activeJ];sourcesT=[activeT];}
  if(!Array.isArray(h.reversesJournalIds)||!Array.isArray(h.reversesTransactionIds)||
     !isDeepStrictEqual([...h.reversesJournalIds].sort(),sourcesJ.map(r=>r.record_id).sort())||
     !isDeepStrictEqual([...h.reversesTransactionIds].sort(),sourcesT.map(r=>r.tx.id).sort()))fail('HISTORY_NOT_PROVEN');
  for(const [i,id] of h.reversesJournalIds.entries()){
   const original=sourcesJ.find(r=>r.record_id===id).value;
   const rev=pickJ('je-vam-undo-'+h.commandId+'-'+i).value;
   if(rev.referenceType!=='voucher_amendment'||rev.amendmentId!==h.commandId||rev.referenceId!==v.id||
      rev.reversesJournalId!==id||rev.date!==original.date||!isDeepStrictEqual(rev.lines,original.lines.map(reverseLine)))fail('HISTORY_REVERSAL_NOT_PROVEN');
   validateJournal(rev);
  }
  for(const [i,id] of h.reversesTransactionIds.entries()){
   const original=sourcesT.find(r=>r.tx.id===id),rev=pickT('tx-vam-undo-'+h.commandId+'-'+i);
   if(rev.tx.referenceType!=='voucher_amendment'||rev.tx.amendmentId!==h.commandId||rev.tx.originalTransactionId!==id||
      rev.row.record_id!==original.row.record_id||rev.tx.date!==original.tx.date||
      rev.tx.type===(original.tx.type)||(rev.tx.currency||'ILS')!==(original.tx.currency||'ILS')||minor(rev.tx.amount)!==minor(original.tx.amount)||
      minor(rev.tx.baseAmount)!==-minor(original.tx.baseAmount))fail('HISTORY_REVERSAL_NOT_PROVEN');
  }
  activeJ=pickJ('je-vam-post-'+h.commandId);activeT=pickT('tx-vam-post-'+h.commandId);
  if(activeJ.value.referenceType!=='voucher_amendment'||activeJ.value.amendmentId!==h.commandId||
     activeT.tx.amendmentId!==h.commandId)fail('HISTORY_NOT_PROVEN');
  journalMatches(activeJ.value,h.after);movementMatches(activeT,h.after);prev=h.after;
 }
 if(!sameFacts(prev,v)||usedJ.size!==journalRows.length||usedT.size!==related.length)fail('HISTORY_NOT_PROVEN');
 return {original:activeJ,current:activeT,historical:[],sourceJournals:[activeJ],sourceTransactions:[activeT]};
}

/** Prove the full initial/routing history and prepare immutable compensation
 * entries for an evidenced receipt or payment. FX and linked allocations
 * must prove native cash, carrying value and the source document separately.
 * A direct cleared cheque requires a bank correction reference and unique
 * identity; register/lifecycle cheques and other special domains stay blocked.
 * No input objects or persisted records are modified. */
export function planVoucherAmendment({voucherRow,journalRows,treasuryRows,partyRows,accountRows,request,actor,now,linkedContext=null,chequeContext=null}){
 const v=voucherRow?.value;
 if(!rowOK(voucherRow)||v.id!==voucherRow.record_id||!['receipt','payment'].includes(v.type)||
    !(v.type==='receipt'?/^RCT-[0-9-]+$/:/^PAY-[0-9-]+$/).test(v.voucherNumber||'')||special(v))fail('DOMAIN_REVISION_REQUIRED');
 if(!validId(actor)||!Number.isFinite(Date.parse(now))||
    !/^vam-[a-zA-Z0-9-]{1,100}$/.test(request?.commandId||'')||
    request.voucherId!==v.id||!Number.isSafeInteger(request.expectedVersion)||
    request.expectedVersion!==Number(voucherRow.version))fail('VERSION_OR_REQUEST_INVALID');
 const patch=request.patch;
 const fieldSet=new Set(['amount','discountAmount','date','partyId','partyType','treasuryAccountCode','description','paymentNotes','transferReference','currency','exchangeRate','chequeCorrectionReference']);
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!fieldSet.has(k)||patch[k]===null))fail('FIELDS_INVALID',422);
 const cheque=v.paymentMethod==='cheque';
 if(!cheque&&patch.chequeCorrectionReference!==undefined)fail('CHEQUE_PROOF_INVALID',422);
 if(cheque&&(!chequeContext||chequeContext.registerMatches!==0||chequeContext.voucherMatches!==1||
  typeof v.chequeNumber!=='string'||!v.chequeNumber.trim()||typeof v.chequeBank!=='string'||!v.chequeBank.trim()||!v.chequeDueDate||v.chequeDueDate>v.date||
  typeof (v.transferReference||v.receiptNumber||v.paymentNotes)!=='string'||!(v.transferReference||v.receiptNumber||v.paymentNotes).trim()||typeof patch.chequeCorrectionReference!=='string'||!patch.chequeCorrectionReference.trim()||
  patch.chequeCorrectionReference.trim().length<4||
  [v.chequeCorrectionReference,v.transferReference,v.receiptNumber,v.paymentNotes,...(Array.isArray(v.voucherRevisionHistory)?v.voucherRevisionHistory.map(h=>h.after?.chequeCorrectionReference):[])].some(r=>typeof r==='string'&&r.trim()===patch.chequeCorrectionReference.trim())))
   fail('CHEQUE_CLEARANCE_REVIEW_REQUIRED');
 const old=voucherMoney(v),oldAmount=old.native,oldDiscount=old.discount;
 const amount=minor(patch.amount??v.amount),discount=minor(patch.discountAmount??v.discountAmount??0);
 const currency=patch.currency??old.currency,rate=validRate(currency,patch.exchangeRate??old.rate);
 const base=convert(amount,rate),discountBase=convert(discount,rate);
 if(amount<=0||discount<0||base<=0||!Number.isSafeInteger(base+discountBase))fail('MONEY_INVALID',422);
 if(v.type==='payment'&&(patch.partyType??v.partyType)==='customer'&&currency!=='ILS')fail('DOMAIN_REVISION_REQUIRED');
 const partyType=patch.partyType??v.partyType??(v.type==='receipt'?'customer':undefined);
 const oldPartyType=v.partyType??(v.type==='receipt'?'customer':undefined);
 const oldParty=proveParty(partyRows,v.partyId,oldPartyType);
 const party=proveParty(partyRows,patch.partyId??v.partyId,partyType);
 const oldCode=v.treasuryAccountCode,newCode=patch.treasuryAccountCode??oldCode;
 if(!validCode(oldCode)||!validCode(newCode)||!['cash','bank_transfer','e_wallet','card','pos','electronic','cheque'].includes(v.paymentMethod))fail('ROUTE_INVALID');
 const target=one(treasuryRows,r=>rowOK(r)&&r.value.accountCode===newCode,'TARGET_NOT_UNIQUE');
 if(target.value.status!=='active'||(target.value.type==='cash_box')!==(newCode==='CASH-1101')||
    target.value.type!=='cash_box'&&target.value.currency&&target.value.currency!==currency)fail('TARGET_INVALID');
 const route=v.voucherRevisionHistory?proveAmendmentHistory(v,journalRows,treasuryRows):proveVoucherTreasuryRoute(v,treasuryRows,journalRows);
 const {original,current,historical}=route;
 const sourceJournals=route.sourceJournals??journalRows;
 const sourceTransactions=route.sourceTransactions??treasuryRows.flatMap(row=>(row.value.transactions||[]).filter(tx=>tx.referenceId===v.id).map(tx=>({row,tx})));
 const initialCode=historical[0]?.from??oldCode;
 if(!historical.length)movementMatches(current,v);
 if(cheque&&(historical.length||current.tx.paymentMethod!=='cheque'))fail('CHEQUE_CLEARANCE_REVIEW_REQUIRED');
 else if(current.tx.date!==v.date)fail('REPLACEMENT_MOVEMENT_NOT_PROVEN');
 const oldAccount=oldPartyType==='supplier'?'2101':'1201';
 if(v.accountCode!==oldAccount||original.value.id!==original.record_id)fail('ORIGINAL_LEDGER_NOT_PROVEN');
 try{journalMatches(original.value,{...v,treasuryAccountCode:initialCode})}
 catch(e){fail('ORIGINAL_LEDGER_NOT_PROVEN: '+e.message);}
 const newDate=date(patch.date??v.date);
 if(cheque&&(target.value.type!=='bank_account'||newDate<date(v.chequeDueDate)||newCode!==oldCode||
  currency!==old.currency||party.record_id!==v.partyId||partyType!==oldPartyType||discount!==oldDiscount||
  patch.transferReference!==undefined&&patch.transferReference!==v.transferReference))
   fail('CHEQUE_IDENTITY_IMMUTABLE');

 const financialChanged=amount!==oldAmount||discount!==oldDiscount||newDate!==v.date||
  party.record_id!==v.partyId||partyType!==oldPartyType||newCode!==oldCode||currency!==old.currency||rate!==old.rate;
 const proposed={...v,date:newDate,partyId:party.record_id,partyType,partyName:party.value.name,
  amount:money(amount),baseAmount:money(base),discountAmount:money(discount),baseDiscountAmount:money(discountBase),
  currency,exchangeRate:rate,currencySymbol:currency===old.currency?(v.currencySymbol||currencySymbol(currency)):currencySymbol(currency),
  accountCode:partyType==='supplier'?'2101':'1201',treasuryAccountCode:newCode,
  paymentMethod:newCode===oldCode?v.paymentMethod:newCode==='CASH-1101'?'cash':target.value.type==='digital_wallet'?'e_wallet':'bank_transfer'};
 for(const k of ['description','paymentNotes','transferReference','chequeCorrectionReference'])if(patch[k]!==undefined)proposed[k]=note(patch[k]);
 if(!financialChanged){
  const metadata={...v};
  for(const k of ['description','paymentNotes','transferReference'])if(patch[k]!==undefined)metadata[k]=note(patch[k]);
  return {kind:'administrative',voucher:metadata,affectedDates:[],journalReversals:[],treasuryReversals:[],partyDeltas:{},treasuryDeltas:{},accountDeltas:{}};
 }
 const linked=linkedId(v)?planLinkedAmendment(v,proposed,linkedContext):null;
 const relief=linked?.relief??base,book=v.type==='payment'?paymentBook(target,sourceTransactions,currency,amount,v,proposed):base;
 const fx=v.type==='receipt'?book-relief:relief-book;
 // Preserve historical fields when present; store new foreign carrying facts
 // explicitly, rather than inferring them from future rates.
 if(v.type==='receipt'){
  if(currency!=='ILS'&&linked||v.receivableReliefBase!==undefined||fx){proposed.receivableReliefBase=money(relief);proposed.fxRealizedAmount=money(fx);}
  if(linked&&currency!=='ILS')proposed.fxLinkedReceiptVersion=1;
 }else{
  if(currency!=='ILS'||v.cashBookAmount!==undefined||v.payableReliefBase!==undefined||v.fxRealizedAmount!==undefined){
   proposed.cashBookAmount=money(book);proposed.payableReliefBase=money(relief);proposed.fxRealizedAmount=money(fx);
  }
  if(currency!=='ILS')proposed.fxLinkedPaymentVersion=1;
 }
 const next= voucherMoney(proposed),nextEffects=moneyEffects(proposed,next);
 if(v.type==='payment'&&partyType==='supplier'&&(discountBase>0||linked)){
  const balanceBefore=minor(party.value.balance)-(party.record_id===oldParty.record_id?old.relief+old.discountBase:0);
  if(balanceBefore>=0||relief+discountBase>-balanceBefore)fail('DISCOUNT_EXCEEDS_PAYABLE');
 }
 const id=request.commandId;
 // Reverse every source journal at its actual date, including legacy route
 // corrections. Reposting only the final route would leave period residues.
 const journalReversals=sourceJournals.map((r,i)=>{
  if(!rowOK(r)||r.value.id!==r.record_id)fail('JOURNAL_NOT_PROVEN');
  const reversal={id:'je-vam-undo-'+id+'-'+i,entryNumber:'JE-VAM-U-'+id+'-'+i,
   date:date(r.value.date),createdAt:now,referenceType:'voucher_amendment',referenceId:v.id,
   amendmentId:id,reversesJournalId:r.record_id,description:'عكس أثر سند '+v.voucherNumber,
   lines:r.value.lines.map(reverseLine)};
  validateJournal(reversal);return reversal;
 });
 const requiredCodes=new Set([...sourceJournals.flatMap(r=>r.value.lines.map(l=>l.accountCode)),...nextEffects.keys()]);
 const accounts=new Map([...requiredCodes].map(code=>{
  const matching=accountRows.filter(x=>x.value?.code===code);
  const fxName=code==='4198'?FX_GAIN_NAME:code==='5298'?FX_LOSS_NAME:null;
  const r=!matching.length&&fxName&&!sourceJournals.some(j=>j.value.lines.some(l=>l.accountCode===code))?
   {record_id:'account-fx-'+code,version:0,value:{code,name:fxName,type:accountKind[code],balance:0,isSystem:true}}:
   one(accountRows,x=>rowOK(x)&&x.value.code===code,'ACCOUNT_NOT_UNIQUE');
  if(fxName&&r.value.name!==fxName)fail('ACCOUNT_TYPE_INVALID');
  if(r.value.type!==accountKind[code]&&!(code==='4299'&&r.value.type==='income'))fail('ACCOUNT_TYPE_INVALID');
  minor(r.value.balance);return [code,r];
 }));
 const partyAccount=partyType==='supplier'?'2101':'1201';
 const journalReplacement={id:'je-vam-post-'+id,entryNumber:'JE-VAM-P-'+id,
  date:newDate,createdAt:now,referenceType:'voucher_amendment',referenceId:v.id,amendmentId:id,
  description:'إثبات السند المصحح '+v.voucherNumber,
  lines:[...nextEffects].map(([code,n])=>makeLine(accounts.get(code).value,n,code===partyAccount?party.record_id:undefined,partyType))};
 validateJournal(journalReplacement);
 const accountDeltas=new Map();
 for(const j of [...journalReversals,journalReplacement])for(const l of j.lines){
  const a=accounts.get(l.accountCode).value;
  add(accountDeltas,l.accountCode,(['asset','expense'].includes(a.type)?1:-1)*signed(l));
 }
 const treasuryDeltas=new Map(),treasuryReversals=[],nativeDeltas=new Map();
 const addNative=(tid,c,n)=>{if(!nativeDeltas.has(tid))nativeDeltas.set(tid,new Map());add(nativeDeltas.get(tid),c,n);};
 for(const {row:r,tx:t} of sourceTransactions){
   if(!rowOK(r)||!t.id||!['deposit','withdrawal'].includes(t.type))fail('TREASURY_EVIDENCE_INVALID');
   const b=minor(t.baseAmount),a=minor(t.amount),c=t.currency||'ILS',sign=t.type==='deposit'?1:-1;
   if(a<=0||b*sign<=0||c==='ILS'&&Math.abs(b)!==a)fail('TREASURY_EVIDENCE_INVALID');
   add(treasuryDeltas,r.record_id,-b);addNative(r.record_id,c,-sign*a);
   const reversal={...t,id:'tx-vam-undo-'+id+'-'+treasuryReversals.length,
    date:date(t.date),type:b>0?'withdrawal':'deposit',baseAmount:money(-b),
    ...(t.actualBaseAmount!==undefined?{actualBaseAmount:money(-minor(t.actualBaseAmount))}:{}),
    referenceType:'voucher_amendment',amendmentId:id,originalTransactionId:t.id,actualAmount:money(a),
    balanceAfter:undefined,balanceAfterCurrency:undefined};
   delete reversal.voucherTreasuryRevisionId;
   treasuryReversals.push(reversal);
 }
 const sign=cashDirection(v.type);
 add(treasuryDeltas,target.record_id,sign*book);addNative(target.record_id,currency,sign*amount);
 const treasuryReplacement={...current.tx,id:'tx-vam-post-'+id,treasuryId:target.record_id,treasuryName:target.value.name,
  date:newDate,type:sign>0?'deposit':'withdrawal',amount:money(amount),actualAmount:money(amount),
  baseAmount:money(sign*book),actualBaseAmount:money(sign*base),currency,exchangeRate:rate,currencySymbol:proposed.currencySymbol,
  referenceType:v.type,amendmentId:id,partyName:party.value.name,paymentMethod:proposed.paymentMethod,
  description:'إثبات السند المصحح '+v.voucherNumber+' — '+party.value.name,
  balanceAfter:undefined,balanceAfterCurrency:undefined};
 delete treasuryReplacement.originalTransactionId;
 delete treasuryReplacement.voucherTreasuryRevisionId;
 for(const [tid,delta] of treasuryDeltas){
  const r=one(treasuryRows,x=>rowOK(x)&&x.record_id===tid,'TREASURY_NOT_UNIQUE');
  const holdings=verifyVoucherTreasuryBook(r.value);
  if(minor(r.value.balance)+delta<0||[...nativeDeltas.get(tid)].some(([c,n])=>minor(holdings[c]??0)+n<0))fail('INSUFFICIENT_TREASURY_BALANCE');
 }
 for(const [code,delta] of accountDeltas)if(!Number.isSafeInteger(minor(accounts.get(code).value.balance)+delta))fail('MONEY_INVALID');
 const partyDeltas=new Map();
 add(partyDeltas,oldParty.record_id,sign*(old.relief+old.discountBase));
 add(partyDeltas,party.record_id,-sign*(relief+discountBase));
 for(const [pid,delta] of partyDeltas){
  const r=pid===oldParty.record_id?oldParty:party;
  if(!Number.isSafeInteger(minor(r.value.balance)+delta))fail('MONEY_INVALID');
 }
 return {kind:'financial',voucher:proposed,sourceVersion:Number(voucherRow.version),actor,at:now,commandId:id,
  affectedDates:[...new Set([...journalReversals.map(j=>j.date),...treasuryReversals.map(t=>t.date),newDate])].sort(),
  journalReversals,journalReplacement,treasuryReversals,treasuryReplacement,
  accountDeltas:asObject(accountDeltas),partyDeltas:asObject(partyDeltas),treasuryDeltas:asObject(treasuryDeltas),
  nativeDeltas:Object.fromEntries([...nativeDeltas].map(([id,d])=>[id,asObject(d)])),linkedChange:linked?.change,newAccounts:[...accounts.values()].filter(r=>r.version===0)};
}
