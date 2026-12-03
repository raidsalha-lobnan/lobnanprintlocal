import {InputError} from './sync-domain.mjs';
import {EMPLOYEE_POSTING_ENTITIES,buildEmployeeFinancialPosting,employeePostingCommandId} from './employee-financial-builder.compiled.mjs';
const fail=(code,detail)=>{throw new InputError(code,409,detail)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
/** Called under the workspace transaction lock, after idempotent replay. */
export async function validateEmployeeFinancialCommand(client,workspace,command){
 const changes=command.changes;
 const requested=command.id.startsWith('employee-posting-');
 const touched=changes.filter(c=>['employeeAdvances','payrollSheets'].includes(c.entity)||['vouchers','journalEntries'].includes(c.entity)&&(c.value?.employeePostingVersion===3||c.entity==='vouchers'&&(/^PV-(ADV|SAL)-/.test(String(c.value?.voucherNumber||''))||String(c.value?.relatedDocType||'').startsWith('employee_advance')||String(c.value?.relatedDocType||'').startsWith('payroll'))));
 if(!requested&&!touched.length)return false;
 if(!requested){
  for(const c of touched){
   const old=c.expectedVersion>0?(await client.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,c.entity,c.id])).rows[0]?.value:null;
   if(c.entity==='payrollSheets'&&(!old||old.status==='draft')&&(!c.value||c.value.status==='draft')&&!c.value?.employeePostingVersion)continue;
   // Historical data may be viewed, never silently re-written by an old client.
   if(c.value?.employeePostingVersion===3||old?.employeePostingVersion===3||c.entity==='payrollSheets'||c.entity==='employeeAdvances'||c.entity==='vouchers')fail('EMPLOYEE_POSTING_REQUIRES_UPDATED_ATOMIC_CLIENT');
  }
  return false;
 }
 const candidates=changes.filter(c=>['employeeAdvances','payrollSheets'].includes(c.entity)&&c.value?.employeeOperation&&c.value?.employeeOperationAt&&employeePostingCommandId(c.value.employeeOperation,c.value.employeeOperationAt)===command.id);
 if(candidates.length!==1)fail('EMPLOYEE_POSTING_REQUEST_INVALID');
 const root=candidates[0].value,op=root.employeeOperation,now=root.employeeOperationAt;
 const query=await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,EMPLOYEE_POSTING_ENTITIES]);
 const rows=Object.fromEntries(EMPLOYEE_POSTING_ENTITIES.map(e=>[e,[]]));
 for(const r of query.rows)if(r.value?._deleted!==true)rows[r.entity].push({id:r.record_id,version:Number(r.version),value:r.value});
 let expected;try{expected=buildEmployeeFinancialPosting(rows,op,now)}catch(e){fail('EMPLOYEE_POSTING_RECALCULATION_FAILED',{reason:String(e.message||e)})}
 if(expected.length!==changes.length)fail('EMPLOYEE_POSTING_EFFECT_COUNT');
 for(const c of expected){
  const actual=changes.find(a=>a.entity===c.entity&&a.id===c.id),version=rows[c.entity].find(r=>r.id===c.id)?.version||0;
  if(!actual||actual.expectedVersion!==version||!equal(actual.value,c.value))fail('EMPLOYEE_POSTING_EFFECT_MISMATCH',{entity:c.entity,id:c.id});
 }
 return true;
}
