import test from 'node:test';
import assert from 'node:assert/strict';
import {planVoucherTreasuryRevision as plan} from '../voucher-treasury-revision.mjs';
import {assessFinancialChains} from '../financial-chain-audit.mjs';
import {validateNativeTreasuryTransition} from '../native-currency-transition.mjs';
const row=(record_id,value,version=1)=>({record_id,value,version});
function fixture(type='receipt',currency='ILS'){
 const receipt=type==='receipt',amount=40,base=currency==='ILS'?40:140,sign=receipt?1:-1;
 const v={id:'v1',voucherNumber:receipt?'RCT-00000034':'PAY-00000034',type,partyId:'p1',date:'2026-11-30',amount,baseAmount:base,currency,exchangeRate:base/amount,paymentMethod:'bank_transfer',treasuryAccountCode:'CASH-1106'};
 const tx={id:'tx-original',treasuryId:'bank',referenceId:v.id,referenceType:type,voucherNumber:v.voucherNumber,type:receipt?'deposit':'withdrawal',amount,baseAmount:sign*base,currency};
 const opening={id:'tx-opening',type:'deposit',amount:100,baseAmount:currency==='ILS'?100:300,currency};
 const balance=opening.baseAmount+sign*base, units=100+sign*amount;
 const bank=row('bank',{id:'bank',accountCode:'CASH-1106',name:'Bank',type:'bank_account',status:'active',currency,balance,currencyBalances:{[currency]:units},transactions:[tx,opening]});
 const cash=row('cash',{id:'cash',accountCode:'CASH-1101',name:'Cash',type:'cash_box',status:'active',balance:currency==='ILS'?100:350,currencyBalances:{[currency]:100},transactions:currency==='ILS'?[]:[{...opening,id:'tx-cash-opening',baseAmount:350}]});
 const bank2=row('bank2',{...cash.value,id:'bank2',accountCode:'CASH-1107',type:'bank_account',currency});
 const journal=row('je-original',{id:'je-original',referenceType:type,referenceId:v.id,lines:[{accountCode:'1102',debit:receipt?base:0,credit:receipt?0:base},{accountCode:receipt?'1201':'2101',debit:receipt?0:base,credit:receipt?base:0}]});
 return {voucherRow:row(v.id,v),treasuryRows:[bank,cash,bank2],journalRows:[journal],accountRows:[row('a1',{code:'1101',name:'Cash',type:'asset',balance:cash.value.balance}),row('a2',{code:'1102',name:'Bank',type:'asset',balance:balance})],request:{voucherId:'v1',expectedVersion:1,commandId:'vtr-1',treasuryAccountCode:'CASH-1101',confirmed:true},actor:'admin',now:'2026-12-24T10:00:00Z'};
}
const get=(changes,entity,id)=>changes.find(c=>c.entity===entity&&(!id||c.id===id));
for(const type of ['receipt','payment'])test(type+' reclassifies exactly once, never changes counterparty or amount',()=>{
 const f=fixture(type),before=structuredClone(f),changes=plan(f),s=type==='receipt'?1:-1;
 assert.deepEqual(f,before);
 assert.equal(get(changes,'vouchers').value.voucherNumber,f.voucherRow.value.voucherNumber);
 assert.equal(get(changes,'vouchers').value.amount,40);
 assert.equal(get(changes,'treasuries','bank').value.balance,100);
 assert.equal(get(changes,'treasuries','cash').value.balance,100+s*40);
 assert.equal(get(changes,'accounts','a1').value.balance,100+s*40);
 assert.equal(get(changes,'accounts','a2').value.balance,100);
 assert.equal(changes.filter(c=>c.entity==='parties').length,0);
 assert.deepEqual(get(changes,'treasuries','bank').value.transactions[1],f.treasuryRows[0].value.transactions[0]);
 assert.deepEqual(get(changes,'journalEntries').value.lines.map(l=>l.debit-l.credit),[-s*40,s*40]);
});
test('foreign receipt reverses its historical cost, not weighted average',()=>{
 const f=fixture('receipt','USD'),changes=plan(f),trust={commandId:'vtr-1',voucherId:'v1'};
 for(const r of f.treasuryRows.slice(0,2))validateNativeTreasuryTransition(r.value,get(changes,'treasuries',r.record_id).value,{changes},trust);
 assert.equal(get(changes,'treasuries','bank').value.balance,300);
 assert.equal(get(changes,'treasuries','cash').value.balance,490);
 assert.throws(()=>validateNativeTreasuryTransition(f.treasuryRows[0].value,get(changes,'treasuries','bank').value,{changes}),/FX_CARRYING_COST/);
});
test('same GL account correction and repeated corrections preserve chain',()=>{
 const f=fixture();f.request.treasuryAccountCode='CASH-1107';
 const c=plan(f);assert.equal(c.filter(r=>r.entity==='accounts').length,0);
 const apply=(rows,entity)=>rows.map(r=>{const found=get(c,entity,r.record_id);return found?row(r.record_id,found.value,r.version+1):r});
 f.voucherRow=apply([f.voucherRow],'vouchers')[0];f.treasuryRows=apply(f.treasuryRows,'treasuries');
 const j=get(c,'journalEntries');f.journalRows.push(row(j.id,j.value));
 f.request={...f.request,expectedVersion:2,commandId:'vtr-2',treasuryAccountCode:'CASH-1101'};
 const second=plan(f);assert.equal(get(second,'vouchers').value.treasuryRevisionHistory.length,2);
 assert.equal(get(second,'treasuries','bank2').value.balance,100);
});
test('stale version, insufficient funds, missing proof, linked docs fail closed',()=>{
 for(const [modify,reason] of [
 [f=>f.request.expectedVersion=2,/VERSION_CONFLICT/],
 [f=>{f.treasuryRows[0].value.balance=20;f.treasuryRows[0].value.currencyBalances.ILS=20},/INSUFFICIENT/],
 [f=>f.journalRows=[],/JOURNAL/],
 [f=>f.voucherRow.value.referenceInvoiceId='invoice1',/LINKED_SETTLEMENT_EVIDENCE/],
 [f=>f.treasuryRows[0].value.transactions.push({...f.treasuryRows[0].value.transactions[0]}),/INITIAL_MOVEMENT_NOT_UNIQUE/]
 ]){const f=fixture();modify(f);assert.throws(()=>plan(f),reason);}
});

test('linked independent receipt is reclassified without invoice or party changes',()=>{
 const f=fixture();f.voucherRow.value.referenceInvoiceId='invoice1';
 f.linkedDocument=row('invoice1',{id:'invoice1',customerId:'p1',currency:'ILS',isAccountingPosted:true,receiptVoucherTotalBase:40});
 const changes=plan(f);
 assert.equal(changes.some(r=>r.entity==='invoices'||r.entity==='parties'),false);
 assert.equal(get(changes,'vouchers').value.referenceInvoiceId,'invoice1');
 f.linkedDocument.value.customerId='other';assert.throws(()=>plan(f),/LINKED_SETTLEMENT_EVIDENCE/);
});

test('financial audit verifies correction chain instead of flagging it as duplicate cash',()=>{
 const f=fixture();f.voucherRow.value.accountCode='1201';
 f.treasuryRows[0].value.transactions[0].exchangeRate=1;
 const changes=plan(f);
 const after=(rows,entity)=>rows.map(r=>{const c=get(changes,entity,r.record_id);return c?row(r.record_id,c.value,r.version+1):r});
 const j=get(changes,'journalEntries');
 const data={vouchers:after([f.voucherRow],'vouchers'),treasuries:after(f.treasuryRows,'treasuries'),journalEntries:[...f.journalRows,row(j.id,j.value)],accounts:after(f.accountRows,'accounts')};
 const audit=assessFinancialChains(data).byType;
 for(const k of ['VOUCHER_TREASURY_CARDINALITY','VOUCHER_TREASURY_POSTING_MISMATCH','VOUCHER_TREASURY_CORRECTION_CHAIN_INVALID'])assert.equal(audit[k],undefined);
 data.treasuries.find(r=>r.record_id==='cash').value.transactions[0].baseAmount=39;
 assert.equal(assessFinancialChains(data).byType.VOUCHER_TREASURY_CORRECTION_CHAIN_INVALID,1);
});
