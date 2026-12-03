import {InputError} from './sync-domain.mjs';
import {buildFinancialOpening,financialOpeningCommandId} from './financial-opening-builder.compiled.mjs';
import {isDeepStrictEqual as eq} from 'node:util';
const fail=(s)=>{throw new InputError(s,409)};
export async function validateFinancialOpeningCommand(client,workspace,command){
 const requested=command.id.startsWith('financial-opening-');
 if(!requested){
  if(command.changes.some(c=>c.entity==='journalEntries'&&c.value?.referenceType==='financial_opening'))fail('FINANCIAL_OPENING_ATOMIC_REQUIRED');
  for(const c of command.changes.filter(c=>c.expectedVersion===0&&c.value)){
   if(c.entity==='treasuries'&&(Number(c.value.balance||0)!==0||Object.values(c.value.currencyBalances||{}).some(n=>Number(n)!==0)||(c.value.transactions||[]).length))fail('FINANCIAL_OPENING_ATOMIC_REQUIRED');
   if(c.entity==='accounts'&&String(c.value.code||'').startsWith('CASH-'))fail('TREASURY_CODE_IS_NOT_LEDGER_ACCOUNT');
   if(c.entity==='accounts'&&Number(c.value.balance||0)!==0){
    const n=Number(c.value.balance),sign=['asset','expense'].includes(c.value.type)?1:-1;
    const lines=command.changes.filter(x=>x.entity==='journalEntries'&&x.expectedVersion===0&&x.value).flatMap(x=>x.value.lines||[]).filter(l=>l.accountCode===c.value.code);
    if(!Number.isFinite(n)||!lines.length||Math.round(n*100)!==sign*lines.reduce((sum,l)=>sum+Math.round(Number(l.debit||0)*100)-Math.round(Number(l.credit||0)*100),0))fail('NEW_ACCOUNT_BALANCE_REQUIRES_JOURNAL');
   }

  }
  return;
 }
 const roots=command.changes.filter(c=>c.value?.financialOpeningRequest);
 if(roots.length!==1||roots[0].expectedVersion!==0||roots[0].value.financialOpeningVersion!==1)fail('FINANCIAL_OPENING_REQUEST_REQUIRED');
 const r=roots[0].value.financialOpeningRequest;
 if(financialOpeningCommandId(r)!==command.id)fail('FINANCIAL_OPENING_INVALID_REQUEST');
 const db=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[])",[workspace,['treasuries','accounts','journalEntries']])).rows;
 const rows={treasuries:[],accounts:[],journalEntries:[]};for(const x of db)rows[x.entity].push({id:x.record_id,version:Number(x.version),value:x.value});
 let expected;try{expected=buildFinancialOpening(rows,r)}catch(e){fail(e.message)}
 if(expected.length!==command.changes.length)fail('FINANCIAL_OPENING_EFFECT_COUNT');
 for(const c of expected){const a=command.changes.find(x=>x.entity===c.entity&&x.id===c.id),v=rows[c.entity].find(x=>x.id===c.id)?.version||0;if(!a||a.expectedVersion!==v||!eq(a.value,c.value))fail('FINANCIAL_OPENING_EFFECT_MISMATCH');}
}
