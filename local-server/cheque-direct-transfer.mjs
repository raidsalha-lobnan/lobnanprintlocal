import {InputError,validateJournal} from './sync-domain.mjs';
import {asMinor,moneyFromMinor,chequeRate,chequeBaseMinor} from './cheque-fx.mjs';

const failure=code=>{throw new InputError(code,409);};
const validId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(v);
const label=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
  !Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const payers=['customer','supplier'];
const payees=['customer','supplier','employee','expense'];
export const CHEQUE_SETTLEMENT_ACCOUNT=Object.freeze({
 customer:'1201',supplier:'2101',employee:'2190',expense:'2190'
});
const toMinor=(v,code)=>{
 const m=asMinor(v,code);
 if(m<=0||m>10_000_000_000)failure(code);
 return m;
};
const line=(code,amount,side,type,id)=>({
 accountCode:code,
 debit:side==='debit'?moneyFromMinor(amount):0,
 credit:side==='credit'?moneyFromMinor(amount):0,
 ...(type&&type!=='expense'?{counterpartyType:type,counterpartyId:id}:{})
});
/** One immutable command, two custody stages, and one balanced atomic journal.
 * Customer/supplier origins require a documented debit receivable. Customer/
 * supplier destinations require an existing credit payable. Employee and
 * expense destinations must reference a confirmed unpaid expense invoice;
 * payroll is never implicitly paid through an employee name.
 */
export function planChequeDirectTransfer(action,{
 serial,actorId,now,targetExpenseBaseAmount,targetExpenseRate
}={}){
 if(!action||action.kind!=='receive_transfer'||!validId(action.id)||
    !validId(action.chequeId)||action.expectedChequeVersion!==0||
    !validDate(action.date)||!validDate(action.dueDate)||!validId(action.branchId)||
    !serial?.startsWith('CHQ-IN-')||!payers.includes(action.sourceType)||
    !payees.includes(action.targetType)||!validId(action.sourceId)||
    !validId(action.targetId)||!label(action.handOverProof,200)||
    !label(action.bankName,120)||!label(action.chequeNumber,120)||
    !label(action.drawerName,200)||action.nonTransferable===true)
   failure('CHEQUE_DIRECT_TRANSFER_DOCUMENT_INVALID');
 if(action.sourceId===action.targetId&&
    ['customer','supplier'].includes(action.targetType))
   failure('CHEQUE_DIRECT_TRANSFER_SAME_PARTY');
 const currency=action.currency;
 const receiptRate=chequeRate(currency,action.exchangeRate);
 const nativeMinor=toMinor(action.amount,'CHEQUE_AMOUNT_INVALID');
 const receiptBase=chequeBaseMinor(nativeMinor,receiptRate);
 const expenseTarget=['expense','employee'].includes(action.targetType);
 if(expenseTarget&&!validId(action.expenseId))failure('CHEQUE_DIRECT_EXPENSE_REQUIRED');
 if(action.targetType==='expense'&&action.targetId!==action.expenseId)
   failure('CHEQUE_DIRECT_EXPENSE_ID_MISMATCH');
 const targetRate=expenseTarget
   ?chequeRate(currency,targetExpenseRate)
   :chequeRate(currency,action.endorsementExchangeRate);
 const targetBase=expenseTarget
   ?toMinor(targetExpenseBaseAmount,'CHEQUE_DIRECT_EXPENSE_BASE_INVALID')
   :chequeBaseMinor(nativeMinor,targetRate);
 const base=moneyFromMinor(receiptBase),targetAmount=moneyFromMinor(targetBase);
 const nowAt=now||new Date().toISOString();
 const receiptEvent={
  id:action.id+'-receive',kind:'receive',date:action.date,actorId:actorId||'',
  at:nowAt,sourceType:action.sourceType,sourceId:action.sourceId,
  exchangeRate:receiptRate,baseAmount:base,
  directTransferId:action.id
 };
 const endorsementEvent={
  id:action.id,kind:'endorse',date:action.date,actorId:actorId||'',
  at:nowAt,holderType:action.targetType,toPartyId:action.targetId,
  ...(expenseTarget?{expenseId:action.expenseId}:{}),
  notes:label(action.handOverProof,400),
  exchangeRate:targetRate,baseAmount:targetAmount,
  directTransferId:action.id
 };
 const fromCode=CHEQUE_SETTLEMENT_ACCOUNT[action.sourceType];
 const toCode=CHEQUE_SETTLEMENT_ACCOUNT[action.targetType];
 const lines=[
  line('1135',receiptBase,'debit'),
  line(fromCode,receiptBase,'credit',action.sourceType,action.sourceId),
  line(toCode,targetBase,'debit',action.targetType==='expense'?undefined:action.targetType,action.targetId),
  line('2186',targetBase,'credit'),
  line('1137',receiptBase,'debit'),
  line('1135',receiptBase,'credit')
 ];
 validateJournal({lines});
 const next={
  id:action.chequeId,serial,direction:'incoming',status:'endorsed',
  location:action.targetType==='supplier'?'endorsed_to_supplier':'endorsed_to_party',
  chequeNumber:label(action.chequeNumber,120),
  drawerName:label(action.drawerName,200),bankName:label(action.bankName,120),
  currency,amount:moneyFromMinor(nativeMinor),
  exchangeRate:receiptRate,baseAmount:base,endorsementBaseAmount:targetAmount,
  endorsementExchangeRate:targetRate,
  sourceType:action.sourceType,sourceId:action.sourceId,
  ...(action.sourceType==='customer'?{sourceCustomerId:action.sourceId}:{sourceSupplierId:action.sourceId}),
  targetType:action.targetType,targetId:action.targetId,
  ...(expenseTarget?{targetExpenseId:action.expenseId}:{}),
  holderType:action.targetType,holderId:action.targetId,
  lastDirectTransferId:action.id,
  nonTransferable:false,
  sourceDocumentId:validId(action.sourceDocumentId)?action.sourceDocumentId:null,
  dueDate:action.dueDate,date:action.date,branchId:action.branchId,
  history:[receiptEvent,endorsementEvent],
  lastActionId:action.id,lastUpdatedAt:nowAt
 };
 const partyDeltas=[
  {type:action.sourceType,id:action.sourceId,delta:-base,role:'source'},
  ...(!expenseTarget
    ?[{type:action.targetType,id:action.targetId,delta:targetAmount,role:'target'}]
    :[])
 ];
 return {next,lines,partyDeltas,bankDelta:0,bankUnitsDelta:0,bankTreasuryCode:'',
  event:endorsementEvent,fxGain:0,affectsLedger:true,
  directReceiveAndTransfer:true};
}
