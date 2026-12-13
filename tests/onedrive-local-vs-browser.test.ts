import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import * as XLSX from 'xlsx';
import {parseExcelBuffer} from '../src/services/liveSheetService';
import {parseExcelRowSelection,selectExcelDraftRows} from '../src/services/excelRowSelection';
import {mergeOneDriveDraftRows,cleanOneDriveRegistry} from '../src/services/oneDriveDraftImport';

const require=createRequire(import.meta.url);
const {OneDriveLocalExcelSource,fileIdentity,isOneDriveDir}=
  require('../electron/onedrive-local-excel.cjs');
const makeWorkbook=(total:number)=>{
 const sheet=XLSX.utils.aoa_to_sheet([
  ['RowID','الزبون','البيان','المبلغ'],
  ['001','فوزي','جلد 50*70 عدد 8 + 100*100 عدد 5',total],
  ['002','محمود','استيكر 30*40 عدد 2',250]
 ]);
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,sheet,'Sheet1');
 return Buffer.from(XLSX.write(wb,{type:'array',bookType:'xlsx'}));
};
test('user-selected synced Excel persists across restarts, reads only chosen file and skips unchanged',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-one-local-'));
 const oneDrive=path.join(root,'OneDrive');
 fs.mkdirSync(oneDrive);
 const file=path.join(oneDrive,'اليومية.xlsx');
 const profile=path.join(root,'profile');
 fs.writeFileSync(file,makeWorkbook(150));
 try{
  const source=new OneDriveLocalExcelSource({dir:profile});
  assert.equal((await source.state()).configured,false);
  const chosen=await source.selectPathFromDialog(file);
  assert.equal(chosen.id,fileIdentity(file));
  assert.equal(chosen.isOneDriveFolder,true);
  assert.equal((await source.state()).configured,true);
  const again=new OneDriveLocalExcelSource({dir:profile});
  const initial=await again.readSelected();
  assert.equal(initial.changed,true);
  const buffer=Buffer.from(initial.dataBase64,'base64');
  assert.equal(parseExcelBuffer(buffer).length,2);
  const noChange=await again.readSelected({knownHash:initial.eTag});
  assert.equal(noChange.changed,false);
  assert.equal(noChange.dataBase64,undefined);
  fs.writeFileSync(file,makeWorkbook(155));
  const updated=await again.readSelected({knownHash:initial.eTag});
  assert.equal(updated.changed,true);
  assert.notEqual(updated.eTag,initial.eTag);
  const allRows=parseExcelBuffer(Buffer.from(updated.dataBase64,'base64'));
  const rows=selectExcelDraftRows(allRows,parseExcelRowSelection('2'));
  assert.equal(rows.length,1);
  const first=mergeOneDriveDraftRows({
   fileId:chosen.id,fileEtag:updated.eTag,rows,previous:[],
   ledger:cleanOneDriveRegistry(null),parties:[],inventory:[],treasuries:[]
  });
  assert.equal(first.added,1);
  const second=mergeOneDriveDraftRows({
   fileId:chosen.id,fileEtag:updated.eTag,rows,previous:first.drafts,
   ledger:first.ledger,parties:[],inventory:[],treasuries:[]
  });
  assert.equal(second.added,0);
  assert.equal(second.unchanged,1);
  await again.disconnect();
  assert.equal((await source.state()).configured,false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('missing cloud placeholder reports offline/unavailable without losing file selection',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-one-offline-'));
 const file=path.join(root,'OneDrive','file.xlsx'),profile=path.join(root,'profile');
 fs.mkdirSync(path.dirname(file));
 fs.writeFileSync(file,makeWorkbook(100));
 const source=new OneDriveLocalExcelSource({dir:profile});
 try{
  await source.selectPathFromDialog(file);
  fs.unlinkSync(file);
  const st=await source.state();
  assert.equal(st.configured,true);
  assert.equal(st.selected.available,false);
  await assert.rejects(source.readSelected(),/ONEDRIVE_LOCAL_FILE_UNAVAILABLE/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('only manually selected files may be read and there is no renderer-supplied path',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-one-security-'));
 try{
  const selected=new OneDriveLocalExcelSource({dir:root});
  await assert.rejects(selected.readSelected(),/ONEDRIVE_LOCAL_NOT_SELECTED/);
  await assert.rejects(selected.selectPathFromDialog('/tmp/invalid.txt'),/ONEDRIVE_LOCAL_XLSX_REQUIRED/);
  const source=fs.readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
  assert.match(source,/dialog\.showOpenDialog\(mainWindow/);
  assert.match(source,/localOneDriveExcel\.selectPathFromDialog\(picked\.filePaths\[0\]\)/);
  assert.doesNotMatch(source,/localOneDriveExcel\.selectPathFromDialog\(.*event,/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('OneDrive folder can be identified without credentials',()=>{
 const root=path.join(os.tmpdir(),'onedrive-root');
 const file=path.join(root,'shared.xlsx');
 assert.equal(isOneDriveDir(file,{OneDrive:root}),true);
 assert.equal(isOneDriveDir(path.join(os.tmpdir(),'other','shared.xlsx'),{OneDrive:root}),false);
});
test('choice between Windows sync and browser remains visible alongside exact Excel row selection',()=>{
 const component=fs.readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(component,/OneDriveLocalImportPanel/);
 assert.match(component,/oneDriveChoice==='local'/);
 assert.match(component,/oneDriveChoice==='browser'/);
 assert.match(component,/OneDrivePersonalImportPanel/);
 assert.match(component,/sheetRowsSpec/);
 assert.match(component,/selectionKey=\{rowSelectionInfo\.value\?\.key\|\|''\}/);
});
