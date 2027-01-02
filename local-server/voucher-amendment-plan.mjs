import {isDeepStrictEqual} from 'node:util';
import {InputError,validateJournal,validId} from './sync-domain.mjs';
import {proveVoucherTreasuryRoute,verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';
import {isInvoicePaymentEvidence} from './invoice-payment-evidence.compiled.mjs';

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
const accountKind={1101:'asset',1102:'asset',1201:'asset',2101:'liability',5299:'expense',4299:'income'};
function effects(type,partyType,code,amount,discount){
 const receipt=type==='receipt',party=partyType==='supplier'?'2101':'1201';
 if(!['customer','supplier'].includes(partyType)||receipt&&partyType!=='customer'||
    !receipt&&partyType==='customer'&&discount!==0)fail('PARTY_TYPE_OR_DISCOUNT_INVALID');
 const result=new Map([[ledger(code),cashDirection(type)*amount],[party,-cashDirection(type)*(amount+discount)]]);
 if(discount)result.set(receipt?'5299':'4299',cashDirection(type)*discount);
 return result;
}
const special=v=>isInvoicePaymentEvidence(v)||v.relatedDocId||v.relatedDocType||v.referenceInvoiceId||
 v.workshopOrderId||v.workshopAdvanceVersion||v.employeeId||v.employeePostingVersion||
 v.expensePostingVersion||v.expensePaymentOrigin||v.paymentPurpose||v.chequeNumber||
 v.paymentMethod==='cheque'||v.reversalCommandId||v.status==='reversed'||v.reversedAt||
 v.subCustomerId||v.subCustomerName||v.fxLinkedReceiptVersion||v.fxLinkedPaymentVersion;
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
  'cashBookAmount','receivableReliefBase','payableReliefBase','fxRealizedAmount','treasuryRevisionHistory'];
 return Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));
}
const sameFacts=(a,b)=>isDeepStrictEqual(amendmentFacts(a),amendmentFacts(b));
const journalMatches=(j,v)=>{
 const expected=effects(v.type,v.partyType??'customer',v.treasuryAccountCode,minor(v.amount),minor(v.discountAmount??0));
 if(j.referenceId!==v.id||j.date!==v.date||j.lines.length!==expected.size||
    new Set(j.lines.map(l=>l.accountCode)).size!==expected.size||
    j.lines.some(l=>expected.get(l.accountCode)!==signed(l)||
      l.accountCode===v.accountCode&&(l.counterpartyId!==v.partyId||
       l.counterpartyType!==undefined&&l.counterpartyType!==(v.partyType??'customer'))))
  fail('REPLACEMENT_LEDGER_NOT_PROVEN');
 validateJournal(j);
};
const movementMatches=(m,v)=>{
 const t=m.tx,s=cashDirection(v.type);
 if(t.referenceId!==v.id||t.voucherNumber!==v.voucherNumber||t.referenceType!==v.type||
    t.date!==v.date||m.row.value.accountCode!==v.treasuryAccountCode||t.treasuryId!==m.row.record_id||
    (t.currency||'ILS')!=='ILS'||minor(t.amount)!==minor(v.amount)||
    minor(t.baseAmount)!==s*minor(v.amount)||t.type!==(s>0?'deposit':'withdrawal'))fail('REPLACEMENT_MOVEMENT_NOT_PROVEN');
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
   journalMatches({...route.original.value,date:initial.date},initial);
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
      rev.tx.type===(original.tx.type)||minor(rev.tx.amount)!==minor(original.tx.amount)||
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
 * entries for a standalone ILS receipt or payment. Amount, date, discount,
 * party, payment route, and document prose can be corrected together.
 * Domain-specific/foreign-currency/linked documents require their respective
 * posting engines; no guessed cash-book or invoice relief is permitted.
 * No input objects or persisted records are modified. */
export function planVoucherAmendment({voucherRow,journalRows,treasuryRows,partyRows,accountRows,request,actor,now}){
 const v=voucherRow?.value;
 if(!rowOK(voucherRow)||v.id!==voucherRow.record_id||!['receipt','payment'].includes(v.type)||
    !(v.type==='receipt'?/^RCT-[0-9-]+$/:/^PAY-[0-9-]+$/).test(v.voucherNumber||'')||special(v)||
    (v.currency||'ILS')!=='ILS'||Number(v.exchangeRate??1)!==1)fail('DOMAIN_REVISION_REQUIRED');
 if(!validId(actor)||!Number.isFinite(Date.parse(now))||
    !/^vam-[a-zA-Z0-9-]{1,100}$/.test(request?.commandId||'')||
    request.voucherId!==v.id||!Number.isSafeInteger(request.expectedVersion)||
    request.expectedVersion!==Number(voucherRow.version))fail('VERSION_OR_REQUEST_INVALID');
 const patch=request.patch;
 const fieldSet=new Set(['amount','discountAmount','date','partyId','partyType','treasuryAccountCode','description','paymentNotes','transferReference','currency','exchangeRate']);
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!fieldSet.has(k)||patch[k]===null))fail('FIELDS_INVALID',422);
 if((patch.currency??'ILS')!=='ILS'||(patch.exchangeRate??1)!==1)fail('DOMAIN_REVISION_REQUIRED');
 const oldAmount=minor(v.amount),oldBase=minor(v.baseAmount),oldDiscount=minor(v.discountAmount??0);
 if(oldAmount<=0||oldAmount!==oldBase||oldDiscount<0||!Number.isSafeInteger(oldAmount+oldDiscount)||
    minor(v.cashBookAmount??v.baseAmount)!==oldAmount||
    minor(v.receivableReliefBase??v.baseAmount)!==oldAmount||
    minor(v.payableReliefBase??v.baseAmount)!==oldAmount||minor(v.fxRealizedAmount??0)!==0||
    minor(v.baseDiscountAmount??v.discountAmount??0)!==oldDiscount)fail('OLD_VALUE_NOT_PROVEN');
 const amount=minor(patch.amount??v.amount),discount=minor(patch.discountAmount??v.discountAmount??0);
 if(amount<=0||discount<0||!Number.isSafeInteger(amount+discount))fail('MONEY_INVALID',422);
 const partyType=patch.partyType??v.partyType??(v.type==='receipt'?'customer':undefined);
 const oldPartyType=v.partyType??(v.type==='receipt'?'customer':undefined);
 const oldParty=proveParty(partyRows,v.partyId,oldPartyType);
 const party=proveParty(partyRows,patch.partyId??v.partyId,partyType);
 const oldCode=v.treasuryAccountCode,newCode=patch.treasuryAccountCode??oldCode;
 if(!validCode(oldCode)||!validCode(newCode)||!['cash','bank_transfer','e_wallet','card','pos','electronic'].includes(v.paymentMethod))fail('ROUTE_INVALID');
 const target=one(treasuryRows,r=>rowOK(r)&&r.value.accountCode===newCode,'TARGET_NOT_UNIQUE');
 if(target.value.status!=='active'||(target.value.type==='cash_box')!==(newCode==='CASH-1101')||
    target.value.type!=='cash_box'&&target.value.currency&&target.value.currency!=='ILS')fail('TARGET_INVALID');
 const route=v.voucherRevisionHistory?proveAmendmentHistory(v,journalRows,treasuryRows):proveVoucherTreasuryRoute(v,treasuryRows,journalRows);
 const {original,current,historical}=route;
 const sourceJournals=route.sourceJournals??journalRows;
 const sourceTransactions=route.sourceTransactions??treasuryRows.flatMap(row=>(row.value.transactions||[]).filter(tx=>tx.referenceId===v.id).map(tx=>({row,tx})));
 const initialCode=historical[0]?.from??oldCode;
 const originalEffects=effects(v.type,oldPartyType,initialCode,oldAmount,oldDiscount);
 const oldAccount=oldPartyType==='supplier'?'2101':'1201';
 if(v.accountCode!==oldAccount||original.value.id!==original.record_id||
    original.value.lines.length!==originalEffects.size||
    new Set(original.value.lines.map(l=>l.accountCode)).size!==originalEffects.size||
    original.value.lines.some(l=>originalEffects.get(l.accountCode)!==signed(l)||
      l.accountCode===oldAccount&&(l.counterpartyId!==v.partyId||
       l.counterpartyType!==undefined&&l.counterpartyType!==oldPartyType)))fail('ORIGINAL_LEDGER_NOT_PROVEN');
 const nextEffects=effects(v.type,partyType,newCode,amount,discount);
 if(v.type==='payment'&&partyType==='supplier'&&discount>0){
  const balanceBefore=minor(party.value.balance)-(party.record_id===oldParty.record_id?oldAmount+oldDiscount:0);
  if(balanceBefore>=0||amount+discount>-balanceBefore)fail('DISCOUNT_EXCEEDS_PAYABLE');
 }
 const newDate=date(patch.date??v.date);
 const financialChanged=amount!==oldAmount||discount!==oldDiscount||newDate!==v.date||
  party.record_id!==v.partyId||partyType!==oldPartyType||newCode!==oldCode;
 const proposed={...v,date:newDate,partyId:party.record_id,partyType,partyName:party.value.name,
  amount:money(amount),baseAmount:money(amount),discountAmount:money(discount),baseDiscountAmount:money(discount),
  accountCode:partyType==='supplier'?'2101':'1201',treasuryAccountCode:newCode,
  paymentMethod:newCode===oldCode?v.paymentMethod:newCode==='CASH-1101'?'cash':target.value.type==='digital_wallet'?'e_wallet':'bank_transfer'};
 for(const k of ['description','paymentNotes','transferReference'])if(patch[k]!==undefined)proposed[k]=note(patch[k]);
 if(!financialChanged){
  const metadata={...v};
  for(const k of ['description','paymentNotes','transferReference'])if(patch[k]!==undefined)metadata[k]=note(patch[k]);
  return {kind:'administrative',voucher:metadata,affectedDates:[],journalReversals:[],treasuryReversals:[],partyDeltas:{},treasuryDeltas:{},accountDeltas:{}};
 }
 for(const k of ['cashBookAmount','receivableReliefBase','payableReliefBase'])if(v[k]!==undefined)proposed[k]=money(amount);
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
  const r=one(accountRows,x=>rowOK(x)&&x.value.code===code,'ACCOUNT_NOT_UNIQUE');
  if(r.value.type!==accountKind[code]&&(code!=='4299'||r.value.type!=='revenue'))fail('ACCOUNT_TYPE_INVALID');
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
 const treasuryDeltas=new Map(),treasuryReversals=[];
 for(const {row:r,tx:t} of sourceTransactions){
   if(!rowOK(r)||!t.id||!['deposit','withdrawal'].includes(t.type)||
      (t.currency||'ILS')!=='ILS')fail('TREASURY_EVIDENCE_INVALID');
   const b=minor(t.baseAmount),a=minor(t.amount);
   if(a<=0||Math.abs(b)!==a||(b>0)!==(t.type==='deposit'))fail('TREASURY_EVIDENCE_INVALID');
   add(treasuryDeltas,r.record_id,-b);
   const reversal={...t,id:'tx-vam-undo-'+id+'-'+treasuryReversals.length,
    date:date(t.date),type:b>0?'withdrawal':'deposit',baseAmount:money(-b),actualBaseAmount:money(-b),
    referenceType:'voucher_amendment',amendmentId:id,originalTransactionId:t.id,actualAmount:money(a),
    // The integration assigns new running-balance audit fields in its lock.
    balanceAfter:undefined,balanceAfterCurrency:undefined};
   delete reversal.voucherTreasuryRevisionId;
   treasuryReversals.push(reversal);
 }
 const sign=cashDirection(v.type);
 add(treasuryDeltas,target.record_id,sign*amount);
 const treasuryReplacement={...current.tx,id:'tx-vam-post-'+id,treasuryId:target.record_id,treasuryName:target.value.name,
  date:newDate,type:sign>0?'deposit':'withdrawal',amount:money(amount),actualAmount:money(amount),
  baseAmount:money(sign*amount),actualBaseAmount:money(sign*amount),currency:'ILS',exchangeRate:1,
  referenceType:v.type,amendmentId:id,partyName:party.value.name,paymentMethod:proposed.paymentMethod,
  description:'إثبات السند المصحح '+v.voucherNumber+' — '+party.value.name,
  balanceAfter:undefined,balanceAfterCurrency:undefined};
 delete treasuryReplacement.originalTransactionId;
 delete treasuryReplacement.voucherTreasuryRevisionId;
 for(const [tid,delta] of treasuryDeltas){
  const r=one(treasuryRows,x=>rowOK(x)&&x.record_id===tid,'TREASURY_NOT_UNIQUE');
  const holdings=verifyVoucherTreasuryBook(r.value);
  if(minor(r.value.balance)+delta<0||minor(holdings.ILS??0)+delta<0)fail('INSUFFICIENT_TREASURY_BALANCE');
 }
 for(const [code,delta] of accountDeltas)if(!Number.isSafeInteger(minor(accounts.get(code).value.balance)+delta))fail('MONEY_INVALID');
 const partyDeltas=new Map();
 add(partyDeltas,oldParty.record_id,sign*(oldAmount+oldDiscount));
 add(partyDeltas,party.record_id,-sign*(amount+discount));
 for(const [pid,delta] of partyDeltas){
  const r=pid===oldParty.record_id?oldParty:party;
  if(!Number.isSafeInteger(minor(r.value.balance)+delta))fail('MONEY_INVALID');
 }
 return {kind:'financial',voucher:proposed,sourceVersion:Number(voucherRow.version),actor,at:now,commandId:id,
  affectedDates:[...new Set([...journalReversals.map(j=>j.date),...treasuryReversals.map(t=>t.date),newDate])].sort(),
  journalReversals,journalReplacement,treasuryReversals,treasuryReplacement,
  accountDeltas:asObject(accountDeltas),partyDeltas:asObject(partyDeltas),treasuryDeltas:asObject(treasuryDeltas)};
}
