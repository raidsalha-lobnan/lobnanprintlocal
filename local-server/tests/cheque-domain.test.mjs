import test from 'node:test';
import assert from 'node:assert/strict';
import {planChequeTransition,CHEQUE_ACCOUNTS} from '../cheque-domain.mjs';
const day='2026-12-05',due='2027-01-05',settlement='2027-01-06';
const receive=(id='chq-in-1')=>({
 id:'a-rec-1',chequeId:id,kind:'receive',expectedChequeVersion:0,date:day,
 chequeNumber:'0017744',bankName:'البنك الإسلامي الفلسطيني',
 drawerName:'عميل/ساحب الحساب الأصلي',customerId:'customer-1',
 amount:3000,currency:'ILS',dueDate:due,nonTransferable:false,branchId:'br-1'
});
const issue=(id='chq-out-1')=>({
 id:'a-out-1',chequeId:id,kind:'issue',expectedChequeVersion:0,date:day,
 chequeNumber:'0017745',bankName:'البنك الإسلامي الفلسطيني',
 drawerName:'مطبعة ومكتبة لبنان',supplierId:'vendor-1',
 bankTreasuryCode:'CASH-1102',amount:2000,currency:'ILS',dueDate:due,branchId:'br-1'
});
const next=(p,kind,at,extras={})=>({
 id:'act-'+kind,chequeId:p.id,kind,date:at,branchId:p.branchId,expectedChequeVersion:p.history.length,...extras
});
const plan=(prev,action)=>planChequeTransition(prev,action,{
 serial:action.kind==='receive'?'CHQ-IN-00000001':action.kind==='issue'?'CHQ-OUT-00000001':undefined,
 now:'2026-12-05T12:00:00.000Z',actorId:'accountant-1'
});
const pairs=p=>p.lines.map(l=>[l.accountCode,l.debit,l.credit]);
const balanced=p=>assert.equal(p.lines.reduce((s,l)=>s+l.debit-l.credit,0),0);
test('receive -> deposit -> bank clearance, no bank balance before verified clearing',()=>{
 const initial=plan(null,receive());
 assert.equal(initial.next.status,'held');
 assert.equal(initial.next.location,'vault');
 assert.deepEqual(initial.partyDeltas,[{id:'customer-1',delta:-3000,type:'customer'}]);
 assert.equal(initial.bankDelta,0);
 assert.deepEqual(pairs(initial),[['1135',3000,0],['1201',0,3000]]);
 const deposited=plan(initial.next,next(initial.next,'deposit','2026-12-09',{
  bankTreasuryCode:'CASH-1102'
 }));
 assert.equal(deposited.next.status,'deposited');
 assert.equal(deposited.bankDelta,0);
 assert.deepEqual(pairs(deposited),[['1136',3000,0],['1135',0,3000]]);
 assert.throws(()=>plan(deposited.next,next(deposited.next,'clear_incoming',day,{
  bankReference:'bank-rcpt-123'
 })),/CHEQUE_HISTORY_INVALID|CHEQUE_NOT_DUE_YET/);
 assert.throws(()=>plan(deposited.next,next(deposited.next,'clear_incoming',settlement)),
  /CHEQUE_BANK_PROOF_REQUIRED/);
 const clear=plan(deposited.next,next(deposited.next,'clear_incoming',settlement,{
  bankReference:'bank-rcpt-123'
 }));
 assert.equal(clear.next.status,'collected');
 assert.equal(clear.bankDelta,3000);
 assert.equal(clear.bankTreasuryCode,'CASH-1102');
 assert.deepEqual(pairs(clear),[['1102',3000,0],['1136',0,3000]]);
 assert.equal(clear.partyDeltas.length,0);
 assert.throws(()=>plan(clear.next,next(clear.next,'clear_incoming',settlement,{
  bankReference:'again'
 })),/CHEQUE_CLEAR_INVALID_STATE/);
 for(const item of [initial,deposited,clear])balanced(item);
});
test('incoming cheque endorsed to supplier retains original drawer, source customer and current holder',()=>{
 const source=plan(null,receive());
 const endorsed=plan(source.next,next(source.next,'endorse','2026-12-10',{
  supplierId:'vendor-1',notes:'سند تسليم موقع من المورد'
 }));
 assert.equal(endorsed.next.status,'endorsed');
 assert.equal(endorsed.next.holderId,'vendor-1');
 assert.equal(endorsed.next.sourceCustomerId,'customer-1');
 assert.equal(endorsed.bankDelta,0);
 assert.deepEqual(endorsed.partyDeltas,[{id:'vendor-1',delta:3000,type:'supplier'}]);
 assert.deepEqual(pairs(endorsed),[
  ['2101',3000,0],['2186',0,3000],['1137',3000,0],['1135',0,3000]
 ]);
 const clear=plan(endorsed.next,next(endorsed.next,'clear_endorsed',settlement,{
  bankReference:'supplier-confirmation-421'
 }));
 assert.equal(clear.next.status,'endorsed_collected');
 assert.equal(clear.bankDelta,0);
 assert.deepEqual(pairs(clear),[['2186',3000,0],['1137',0,3000]]);
 assert.deepEqual(clear.partyDeltas,[]);
 const returned=plan(endorsed.next,next(endorsed.next,'return_incoming',settlement,{
  bankReference:'rejected-bank-421'
 }));
 assert.equal(returned.next.status,'returned');
 assert.deepEqual(returned.partyDeltas,[
  {id:'vendor-1',delta:-3000,type:'supplier'},
  {id:'customer-1',delta:3000,type:'customer'}
 ]);
 assert.deepEqual(pairs(returned),[
  ['1201',3000,0],['1137',0,3000],['2186',3000,0],['2101',0,3000]
 ]);
 balanced(endorsed);balanced(clear);balanced(returned);
});
test('incoming cheque deposited cannot be endorsed without formally restoring it to the vault',()=>{
 const receipt=plan(null,receive());
 const deposit=plan(receipt.next,next(receipt.next,'deposit',day,{
  bankTreasuryCode:'CASH-1102'
 }));
 assert.throws(()=>plan(deposit.next,next(deposit.next,'endorse',day,{supplierId:'vendor-1'})),
 /CHEQUE_ENDORSE_INVALID_STATE/);
});
test('non-transferable incoming cheque cannot be endorsed',()=>{
 const rec=plan(null,{...receive(),nonTransferable:true});
 assert.throws(()=>plan(rec.next,next(rec.next,'endorse',day,{supplierId:'vendor-1'})),
 /CHEQUE_ENDORSE_INVALID_STATE/);
});
test('outgoing: draft -> hand over -> paid; account bank only after clearing',()=>{
 const draft=plan(null,issue());
 assert.equal(draft.affectsLedger,false);
 assert.equal(draft.next.status,'draft');
 const delivered=plan(draft.next,next(draft.next,'deliver','2026-12-09',{notes:'توقيع استلام المورد'}));
 assert.equal(delivered.next.status,'delivered');
 assert.deepEqual(delivered.partyDeltas,[{id:'vendor-1',delta:2000,type:'supplier'}]);
 assert.equal(delivered.bankDelta,0);
 assert.deepEqual(pairs(delivered),[['2101',2000,0],['2185',0,2000]]);
 assert.throws(()=>plan(delivered.next,next(delivered.next,'clear_outgoing',settlement)),
 /CHEQUE_BANK_PROOF_REQUIRED/);
 const clear=plan(delivered.next,next(delivered.next,'clear_outgoing',settlement,{
  bankReference:'debit-1024'
 }));
 assert.equal(clear.bankDelta,-2000);
 assert.deepEqual(pairs(clear),[['2185',2000,0],['1102',0,2000]]);
 assert.equal(clear.next.status,'paid');
 assert.throws(()=>plan(clear.next,next(clear.next,'return_outgoing',settlement,{
  bankReference:'return-after-paid'
 })),/CHEQUE_OUTGOING_RETURN_INVALID_STATE/);
 for(const item of [delivered,clear])balanced(item);
});
test('outgoing returned opens supplier payable without bank movement; draft cancellation never posts',()=>{
 const draft=plan(null,issue());
 const cancelled=plan(draft.next,next(draft.next,'cancel_draft',day));
 assert.equal(cancelled.affectsLedger,false);
 assert.equal(cancelled.next.status,'cancelled');
 const sent=plan(draft.next,next(draft.next,'deliver',day,{notes:'توقيع استلام المورد'}));
 const returned=plan(sent.next,next(sent.next,'return_outgoing',settlement,{
  bankReference:'rejected-in-bank'
 }));
 assert.deepEqual(returned.partyDeltas,[{id:'vendor-1',delta:-2000,type:'supplier'}]);
 assert.equal(returned.bankDelta,0);
 assert.deepEqual(pairs(returned),[['2185',2000,0],['2101',0,2000]]);
});
test('wrong amounts, dates, currency, revision, or optimistic versions never post',()=>{
 for(const amount of [0,-1,Infinity,1.001])assert.throws(()=>plan(null,{...receive(),amount}),/CHEQUE_AMOUNT_INVALID/);
 for(const date of ['2027-02-30','5/12/2026','wrong'])assert.throws(()=>plan(null,{...receive(),date}),/CHEQUE_ACTION_INVALID/);
 assert.throws(()=>plan(null,{...receive(),currency:'USD'}),/CHEQUE_EXCHANGE_RATE_INVALID/);
 assert.throws(()=>plan(null,{...receive(),expectedChequeVersion:1}),/CHEQUE_DOCUMENT_INVALID/);
 const rec=plan(null,receive());
 assert.throws(()=>plan(rec.next,{...next(rec.next,'deposit','2026-12-08',{bankTreasuryCode:'CASH-1102'}),expectedChequeVersion:0}),
  /CHEQUE_EXPECTED_VERSION_REQUIRED/);
});
test('an incoming returned cheque can be reaccepted ONCE under its original ID, without a second cheque',()=>{
 const rec=plan(null,receive());
 const returned=plan(rec.next,next(rec.next,'return_incoming','2026-12-10',{bankReference:'bank-returned'}));
 assert.equal(returned.next.status,'returned');
 const reac=plan(returned.next,next(returned.next,'reaccept','2026-12-15',{notes:'أصل الشيك مُستعاد بالخزنة'}));
 assert.equal(reac.next.id,rec.next.id);
 assert.equal(reac.next.sourceCustomerId,'customer-1');
 assert.equal(reac.next.status,'held');
 assert.deepEqual(reac.partyDeltas,[{id:'customer-1',delta:-3000,type:'customer'}]);
 assert.deepEqual(pairs(reac),[['1135',3000,0],['1201',0,3000]]);
 assert.throws(()=>plan(reac.next,next(reac.next,'reaccept','2026-12-15')),/CHEQUE_REACCEPT_INVALID_STATE/);
});
test('single-purpose suspense accounts have distinct asset/liability codes',()=>{
 assert.equal(new Set(Object.values(CHEQUE_ACCOUNTS).map(a=>a.code)).size,5);
 for(const a of Object.values(CHEQUE_ACCOUNTS))
  assert.ok(['asset','liability'].includes(a.type));
});
