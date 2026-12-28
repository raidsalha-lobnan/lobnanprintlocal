import {miniCurrencyFields,miniCurrencies} from './telegram-mini-financial-options.mjs';
import {allocateVoucherNumber} from './voucher-numbering.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import crypto from 'node:crypto';
import {InputError,validateJournal} from './sync-domain.mjs';
import {authorizeCommand} from './access-policy.mjs';
import {TRANSFER_ACCOUNTS} from './account-transfer-plan.mjs';
const fail=(code,status=422)=>{throw new InputError(code,status);};
const round=n=>Math.round(n*100)/100;
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const str=(v,max=300)=>typeof v==='string'?v.trim().slice(0,max):'';
export function normalizeMiniVoucher(input){
 const type=input?.type,date=input?.date,partyId=input?.partyId;
 if(!['receipt','payment'].includes(type)||typeof partyId!=='string'||!/^[a-zA-Z0-9_-]{1,180}$/.test(partyId))fail('MINI_VOUCHER_PARTY_OR_TYPE_INVALID');
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)fail('MINI_VOUCHER_DATE_INVALID');
 const amount=input.amount,discount=input.discount??0;
 if(!finite(amount)||amount<=0||amount>1e8||Math.abs(round(amount)-amount)>1e-7||!finite(discount)||discount<0||discount>1e8||Math.abs(round(discount)-discount)>1e-7)fail('MINI_VOUCHER_AMOUNT_INVALID');
 const method=input.method;
 if(!['cash','bank_transfer'].includes(method))fail('MINI_VOUCHER_METHOD_INVALID');
 const treasuryCode=method==='cash'?'CASH-1101':input.treasuryCode;
 if(typeof treasuryCode!=='string'||!/^CASH-\d{4,}$/.test(treasuryCode)||(method!=='cash'&&treasuryCode==='CASH-1101'))fail('MINI_VOUCHER_TREASURY_REQUIRED');
 // This mini entry initially shares the existing Telegram cashier's ILS-only currency.
 if(input.financialContract!==undefined&&input.financialContract!==2)fail('MINI_FINANCIAL_CONTRACT_INVALID');
 const financial=input.financialContract===2?{financialContract:2,...miniCurrencyFields(input.currency,input.exchangeRate)}:{};
 if(!financial.financialContract&&input.currency&&input.currency!==currency)fail('MINI_VOUCHER_CURRENCY_NOT_SUPPORTED');
 const defaultPartyType=type==='receipt'?'customer':'supplier',partyType=input.partyType||defaultPartyType;
 if(type==='payment'&&discount>0&&partyType!=='supplier')fail('MINI_VOUCHER_DISCOUNT_SUPPLIER_ONLY');
 if(!Object.hasOwn(TRANSFER_ACCOUNTS,partyType)||(type==='receipt'&&partyType!=='customer'))fail('MINI_VOUCHER_PARTY_TYPE_NOT_SUPPORTED');
 const subCustomerId=input.subCustomerId;
 if(subCustomerId&&(partyType!=='customer'||typeof subCustomerId!=='string'||!/^[-a-zA-Z0-9_]{1,180}$/.test(subCustomerId)))fail('MINI_VOUCHER_SUBCUSTOMER_INVALID');
 return {type,date,partyId,amount,discount,method,treasuryCode,description:str(input.description,1200),paymentNotes:str(input.paymentNotes??input.reference,1000),...(subCustomerId?{subCustomerId}:{}),...(partyType!==defaultPartyType?{partyType}:{}),...financial};
}
export function miniPaymentChanges({voucher,party,treasury,liquid,payable,now}){
 const amount=voucher.amount,base=voucher.baseAmount,t=treasury.value,balances=nativeBalances(t),currency=voucher.currency||'ILS';
 if(t.type!=='cash_box'&&t.currency&&t.currency!==currency)fail('MINI_VOUCHER_TREASURY_INVALID',409);
 const partyType=voucher.partyType||'supplier',account=TRANSFER_ACCOUNTS[partyType],employee=partyType==='employee';
 if(!account)fail('MINI_VOUCHER_ACCOUNT_INVALID',409);
 for(const n of [...(employee?[]:[party.value.balance]),t.balance,balances[currency]??0,liquid.value.balance,payable.value.balance])if(!finite(n))fail('MINI_VOUCHER_INVALID_BALANCE',409);
 if(liquid.value.type!=='asset'||payable.value.code!==account.code||payable.value.type!==(partyType==='supplier'?'liability':'asset'))fail('MINI_VOUCHER_ACCOUNT_INVALID',409);
 if(currency!=='ILS'&&Number(balances[currency]??0)<amount)fail('FX_INSUFFICIENT_NATIVE_BALANCE',409);
 const cashBalance=round(t.balance-base),local=round((balances[currency]??0)-amount);
 const tx={id:'tx-payment-'+voucher.id,treasuryId:treasury.record_id,treasuryName:t.name,date:voucher.date,type:'withdrawal',amount,actualAmount:amount,currency,currencySymbol:voucher.currencySymbol||currency,exchangeRate:voucher.exchangeRate||1,baseCurrency:'ILS',baseAmount:-base,balanceAfter:cashBalance,balanceAfterCurrency:local,referenceType:'payment',referenceId:voucher.id,voucherNumber:voucher.voucherNumber,partyName:voucher.partyName,description:voucher.description,paymentMethod:voucher.paymentMethod};
 const journal={id:'je-payment-'+voucher.id,entryNumber:'JE-'+voucher.voucherNumber,date:voucher.date,createdAt:now,referenceType:'payment',referenceId:voucher.id,treasuryAccountCode:voucher.treasuryAccountCode,description:voucher.description,lines:[{accountCode:account.code,accountName:payable.value.name,debit:base,credit:0,counterpartyType:partyType,counterpartyId:party.record_id,...(voucher.subCustomerId?{subCustomerId:voucher.subCustomerId,subCustomerName:voucher.subCustomerName}:{}),description:voucher.description},{accountCode:liquid.value.code,accountName:liquid.value.name,debit:0,credit:base,description:voucher.description}]};
 validateJournal(journal);
 const change=(entity,row,value)=>({entity,id:row.record_id,expectedVersion:Number(row.version),value});
 return [{entity:'vouchers',id:voucher.id,expectedVersion:0,value:voucher},{entity:'journalEntries',id:journal.id,expectedVersion:0,value:journal},
  ...(employee?[]:[change('parties',party,{...party.value,balance:round(party.value.balance+base)})]),
  change('treasuries',treasury,{...t,balance:cashBalance,currencyBalances:{...balances,[currency]:local},transactions:[tx,...(Array.isArray(t.transactions)?t.transactions:[])]}),
  change('accounts',liquid,{...liquid.value,balance:round(liquid.value.balance-base)}),
  change('accounts',payable,{...payable.value,balance:round(payable.value.balance+(partyType==='supplier'?-base:base))})];
}
export async function commitMiniVoucher(service,auth,draftId,input){
 if(typeof draftId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draftId))fail('MINI_VOUCHER_ID_INVALID');
 const body=normalizeMiniVoucher(input);
 if(!auth.access.can('view_accounting')||!auth.access.can(body.type==='receipt'?'create_receipt':'create_payment')||!auth.access.can('add'))fail('MINI_VOUCHER_PERMISSION_DENIED',403);
 const workspace=service.workspace,id='vch-tg-'+draftId,requestHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
 return service.syncService.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const old=await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2",[workspace,id]);
  if(old.rows.length){
   const v=old.rows[0].value;
   if(!v||v.miniVoucherActor!==auth.user.id||v.miniVoucherRequestHash!==requestHash)fail('MINI_VOUCHER_RETRY_MISMATCH',409);
   return {ok:true,voucherId:id,voucherNumber:v.voucherNumber,partyName:v.partyName,amount:v.amount,discount:v.discountAmount||0,...(body.financialContract===2?{currency:v.currency}:{}),alreadyPosted:true};
  }
  const partyType=body.partyType||(body.type==='receipt'?'customer':'supplier'),partyEntity=partyType==='employee'?'employees':'parties',partyAccountCode=TRANSFER_ACCOUNTS[partyType].code;
  const rs=await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND ((entity=$5 AND record_id=$2) OR (entity='treasuries' AND value->>'accountCode'=$3) OR (entity='accounts' AND value->>'code'=ANY($4::text[])))",[workspace,body.partyId,body.treasuryCode,[body.method==='cash'?'1101':'1102',partyAccountCode],partyEntity]);
  const one=(entity,predicate=()=>true)=>{const rows=rs.rows.filter(r=>r.entity===entity&&r.value&&predicate(r.value));if(rows.length!==1)fail('MINI_VOUCHER_RECORD_NOT_UNIQUE',409);const row=rows[0];if(!auth.access.canRead(entity,row.value,row.record_id))fail('MINI_VOUCHER_RECORD_FORBIDDEN',403);return row;};
  const party=one(partyEntity),treasury=one('treasuries');
  if(party.value._deleted||(party.value.isSubCustomer&&partyType!=='supplier')||party.record_id==='pt-cash-supplier'||(party.value.code==='CUST-0001'&&(body.type!=='receipt'||!body.subCustomerId))||(partyEntity==='parties'&&![partyType,'both'].includes(party.value.type))||(partyEntity==='employees'&&party.value.status==='inactive'))fail('MINI_VOUCHER_PARTY_INVALID',409);
  if(treasury.value.status!=='active'||(body.method==='cash'?treasury.value.type!=='cash_box':treasury.value.type==='cash_box'))fail('MINI_VOUCHER_TREASURY_INVALID',409);
  const liquid=one('accounts',v=>v.code===(body.method==='cash'?'1101':'1102'));
  const partyAccount=one('accounts',v=>v.code===partyAccountCode);
  let subCustomer;
  if(body.subCustomerId){
   subCustomer=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",[workspace,body.subCustomerId])).rows[0]?.value;
   if(!subCustomer||subCustomer.isSubCustomer!==true||(subCustomer.parentPartyId||subCustomer.parentCustomerId)!==body.partyId||!auth.access.canRead('parties',subCustomer,body.subCustomerId))fail('MINI_VOUCHER_SUBCUSTOMER_NOT_AUTHORIZED',409);
  }
  const now=new Date().toISOString();
  let voucherNumber='AUTO-RECEIPT';
  if(body.type==='payment'&&partyType==='supplier')voucherNumber='AUTO-PAYMENT';
  else if(body.type==='payment')voucherNumber=await allocateVoucherNumber(client,workspace,'PAY');
  const currency=body.currency||'ILS',rate=body.exchangeRate||1;
  let symbol='₪';
  if(body.financialContract===2){
   const settings=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='settings' AND record_id IN ('global','workspace-settings') ORDER BY CASE WHEN record_id='global' THEN 0 ELSE 1 END LIMIT 1",[workspace])).rows[0]?.value||{};
   const info=miniCurrencies(settings).find(c=>c.code===currency);
   if(!info)fail('MINI_FINANCIAL_CURRENCY_NOT_ENABLED',409);
   if(body.method!=='cash'&&(treasury.value.currency||'ILS')!==currency)fail('MINI_FINANCIAL_BANK_CURRENCY_MISMATCH',409);
   symbol=info.symbol;
  }
  const voucher={id,voucherNumber,type:body.type,date:body.date,partyId:party.record_id,partyName:party.value.name,partyType,...(partyType==='employee'?{employeeId:party.record_id}:{}),amount:body.amount,baseAmount:round(body.amount*rate),discountAmount:body.discount,baseDiscountAmount:round(body.discount*rate),currency,currencySymbol:symbol,exchangeRate:rate,paymentMethod:body.method==='cash'?'cash':treasury.value.type==='digital_wallet'?'e_wallet':'bank_transfer',treasuryAccountCode:body.treasuryCode,accountCode:partyAccountCode,description:body.description||(body.type==='receipt'?'دفعة على الحساب':partyType==='employee'?'سند صرف للموظف':partyType==='customer'?'سند صرف للعميل':'سداد دفعة للمورد'),transferReference:body.method==='bank_transfer'?body.paymentNotes||undefined:undefined,paymentNotes:body.paymentNotes||undefined,...(subCustomer?{subCustomerId:body.subCustomerId,subCustomerName:subCustomer.name}:{}),source:'telegram-mini-voucher',miniVoucherActor:auth.user.id,miniVoucherRequestHash:requestHash};
  const changes=body.type==='receipt'||partyType==='supplier'?[{entity:'vouchers',id,expectedVersion:0,value:voucher}]:miniPaymentChanges({voucher,party,treasury,liquid,payable:partyAccount,now});
  const command={id:'mini-voucher-'+draftId,workspaceId:workspace,actorId:auth.user.id,createdAt:Date.parse(now),attempts:0,retryAt:0,status:'pending',changes};
  await authorizeCommand(client,workspace,auth.access,command);
  const result=await service.syncService.pushInTx(workspace,command,auth.user.id,client);
  const official=result.changes.find(c=>c.entity==='vouchers'&&c.id===id)?.value;
  if(!official||['AUTO-RECEIPT','AUTO-PAYMENT'].includes(official.voucherNumber))fail('MINI_VOUCHER_COMMIT_MISSING',503);
  return {ok:true,voucherId:id,voucherNumber:official.voucherNumber,partyName:official.partyName,amount:official.amount,discount:official.discountAmount||0,...(body.financialContract===2?{currency:official.currency}:{})};
 });
}
