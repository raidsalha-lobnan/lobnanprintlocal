import {nativeBalances} from '../utils/treasuryCurrencyBook';
import type {Account,Treasury,TreasuryTransaction} from '../types';
import {ledgerAccountForTreasury,canonicalTreasuryCode} from '../utils/treasuryCodes';
import {validateChanges,type ProposedChange} from './types';
export type TreasuryTransferRequest={id:string;operationType:'deposit'|'withdrawal'|'transfer';sourceTreasuryId:string;destTreasuryId:string;amount:number;currencyCode:string;exchangeRate:number;date:string;notes?:string;now:string};
export type TreasuryTransferRows=Record<string,readonly {id:string;value:any;version?:number}[]>;
const fail=(message:string):never=>{throw Error(message)};
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
function money(n:number){if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.00001)fail('TREASURY_TRANSFER_INVALID_AMOUNT');return round(n)}
export const treasuryTransferCommandId=(r:TreasuryTransferRequest)=>'treasury-transfer-'+r.id;
export function buildTreasuryTransferPosting(rows:TreasuryTransferRows,r:TreasuryTransferRequest):ProposedChange[]{
 if(!/^trf-[a-zA-Z0-9-]{1,80}$/.test(r.id)||!['deposit','withdrawal','transfer'].includes(r.operationType)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date||!Number.isFinite(Date.parse(r.now))||r.date>r.now.slice(0,10))fail('TREASURY_TRANSFER_INVALID_REQUEST');
 const n=money(r.amount),rate=r.exchangeRate,curr=r.currencyCode;
 if(n<=0||! /^[A-Z]{3}$/.test(curr)||!Number.isFinite(rate)||rate<=0||(curr==='ILS'&&rate!==1))fail('TREASURY_TRANSFER_INVALID_CURRENCY_OR_RATE');
 const base=money(round(n*rate));if(base<=0)fail('TREASURY_TRANSFER_ZERO_BASE');
 const tr=rows.treasuries||[],ac=rows.accounts||[];
 const find=(id:string)=>{
  const matches=tr.filter(x=>x.id===id||x.value?.accountCode===id);
  if(matches.length!==1||matches[0].value.status!=='active'||matches[0].value._deleted||!canonicalTreasuryCode(matches[0].value.accountCode))fail('TREASURY_TRANSFER_ACCOUNT_NOT_ACTIVE');
  return matches[0] as {id:string;value:Treasury};
 };
 const src=find(r.sourceTreasuryId),dst=find(r.destTreasuryId);
 if(src.id===dst.id)fail('TREASURY_TRANSFER_SAME_ACCOUNT');
 const code=(t:Treasury)=>ledgerAccountForTreasury(t.type==='cash_box'?'cash':'noncash');
 const ledger=(c:string)=>{const a=ac.filter(x=>x.value?.code===c&&x.value?.type==='asset'&&!x.value?._deleted);if(a.length!==1)fail('TREASURY_TRANSFER_LEDGER_MISSING_'+c);money(a[0].value.balance);return a[0] as {id:string;value:Account}};
 const source=ledger(code(src.value)),dest=ledger(code(dst.value));
 const changes:ProposedChange[]=[];
 const add=(entity:ProposedChange['entity'],id:string,value:object)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 const jid='je-'+r.id;
 if((rows.journalEntries||[]).some(x=>x.id===jid))fail('TREASURY_TRANSFER_ALREADY_POSTED');
 const description='\u062a\u062d\u0648\u064a\u0644 '+src.value.name+' / '+dst.value.name+(r.notes?' - '+r.notes:'');
 for(const [entry,other,sign] of [[src,dst,-1],[dst,src,1]] as const){
  const t=entry.value, balances=nativeBalances(t);
  const old=money(Number(balances[curr]??0));
  if(sign<0&&old<n)fail('TREASURY_TRANSFER_INSUFFICIENT_CURRENCY_BALANCE');
  const after=money(round(old+sign*n)),book=money(round(money(t.balance)+sign*base));
  balances[curr]=after;
  const tx:TreasuryTransaction={id:'tx-'+r.id+(sign<0?'-out':'-in'),treasuryId:t.id,treasuryName:t.name,date:r.date,type:sign<0?'transfer_out':'transfer_in',amount:n,currency:curr,currencySymbol:curr==='ILS'?'\u20aa':curr,exchangeRate:rate,baseCurrency:'ILS',baseAmount:sign*base,balanceAfter:book,balanceAfterCurrency:after,description,referenceType:'transfer',referenceId:r.id,targetTreasuryId:other.id,targetTreasuryName:other.value.name,contraAccountCode:code(other.value)};
  if((t.transactions||[]).some(x=>x.id===tx.id||x.referenceId===r.id))fail('TREASURY_TRANSFER_DUPLICATE');
  add('treasuries',entry.id,{...t,balance:book,currencyBalances:balances,transactions:[tx,...(t.transactions||[])]});
 }
 add('journalEntries',jid,{id:jid,entryNumber:'JV-'+r.id,date:r.date,createdAt:r.now,description,referenceType:'transfer',referenceId:r.id,treasuryTransferVersion:1,treasuryTransferRequest:r,lines:[
 {accountCode:dest.value.code,accountName:dest.value.name,debit:base,credit:0,description:dst.value.name,treasuryId:dst.id,treasuryAccountCode:dst.value.accountCode},
 {accountCode:source.value.code,accountName:source.value.name,debit:0,credit:base,description:src.value.name,treasuryId:src.id,treasuryAccountCode:src.value.accountCode}
 ]});
 // Bank-to-bank: both subledgers move, the bank control balance is unchanged.
 if(source.id!==dest.id){
  add('accounts',source.id,{...source.value,balance:money(round(source.value.balance-base))});
  add('accounts',dest.id,{...dest.value,balance:money(round(dest.value.balance+base))});
 }
 validateChanges(changes);return changes;
}
