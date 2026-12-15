// One pure contract executed on both offline clients and PostgreSQL.
// A manual journal cannot silently change party balances, cash or bank control,
// inventory control, payroll or other protected financial sub-ledgers.
const protectedCodes=new Set([
 '1101','1102','1104','1201','1301','1302','2101','2190','3190',
 '4198','5298','4299','5299','1135','1136','1137','2185','2186'
]);
// One shared eligibility rule: client dropdown and PostgreSQL contract
// must not disagree about controlled ledger accounts.
export const isManualJournalAccountEligible=(account)=>
 !!account&&!account.isSystem&&
 !protectedCodes.has(account.code)&&
 ['asset','expense','liability','equity','revenue'].includes(account.type);
const fail=(code)=>{throw Error(code)};
const minor=(value)=>{
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||
    !Number.isSafeInteger(Math.round(value*100))||
    Math.abs(value*100-Math.round(value*100))>1e-6)fail('MANUAL_JOURNAL_INVALID_MINOR_AMOUNT');
 return Math.round(value*100);
};
const signedMinor=(value)=>{
 if(typeof value!=='number'||!Number.isFinite(value)||
    !Number.isSafeInteger(Math.round(value*100))||
    Math.abs(value*100-Math.round(value*100))>1e-6)fail('MANUAL_JOURNAL_INVALID_LEDGER_BALANCE');
 return Math.round(value*100);
};
const money=(cents)=>{if(!Number.isSafeInteger(cents))fail('MANUAL_JOURNAL_AMOUNT_OVERFLOW');return cents/100;};
export const manualJournalCommandId=(request)=>'manual-journal-'+request.id;

export function buildManualJournalPosting(rows,request){
 if(!request||!/^mj-[a-f0-9-]{36}$/i.test(String(request.id||''))||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(request.date||''))||
    !Number.isFinite(Date.parse(request.date))||
    new Date(request.date).toISOString().slice(0,10)!==request.date||
    typeof request.now!=='string'||!Number.isFinite(Date.parse(request.now))||
    // UTC differs from the operator's local date by as much as 14 hours.
    // Do not reject an otherwise valid local entry near midnight.
    Date.parse(request.date)>Date.parse(request.now)+14*60*60*1000||
    typeof request.description!=='string'||!request.description.trim()||
    request.description.length>500||
    !Array.isArray(request.lines)||request.lines.length<2||request.lines.length>50)
   fail('MANUAL_JOURNAL_INVALID_REQUEST');
 const sourceAccounts=(rows.accounts||[]).filter(r=>r.value&&!r.value._deleted);
 const sourceJournals=(rows.journalEntries||[]).filter(r=>r.value&&!r.value._deleted);
 const journalId='je-'+request.id;
 if(sourceJournals.some(r=>r.id===journalId))fail('MANUAL_JOURNAL_ALREADY_POSTED');
 const selected=new Map();
 const deltas=new Map();
 let debit=0,credit=0;
 const lines=request.lines.map(line=>{
  if(!line||typeof line.accountCode!=='string'||!line.accountCode.trim()||
     (line.description!==undefined&&typeof line.description!=='string'))
    fail('MANUAL_JOURNAL_INVALID_LINE');
  const matches=sourceAccounts.filter(a=>a.value.code===line.accountCode);
  if(matches.length!==1)fail('MANUAL_JOURNAL_ACCOUNT_NOT_UNIQUE:'+line.accountCode);
  const row=matches[0],account=row.value;
  if(!isManualJournalAccountEligible(account))
    fail('MANUAL_JOURNAL_CONTROL_ACCOUNT_REQUIRES_SPECIAL_POSTING:'+account.code);
  const d=minor(line.debit),c=minor(line.credit);
  if((d>0&&c>0)||(d===0&&c===0))fail('MANUAL_JOURNAL_LINE_MUST_HAVE_ONE_SIDE');
  debit+=d;credit+=c;
  if(!Number.isSafeInteger(debit)||!Number.isSafeInteger(credit))
    fail('MANUAL_JOURNAL_AMOUNT_OVERFLOW');
  selected.set(row.id,row);
  deltas.set(row.id,(deltas.get(row.id)||0)+d-c);
  return {accountCode:account.code,accountName:account.name,
   debit:money(d),credit:money(c),
   description:line.description?.trim()||request.description.trim()};
 });
 if(debit<=0||debit!==credit)fail('MANUAL_JOURNAL_UNBALANCED');
 // Verify that cached account balances agree with the whole posted ledger;
 // an unverified historical baseline requires read-only reconciliation.
 const changes=[];
 for(const [id,row] of [...selected.entries()].sort((a,b)=>a[0].localeCompare(b[0]))){
  const a=row.value,sign=['asset','expense'].includes(a.type)?1:-1;
  const actual=signedMinor(a.balance);
  const historical=sourceJournals.reduce((total,j)=>{
   for(const leg of j.value.lines||[]){
    if(leg.accountCode===a.code){
     total+=minor(leg.debit??0)-minor(leg.credit??0);
     if(!Number.isSafeInteger(total))fail('MANUAL_JOURNAL_AMOUNT_OVERFLOW');
    }
   }
   return total;
  },0);
  if(actual!==sign*historical)
    fail('MANUAL_JOURNAL_LEDGER_BASELINE_REVIEW:'+a.code);
  const next=money(actual+sign*deltas.get(id));
  changes.push({entity:'accounts',id,value:{...a,balance:next}});
 }
 const journal={
  id:journalId,entryNumber:'JV-'+request.id,date:request.date,
  description:request.description.trim(),createdAt:request.now,
  referenceType:'manual',referenceId:request.id,manualJournalVersion:1,
  manualJournalRequest:request,lines
 };
 changes.push({entity:'journalEntries',id:journalId,value:journal});
 return changes;
}
