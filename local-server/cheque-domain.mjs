import {InputError,validateJournal} from './sync-domain.mjs';
import {asMinor,moneyFromMinor,chequeRate,chequeBaseMinor,chequeFxLine} from './cheque-fx.mjs';
import {planChequeDirectTransfer,CHEQUE_SETTLEMENT_ACCOUNT} from './cheque-direct-transfer.mjs';

export const CHEQUE_ACCOUNTS=Object.freeze({
 inHand:{code:'1135',name:'شيكات واردة في الخزنة',type:'asset'},
 collection:{code:'1136',name:'شيكات مودعة برسم التحصيل',type:'asset'},
 endorsedAsset:{code:'1137',name:'شيكات مظهرة معلقة التحصيل',type:'asset'},
 issued:{code:'2185',name:'شيكات صادرة برسم الدفع',type:'liability'},
 endorsedLiability:{code:'2186',name:'التزامات شيكات مظهرة معلقة',type:'liability'}
});
const failure=(code)=>{throw new InputError(code,409);};
const text=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const validId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(v);
const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 !Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const amtMinor=v=>{
 const cents=asMinor(v,'CHEQUE_AMOUNT_INVALID');
 if(cents<=0||cents>10_000_000_000)failure('CHEQUE_AMOUNT_INVALID');
 return cents;
};
const ln=(code,cents,side,partyType,partyId)=>({
 accountCode:code,debit:side==='debit'?moneyFromMinor(cents):0,
 credit:side==='credit'?moneyFromMinor(cents):0,
 ...(partyType?{counterpartyType:partyType,counterpartyId:partyId}:{})
});
export const CHEQUE_ACTIONS=new Set([
 'receive','receive_transfer','issue','deposit','endorse','clear_incoming','clear_endorsed','return_incoming','reaccept',
 'deliver','clear_outgoing','return_outgoing','cancel_draft','reverse_clearance'
]);
/** Base ILS is the GL valuation currency. Foreign cheque face units never
 * enter the ILS general ledger or customer/supplier base balances directly.
 * Bank native units are booked only on evidenced clearance. */
export function planChequeTransition(previous,action,{serial,actorId,now,bankBookAmount,targetExpenseBaseAmount,targetExpenseRate,clearanceJournal,clearanceMovement}={}){
 if(action?.kind==='receive_transfer'){
  if(previous)failure('CHEQUE_STATE_CONFLICT');
  return planChequeDirectTransfer(action,{serial,actorId,now,targetExpenseBaseAmount,targetExpenseRate});
 }
 if(!action||typeof action!=='object'||!CHEQUE_ACTIONS.has(action.kind)||
   !validId(action.id)||!validId(action.chequeId)||!isoDate(action.date))
   failure('CHEQUE_ACTION_INVALID');
 const kind=action.kind,created=kind==='receive'||kind==='issue';
 if(created===!!previous)failure('CHEQUE_STATE_CONFLICT');
 if(previous&&(!Array.isArray(previous.history)||previous.id!==action.chequeId||
   !isoDate(previous.date)||action.date<previous.history.at(-1)?.date))
   failure('CHEQUE_HISTORY_INVALID');
 const units=amtMinor(created?action.amount:previous.amount);
 const currency=created?action.currency:previous.currency;
 const originalRate=chequeRate(currency,created?action.exchangeRate:previous.exchangeRate);
 const originalBase=created?chequeBaseMinor(units,originalRate):
   amtMinor(previous.baseAmount??previous.amount);
 if(created&&(!validId(action.branchId)||!text(action.chequeNumber,120)||
   !text(action.bankName,120)||!isoDate(action.dueDate)||
   !text(action.drawerName,200)||!Number.isInteger(action.expectedChequeVersion)||
   action.expectedChequeVersion!==0))failure('CHEQUE_DOCUMENT_INVALID');
 if(!created&&(!Number.isInteger(action.expectedChequeVersion)||action.expectedChequeVersion<1))
   failure('CHEQUE_EXPECTED_VERSION_REQUIRED');
 const amt=moneyFromMinor(units),lines=[],partyDeltas=[];
 let bankDeltaMinor=0,bankUnitsDeltaMinor=0,bankTreasuryCode='',fxGainMinor=0;
 const add=(code,side,cents,partyType,partyId)=>lines.push(ln(code,cents,side,partyType,partyId));
 const party=(id,deltaMinor,type,role)=> {
  if(!validId(id))failure('CHEQUE_PARTY_REQUIRED');
  partyDeltas.push({id,delta:moneyFromMinor(deltaMinor),type,...(role?{role}:{})});
 };
 const bank=(code,baseMinor,unitsMinor)=>{
  if(typeof code!=='string'||!/^CASH-\d{4,}$/.test(code)||code==='CASH-1101')
   failure('CHEQUE_BANK_TREASURY_REQUIRED');
  bankTreasuryCode=code;bankDeltaMinor=baseMinor;bankUnitsDeltaMinor=unitsMinor;
 };
 const bankProof=()=>{if(!text(action.bankReference,160))failure('CHEQUE_BANK_PROOF_REQUIRED');};
 const rateAtSettlement=()=>chequeRate(currency,action.exchangeRate);
 const settleAtRate=()=>{
  const rate=rateAtSettlement();return {rate,minor:chequeBaseMinor(units,rate)};
 };
 const appendFx=gain=>{
  fxGainMinor=gain;const x=chequeFxLine(gain);if(x)lines.push(x);
 };
 const event={
  id:action.id,kind,date:action.date,actorId:actorId||'',
  at:now||new Date().toISOString(),
  ...(text(action.notes,400)?{notes:text(action.notes,400)}:{}),
  ...(text(action.bankReference,160)?{bankReference:text(action.bankReference,160)}:{})
 };
 let next;
 let reversalEvidence;
 if(kind==='receive'){
  if(!validId(action.customerId)||action.customerId===action.chequeId)
   failure('CHEQUE_CUSTOMER_REQUIRED');
  if(!serial?.startsWith('CHQ-IN-'))failure('CHEQUE_SERIAL_INVALID');
  next={id:action.chequeId,serial,direction:'incoming',status:'held',location:'vault',
   chequeNumber:text(action.chequeNumber,120),drawerName:text(action.drawerName,200),
   bankName:text(action.bankName,120),currency,amount:amt,
   exchangeRate:originalRate,baseAmount:moneyFromMinor(originalBase),
   dueDate:action.dueDate,date:action.date,sourceCustomerId:action.customerId,holderId:null,
   sourceDocumentId:validId(action.sourceDocumentId)?action.sourceDocumentId:null,
   nonTransferable:action.nonTransferable===true,
   branchId:action.branchId,history:[]};
  party(action.customerId,-originalBase,'customer');
  add(CHEQUE_ACCOUNTS.inHand.code,'debit',originalBase);
  add('1201','credit',originalBase,'customer',action.customerId);
  event.exchangeRate=originalRate;event.baseAmount=moneyFromMinor(originalBase);
 }else if(kind==='issue'){
  if(!validId(action.supplierId)||!serial?.startsWith('CHQ-OUT-'))
   failure('CHEQUE_ISSUE_PARTY_OR_SERIAL');
  bank(action.bankTreasuryCode,0,0);
  next={id:action.chequeId,serial,direction:'outgoing',status:'draft',location:'our_book',
   chequeNumber:text(action.chequeNumber,120),drawerName:text(action.drawerName,200),
   bankName:text(action.bankName,120),bankTreasuryCode:action.bankTreasuryCode,
   currency,amount:amt,exchangeRate:originalRate,baseAmount:moneyFromMinor(originalBase),
   dueDate:action.dueDate,date:action.date,supplierId:action.supplierId,holderId:null,
   sourceDocumentId:validId(action.sourceDocumentId)?action.sourceDocumentId:null,
   branchId:action.branchId,history:[]};
  bankTreasuryCode='';
  event.exchangeRate=originalRate;event.baseAmount=moneyFromMinor(originalBase);
 }else{
  next={...previous,baseAmount:moneyFromMinor(originalBase),exchangeRate:originalRate};
  if(kind==='reaccept'){
   if(next.direction!=='incoming'||next.status!=='returned')
    failure('CHEQUE_REACCEPT_INVALID_STATE');
   if(!text(action.notes,200))failure('CHEQUE_REACCEPT_PHYSICAL_RECEIPT_REQUIRED');
   const originType=next.sourceType||'customer';
   const originId=next.sourceId||next.sourceCustomerId;
   next={...next,status:'held',location:'vault',holderId:null,holderName:null,
    holderType:null,targetType:null,targetId:null,targetExpenseId:null,
    bankTreasuryCode:null,endorsementBaseAmount:null,endorsementExchangeRate:null};
   party(originId,-originalBase,originType,next.sourceType?'source':undefined);
   add(CHEQUE_ACCOUNTS.inHand.code,'debit',originalBase);
   add(CHEQUE_SETTLEMENT_ACCOUNT[originType]||'1201','credit',originalBase,originType,originId);
  }else if(kind==='deposit'){
   if(next.direction!=='incoming'||next.status!=='held')failure('CHEQUE_DEPOSIT_INVALID_STATE');
   bank(action.bankTreasuryCode,0,0);
   next={...next,status:'deposited',location:'bank_collection',bankTreasuryCode:action.bankTreasuryCode};
   add(CHEQUE_ACCOUNTS.collection.code,'debit',originalBase);
   add(CHEQUE_ACCOUNTS.inHand.code,'credit',originalBase);
   bankTreasuryCode='';
  }else if(kind==='endorse'){
   if(next.direction!=='incoming'||next.status!=='held'||next.nonTransferable)
    failure('CHEQUE_ENDORSE_INVALID_STATE');
   if(!validId(action.supplierId))failure('CHEQUE_ENDORSEE_REQUIRED');
   if(!text(action.notes,200))failure('CHEQUE_ENDORSE_HANDOVER_PROOF_REQUIRED');
   const settled=settleAtRate();
   next={...next,status:'endorsed',location:'endorsed_to_supplier',holderId:action.supplierId,
    endorsementExchangeRate:settled.rate,endorsementBaseAmount:moneyFromMinor(settled.minor)};
   party(action.supplierId,settled.minor,'supplier');
   add('2101','debit',settled.minor,'supplier',action.supplierId);
   add(CHEQUE_ACCOUNTS.endorsedLiability.code,'credit',settled.minor);
   add(CHEQUE_ACCOUNTS.endorsedAsset.code,'debit',originalBase);
   add(CHEQUE_ACCOUNTS.inHand.code,'credit',originalBase);
   event.toSupplierId=action.supplierId;
   event.exchangeRate=settled.rate;event.baseAmount=moneyFromMinor(settled.minor);
  }else if(kind==='clear_incoming'){
   if(next.direction!=='incoming'||next.status!=='deposited')
    failure('CHEQUE_CLEAR_INVALID_STATE');
   if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
   bankProof();
   const settled=settleAtRate();
   bank(next.bankTreasuryCode,settled.minor,units);
   next={...next,status:'collected',location:'bank_cleared',clearedAt:action.date,
    bankReference:text(action.bankReference,160),
    clearingExchangeRate:settled.rate,clearingBaseAmount:moneyFromMinor(settled.minor)};
   add('1102','debit',settled.minor);
   add(CHEQUE_ACCOUNTS.collection.code,'credit',originalBase);
   appendFx(settled.minor-originalBase);
   event.exchangeRate=settled.rate;event.baseAmount=moneyFromMinor(settled.minor);
   event.fxRealizedAmount=moneyFromMinor(fxGainMinor);
  }else if(kind==='clear_endorsed'){
   if(next.direction!=='incoming'||next.status!=='endorsed')
    failure('CHEQUE_ENDORSE_CLEAR_INVALID_STATE');
   if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
   bankProof();
   const settled=amtMinor(next.endorsementBaseAmount??next.baseAmount);
   next={...next,status:'endorsed_collected',location:'endorsed_collected',
    clearedAt:action.date,bankReference:text(action.bankReference,160)};
   add(CHEQUE_ACCOUNTS.endorsedLiability.code,'debit',settled);
   add(CHEQUE_ACCOUNTS.endorsedAsset.code,'credit',originalBase);
   appendFx(settled-originalBase);
   event.fxRealizedAmount=moneyFromMinor(fxGainMinor);
  }else if(kind==='reverse_clearance'){
   const prior=previous.history.at(-1);
   const state={collected:['clear_incoming','deposited','bank_collection'],
    paid:['clear_outgoing','delivered','supplier'],
    endorsed_collected:['clear_endorsed','endorsed','endorsed_to_supplier']}[next.status];
   if(!state||prior?.kind!==state[0])failure('CHEQUE_CLEARANCE_REVERSAL_INVALID_STATE');
   bankProof();
   if(!text(action.notes,400)||text(action.bankReference,160)===previous.bankReference||
      previous.history.some(h=>h.bankReference===text(action.bankReference,160)))
    failure('CHEQUE_CLEARANCE_REVERSAL_NEW_PROOF_REQUIRED');
   const priorState={...previous,status:state[1],location:state[2],history:previous.history.slice(0,-1)};
   const original=planChequeTransition(priorState,{id:prior.id,kind:prior.kind,chequeId:previous.id,
    date:prior.date,expectedChequeVersion:1,bankReference:prior.bankReference,exchangeRate:prior.exchangeRate??originalRate},
    {bankBookAmount:previous.bankBookAmount,actorId:prior.actorId,now:prior.at});
   const key=l=>[l.accountCode,asMinor(l.debit),asMinor(l.credit),l.counterpartyType||'',l.counterpartyId||''].join(':');
   const j=clearanceJournal;
   if(!j||j.id!=='je-cheque-'+prior.id||j.referenceType!=='cheque'||j.referenceId!==previous.id||
      j.chequeActionId!==prior.id||j.date!==prior.date||
      JSON.stringify((j.lines||[]).map(key).sort())!==JSON.stringify(original.lines.map(key).sort()))
    failure('CHEQUE_CLEARANCE_JOURNAL_REVIEW_REQUIRED');
   validateJournal(j);
   if(original.bankUnitsDelta){
    const tx=clearanceMovement;
    if(!tx||tx.id!=='tx-cheque-'+prior.id||tx.referenceId!==previous.id||tx.referenceType!=='cheque'||
      tx.date!==prior.date||tx.currency!==currency||tx.treasuryAccountCode!==previous.bankTreasuryCode||
      asMinor(tx.amount)!==units||asMinor(tx.baseAmount)!==asMinor(original.bankDelta)||
      tx.type!==(original.bankUnitsDelta>0?'deposit':'withdrawal'))
     failure('CHEQUE_CLEARANCE_BANK_MOVEMENT_REVIEW_REQUIRED');
    bank(previous.bankTreasuryCode,-asMinor(original.bankDelta),-asMinor(original.bankUnitsDelta));
   }else if(clearanceMovement)failure('CHEQUE_CLEARANCE_BANK_MOVEMENT_REVIEW_REQUIRED');
   for(const line of j.lines)lines.push({...line,debit:line.credit,credit:line.debit});
   fxGainMinor=-(asMinor(original.fxGain))||0;
   reversalEvidence={actionId:prior.id,journalId:j.id,movementId:clearanceMovement?.id,
    exchangeRate:previous.clearingExchangeRate??originalRate,actualBaseAmount:previous.clearingBaseAmount};
   event.reversesActionId=prior.id;event.fxRealizedAmount=moneyFromMinor(fxGainMinor);
   next={...next,status:state[1],location:state[2]};
   for(const field of ['clearedAt','bankReference','clearingExchangeRate','clearingBaseAmount','bankBookAmount'])delete next[field];
  }else if(kind==='return_incoming'){
   if(next.direction!=='incoming'||!['held','deposited','endorsed'].includes(next.status))
    failure('CHEQUE_RETURN_INVALID_STATE');
   bankProof();
   const former=next.status;
   const originType=next.sourceType||'customer';
   const originId=next.sourceId||next.sourceCustomerId;
   if(former==='endorsed'){
    const settled=amtMinor(next.endorsementBaseAmount??next.baseAmount);
    const holderType=next.holderType||'supplier';
    add(CHEQUE_SETTLEMENT_ACCOUNT[originType]||'1201','debit',originalBase,originType,originId);
    add(CHEQUE_ACCOUNTS.endorsedAsset.code,'credit',originalBase);
    add(CHEQUE_ACCOUNTS.endorsedLiability.code,'debit',settled);
    add(CHEQUE_SETTLEMENT_ACCOUNT[holderType]||'2101','credit',settled,
     holderType==='expense'?null:holderType,next.holderId);
    if(['customer','supplier'].includes(holderType))
      party(next.holderId,-settled,holderType,next.sourceType?'target_reverse':undefined);
   }else{
    add(CHEQUE_SETTLEMENT_ACCOUNT[originType]||'1201','debit',originalBase,originType,originId);
    add(former==='deposited'?CHEQUE_ACCOUNTS.collection.code:CHEQUE_ACCOUNTS.inHand.code,
     'credit',originalBase);
   }
   party(originId,originalBase,originType,next.sourceType?'source_reverse':undefined);
   next={...next,status:'returned',location:'returned',
    returnReference:text(action.bankReference,160)};
  }else if(kind==='deliver'){
   if(next.direction!=='outgoing'||next.status!=='draft')failure('CHEQUE_DELIVERY_INVALID_STATE');
   if(!text(action.notes,200))failure('CHEQUE_DELIVERY_HANDOVER_PROOF_REQUIRED');
   next={...next,status:'delivered',location:'supplier',holderId:next.supplierId,deliveredAt:action.date};
   party(next.supplierId,originalBase,'supplier');
   add('2101','debit',originalBase,'supplier',next.supplierId);
   add(CHEQUE_ACCOUNTS.issued.code,'credit',originalBase);
  }else if(kind==='clear_outgoing'){
   if(next.direction!=='outgoing'||next.status!=='delivered')
    failure('CHEQUE_OUTGOING_CLEAR_INVALID_STATE');
   if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
   bankProof();
   const settled=settleAtRate();
   // The native foreign money leaves our bank at HISTORICAL CARRYING VALUE.
   // The bank is not revalued wholesale at the cheque's spot rate.
   const book=currency==='ILS'?originalBase:amtMinor(bankBookAmount);
   bank(next.bankTreasuryCode,-book,-units);
   next={...next,status:'paid',location:'bank_paid',clearedAt:action.date,
    bankReference:text(action.bankReference,160),clearingExchangeRate:settled.rate,
    clearingBaseAmount:moneyFromMinor(settled.minor),
    bankBookAmount:moneyFromMinor(book)};
   add(CHEQUE_ACCOUNTS.issued.code,'debit',originalBase);
   add('1102','credit',book);
   appendFx(originalBase-book);
   event.exchangeRate=settled.rate;event.baseAmount=moneyFromMinor(settled.minor);
   event.bankBookAmount=moneyFromMinor(book);event.fxRealizedAmount=moneyFromMinor(fxGainMinor);
  }else if(kind==='return_outgoing'){
   if(next.direction!=='outgoing'||next.status!=='delivered')
    failure('CHEQUE_OUTGOING_RETURN_INVALID_STATE');
   bankProof();
   next={...next,status:'returned',location:'returned',
    returnReference:text(action.bankReference,160)};
   party(next.supplierId,-originalBase,'supplier');
   add(CHEQUE_ACCOUNTS.issued.code,'debit',originalBase);
   add('2101','credit',originalBase,'supplier',next.supplierId);
  }else if(kind==='cancel_draft'){
   if(next.direction!=='outgoing'||next.status!=='draft')failure('CHEQUE_CANCEL_INVALID_STATE');
   next={...next,status:'cancelled',location:'cancelled'};
  }else failure('CHEQUE_KIND_UNSUPPORTED');
 }
 if(lines.length)validateJournal({lines});
 return {
  next:{...next,history:[...(next.history||[]),event],
   lastActionId:action.id,lastUpdatedAt:event.at},
  lines,partyDeltas,bankDelta:moneyFromMinor(bankDeltaMinor),
  bankUnitsDelta:moneyFromMinor(bankUnitsDeltaMinor),
  bankTreasuryCode,event,reversalEvidence,fxGain:moneyFromMinor(fxGainMinor),
  affectsLedger:lines.length>0
 };
}
