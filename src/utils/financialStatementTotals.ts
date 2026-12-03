import type {Account} from '../types';
const sum=(rows:readonly Account[])=>rows.reduce((n,a)=>{
 if(!Number.isFinite(a.balance)||!Number.isSafeInteger(Math.round(a.balance*100))||Math.abs(a.balance*100-Math.round(a.balance*100))>1e-5)throw Error('FINANCIAL_STATEMENT_INVALID_BALANCE:'+a.code);
 return n+Math.round(a.balance*100);
},0)/100;
const money=(n:number)=>Math.round(n*100)/100;
export function financialStatementTotals(accounts:readonly Account[]){
 const all=accounts.filter(a=>!(a as Account&{_deleted?:boolean})._deleted);
 const of=(type:Account['type'])=>all.filter(a=>a.type===type);
 const revenue=of('revenue'),expenses=of('expense'),assets=of('asset'),liabilities=of('liability'),equity=of('equity');
 const fxGains=revenue.filter(a=>a.code==='4198'),fxLosses=expenses.filter(a=>a.code==='5298');
 const sales=revenue.filter(a=>['4101','4102','4103'].includes(a.code));
 const otherRevenue=revenue.filter(a=>!['4101','4102','4103','4198'].includes(a.code));
 const cogs=expenses.filter(a=>a.code.startsWith('51'));
 const operating=expenses.filter(a=>!a.code.startsWith('51')&&!['5298','5299'].includes(a.code));
 const settlementDiscounts=expenses.filter(a=>a.code==='5299');
 const assetFixed=assets.filter(a=>a.code.startsWith('15'));
 const assetCurrent=assets.filter(a=>['1101','1102','1201','1301','1302'].includes(a.code)||/^1[1234]/.test(a.code));
 const otherAssets=assets.filter(a=>!assetCurrent.includes(a)&&!assetFixed.includes(a));
 const totalRevenue=sum(revenue),totalExpense=sum(expenses),netProfit=money(totalRevenue-totalExpense);
 const grossProfit=money(sum(sales)-sum(cogs));
 const totalAssets=sum(assets),totalLiabilities=sum(liabilities),totalEquity=money(sum(equity)+netProfit);
 return {sales,otherRevenue,cogs,operating,settlementDiscounts,fxGains,fxLosses,assetCurrent,assetFixed,otherAssets,liabilities,equity,
  salesRevenue:sum(sales),otherRevenueTotal:sum(otherRevenue),cogsTotal:sum(cogs),operatingTotal:sum(operating),settlementDiscountTotal:sum(settlementDiscounts),fxGainTotal:sum(fxGains),fxLossTotal:sum(fxLosses),totalRevenue,totalExpense,grossProfit,netProfit,
  currentAssets:sum(assetCurrent),fixedAssets:sum(assetFixed),otherAssetTotal:sum(otherAssets),totalAssets,totalLiabilities,totalEquity,balanceDifference:money(totalAssets-totalLiabilities-totalEquity)};
}
