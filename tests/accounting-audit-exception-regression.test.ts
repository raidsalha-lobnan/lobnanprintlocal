import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assessFinancialChains} from '../local-server/financial-chain-audit.mjs';
import {assessWorkspaceRecords} from '../local-server/operational-health-audit.mjs';

const file=(name:string)=>readFileSync(new URL('../scripts/'+name,import.meta.url),'utf8');
const integrity=file('accounting-integrity-audit.sql');
const chain=file('accounting-document-chain-audit.sql');
const row=(record_id:string,value:object|null)=>({record_id,value:value===null?null:{id:record_id,...value}});
const line=(accountCode:string,debit:number,credit:number)=>({accountCode,debit,credit});

test('every SQL audit remains read-only and retains real exceptions',()=>{
 for(const source of [integrity,chain]){
  assert.match(source,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
  assert.match(source,/\nCOMMIT;/);
  assert.doesNotMatch(source,/^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\b/im);
 }
 assert.match(integrity,/INVOICES_VS_REVENUE/);
 assert.match(integrity,/UNPOSTED_NON_QUOTATION_INVOICES/);
 assert.match(integrity,/QUOTATION_UNEXPECTED_LEDGER/);
 assert.match(integrity,/VOUCHER_POSTING_MISMATCH/);
 assert.match(integrity,/COUNT_VERIFIED_EMBEDDED_PURCHASE/);
});
test('unposted QUO is excluded by evidence but a posted or missing-approval invoice stays detectable',()=>{
 assert.match(integrity,/i\.value->>'isAccountingPosted'='true' OR j\.id IS NOT NULL/);
 assert.match(integrity,/COALESCE\(i\.value->>'invoiceNumber',''\) NOT LIKE 'QUO-%'/);
 assert.match(integrity,/COALESCE\(i\.value->>'invoiceNumber',''\) LIKE 'QUO-%'/);
 const quote=row('quote',{invoiceNumber:'QUO-0001',isAccountingPosted:false,totalAmount:1451,subtotal:1451,items:[]});
 assert.equal(assessFinancialChains({invoices:[quote]}).byType.INVOICE_REVENUE_MISMATCH,undefined);
 assert.equal(assessFinancialChains({invoices:[quote]}).byType.INVOICE_SALES_JOURNAL_CARDINALITY,undefined);
 const posted=row('posted',{invoiceNumber:'INV-100',isAccountingPosted:true,totalAmount:1451,subtotal:1451,items:[]});
 assert.equal(assessFinancialChains({invoices:[posted]}).byType.INVOICE_SALES_JOURNAL_CARDINALITY,1);
 assert.equal(assessWorkspaceRecords({invoices:[posted]}).byType.POSTED_INVOICE_WITHOUT_LINKED_REVENUE,1);
});
test('SQL document checks ignore only null tombstones, not missing live inventory',()=>{
 assert.match(chain,/m\.entity='stockMovements' AND m\.value IS NOT NULL/);
 assert.match(chain,/i\.record_id=m\.value->>'itemId' AND i\.value IS NOT NULL/);
 assert.match(chain,/m\.record_id AS document_id/);
 const deletedStock=row('deleted-stock',null);
 const deletedInvoice=row('deleted-invoice',null);
 for(const check of [assessWorkspaceRecords,assessFinancialChains]){
  const result=check({stockMovements:[deletedStock],invoices:[deletedInvoice],inventory:[row('deleted-item',null)]});
  assert.equal(result.issueCount,0,'Tombstone should not create a false alarm');
  const broken=row('live-stock',{itemId:'missing-live-item',quantity:1,type:'out_sale'});
  const flagged=check({stockMovements:[broken],inventory:[row('deleted-item',null)]});
  assert.ok(flagged.issueCount>=1,'Live broken reference must be flagged');
 }
 const ignored=row('flagged-deleted',{_deleted:true,itemId:'missing',quantity:0,type:'out_sale'});
 assert.equal(assessWorkspaceRecords({stockMovements:[ignored]}).issueCount,0);
});
test('embedded purchase exemption requires the matching payment, treasury leg and source journal',()=>{
 const pid='pur-test-fixture',vid='vch-'+pid+'-bank';
 const p=row(pid,{supplierId:'p',counterpartyId:'p',paidAmount:3219,basePaidAmount:3219});
 const v=row(vid,{type:'payment',partyId:'p',paymentMethod:'bank_transfer',currency:'ILS',
  exchangeRate:1,amount:3219,baseAmount:3219,relatedDocType:'purchase',
  relatedDocId:pid,voucherNumber:'PAY-PUR-TEST-B',treasuryAccountCode:'CASH-1102'});
 const t=row('t',{accountCode:'CASH-1102',type:'bank_app',transactions:[{
  referenceId:pid,referenceType:'purchase',type:'withdrawal',baseAmount:-3219,
  amount:3219,currency:'ILS',exchangeRate:1,voucherNumber:'PAY-PUR-TEST-B'
 }]});
 const j=row('purchase-journal',{referenceType:'purchase',referenceId:pid,
  lines:[line('1301',3219,0),line('1102',0,3219)]});
 const data={purchases:[p],vouchers:[v],treasuries:[t],journalEntries:[j]};
 const clean=assessFinancialChains(data);
 assert.equal(clean.byType.VOUCHER_JOURNAL_CARDINALITY,undefined);
 assert.equal(clean.verifiedEmbeddedPurchaseVouchers.length,1);
 for(const broken of [
  {...data,treasuries:[]},
  {...data,treasuries:[row('t',{...t.value,transactions:[]})]},
  {...data,treasuries:[row('t',{...t.value,transactions:[...t.value.transactions,...t.value.transactions]})]},
  {...data,purchases:[row(pid,{...p.value,basePaidAmount:3200})]},
  {...data,journalEntries:[row('purchase-journal',{...j.value,lines:[line('1301',3000,0),line('1102',0,3000)]})]}
 ]){
  const audit=assessFinancialChains(broken);
  assert.equal(audit.byType.VOUCHER_JOURNAL_CARDINALITY,1,
   'Broken evidence must never be exempted');
 }
});
test('SQL purchase voucher exception verifies the whole source bundle, not just a prefix',()=>{
 for(const marker of [
  'purchase_candidates','checked_candidates','payment_bundles',
  'purchase_journals','verified_embedded','matching_treasuries',
  'linked_legs','valid_legs','any_own_journals','cash_credit',
  'bank_credit','balance_delta','pb.all_evidence_valid',
  'pc.movements=0','COUNT_VERIFIED_EMBEDDED_PURCHASE'
 ])assert.ok(integrity.includes(marker),marker);
 assert.match(integrity,/COUNT\(\*\) FILTER\(WHERE e\.record_id IS NULL/);
 assert.match(integrity,/pc\.record_id=CASE WHEN pc\.purchase_id LIKE 'pur-mini-%'/);
 assert.match(integrity,/AND pc\.linked_legs=1 AND pc\.valid_legs=1/);
});
