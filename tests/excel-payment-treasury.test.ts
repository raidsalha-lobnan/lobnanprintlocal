import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareClipboardGridRows,suggestGridFieldMapping} from '../src/services/excelGridImport';
import {convertSingleRowsToMultiDrafts,syncExcelAutoPayment,resolveExcelPaymentTreasury} from '../src/services/liveSheetService';
import type {TreasuryAccount} from '../src/types';

const treasury=(id:string,name:string,accountCode:string,type:TreasuryAccount['type']='bank_account',status:TreasuryAccount['status']='active'):TreasuryAccount=>({id,name,accountCode,type,status,balance:0,createdAt:'2026-12-31'});
const cash=treasury('cash','الصندوق الرئيسي','CASH-1101','cash_box');
const bank=treasury('bank','بنك فلسطين','CASH-1102');
const other=treasury('other','البنك الإسلامي','CASH-1103');
const rows=(treasuryName:string,invoiceNote='تسليم عاجل',paymentNote='إيصال ١٢',method='')=>{
  const table=[
    ['اسم العميل','البيان','المبلغ','ملاحظات الفاتورة','ملاحظات الدفع','صندوق الدفع','طريقة الدفع'],
    ['أم مجد','طباعة بطاقة','200',invoiceNote,paymentNote,treasuryName,method]
  ];
  const roles=suggestGridFieldMapping(table);
  assert.equal(roles.roles[3],'invoiceNotes');
  assert.equal(roles.roles[4],'notes');
  assert.equal(roles.roles[5],'paymentTreasury');
  return prepareClipboardGridRows(table,roles.roles,true);
};
test('invoice note, payment note, and treasury are independently imported',()=>{
  const raw=rows('فلسطين')[0];
  assert.equal(raw.invoiceNotes,'تسليم عاجل');
  assert.equal(raw.paymentNotes,'إيصال ١٢');
  assert.equal(raw.notes,undefined);
  const [draft]=convertSingleRowsToMultiDrafts([raw],false,[],[],[cash,bank,other]);
  assert.equal(draft.notes,'تسليم عاجل');
  assert.equal(draft.paymentNotes,'إيصال ١٢');
  assert.equal(draft.bankTreasuryCode,'CASH-1102');
  assert.equal(draft.paymentMethod,'bank_transfer');
  assert.equal(draft.autoPaymentLeg,'bank');
  assert.equal(draft.bankAmount,'200');
  assert.equal(draft.cashAmount,'0');
  assert.ok(draft.items.every(i=>!i.notes?.includes('إيصال')));
  assert.equal(draft.isApproved,false);
});
test('auto full amount follows net total and correct currency rates; manual amounts are not changed',()=>{
  const [draft]=convertSingleRowsToMultiDrafts(rows('البنك الإسلامي'),false,[],[],[cash,bank,other]);
  const adjusted=syncExcelAutoPayment({...draft,totalAmount:300,currency:'USD',exchangeRate:3.5,bankCurrency:'ILS',bankExchangeRate:99});
  assert.equal(adjusted.bankAmount,'1050');
  assert.equal(syncExcelAutoPayment({...adjusted,totalAmount:200}).bankAmount,'700');
  const manual={...adjusted,autoPaymentLeg:undefined,bankAmount:'50',totalAmount:20};
  assert.equal(syncExcelAutoPayment(manual),manual);
});
test('ambiguous, unknown, inactive, or conflicting explicit treasury requires review',()=>{
  for(const [label,list,method] of [
    ['فلسطين',[bank,treasury('second','بنك فلسطين','CASH-1104')],''],
    ['غير موجود',[cash,bank],''],
    ['بنك فلسطين',[cash,{...bank,status:'inactive'}],''],
    ['بنك فلسطين',[cash,bank],'آجل']
  ] as const){
    const [draft]=convertSingleRowsToMultiDrafts(rows(label,'','',method),false,[],[],[...list] as TreasuryAccount[]);
    assert.equal(draft.matchedTreasuryStatus,'review');
    assert.equal(draft.autoPaymentLeg,undefined);
    assert.equal(draft.bankAmount,undefined);
  }
});
test('invoice notes and customer names never select treasury, credit remains unpaid',()=>{
  const raw=rows('','بنك فلسطين','','آجل');
  raw[0].customerName='بنك فلسطين';
  const [draft]=convertSingleRowsToMultiDrafts(raw,false,[],[],[cash,bank]);
  assert.equal(draft.paymentMethod,'credit');
  assert.equal(draft.bankTreasuryCode,undefined);
  assert.equal(draft.autoPaymentLeg,undefined);
});
test('grouping never combines two distinct payment treasuries',()=>{
  const imported=[...rows('بنك فلسطين'),...rows('البنك الإسلامي')];
  const drafts=convertSingleRowsToMultiDrafts(imported,true,[],[],[cash,bank,other]);
  assert.equal(drafts.length,2);
  assert.deepEqual(drafts.map(d=>d.bankTreasuryCode),['CASH-1102','CASH-1103']);
});

test('a unique long-name typo can be matched but a numeric account typo cannot',()=>{
  const [matched]=convertSingleRowsToMultiDrafts(rows('بنك فلسطن'),false,[],[],[cash,bank,other]);
  assert.equal(matched.bankTreasuryCode,'CASH-1102');
  const [review]=convertSingleRowsToMultiDrafts(rows('CASH-1105'),false,[],[],[cash,bank,other]);
  assert.equal(review.matchedTreasuryStatus,'review');
});

test('rematching a manually edited payment does not re-enable automatic full settlement',()=>{
  const [draft]=convertSingleRowsToMultiDrafts(rows('فلسطين'),false,[],[],[cash,bank,other]);
  const manual={...draft,autoPaymentLeg:undefined,bankAmount:'25',bankTreasuryCode:'CASH-1103'};
  assert.deepEqual(resolveExcelPaymentTreasury(manual,[cash,bank,other]),{});
  assert.equal(syncExcelAutoPayment({...manual,totalAmount:500}).bankAmount,'25');
});
