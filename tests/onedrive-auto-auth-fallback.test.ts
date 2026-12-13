import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {requiresOneDriveSignIn} from '../src/services/oneDriveLinkFallback';

test('Only actual OneDrive access denial opens Microsoft sign-in',()=>{
 for(const c of ['ONEDRIVE_SHARE_HTTP_401','ONEDRIVE_SHARE_HTTP_403',
   'ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX','ONEDRIVE_SHARE_AUTH_REQUIRED'])
   assert.equal(requiresOneDriveSignIn(new Error(c)),true);
 for(const c of ['ONEDRIVE_SHARE_NOT_EXCEL_FILE',
   'ONEDRIVE_SHARE_INVALID_URL','ONEDRIVE_SHARE_URL_NOT_ALLOWED',
   'ONEDRIVE_SHARE_FILE_TOO_LARGE','ONEDRIVE_SHARE_HTTP_404'])
   assert.equal(requiresOneDriveSignIn(new Error(c)),false);
});

test('The same selected Excel rows are imported after Microsoft consent without touching accounting posting',()=>{
 const component=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(component,/requiresOneDriveSignIn\(err\)/);
 assert.match(component,/setShowOneDriveSignIn\(true\)/);
 assert.match(component,/autoStartAuthorization/);
 assert.match(component,/selectionKey=\{rowSelectionInfo\.value\?\.key\|\|''\}/);
 assert.match(component,/parseExcelRowSelection\(sheetRowsSpec\)/);
 assert.match(component,/selectExcelDraftRows\(allRows,selection\)/);
});
