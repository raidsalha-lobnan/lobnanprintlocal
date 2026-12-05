import {InputError,validateJournal} from './sync-domain.mjs';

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
const amountCents=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100_000_000&&
  Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-6
    ?Math.round(v*100):failure('CHEQUE_AMOUNT_INVALID');
const money=n=>Math.round(n)/100;
const ln=(code,amt,side,partyType,partyId)=>({
 accountCode:code,debit:side==='debit'?amt:0,credit:side==='credit'?amt:0,
 ...(partyType?{counterpartyType:partyType,counterpartyId:partyId}:{})
});
export const CHEQUE_ACTIONS=new Set([
 'receive','issue','deposit','endorse','clear_incoming','clear_endorsed','return_incoming','reaccept',
 'deliver','clear_outgoing','return_outgoing','cancel_draft'
]);
/**
 * Immutable event-driven cheque state machine. All amounts are ILS in v1.
 *
 * A financial transition ONLY provides journal lines and deltas: neither it nor
 * the UI writes bank balances. The PostgreSQL adapter validates and posts the
 * entire plan under one workspace-serialized transaction.
 *
 * Never post a second receipt/payment voucher for the same cheque event.
 */
export function planChequeTransition(previous,action,{serial,actorId,now}={}){
 if(!action||typeof action!=='object'||!CHEQUE_ACTIONS.has(action.kind)||
   !validId(action.id)||!validId(action.chequeId)||!isoDate(action.date))
   failure('CHEQUE_ACTION_INVALID');
 const kind=action.kind,created=['receive','issue'].includes(kind);
 if(created===!!previous)failure('CHEQUE_STATE_CONFLICT');
 if(previous&&(!Array.isArray(previous.history)||previous.id!==action.chequeId||
   !isoDate(previous.date)||action.date<previous.history.at(-1)?.date))
   failure('CHEQUE_HISTORY_INVALID');
 const cents=created?amountCents(action.amount):amountCents(previous.amount);
 if(created&&(!validId(action.branchId)||!text(action.chequeNumber,120)||!text(action.bankName,120)||
   !isoDate(action.dueDate)||!text(action.drawerName,200)||
   action.currency!=='ILS'||!Number.isInteger(action.expectedChequeVersion)||action.expectedChequeVersion!==0))
   failure('CHEQUE_DOCUMENT_INVALID');
 if(!created&&(!Number.isInteger(action.expectedChequeVersion)||action.expectedChequeVersion<1))
   failure('CHEQUE_EXPECTED_VERSION_REQUIRED');
 const amt=money(cents),lines=[],partyDeltas=[];
 let bankDelta=0,bankTreasuryCode='';
 const add=(code,side,partyType,partyId)=>
   lines.push(ln(code,amt,side,partyType,partyId));
 const party=(id,delta,type)=>{
   if(!validId(id))failure('CHEQUE_PARTY_REQUIRED');
   partyDeltas.push({id,delta,type});
 };
 const bank=(code,delta)=>{
   if(typeof code!=='string'||!/^CASH-\d{4,}$/.test(code)||code==='CASH-1101')
     failure('CHEQUE_BANK_TREASURY_REQUIRED');
   bankTreasuryCode=code;
   bankDelta=delta;
 };
 const requiresProof=()=>{if(!text(action.bankReference,160))failure('CHEQUE_BANK_PROOF_REQUIRED');};
 const event={id:action.id,kind,date:action.date,actorId:actorId||'',
  at:now||new Date().toISOString(),
  ...(text(action.notes,400)?{notes:text(action.notes,400)}:{}),
  ...(text(action.bankReference,160)?{bankReference:text(action.bankReference,160)}:{})};
 let next;
 if(kind==='receive'){
   if(!validId(action.customerId)||action.customerId===action.chequeId)failure('CHEQUE_CUSTOMER_REQUIRED');
   if(!serial?.startsWith('CHQ-IN-'))failure('CHEQUE_SERIAL_INVALID');
   next={id:action.chequeId,serial,direction:'incoming',status:'held',location:'vault',
    chequeNumber:text(action.chequeNumber,120),drawerName:text(action.drawerName,200),
    bankName:text(action.bankName,120),currency:'ILS',amount:amt,dueDate:action.dueDate,
    date:action.date,sourceCustomerId:action.customerId,holderId:null,
    sourceDocumentId:validId(action.sourceDocumentId)?action.sourceDocumentId:null,
    nonTransferable:action.nonTransferable===true,
    branchId:validId(action.branchId)?action.branchId:null,history:[]};
   party(action.customerId,-amt,'customer');
   add(CHEQUE_ACCOUNTS.inHand.code,'debit');
   add('1201','credit','customer',action.customerId);
 }else if(kind==='issue'){
   if(!validId(action.supplierId)||!serial?.startsWith('CHQ-OUT-'))failure('CHEQUE_ISSUE_PARTY_OR_SERIAL');
   bank(action.bankTreasuryCode,0);
   next={id:action.chequeId,serial,direction:'outgoing',status:'draft',location:'our_book',
    chequeNumber:text(action.chequeNumber,120),drawerName:text(action.drawerName,200),
    bankName:text(action.bankName,120),bankTreasuryCode:action.bankTreasuryCode,
    currency:'ILS',amount:amt,dueDate:action.dueDate,date:action.date,
    supplierId:action.supplierId,holderId:null,
    sourceDocumentId:validId(action.sourceDocumentId)?action.sourceDocumentId:null,
    branchId:validId(action.branchId)?action.branchId:null,history:[]};
   bankTreasuryCode=''; // no bank movement until clearing
 }else{
   next={...previous};
   if(kind==='reaccept'){
     if(next.direction!=='incoming'||next.status!=='returned')
       failure('CHEQUE_REACCEPT_INVALID_STATE');
     if(!text(action.notes,200))failure('CHEQUE_REACCEPT_PHYSICAL_RECEIPT_REQUIRED');
     next={...next,status:'held',location:'vault',holderId:null,holderName:null,
       bankTreasuryCode:null};
     party(next.sourceCustomerId,-amt,'customer');
     add(CHEQUE_ACCOUNTS.inHand.code,'debit');
     add('1201','credit','customer',next.sourceCustomerId);
   }else if(kind==='deposit'){
     if(next.direction!=='incoming'||next.status!=='held')failure('CHEQUE_DEPOSIT_INVALID_STATE');
     bank(action.bankTreasuryCode,0);
     next={...next,status:'deposited',location:'bank_collection',bankTreasuryCode:action.bankTreasuryCode};
     add(CHEQUE_ACCOUNTS.collection.code,'debit');
     add(CHEQUE_ACCOUNTS.inHand.code,'credit');
     bankTreasuryCode='';
   }else if(kind==='endorse'){
     if(next.direction!=='incoming'||next.status!=='held'||next.nonTransferable)
       failure('CHEQUE_ENDORSE_INVALID_STATE');
     if(!validId(action.supplierId))failure('CHEQUE_ENDORSEE_REQUIRED');
     if(!text(action.notes,200))failure('CHEQUE_ENDORSE_HANDOVER_PROOF_REQUIRED');
     next={...next,status:'endorsed',location:'endorsed_to_supplier',
       holderId:action.supplierId};
     party(action.supplierId,amt,'supplier');
     add('2101','debit','supplier',action.supplierId);
     add(CHEQUE_ACCOUNTS.endorsedLiability.code,'credit');
     add(CHEQUE_ACCOUNTS.endorsedAsset.code,'debit');
     add(CHEQUE_ACCOUNTS.inHand.code,'credit');
     event.toSupplierId=action.supplierId;
   }else if(kind==='clear_incoming'){
     if(next.direction!=='incoming'||next.status!=='deposited')failure('CHEQUE_CLEAR_INVALID_STATE');
     if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
     requiresProof();
     bank(next.bankTreasuryCode,amt);
     next={...next,status:'collected',location:'bank_cleared',
       clearedAt:action.date,bankReference:text(action.bankReference,160)};
     add('1102','debit');
     add(CHEQUE_ACCOUNTS.collection.code,'credit');
   }else if(kind==='clear_endorsed'){
     if(next.direction!=='incoming'||next.status!=='endorsed')failure('CHEQUE_ENDORSE_CLEAR_INVALID_STATE');
     if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
     requiresProof();
     next={...next,status:'endorsed_collected',location:'endorsed_collected',
       clearedAt:action.date,bankReference:text(action.bankReference,160)};
     add(CHEQUE_ACCOUNTS.endorsedLiability.code,'debit');
     add(CHEQUE_ACCOUNTS.endorsedAsset.code,'credit');
   }else if(kind==='return_incoming'){
     if(next.direction!=='incoming'||!['held','deposited','endorsed'].includes(next.status))
       failure('CHEQUE_RETURN_INVALID_STATE');
     requiresProof();
     const former=next.status;
     if(former==='endorsed'){
       add('1201','debit','customer',next.sourceCustomerId);
       add(CHEQUE_ACCOUNTS.endorsedAsset.code,'credit');
       add(CHEQUE_ACCOUNTS.endorsedLiability.code,'debit');
       add('2101','credit','supplier',next.holderId);
       party(next.holderId,-amt,'supplier');
     }else{
       add('1201','debit','customer',next.sourceCustomerId);
       add(former==='deposited'?CHEQUE_ACCOUNTS.collection.code:CHEQUE_ACCOUNTS.inHand.code,'credit');
     }
     party(next.sourceCustomerId,amt,'customer');
     next={...next,status:'returned',location:'returned',returnReference:text(action.bankReference,160)};
   }else if(kind==='deliver'){
     if(next.direction!=='outgoing'||next.status!=='draft')failure('CHEQUE_DELIVERY_INVALID_STATE');
     if(!text(action.notes,200))failure('CHEQUE_DELIVERY_HANDOVER_PROOF_REQUIRED');
     next={...next,status:'delivered',location:'supplier',holderId:next.supplierId,deliveredAt:action.date};
     party(next.supplierId,amt,'supplier');
     add('2101','debit','supplier',next.supplierId);
     add(CHEQUE_ACCOUNTS.issued.code,'credit');
   }else if(kind==='clear_outgoing'){
     if(next.direction!=='outgoing'||next.status!=='delivered')failure('CHEQUE_OUTGOING_CLEAR_INVALID_STATE');
     if(action.date<next.dueDate)failure('CHEQUE_NOT_DUE_YET');
     requiresProof();
     bank(next.bankTreasuryCode,-amt);
     next={...next,status:'paid',location:'bank_paid',clearedAt:action.date,
       bankReference:text(action.bankReference,160)};
     add(CHEQUE_ACCOUNTS.issued.code,'debit');
     add('1102','credit');
   }else if(kind==='return_outgoing'){
     if(next.direction!=='outgoing'||next.status!=='delivered')failure('CHEQUE_OUTGOING_RETURN_INVALID_STATE');
     requiresProof();
     next={...next,status:'returned',location:'returned',
       returnReference:text(action.bankReference,160)};
     party(next.supplierId,-amt,'supplier');
     add(CHEQUE_ACCOUNTS.issued.code,'debit');
     add('2101','credit','supplier',next.supplierId);
   }else if(kind==='cancel_draft'){
     if(next.direction!=='outgoing'||next.status!=='draft')failure('CHEQUE_CANCEL_INVALID_STATE');
     next={...next,status:'cancelled',location:'cancelled'};
   }else failure('CHEQUE_KIND_UNSUPPORTED');
 }
 if(lines.length){
   validateJournal({lines});
 }
 return {
  next:{...next,history:[...(next.history||[]),event],
   lastActionId:action.id,lastUpdatedAt:event.at},
  lines,partyDeltas,bankDelta,bankTreasuryCode,event,
  affectsLedger:lines.length>0
 };
}
