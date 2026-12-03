import {verifiedCurrencyIssueMinor,nativeBalances} from '../utils/treasuryCurrencyBook';
import type {Account,Treasury,TreasuryTransaction} from '../types';
import {ledgerAccountForTreasury,canonicalTreasuryCode,supportsTreasuryCurrency} from '../utils/treasuryCodes';
import {validateChanges,type ProposedChange} from './types';
export type TreasuryTransferRequest={id:string;operationType:'deposit'|'withdrawal'|'transfer'|'exchange';sourceTreasuryId:string;destTreasuryId:string;amount:number;currencyCode:string;exchangeRate:number;date:string;notes?:string;now:string;destinationCurrency?:string;destinationAmount?:number;destinationExchangeRate?:number};
export type TreasuryTransferRows=Record<string,readonly {id:string;value:any;version?:number}[]>;
const fail=(message:string):never=>{throw Error(message)};
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
function money(n:number){if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.00001)fail('TREASURY_TRANSFER_INVALID_AMOUNT');return round(n)}
export const treasuryTransferCommandId=(r:TreasuryTransferRequest)=>'treasury-transfer-'+r.id;
export function buildTreasuryTransferPosting(rows:TreasuryTransferRows,r:TreasuryTransferRequest):ProposedChange[]{
 if(!/^trf-[a-zA-Z0-9-]{1,80}$/.test(r.id)||!['deposit','withdrawal','transfer','exchange'].includes(r.operationType)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date||!Number.isFinite(Date.parse(r.now))||r.date>r.now.slice(0,10))fail('TREASURY_TRANSFER_INVALID_REQUEST');
 const n=money(r.amount),rate=r.exchangeRate,curr=r.currencyCode;
 if(n<=0||! /^[A-Z]{3}$/.test(curr)||!Number.isFinite(rate)||rate<=0||(curr==='ILS'&&r.operationType!=='exchange'&&rate!==1))fail('TREASURY_TRANSFER_INVALID_CURRENCY_OR_RATE');
 const exchange=r.operationType==='exchange';
 const destCurrency=exchange?r.destinationCurrency:curr,destAmount=exchange?money(Number(r.destinationAmount)):n;
 const cross=exchange&&curr!=='ILS'&&destCurrency!=='ILS';
 if(exchange&&(!destCurrency||! /^[A-Z]{3}$/.test(destCurrency)||destCurrency===curr||destAmount<=0))fail('FX_EXCHANGE_PAIR_INVALID');
 if(cross){
  if(!Number.isFinite(r.destinationExchangeRate)||r.destinationExchangeRate!<=0)fail('FX_DESTINATION_RATE_REQUIRED');
  if(Math.abs(n*rate-destAmount*r.destinationExchangeRate!)>0.011)fail('FX_ACTUAL_RATE_MISMATCH');
 }else if(r.destinationExchangeRate!==undefined)fail('FX_UNEXPECTED_DESTINATION_RATE');
 else if(exchange&&Math.abs((curr==='ILS'?destAmount*rate:n*rate)-(curr==='ILS'?n:destAmount))>0.011)fail('FX_ACTUAL_RATE_MISMATCH');
 const tr=rows.treasuries||[],ac=rows.accounts||[];
 const find=(id:string)=>{
  const matches=tr.filter(x=>x.id===id||x.value?.accountCode===id);
  if(matches.length!==1||matches[0].value.status!=='active'||matches[0].value._deleted||!canonicalTreasuryCode(matches[0].value.accountCode))fail('TREASURY_TRANSFER_ACCOUNT_NOT_ACTIVE');
  return matches[0] as {id:string;value:Treasury};
 };
 const src=find(r.sourceTreasuryId),dst=find(r.destTreasuryId);
 if(!supportsTreasuryCurrency(src.value,curr)||!supportsTreasuryCurrency(dst.value,destCurrency!))fail('FX_TREASURY_CURRENCY_UNSUPPORTED');
 if(src.id===dst.id&&!exchange)fail('TREASURY_TRANSFER_SAME_ACCOUNT');
 const base=verifiedCurrencyIssueMinor(src.value,curr,n)/100;
 const destinationBase=cross?round(destAmount*r.destinationExchangeRate!):exchange?(curr==='ILS'?n:destAmount):base;
 if(base<=0||destinationBase<=0)fail('TREASURY_TRANSFER_ZERO_BASE');
 const variance=money(round(destinationBase-base));
 const code=(t:Treasury)=>ledgerAccountForTreasury(t.type==='cash_box'?'cash':'noncash');
 const ledger=(c:string)=>{const a=ac.filter(x=>x.value?.code===c&&x.value?.type==='asset'&&!x.value?._deleted);if(a.length!==1)fail('TREASURY_TRANSFER_LEDGER_MISSING_'+c);money(a[0].value.balance);return a[0] as {id:string;value:Account}};
 const source=ledger(code(src.value)),dest=ledger(code(dst.value));
 const changes:ProposedChange[]=[];
 const add=(entity:ProposedChange['entity'],id:string,value:object)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 const jid='je-'+r.id;
 if((rows.journalEntries||[]).some(x=>x.id===jid))fail('TREASURY_TRANSFER_ALREADY_POSTED');
 const description='\u062a\u062d\u0648\u064a\u0644 '+src.value.name+' / '+dst.value.name+(r.notes?' - '+r.notes:'');
 const staged=new Map<string,Treasury>();
 for(const [entry,other,sign] of [[src,dst,-1],[dst,src,1]] as const){
  const t=staged.get(entry.id)||entry.value,balances=nativeBalances(t);
  const c=sign<0?curr:destCurrency!,amount=sign<0?n:destAmount,bookLeg=sign<0?base:destinationBase;
  const old=money(Number(balances[c]??0));
  if(sign<0&&old<amount)fail('TREASURY_TRANSFER_INSUFFICIENT_CURRENCY_BALANCE');
  const after=money(round(old+sign*amount)),book=money(round(money(t.balance)+sign*bookLeg));
  balances[c]=after;
  const tx:TreasuryTransaction={id:'tx-'+r.id+(sign<0?'-out':'-in'),treasuryId:t.id,treasuryName:t.name,date:r.date,type:sign<0?'transfer_out':'transfer_in',amount,currency:c,currencySymbol:c==='ILS'?'\u20aa':c,exchangeRate:c==='ILS'?1:cross?(sign<0?rate:r.destinationExchangeRate!):exchange?rate:bookLeg/amount,baseCurrency:'ILS',baseAmount:sign*bookLeg,balanceAfter:book,balanceAfterCurrency:after,description,referenceType:'transfer',referenceId:r.id,targetTreasuryId:other.id,targetTreasuryName:other.value.name,contraAccountCode:code(other.value)};
  if((t.transactions||[]).some(x=>x.id===tx.id||(!exchange&&x.referenceId===r.id)))fail('TREASURY_TRANSFER_DUPLICATE');
  staged.set(entry.id,{...t,balance:book,currencyBalances:balances,transactions:[tx,...(t.transactions||[])]});
 }
 for(const [id,t] of staged)add('treasuries',id,t);
 const lines=[{accountCode:dest.value.code,accountName:dest.value.name,debit:destinationBase,credit:0,description:dst.value.name,treasuryId:dst.id,treasuryAccountCode:dst.value.accountCode},{accountCode:source.value.code,accountName:source.value.name,debit:0,credit:base,description:src.value.name,treasuryId:src.id,treasuryAccountCode:src.value.accountCode}];
 const deltas=new Map<string,{id:string;value:Account;delta:number}>();
 for(const [a,d] of [[source,-base],[dest,destinationBase]] as const){const prior=deltas.get(a.id);deltas.set(a.id,{...a,delta:money(round((prior?.delta||0)+d))});}
 if(variance){
  const gain=variance>0,c=gain?'4198':'5298',type=gain?'revenue':'expense';
  const name=gain?'\u0623\u0631\u0628\u0627\u062d \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629':'\u062e\u0633\u0627\u0626\u0631 \u0641\u0631\u0648\u0642 \u0627\u0644\u0639\u0645\u0644\u0629';
  const candidates=ac.filter(x=>x.value.code===c),id='account-fx-'+c;
  if(candidates.length>1||candidates.length===1&&(candidates[0].value.type!==type||candidates[0].value.name!==name)||!candidates.length&&ac.some(x=>x.id===id))fail('FX_LEDGER_ACCOUNT_CONFLICT');
  const a=candidates[0]||{id,value:{code:c,type,name,balance:0,isSystem:true}};
  add('accounts',a.id,{...a.value,balance:money(round(a.value.balance+Math.abs(variance)))});
  lines.push({accountCode:c,accountName:name,debit:gain?0:-variance,credit:gain?variance:0,description,treasuryId:'',treasuryAccountCode:''});
 }
 for(const {id,value,delta} of deltas.values())if(delta)add('accounts',id,{...value,balance:money(round(value.balance+delta))});
 add('journalEntries',jid,{id:jid,entryNumber:'JV-'+r.id,date:r.date,createdAt:r.now,description,referenceType:'transfer',referenceId:r.id,treasuryTransferVersion:1,treasuryTransferRequest:r,...(exchange?{fxRealizedAmount:variance}:{}),lines});
 validateChanges(changes);return changes;
}
