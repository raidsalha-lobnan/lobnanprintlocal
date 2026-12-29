import test from 'node:test';
import assert from 'node:assert/strict';
import {buildStandaloneTreasuryPosting,standaloneTreasuryContraAllowed,type StandaloneTreasuryRequest} from '../src/sync-next/treasuryTransferPosting';
const rows=()=>({treasuries:[{id:'treasury-cash-main',value:{id:'treasury-cash-main',name:'Cash',type:'cash_box',accountCode:'CASH-1101',status:'active',currency:'ILS',balance:1000,currencyBalances:{ILS:1000},transactions:[]}}],accounts:[...([['1101','asset',1000],['3101','equity',0],['5205','expense',0]] as const).map(([code,type,balance])=>({id:code,value:{code,name:code,type,balance}}))],vouchers:[],journalEntries:[]});
const request=(id:string,operationType:'deposit'|'withdrawal',currencyCode='ILS',exchangeRate=1,amount=100):StandaloneTreasuryRequest=>({id:'trf-'+id,operationType,treasuryId:'treasury-cash-main',contraAccountCode:operationType==='deposit'?'3101':'5205',amount,currencyCode,exchangeRate,date:'2026-12-29',now:'2026-12-29T12:00:00.000Z'});
const apply=(r:Record<string,any[]>,changes:ReturnType<typeof buildStandaloneTreasuryPosting>)=>{for(const c of changes)r[c.entity]=[...(r[c.entity]||[]).filter(x=>x.id!==c.id),{id:c.id,value:c.value}];};
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
test('standalone native deposit and weighted withdrawal are balanced, atomic and duplicate-proof',()=>{
 const r=rows(),dep=request(a,'deposit','USD',3.5);
 const d=buildStandaloneTreasuryPosting(r,dep);assert.equal(d.length,5);apply(r,d);
 assert.equal(r.treasuries[0].value.balance,1350);assert.throws(()=>buildStandaloneTreasuryPosting(r,dep),/ALREADY_POSTED/);
 const w=buildStandaloneTreasuryPosting(r,request(b,'withdrawal','USD',4,50));apply(r,w);
 assert.equal(r.treasuries[0].value.balance,1175);assert.equal((r.treasuries[0].value.currencyBalances as any).USD,50);
 const journal=w.find(c=>c.entity==='journalEntries')!.value as any;
 assert.equal(journal.lines.reduce((s:number,l:any)=>s+Math.round(100*l.debit)-Math.round(100*l.credit),0),0);
 assert.equal(journal.lines.find((l:any)=>l.accountCode==='4198').credit,25);
 assert.equal((w.find(c=>c.entity==='vouchers')!.value as any).cashBookAmount,175);
 assert.throws(()=>buildStandaloneTreasuryPosting(r,request('33333333-3333-4333-8333-333333333333','withdrawal','USD',4,51)),/INSUFFICIENT_BALANCE/);
});
test('control accounts cannot bypass scoped financial posting',()=>{
 assert.equal(standaloneTreasuryContraAllowed({code:'1201',type:'asset'},'deposit'),false);
 assert.equal(standaloneTreasuryContraAllowed({code:'5209',type:'expense'},'withdrawal'),true);
 assert.throws(()=>buildStandaloneTreasuryPosting(rows(),{...request(a,'deposit'),contraAccountCode:'1101'}),/CONTRA_INVALID/);
});
