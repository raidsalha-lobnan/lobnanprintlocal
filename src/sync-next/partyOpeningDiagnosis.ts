import {buildPartyOpeningPosting,signedPartyOpening,type OpeningRows,type OpeningRequest} from './partyOpeningPosting';

/** A read-only explanation of why an existing party opening correction is blocked.
 * Never creates an outbox command, financial journal, or account adjustment. */
export type PartyOpeningDiagnosis={
  code:string;
  canPost:boolean;
  partyId:string;
  currentOpening:number|null;
  requestedOpening:number;
  pendingRecords:number;
  customerGap:number|null;
  supplierGap:number|null;
  accountChecks:{
    code:'1201'|'2101';
    accountBalance:number|null;
    journalBalance:number|null;
    difference:number|null;
    accountCount:number;
  }[];
};
const cents=(n:number)=>Math.round(n*100);
const money=(n:number)=>Math.round(n)/100;
const safeCents=(n:unknown):number|null=>
  typeof n==='number'&&Number.isFinite(n)&&Number.isSafeInteger(cents(n))?cents(n):null;
export function diagnosePartyOpeningCorrection(
  rows:OpeningRows,partyId:string,amount:number,side:'debit'|'credit',sourceDate:string,
  at='2026-12-15T00:00:00.000Z'
):PartyOpeningDiagnosis {
  const party=(rows.parties||[]).find(x=>x.id===partyId)?.value;
  const pendingRecords=Object.values(rows).flat().filter(x=>('pending' in x)&&Boolean(x.pending)).length;
  const journals=(rows.journalEntries||[]).filter(x=>x.value&&!x.value._deleted).map(x=>x.value);
  const accountChecks=(['1201','2101'] as const).map(code=>{
    const accounts=(rows.accounts||[]).filter(x=>x.value?.code===code&&!x.value._deleted);
    const book=accounts.length===1?safeCents(accounts[0].value.balance):null;
    let net=0,invalid=false;
    for(const journal of journals)for(const line of journal.lines||[]){
      if(line.accountCode!==code)continue;
      const debit=safeCents(line.debit??0),credit=safeCents(line.credit??0);
      if(debit===null||credit===null){invalid=true;continue}
      net+=debit-credit;
    }
    const journalBalance=invalid||!Number.isSafeInteger(net)?null:code==='2101'?-net:net;
    return {
      code,
      accountBalance:book===null?null:money(book),
      journalBalance:journalBalance===null?null:money(journalBalance),
      difference:book===null||journalBalance===null?null:money(book-journalBalance),
      accountCount:accounts.length
    };
  });
  const total=(type:'customer'|'supplier')=>{
    let result=0;
    for(const p of rows.parties||[]){
      if(!p.value||p.value._deleted||p.value.type!==type)continue;
      const n=safeCents(p.value.balance);
      if(n===null)return null;
      result+=n;
    }
    return Number.isSafeInteger(result)?result:null;
  };
  const cust=total('customer'),supp=total('supplier');
  const ar=accountChecks[0].accountBalance,ap=accountChecks[1].accountBalance;
  const customerGap=cust===null||ar===null?null:money(cust-cents(ar));
  const supplierGap=supp===null||ap===null?null:money(supp+cents(ap));
  let currentOpening:number|null=null,code='PARTY_OPENING_DIAGNOSIS_FAILED',canPost=false;
  try {
    if(!party)throw Error('PARTY_NOT_FOUND_BY_STABLE_ID');
    // signedPartyOpening already returns minor currency units (agorot).
    // Converting it through cents() again multiplies the display by 100.
    currentOpening=money(signedPartyOpening(party));
    if(pendingRecords)throw Error('PARTY_OPENING_WAIT_FOR_SYNC');
    const now=at,date=at.slice(0,10);
    const request:OpeningRequest={
      kind:'correct',id:'readonly-diagnostic',date,now,partyId,
      correction:{amount,side,sourceDate,reason:'Read-only opening balance diagnostic'}
    };
    buildPartyOpeningPosting(rows,request);
    canPost=true;code='PARTY_OPENING_PREFLIGHT_OK';
  }catch(error){
    code=String(error instanceof Error?error.message:error).slice(0,200);
  }
  return {code,canPost,partyId,currentOpening,requestedOpening:side==='credit'?-amount:amount,
    pendingRecords,customerGap,supplierGap,accountChecks};
}
