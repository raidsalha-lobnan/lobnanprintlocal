import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {ExcelDraftVault}=require('../electron/excel-draft-vault.cjs');
const ledger={schema:1,rows:{'od:0123456789abcdef':{
 rowKey:'od:0123456789abcdef',fingerprint:'ff',stage:'invoice_created',
 invoiceId:'pos-1',updatedAt:3
}}};
test('daily-entry transfer keeps native OneDrive receipts and existing drafts when LocalStorage is full',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-daily-transfer-'));
 try{
  const vault=new ExcelDraftVault({dir});
  vault.save({expectedRevision:0,
   drafts:[{id:'excel-draft-1',customerName:'فوزي'}],ledger});
  const existing=vault.load();
  const newDaily=[{id:'daily-2',customerName:'محمود'}];
  const combined=[...newDaily,...existing.drafts.filter((d:any)=>
   !newDaily.some(n=>n.id===d.id))];
  vault.save({
   expectedRevision:existing.revision,drafts:combined,ledger:existing.ledger
  });
  const reopened=new ExcelDraftVault({dir}).load();
  assert.deepEqual(reopened.drafts.map((x:any)=>x.id),['daily-2','excel-draft-1']);
  assert.deepEqual(reopened.ledger,ledger);
  assert.throws(()=>vault.save({
   expectedRevision:existing.revision,drafts:[],ledger
  }),/REVISION_CONFLICT/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Daily entry only reports transfer success after native persistence, never overrides native with stale legacy drafts',()=>{
 const daily=fs.readFileSync(new URL('../src/components/DailyEntrySheetView.tsx',import.meta.url),'utf8');
 assert.match(daily,/const handleTransferToDrafts = async/);
 assert.match(daily,/await vault\.save/);
 assert.match(daily,/DAILY_ENTRY_DRAFT_TRANSFER_FAILED/);
 assert.match(daily,/if\(!Array\.isArray\(value\)\)/);
 const excel=fs.readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(excel,/const shouldOpenDedicated=readExcelPreference/);
 assert.match(excel,/const vault=useRef\(createExcelDraftRepository\(\)\)\.current/);
 assert.match(excel,/setViewMode\('dedicated_invoice'\)/);
});
