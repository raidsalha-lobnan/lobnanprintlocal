import {OPENING_EQUITY_CODE,OPENING_EQUITY_NAME} from './partyOpeningPosting';
import {nativeBalances} from '../utils/treasuryCurrencyBook';
import {validateChanges,type ProposedChange} from './types';
type Rows=Record<string,readonly {id:string;value:any;version?:number}[]>;
export type FinancialOpeningRequest={id:string;kind:'treasury'|'account';date:string;now:string;amount:number;currency:string;rate:number;record:any};
const fail=(s:string):never=>{throw Error(s)};
const minor=(n:number)=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>1e-5)fail('FINANCIAL_OPENING_INVALID_AMOUNT');return Math.round(n*100)};
const money=(n:number)=>{if(!Number.isSafeInteger(n))fail('FINANCIAL_OPENING_INVALID_AMOUNT');return n/100};
export const financialOpeningCommandId=(r:FinancialOpeningRequest)=>'financial-opening-'+r.id;
export function buildFinancialOpening(rows:Rows,r:FinancialOpeningRequest):ProposedChange[]{
 if(!/^[a-zA-Z0-9-]{1,80}$/.test(r.id)||!['treasury','account'].includes(r.kind)||!Number.isFinite(Date.parse(r.now))||r.date!==r.now.slice(0,10)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!r.record||typeof r.record.name!=='string'||!r.record.name.trim())fail('FINANCIAL_OPENING_INVALID_REQUEST');
 const ac=(rows.accounts||[]).filter(x=>x.value&&!x.value._deleted),ts=(rows.treasuries||[]).filter(x=>x.value&&!x.value._deleted),js=(rows.journalEntries||[]).filter(x=>x.value&&!x.value._deleted);
 const amount=minor(r.amount);
 if(!/^[A-Z]{3}$/.test(r.currency)||!Number.isFinite(r.rate)||r.rate<=0||r.currency==='ILS'&&r.rate!==1||amount<0)fail('FINANCIAL_OPENING_INVALID_CURRENCY');
 const base=Math.round(amount*r.rate);if(!Number.isSafeInteger(base)||amount>0&&base<=0)fail('FINANCIAL_OPENING_INVALID_AMOUNT');
 const jid='je-financial-opening-'+r.id;
 if((rows.journalEntries||[]).some(x=>x.id===jid))fail('FINANCIAL_OPENING_ALREADY_POSTED');
 const net=(code:string)=>js.flatMap(x=>x.value.lines||[]).filter(l=>l.accountCode===code).reduce((n,l)=>n+minor(l.debit??0)-minor(l.credit??0),0);
 const changes:ProposedChange[]=[];
 const add=(entity:ProposedChange['entity'],id:string,value:any)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 const get=(code:string,type:string)=>{const a=ac.filter(x=>x.value.code===code);if(a.length!==1||a[0].value.type!==type||minor(a[0].value.balance)!==(type==='asset'?1:-1)*net(code))fail('FINANCIAL_OPENING_LEDGER_BASELINE_REVIEW:'+code);return a[0]};
 let debit=base,credit=0,code:string,name:string,treasuryId:string|undefined,treasuryCode:string|undefined;
 if(r.kind==='treasury'){
  const t=r.record;
  if(!/^treasury-[a-zA-Z0-9-]+$/.test(t.id)||!/^CASH-\d{4,}$/.test(t.accountCode)||t.accountCode==='CASH-1101'||!['bank_app','bank_account','digital_wallet','pos_terminal'].includes(t.type)||t.isDefault||!['active','inactive'].includes(t.status)||t.currency&&t.currency!==r.currency||ts.some(x=>x.id===t.id||x.value.accountCode===t.accountCode)||ac.some(x=>x.value.code===t.accountCode)||(rows.treasuries||[]).some(x=>x.id===t.id))fail('FINANCIAL_OPENING_TREASURY_IDENTITY');
  const a=get('1102','asset');
  const bankTotal=ts.filter(x=>x.value.type!=='cash_box').reduce((n,x)=>n+minor(x.value.balance),0);
  if(bankTotal!==minor(a.value.balance))fail('FINANCIAL_OPENING_BANK_CONTROL_GAP');
  code=a.value.code;name=a.value.name;treasuryId=t.id;treasuryCode=t.accountCode;
  const tx={id:'tx-opening-'+r.id,treasuryId:t.id,treasuryName:t.name,date:r.date,type:'deposit',amount:r.amount,currency:r.currency,currencySymbol:r.currency==='ILS'?'\u20aa':r.currency,exchangeRate:r.rate,baseCurrency:'ILS',baseAmount:money(base),balanceAfter:money(base),balanceAfterCurrency:r.amount,description:OPENING_EQUITY_NAME,referenceType:'opening',referenceId:r.id};
  const value={id:t.id,name:t.name,type:t.type,accountCode:t.accountCode,bankName:t.bankName,accountNumber:t.accountNumber,notes:t.notes,status:t.status,isDefault:false,createdAt:r.date,balance:money(base),currency:t.currency,currencyBalances:{[r.currency]:r.amount},transactions:amount?[tx]:[]};
  nativeBalances(value as any);
  add('treasuries',t.id,value);
  if(base)add('accounts',a.id,{...a.value,balance:money(minor(a.value.balance)+base)});
 }else{
  const a=r.record;
  if(!/^[1-5]\d{3,}$/.test(a.code)||!['asset','liability','equity','expense','revenue'].includes(a.type)||a.code[0]!==({asset:'1',liability:'2',equity:'3',revenue:'4',expense:'5'} as Record<string,string>)[a.type]||['1101','1102','1104','1201','1301','1302','2101','2190','3190','4198','5298','4299','5299'].includes(a.code)||a.isSystem||ac.some(x=>x.value.code===a.code)||(rows.accounts||[]).some(x=>x.id===a.code)||net(a.code)!==0||r.currency!=='ILS'||r.rate!==1||amount>0&&!['asset','liability','equity'].includes(a.type))fail('FINANCIAL_OPENING_ACCOUNT_INVALID');
  code=a.code;name=a.name;
  if(a.type!=='asset'){debit=0;credit=base}
  add('accounts',a.code,{code:a.code,name:a.name,type:a.type,description:a.description,balance:money(base)});
 }
 if(base){
  const eq=ac.filter(x=>x.value.code===OPENING_EQUITY_CODE);
  if(eq.length>1||eq.some(x=>x.value.type!=='equity'||x.value.name!==OPENING_EQUITY_NAME||minor(x.value.balance)!==-net(OPENING_EQUITY_CODE))||!eq.length&&(net(OPENING_EQUITY_CODE)!==0||(rows.accounts||[]).some(x=>x.id==='account-opening-equity-3190')))fail('FINANCIAL_OPENING_EQUITY_CONFLICT');
  const e=eq[0]||{id:'account-opening-equity-3190',value:{code:OPENING_EQUITY_CODE,name:OPENING_EQUITY_NAME,type:'equity',balance:0,isSystem:true}};
  add('accounts',e.id,{...e.value,balance:money(minor(e.value.balance)+debit-credit)});
  add('journalEntries',jid,{id:jid,entryNumber:'OPEN-'+r.id,date:r.date,createdAt:r.now,description:OPENING_EQUITY_NAME+' - '+name,referenceType:'financial_opening',referenceId:r.id,financialOpeningVersion:1,financialOpeningRequest:r,lines:[{accountCode:code,accountName:name,debit:money(debit),credit:money(credit),treasuryId,treasuryAccountCode:treasuryCode},{accountCode:OPENING_EQUITY_CODE,accountName:OPENING_EQUITY_NAME,debit:money(credit),credit:money(debit)}]});
 }else{
  // Zero-balance creation still uses an identifiable, server-validated command.
  const first=changes[0];first.value={...first.value,financialOpeningRequest:r,financialOpeningVersion:1};
 }
 validateChanges(changes);return changes;
}
