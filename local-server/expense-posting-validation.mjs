import {InputError} from './sync-domain.mjs';
import {buildExpensePosting,expenseCommandId} from './expense-posting-builder.compiled.mjs';
const fail=(m,d)=>{throw new InputError(m,409,d)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export async function validateExpensePostingCommand(client,workspace,command,{trustedMiniPurchase=false,authorizedAccountTransferId=null}={}){
 const requested=command.id.startsWith('expense-posting-');
 const relevant=command.changes.filter(c=>c.entity==='expenses'||['journalEntries','vouchers'].includes(c.entity)&&(c.value?.expensePostingVersion===1||c.value?.referenceType==='expense'||String(c.value?.relatedDocType||'').startsWith('expense_')));
 if(!requested){
  if(!relevant.length)return false;
  if(authorizedAccountTransferId&&command.changes.some(c=>c.entity==='debtClearings'&&c.id===authorizedAccountTransferId&&c.value?.targetType==='expense')&&relevant.length===1&&relevant[0].entity==='expenses'&&relevant[0].value?.expenseClearings?.some(x=>x.id===authorizedAccountTransferId))return false;
  if(trustedMiniPurchase&&relevant.every(c=>c.expectedVersion===0&&c.value?.expensePostingVersion!==1))return false;
  fail('EXPENSE_REQUIRES_UPDATED_ATOMIC_CLIENT');
 }
 const roots=command.changes.filter(c=>c.entity==='expenses'&&c.value?.expensePostingVersion===1&&c.value?.expenseOperation&&expenseCommandId(c.value.expenseOperation)===command.id);
 if(roots.length!==1)fail('EXPENSE_REQUEST_INVALID');
 const root=roots[0].value,entities=['expenses','accounts','treasuries','journalEntries','vouchers','settings'];
 const db=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,entities])).rows;
 const rows=Object.fromEntries(entities.map(e=>[e,[]]));
 for(const v of db)if(v.value?._deleted!==true)rows[v.entity].push({id:v.record_id,value:v.value,version:Number(v.version)});
 let expected;try{expected=buildExpensePosting(rows,root.expenseOperation,root.expenseOperationAt)}catch(e){fail('EXPENSE_RECALCULATION_FAILED',{reason:String(e.message||e)})}
 if(expected.length!==command.changes.length)fail('EXPENSE_EFFECT_COUNT');
 for(const c of expected){
  const actual=command.changes.find(x=>x.entity===c.entity&&x.id===c.id),version=rows[c.entity].find(x=>x.id===c.id)?.version||0;
  const previous=rows[c.entity].find(x=>x.id===c.id)?.value;
  const normalized=actual?.value&&c.entity==='expenses'&&previous?.invoiceNumber&&actual.value.invoiceNumber===undefined?{...actual.value,invoiceNumber:previous.invoiceNumber}:actual?.value;
  if(!actual||actual.expectedVersion!==version||!equal(normalized,c.value))fail('EXPENSE_EFFECT_MISMATCH',{entity:c.entity,id:c.id});
 }
 return true;
}
