import {InputError} from './sync-domain.mjs';
const fail=(code,status=422)=>{throw new InputError(code,status);};
export const miniMoney=n=>Math.round((n+Number.EPSILON)*100)/100;
export function miniCurrencyFields(currency='ILS',exchangeRate=1){
 if(typeof currency!=='string'||! /^[A-Z]{3}$/.test(currency)||typeof exchangeRate!=='number'||!Number.isFinite(exchangeRate)||exchangeRate<=0||exchangeRate>1e6||(currency==='ILS'&&exchangeRate!==1))fail('MINI_FINANCIAL_CURRENCY_RATE_INVALID');
 return {currency,exchangeRate};
}
// No new fields are inserted in legacy persisted drafts or voucher fingerprints.
export function miniFinancialOptions(body){
 if(body.financialContract===undefined)return {};
 if(body.financialContract!==2)fail('MINI_FINANCIAL_CONTRACT_INVALID');
 const {currency,exchangeRate}=miniCurrencyFields(body.currency,body.exchangeRate);
 const cash=miniCurrencyFields(body.cashCurrency??currency,body.cashExchangeRate??exchangeRate);
 const bank=miniCurrencyFields(body.bankCurrency??currency,body.bankExchangeRate??exchangeRate);
 if(body.warehouseId&&!(typeof body.warehouseId==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(body.warehouseId)))fail('MINI_FINANCIAL_WAREHOUSE_INVALID');
 return {financialContract:2,currency,exchangeRate,cashCurrency:cash.currency,cashExchangeRate:cash.exchangeRate,bankCurrency:bank.currency,bankExchangeRate:bank.exchangeRate,warehouseId:body.warehouseId||''};
}
export function miniCurrencies(settings={}){
 const rows=Array.isArray(settings.currencies)?settings.currencies:[];
 return [{code:'ILS',name:'شيكل',symbol:'₪',rateAgainstBase:1},...rows.filter(c=>c&&c.code!=='ILS'&&/^[A-Z]{3}$/.test(c.code)&&c.isActive!==false&&Number.isFinite(c.rateAgainstBase)&&c.rateAgainstBase>0&&c.rateAgainstBase<=1e6).map(c=>({code:c.code,name:c.name||c.code,symbol:c.symbol||c.code,rateAgainstBase:c.rateAgainstBase}))].filter((c,i,a)=>a.findIndex(x=>x.code===c.code)===i);
}
export function verifyMiniCurrencies(body,settings,treasuries=[]){
 const currencies=miniCurrencies(settings);
 if(body.financialContract!==2)return currencies;
 for(const code of [body.currency,body.cashCurrency,body.bankCurrency].filter(Boolean))
  if(!currencies.some(c=>c.code===code))fail('MINI_FINANCIAL_CURRENCY_NOT_ENABLED',409);
 if(body.bankPaidAmount>0){
  const row=treasuries.find(r=>r.value?.accountCode===body.bankTreasuryCode);
  if(!row|| (row.value.currency||'ILS')!==body.bankCurrency)fail('MINI_FINANCIAL_BANK_CURRENCY_MISMATCH',409);
 }
 return currencies;
}
export function selectMiniWarehouse(body,rows,auth){
 const active=rows.filter(r=>r.value&&!r.value._deleted&&(!r.value.status||r.value.status==='active'));
 const selected=body.warehouseId?active.find(r=>r.record_id===body.warehouseId):rows.length===1?active[0]:null;
 if(!selected)fail('MINI_FINANCIAL_WAREHOUSE_SELECTION_REQUIRED',409);
 if(!auth.access.canRead('warehouses',selected.value,selected.record_id))fail('MINI_FINANCIAL_WAREHOUSE_NOT_AUTHORIZED',403);
 return selected;
}
