import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {readExcelPreference,writeExcelPreference}
 from '../src/services/excelStoragePreferences';

const require=createRequire(import.meta.url);
const {ExcelDraftVault}=require('../electron/excel-draft-vault.cjs');
const registry={schema:1,rows:{}};
test('quota-full LocalStorage cannot crash Excel range selection; session preference works',()=>{
 const previousLocal=(globalThis as any).localStorage;
 const previousSession=(globalThis as any).sessionStorage;
 const cache=new Map<string,string>();
 (globalThis as any).localStorage={
  getItem:()=>null,
  setItem:()=>{throw new DOMException('Exceeded quota','QuotaExceededError');}
 };
 (globalThis as any).sessionStorage={
  getItem:(key:string)=>cache.get(key)??null,
  setItem:(key:string,val:string)=>{cache.set(key,val);},
  removeItem:(key:string)=>{cache.delete(key);}
 };
 try{
  assert.equal(writeExcelPreference('accounting_live_sheet_selected_rows_v1','17750-17817'),'session');
  assert.equal(readExcelPreference('accounting_live_sheet_selected_rows_v1'),'17750-17817');
  assert.equal(writeExcelPreference('accounting_live_sheet_url','https://1drv.ms/x/example'),'session');
 }finally{
  if(previousLocal===undefined)delete (globalThis as any).localStorage;
  else (globalThis as any).localStorage=previousLocal;
  if(previousSession===undefined)delete (globalThis as any).sessionStorage;
  else (globalThis as any).sessionStorage=previousSession;
 }
});
test('atomic desktop Excel vault imports legacy drafts without modifying local browser storage',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-draft-vault-'));
 try{
  const vault=new ExcelDraftVault({dir});
  assert.equal(vault.load(),null);
  const original=[{id:'draft-1',customerName:'فوزي',items:[{itemName:'جلد 100*100'}]}];
  const result=vault.save({expectedRevision:0,drafts:original,ledger:registry});
  assert.equal(result.revision,1);
  assert.equal(result.draftsCount,1);
  assert.deepEqual(vault.load().drafts,original);
  assert.equal(vault.load().revision,1);
  const added=[...original,{id:'draft-2',customerName:'محمود'}];
  const withReceipt={schema:1,rows:{'od:0123456789abcdef':{
   rowKey:'od:0123456789abcdef',fingerprint:'abc',stage:'draft',updatedAt:42
  }}};
  const changed=vault.save({
   expectedRevision:1,drafts:added,ledger:withReceipt
  });
  assert.equal(changed.revision,2);
  assert.equal(vault.load().drafts.length,2);
  assert.deepEqual(vault.load().ledger,withReceipt);
  assert.throws(()=>vault.save({
   expectedRevision:0,drafts:[],ledger:registry
  }),/REVISION_CONFLICT/);
  assert.equal(vault.load().drafts.length,2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('corrupt snapshot blocks replacing data; no auto wipe or silent reset',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-draft-vault-damage-'));
 try{
  const vault=new ExcelDraftVault({dir});
  vault.save({expectedRevision:0,drafts:[{id:'important-unposted'}],ledger:registry});
  const file=path.join(dir,'excel-drafts-v1.json');
  fs.writeFileSync(file,'truncated-json');
  assert.throws(()=>vault.load(),/REQUIRES_RECOVERY/);
  assert.throws(()=>vault.save({
   expectedRevision:1,drafts:[],ledger:registry
  }),/REQUIRES_RECOVERY/);
  assert.equal(fs.readFileSync(file,'utf8'),'truncated-json');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('draft importer awaits the vault before claiming success and preserves approved receipts',()=>{
 const component=fs.readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(component,/await saveDraftSnapshot\(merged\.drafts,merged\.ledger\)/);
 assert.match(component,/await saveDraftSnapshot\(next,updatedLedger\)/);
 assert.match(component,/await importAuthenticatedOneDrive\(bytes\.buffer/);
 assert.match(component,/if\(!vaultReady\)return/);
 assert.match(component,/EXCEL_DRAFT_VAULT_LOAD_FAILED/);
 assert.match(component,/EXCEL_APPROVED_RECEIPT_NOT_SAVED/);
 const local=fs.readFileSync(new URL('../src/components/OneDriveLocalImportPanel.tsx',import.meta.url),'utf8');
 const personal=fs.readFileSync(new URL('../src/components/OneDrivePersonalImportPanel.tsx',import.meta.url),'utf8');
 assert.match(local,/await onImport\(bytes\.buffer/);
 assert.match(personal,/await onImport\(bytes\.buffer/);
});
