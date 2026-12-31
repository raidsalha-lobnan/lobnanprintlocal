import {InputError,validateJournal,validId} from './sync-domain.mjs';

// The same account mapping used by atomic POS posting. Principal transfers
// never create cash or stock. Optional settlement discounts use the established
// allowed/earned discount accounts rather than fictitious cash or vouchers.
export const TRANSFER_ACCOUNTS=Object.freeze({
 expense:{code:'2190',name:'مصروفات مستحقة'},
 customer:{code:'1201',name:'العملاء والذمم المدينة'},
 supplier:{code:'2101',name:'الموردون والذمم الدائنة'},
 employee:{code:'1104',name:'سلف ومستحقات الموظفين'}
});
export const TRANSFER_DISCOUNT_ACCOUNTS=Object.freeze({
 allowed:{code:'5299',name:'خصومات مسموح بها للعملاء',type:'expense',id:'account-receipt-discount-5299'},
 earned:{code:'4299',name:'خصومات تسوية مكتسبة من الموردين',type:'revenue',id:'account-supplier-settlement-discount-4299'}
});
const fail=code=>{throw new InputError(code,422);};
const minor=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>=1e12)
  fail('ACCOUNT_TRANSFER_AMOUNT_INVALID');
 const x=Math.round(n*100);
 if(!Number.isSafeInteger(x)||Math.abs(x-n*100)>0.00001)
  fail('ACCOUNT_TRANSFER_MONEY_PRECISION');
 return x;
};
const money=n=>n/100;
function endpoint(p){
 if(!p||!Object.hasOwn(TRANSFER_ACCOUNTS,p.type)||!validId(p.id)||
    typeof p.name!=='string'||!p.name.trim())
  fail('ACCOUNT_TRANSFER_PARTY_INVALID');
 const entity=p.type==='expense'?'expenses':p.type==='employee'?'employees':'parties';
 return {...p,entity,account:TRANSFER_ACCOUNTS[p.type]};
}
/** A debit balance transferred from A to B credits A and debits B.
 * A credit balance transferred from A to B debits A and credits B.
 * The normal party balance is debit-positive; employee statements are
 * entitlement-positive (credit-positive) and must use the opposite sign.
 * The account-card sign is independent of the subledger sign.
 */
export function buildAccountTransferPlan({source,target,amount,balanceSide='debit',sourceDiscount=0,targetDiscount=0,reverseDiscounts=false}){
 const a=endpoint(source),b=endpoint(target),n=minor(amount);
 if(n<=0)fail('ACCOUNT_TRANSFER_AMOUNT_INVALID');
 const aDiscount=minor(sourceDiscount),bDiscount=minor(targetDiscount);
 if(aDiscount<0||bDiscount<0||n+aDiscount>=1e14||n+bDiscount>=1e14)
  fail('ACCOUNT_TRANSFER_DISCOUNT_INVALID');
 // Expense discounts are governed by the expense document itself, not its clearing.
 // Employee deductions/entitlements have their own posting rules. Trade-account
 // discounts never silently become payroll or renegotiate an expense invoice.
 if((aDiscount||bDiscount)&&(a.type==='expense'||b.type==='expense'||
     aDiscount&&a.type==='employee'||bDiscount&&b.type==='employee'))
  fail('ACCOUNT_TRANSFER_DISCOUNT_PARTY_UNSUPPORTED');
 if(!['debit','credit'].includes(balanceSide))fail('ACCOUNT_TRANSFER_SIDE_INVALID');
 // A party marked both uses ONE underlying balance, not two distinct cards.
 if(a.entity===b.entity&&a.id===b.id&&!(a.type==='customer'&&b.type==='customer'&&String(a.subCustomerId||'')!==String(b.subCustomerId||'')))fail('ACCOUNT_TRANSFER_SAME_ACCOUNT');
 if([a,b].some(x=>x.entity==='parties'&&(
  ['pt-cust-1','cust-0001','c-0001','1'].includes(x.id.toLowerCase())||
  String(x.code||'').toUpperCase()==='CUST-0001')))
  fail('CASH_CUSTOMER_IMMUTABLE');
 if([a,b].some(x=>x.id.toLowerCase()==='pt-cash-supplier'&&x.type!=='supplier'))
  fail('ACCOUNT_TRANSFER_PARTY_INVALID');
 const debit=balanceSide==='debit'?b:a;
 const credit=balanceSide==='debit'?a:b;
 const dd=balanceSide==='debit'?bDiscount:aDiscount,cd=balanceSide==='debit'?aDiscount:bDiscount;
 const debitTotal=n+dd,creditTotal=n+cd;
 const discountLine=(account,debit,credit)=>({accountCode:account.code,accountName:account.name,
  debit:money(debit),credit:money(credit),description:'خصم تسوية المقاصة - '+account.name});
 const lines=[
  {accountCode:debit.account.code,accountName:debit.account.name,
   debit:money(debitTotal),credit:0,counterpartyType:debit.type,counterpartyId:debit.id,
   description:'مقاصة وتحويل حساب - '+debit.name},
  {accountCode:credit.account.code,accountName:credit.account.name,
   debit:0,credit:money(creditTotal),counterpartyType:credit.type,counterpartyId:credit.id,
   description:'مقاصة وتحويل حساب - '+credit.name}
 ];
 // Reverse the ORIGINAL income/expense account, rather than creating a
 // new earned discount when reversing a granted one (and vice versa).
 if(cd)lines.push(discountLine(reverseDiscounts?TRANSFER_DISCOUNT_ACCOUNTS.earned:TRANSFER_DISCOUNT_ACCOUNTS.allowed,cd,0));
 if(dd)lines.push(discountLine(reverseDiscounts?TRANSFER_DISCOUNT_ACCOUNTS.allowed:TRANSFER_DISCOUNT_ACCOUNTS.earned,0,dd));
 validateJournal({lines});
 const side=(p,signed)=>({entity:p.entity,id:p.id,type:p.type,
   signedLedgerDelta:money(signed),
   statementDelta:money(p.type==='employee'?-signed:signed)});
 const effects=[side(debit,debitTotal),side(credit,-creditTotal)];
 const accountDeltas={};
 for(const l of lines){
  const delta=minor(l.debit)-minor(l.credit);
  // Liability account cards are credit-normal.
  accountDeltas[l.accountCode]=(accountDeltas[l.accountCode]||0)+
    (['2101','2190',TRANSFER_DISCOUNT_ACCOUNTS.earned.code].includes(l.accountCode)?-delta:delta);
 }
 return {lines,effects,accountDeltas:Object.fromEntries(
  Object.entries(accountDeltas).map(([k,v])=>[k,money(v)]))};
}
