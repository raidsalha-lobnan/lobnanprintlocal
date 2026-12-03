import {InputError} from './sync-domain.mjs';
export function nextExpenseNumber(numbers){
 const max=numbers.reduce((n,s)=>{const m=/^EXP-(?:[0-9]{4}-)?([0-9]+)$/.exec(String(s||''));return m?Math.max(n,Number(m[1])):n},0);
 if(!Number.isSafeInteger(max)||max>=99999999)throw new InputError('EXPENSE_SERIAL_EXHAUSTED',409);
 return 'EXP-'+String(max+1).padStart(8,'0');
}
// The sync workspace lock protects both ordinary and Telegram expense claims.
export async function peekExpenseNumber(client,workspace){
 const r=await client.query("SELECT value->>'invoiceNumber' AS code FROM sync_records WHERE workspace=$1 AND entity=$2 AND value->>'invoiceNumber' LIKE $3",[workspace,'expenses','EXP-%']);
 const c=await client.query("SELECT invoice_number AS code FROM invoice_claims WHERE workspace=$1 AND invoice_number LIKE $2",[workspace,'EXP-%']);
 return nextExpenseNumber([...r.rows,...c.rows].map(x=>x.code));
}
export async function claimNewExpense(client,workspace,command,expenseFinancial,trustedMiniExpense){
 const root=command.changes.find(c=>c.entity==='expenses'&&c.expectedVersion===0&&c.value);
 if(!root||!expenseFinancial&&!trustedMiniExpense)return null;
 const number=await peekExpenseNumber(client,workspace);
 if(trustedMiniExpense&&root.value.invoiceNumber!==number)throw new InputError('EXPENSE_SERIAL_MISMATCH',409);
 await client.query('INSERT INTO invoice_claims(workspace,invoice_number,invoice_id) VALUES($1,$2,$3)',[workspace,number,root.id]);
 return {id:root.id,number};
}
