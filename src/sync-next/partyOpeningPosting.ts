import {mirrorPartyPrices} from '../utils/customerItemPricing';
import type {Party,InventoryItem} from '../types';
import {isCashCustomerParty} from '../utils/partyUtils';
import {isCashSupplier} from '../utils/cashSupplier';
import type {ProposedChange} from './types';
import {validateChanges} from './types';
export type OpeningRows=Record<string,readonly {id:string;value:any;version?:number}[]>;
const fail=(m:string):never=>{throw Error(m)};
const cents=(v:number)=>{if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>1e-5)fail('PARTY_OPENING_AMOUNT_INVALID');return Math.round(v*100)};
const money=(n:number)=>{if(!Number.isSafeInteger(n))fail('PARTY_OPENING_AMOUNT_INVALID');return n/100};
export const OPENING_EQUITY_CODE='3190';
export const OPENING_EQUITY_NAME='\u062d\u0633\u0627\u0628 \u0645\u0648\u0627\u0632\u0646\u0629 \u0627\u0644\u0623\u0631\u0635\u062f\u0629 \u0627\u0644\u0627\u0641\u062a\u062a\u0627\u062d\u064a\u0629';
const validDate=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function signedPartyOpening(p:any){
 const v=p.openingBalance??Math.abs(p.initialBalance??0),n=cents(v);
 if(n<0||p.openingBalanceType!==undefined&&!['debit','credit'].includes(p.openingBalanceType))fail('PARTY_OPENING_AMOUNT_INVALID');
 if(!n)return 0;
 if(!['customer','supplier'].includes(p.type)||!validDate(p.openingBalanceDate))fail('PARTY_OPENING_CLASSIFICATION_REQUIRED');
 return p.openingBalanceType==='credit'||!p.openingBalanceType&&p.type==='supplier'?-n:n;
}
export type PartyProfilePatch=Partial<Pick<Party,'name'|'phone'|'email'|'taxNumber'|'commercialRegister'|'contactPerson'|'city'|'address'|'creditLimit'|'notes'|'specialPrices'>>;
const profileStrings=['name','phone','email','taxNumber','commercialRegister','contactPerson','city','address','notes'] as const;
export function applyPartyProfile(p:Party,patch:PartyProfilePatch):Party{
 if(!patch||typeof patch!=='object'||Array.isArray(patch))fail('PARTY_PROFILE_INVALID');
 for(const [k,v] of Object.entries(patch)){
  if((profileStrings as readonly string[]).includes(k)){
   if(typeof v!=='string'||v.length>10000||k==='name'&&!v.trim())fail('PARTY_PROFILE_INVALID');
  }else if(k==='creditLimit'){
   if(typeof v!=='number'||!Number.isFinite(v)||v<0)fail('PARTY_PROFILE_INVALID');
  }else if(k==='specialPrices'){
   if(!v||typeof v!=='object'||Array.isArray(v)||Object.entries(v).some(([key,price])=>!key||['__proto__','constructor','prototype'].includes(key)||typeof price!=='number'||!Number.isFinite(price)||price<0))fail('PARTY_PROFILE_INVALID');
  }else fail('PARTY_PROFILE_FIELD_NOT_ALLOWED');
 }
 return {...p,...patch};
}
export function partyProfileChanges(p:Party,patch:PartyProfilePatch,inventory:readonly InventoryItem[],now:string):ProposedChange[]{
 const merged=applyPartyProfile(p,patch);
 const items=Object.prototype.hasOwnProperty.call(patch,'specialPrices')?mirrorPartyPrices(merged,inventory,now):[];
 return [{entity:'parties',id:p.id,value:JSON.parse(JSON.stringify(merged))},...items.map(value=>({entity:'inventory' as const,id:value.id,value:JSON.parse(JSON.stringify(value))}))];
}
export type OpeningRequest={kind:'reconcile'|'new'|'correct';id:string;date:string;now:string;partyId?:string;correction?:{amount:number;side:'debit'|'credit';sourceDate:string;reason:string;profile?:PartyProfilePatch}};
export const partyOpeningCommandId=(r:OpeningRequest)=>'party-opening-'+r.id;
export function buildPartyOpeningPosting(rows:OpeningRows,r:OpeningRequest,newParty?:any){
 if(!/^[a-zA-Z0-9-]{1,80}$/.test(r.id)||!validDate(r.date)||!Number.isFinite(Date.parse(r.now))||r.date!==r.now.slice(0,10))fail('PARTY_OPENING_REQUEST_INVALID');
 const live=(e:string)=>(rows[e]||[]).filter(x=>x.value&&!x.value._deleted);
 const ps=live('parties'),ac=live('accounts'),js=live('journalEntries');
 const journals=js.map(x=>x.value);
 const net=(code:string)=>journals.flatMap(j=>j.lines||[]).filter(l=>l.accountCode===code).reduce((n,l)=>n+cents(l.debit??0)-cents(l.credit??0),0);
 const account=(code:string,type:string)=>{const a=ac.filter(x=>x.value.code===code);if(a.length!==1||a[0].value.type!==type)fail('PARTY_OPENING_LEDGER_MISSING:'+code);return a[0]};
 const ar=account('1201','asset'),ap=account('2101','liability');
 // Historical AR/AP-to-journal differences are not caused by a new, verified
 // customer opening entry. Preserve their exact value instead of forcing a
 // reconciliation of unrelated older customers before a first-time save.
 const priorLedgerMismatch=cents(ar.value.balance)!==net('1201')||cents(ap.value.balance)!==-net('2101');
 const equityRows=ac.filter(x=>x.value.code===OPENING_EQUITY_CODE);
 if(equityRows.length>1||equityRows.some(x=>x.value.type!=='equity'||x.value.name!==OPENING_EQUITY_NAME||cents(x.value.balance)!==-net(OPENING_EQUITY_CODE)))fail('PARTY_OPENING_EQUITY_CONFLICT');
 if(!equityRows.length&&((rows.accounts||[]).some(x=>x.id==='account-opening-equity-3190')||net(OPENING_EQUITY_CODE)!==0))fail('PARTY_OPENING_EQUITY_CONFLICT');
 const equity=equityRows[0]||{id:'account-opening-equity-3190',value:{code:OPENING_EQUITY_CODE,name:OPENING_EQUITY_NAME,type:'equity',balance:0,isSystem:true}};
 const jid='je-party-opening-'+r.id;
 if((rows.journalEntries||[]).some(x=>x.id===jid))fail('PARTY_OPENING_ALREADY_POSTED');
 // A legacy journal may have been recorded as a manual journal, not as
 // party_opening. Detect opening evidence tied to the target, including a
 // control-account line paired with the opening equity account.
 const legacyOpeningEvidence=(partyId:string)=>journals.some(j=>j.referenceType!=='party_opening'&&
  (j.referenceId===partyId||j.lines?.some((l:any)=>l.counterpartyId===partyId||l.partyId===partyId))&&
  (/open|initial|migration/i.test(j.referenceType||'')||
   j.lines?.some((l:any)=>l.accountCode===OPENING_EQUITY_CODE)||
   /opening balance|initial balance|رصيد افتتاح|الأرصدة الافتتاحية/i.test(j.description||'')));
 const previouslyPosted=new Map<string,number>(),initialPosted=new Set<string>();
 for(const j of journals){
  if(j.referenceType!=='party_opening')continue;
  if(![1,2].includes(j.partyOpeningVersion)||!Array.isArray(j.openingSources)||!j.openingSources.length||!Array.isArray(j.lines))fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
  const seen=new Set<string>();
  for(const s of j.openingSources){
   const expectedCode=s.type==='customer'?'1201':s.type==='supplier'?'2101':'';
   if(!expectedCode||!ps.some(x=>x.id===s.partyId&&x.value.type===s.type)||seen.has(s.partyId)||!Number.isSafeInteger(s.signedMinor)||s.signedMinor===0||j.lines.filter((l:any)=>l.accountCode===expectedCode&&l.counterpartyId===s.partyId).reduce((n:number,l:any)=>n+cents(l.debit??0)-cents(l.credit??0),0)!==s.signedMinor)fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
   seen.add(s.partyId);
   if(j.partyOpeningVersion===1){if(initialPosted.has(s.partyId))fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');initialPosted.add(s.partyId);}
   else if(j.partyOpeningRequest?.kind!=='correct'||j.partyOpeningRequest.partyId!==s.partyId||!Number.isSafeInteger(s.beforeMinor)||!Number.isSafeInteger(s.afterMinor)||s.afterMinor-s.beforeMinor!==s.signedMinor||typeof j.partyOpeningRequest.correction?.reason!=='string'||j.partyOpeningRequest.correction.reason.trim().length<3)fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
   const cumulative=(previouslyPosted.get(s.partyId)||0)+s.signedMinor;
   if(!Number.isSafeInteger(cumulative))fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
   previouslyPosted.set(s.partyId,cumulative);
  }
  const sourceTotal=j.openingSources.reduce((n:number,s:any)=>n+s.signedMinor,0);
  const equityNet=j.lines.filter((l:any)=>l.accountCode===OPENING_EQUITY_CODE).reduce((n:number,l:any)=>n+cents(l.debit??0)-cents(l.credit??0),0);
  if(!Number.isSafeInteger(sourceTotal)||equityNet!==-sourceTotal||
   j.lines.some((l:any)=>l.accountCode!==OPENING_EQUITY_CODE&&!j.openingSources.some((s:any)=>
       l.counterpartyId===s.partyId&&l.accountCode===(s.type==='customer'?'1201':'2101'))))
    fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
 }

 // Narrow exception: the operator is saving a genuinely FIRST opening debit
 // for this customer. Reject if any target opening was already posted, if a
 // legacy initial amount exists, or if a different opening journal has evidence
 // for the same customer. All other opening corrections keep global guards.
 const candidate=r.kind==='correct'?ps.find(x=>x.id===r.partyId):undefined;
 const candidateCorrection=r.kind==='correct'?r.correction:undefined;
 const firstManualCustomerOpening=Boolean(
   candidate?.value.type==='customer'&&candidateCorrection?.side==='debit'&&
   typeof candidateCorrection.amount==='number'&&cents(candidateCorrection.amount)>0&&
   signedPartyOpening(candidate.value)===0&&
   cents(candidate.value.initialBalance??0)===0&&
   (previouslyPosted.get(candidate.id)||0)===0&&
   !legacyOpeningEvidence(candidate.id)
 );
 if(priorLedgerMismatch&&!firstManualCustomerOpening)fail('PARTY_OPENING_LEDGER_BASELINE_REVIEW');
 const sources:{partyId:string;type:string;sourceDate:string;signedMinor:number;name:string;beforeMinor?:number;afterMinor?:number}[]=[];
 let correctedParty:any;
 let profileChanges:ProposedChange[]=[];
 let arDelta=0,apDelta=0;
 if(r.kind==='new'){
  if(r.correction!==undefined||!newParty||typeof newParty.name!=='string'||!newParty.name.trim()||newParty.id!==r.partyId||ps.some(x=>x.id===r.partyId)||(rows.parties||[]).some(x=>x.id===r.partyId))fail('PARTY_OPENING_NEW_ID_INVALID');
  const amount=signedPartyOpening(newParty);
  if(isCashSupplier(newParty)||isCashCustomerParty(newParty)||!amount||cents(newParty.balance)!==amount||newParty.openingBalanceDate>r.date||newParty._deleted)fail('PARTY_OPENING_NEW_BALANCE_INVALID');
  sources.push({partyId:newParty.id,type:newParty.type,sourceDate:newParty.openingBalanceDate,signedMinor:amount,name:newParty.name});
 }else if(r.kind==='reconcile'){
  if(r.partyId!==undefined||r.correction!==undefined)fail('PARTY_OPENING_REQUEST_INVALID');
  for(const p of ps){
   const v=p.value,amount=signedPartyOpening(v);
   if(v.type==='both'&&cents(v.balance)!==0)fail('PARTY_OPENING_CLASSIFICATION_REQUIRED');
   if(previouslyPosted.has(p.id)){
    if(previouslyPosted.get(p.id)!==amount)fail('PARTY_OPENING_POSTED_AMOUNT_CHANGED');
    continue;
   }
   if(!amount)continue;
   if(v.openingBalanceDate>r.date)fail('PARTY_OPENING_REQUEST_INVALID');
   if(legacyOpeningEvidence(p.id))fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
   sources.push({partyId:p.id,type:v.type,sourceDate:v.openingBalanceDate,signedMinor:amount,name:v.name});
  }
  // Do not manufacture a plug: the documented missing openings must equal
  // the full signed control-account gaps, independently for each ledger.
  const customerTotal=ps.filter(x=>x.value.type==='customer').reduce((n,x)=>n+cents(x.value.balance),0);
  const supplierTotal=ps.filter(x=>x.value.type==='supplier').reduce((n,x)=>n+cents(x.value.balance),0);
  const customerMissing=sources.filter(s=>s.type==='customer').reduce((n,s)=>n+s.signedMinor,0);
  const supplierMissing=sources.filter(s=>s.type==='supplier').reduce((n,s)=>n+s.signedMinor,0);
  if(customerTotal-cents(ar.value.balance)!==customerMissing||supplierTotal+cents(ap.value.balance)!==supplierMissing)fail('PARTY_OPENING_CONTROL_GAP_NOT_EXACT');
 }else if(r.kind==='correct'){
  const p=ps.find(x=>x.id===r.partyId),c=r.correction;
  if(!p||!c||newParty!==undefined||typeof c.reason!=='string'||c.reason.trim().length<3||c.reason.length>500||!['debit','credit'].includes(c.side)||!validDate(c.sourceDate)||c.sourceDate>r.date||isCashSupplier(p.value)||isCashCustomerParty(p.value)||!['customer','supplier'].includes(p.value.type))fail('PARTY_OPENING_CORRECTION_INVALID');
  // A first-time CUSTOMER opening is an independently balanced new event:
  // credit the opening-equity account and debit AR by exactly the same delta.
  // This leaves ALL pre-existing unrelated control gaps unchanged.
  // Repeated or nonzero opening edits still require the strict full baseline.
  if(!firstManualCustomerOpening){
   for(const x of ps){
    if(x.value.type==='both'&&cents(x.value.balance)!==0)fail('PARTY_OPENING_CLASSIFICATION_REQUIRED');
    if((previouslyPosted.get(x.id)||0)!==signedPartyOpening(x.value))fail('PARTY_OPENING_RECONCILE_FIRST');
   }
   const customerTotal=ps.filter(x=>x.value.type==='customer').reduce((n,x)=>n+cents(x.value.balance),0);
   const supplierTotal=ps.filter(x=>x.value.type==='supplier').reduce((n,x)=>n+cents(x.value.balance),0);
   if(customerTotal!==cents(ar.value.balance)||supplierTotal!==-cents(ap.value.balance))fail('PARTY_OPENING_CONTROL_GAP_NOT_EXACT');
  }
  // A legacy opening is accounting evidence even if the card happens to say
  // zero and the global totals balance. Never silently post over that evidence.
  if(legacyOpeningEvidence(p.id))fail('PARTY_OPENING_LEGACY_EVIDENCE_REVIEW');
  const before=previouslyPosted.get(p.id)||0,amount=cents(c.amount);
  if(signedPartyOpening(p.value)!==before)fail('PARTY_OPENING_RECONCILE_FIRST');
  if(amount<0||before!==0&&c.sourceDate!==p.value.openingBalanceDate)fail('PARTY_OPENING_CORRECTION_DATE_OR_AMOUNT_INVALID');
  const after=c.side==='credit'?-amount:amount,delta=after-before;
  if(!delta)fail('PARTY_OPENING_NOTHING_TO_POST');
  correctedParty={...p.value,openingBalance:money(amount),openingBalanceType:c.side,openingBalanceDate:c.sourceDate,balance:money(cents(p.value.balance)+delta)};
  if(p.value.initialBalance!==undefined)correctedParty.initialBalance=money(amount);
  if(c.profile!==undefined){profileChanges=partyProfileChanges(correctedParty,c.profile,live('inventory').map(x=>x.value),r.now);correctedParty=profileChanges[0].value;}
  sources.push({partyId:p.id,type:p.value.type,sourceDate:c.sourceDate,signedMinor:delta,name:p.value.name,beforeMinor:before,afterMinor:after});
 }else fail('PARTY_OPENING_REQUEST_INVALID');
 if(!sources.length)fail('PARTY_OPENING_NOTHING_TO_POST');
 sources.sort((a,b)=>a.partyId.localeCompare(b.partyId));
 const lines=sources.map(s=>{
  const a=s.type==='customer'?ar:ap,n=s.signedMinor;
  if(s.type==='customer')arDelta+=n;else apDelta+=n;
  return {accountCode:a.value.code,accountName:a.value.name,debit:money(Math.max(0,n)),credit:money(Math.max(0,-n)),counterpartyId:s.partyId,description:s.name+' '+s.sourceDate};
 });
 const delta=arDelta+apDelta;
 if(delta)lines.push({accountCode:OPENING_EQUITY_CODE,accountName:OPENING_EQUITY_NAME,debit:money(Math.max(0,-delta)),credit:money(Math.max(0,delta)),counterpartyId:'',description:OPENING_EQUITY_NAME});
 const changes:ProposedChange[]=[];
 const add=(entity:ProposedChange['entity'],id:string,value:any)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 if(r.kind==='new')add('parties',newParty.id,newParty);
 if(r.kind==='correct'){add('parties',correctedParty.id,correctedParty);for(const change of profileChanges.slice(1))add(change.entity,change.id,change.value);}
 if(arDelta)add('accounts',ar.id,{...ar.value,balance:money(cents(ar.value.balance)+arDelta)});
 if(apDelta)add('accounts',ap.id,{...ap.value,balance:money(cents(ap.value.balance)-apDelta)});
 if(delta)add('accounts',equity.id,{...equity.value,balance:money(cents(equity.value.balance)+delta)});
 add('journalEntries',jid,{id:jid,entryNumber:'OPEN-'+r.id,date:r.date,createdAt:r.now,referenceType:'party_opening',referenceId:r.partyId||r.id,description:r.kind==='correct'?OPENING_EQUITY_NAME+' - '+r.correction!.reason:OPENING_EQUITY_NAME,partyOpeningVersion:r.kind==='correct'?2:1,partyOpeningRequest:r,openingSources:sources,lines});
 validateChanges(changes);
 return {changes,sources,arDelta:money(arDelta),apDelta:money(-apDelta),equityDelta:money(delta)};
}
