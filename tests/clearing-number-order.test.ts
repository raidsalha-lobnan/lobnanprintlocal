import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compareClearingNumbersDescending} from '../src/utils/clearingNumberOrder';

type Row={clearingNumber:string;date:string;createdAt:string;id:string};
const row=(n:number,date='2026-12-06',createdAt='2026-12-06T12:00:00Z'):Row=>({
  clearingNumber:'CLR-'+String(n).padStart(8,'0'),
  date,createdAt,id:'clearing-'+n
});

test('table sorts by numeric public clearing number descending even when dates disagree',()=>{
  const rows=[row(1,'2027-01-01'),row(10,'2026-01-01'),row(3,'2026-12-31'),row(2,'2026-02-01'),row(100,'2025-01-01'),row(9)];
  const ordered=rows.slice().sort(compareClearingNumbersDescending);
  assert.deepEqual(ordered.map(x=>x.clearingNumber),[
    'CLR-00000100','CLR-00000010','CLR-00000009','CLR-00000003','CLR-00000002','CLR-00000001'
  ]);
  assert.deepEqual(rows.map(x=>x.clearingNumber),[
    'CLR-00000001','CLR-00000010','CLR-00000003','CLR-00000002','CLR-00000100','CLR-00000009'
  ]);
});

test('first page has the highest 18 serials; final page ends with document one',()=>{
  const items=Array.from({length:40},(_,i)=>row(i+1,'2026-12-'+String(40-i).padStart(2,'0')));
  const ordered=items.slice().sort(compareClearingNumbersDescending);
  const pages=[ordered.slice(0,18),ordered.slice(18,36),ordered.slice(36,54)];
  assert.equal(pages[0][0].clearingNumber,'CLR-00000040');
  assert.equal(pages[0][17].clearingNumber,'CLR-00000023');
  assert.equal(pages[2].at(-1)?.clearingNumber,'CLR-00000001');
});

test('edited and reversed rows sharing one document serial show most recent operation first',()=>{
  const items=[
    { ...row(2),id:'old',createdAt:'2026-12-01T10:00:00Z' },
    { ...row(2),id:'reverse',createdAt:'2026-12-02T10:00:00Z' },
    { ...row(2),id:'replacement',createdAt:'2026-12-03T10:00:00Z' },
    row(3,'2026-11-01','2026-11-01T10:00:00Z')
  ];
  assert.deepEqual(items.sort(compareClearingNumbersDescending).map(x=>x.id),
    ['clearing-3','replacement','reverse','old']);
});

test('unrecognized legacy numbers follow valid eight-digit documents',()=>{
  const items=[{...row(1),clearingNumber:'CLR-2026-003'},row(2),row(1)];
  assert.deepEqual(items.sort(compareClearingNumbersDescending).map(x=>x.clearingNumber),
    ['CLR-00000002','CLR-00000001','CLR-2026-003']);
});

test('the table, pagination and printable register share the same numbered order',()=>{
  const view=readFileSync(new URL('../src/components/DebtClearingView.tsx',import.meta.url),'utf8');
  assert.match(view,/\.slice\(\)\.sort\(compareClearingNumbersDescending\)/);
  assert.match(view,/visible=rows\.slice\(\(current-1\)\*18,current\*18\)/);
  assert.match(view,/<tbody>\{rows\.map\(r=>/);
});
