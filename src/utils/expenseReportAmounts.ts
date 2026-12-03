import type {ExpenseItem} from '../types';
export const expenseBaseAmount=(e:ExpenseItem)=>e.baseAmount??Math.round(Number(e.amount||0)*Number(e.exchangeRate||1)*100)/100;
const within=(date:string,from?:string,to?:string)=>(!from||date>=from)&&(!to||date<=to);
export const expenseNetForPeriod=(e:ExpenseItem,from?:string,to?:string)=>{
 const base=expenseBaseAmount(e);
 return (within(e.date,from,to)?base:0)-(e.status==='reversed'&&e.reversedAt&&within(e.reversedAt,from,to)?base:0);
};
