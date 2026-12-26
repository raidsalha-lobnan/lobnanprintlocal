import test from 'node:test';
import assert from 'node:assert/strict';
import {salesFrequency,salesDateWindow,catalogCategoryRanks} from '../../local-server/inventory-sales-frequency.mjs';
import {approvedCatalogCategories} from './approvedCatalogOptions';
import {sortInventoryForSales,sortInventoryForDisplay} from './inventoryDisplayOrder';
import {searchCashierItems} from './cashierItemSearch';
const now=new Date('2026-12-26T12:00:00Z');
const {today,start}=salesDateWindow(now);
const invoice=(id:string,extra:any={})=>({id,date:today,invoiceNumber:'INV-0001',isOfficial:true,isAccountingPosted:true,workflowStatus:'new',items:[{itemId:'a',quantity:1}],...extra});
test('90-day frequency counts each distinct item per confirmed invoice, including day 90 and excluding invalid and nonposting sales',()=>{
 assert.equal(start,'2026-09-28');
 const first=invoice('1',{date:start,items:[{itemId:'a',quantity:100},{itemId:'a',quantity:2},{itemId:'b',quantity:1},{itemId:'z',quantity:0}]});
 const rows=[first,first,invoice('2',{workflowStatus:'ready'}),invoice('3',{workflowStatus:'delivered',isOfficial:false}),
  invoice('old',{date:'2026-09-27'}),invoice('future',{date:'2026-12-27'}),invoice('broken',{date:'2026-11-31'}),
  invoice('temp',{invoiceNumber:'TEMP-42'}),invoice('quote',{workflowStatus:'quotation'}),
  invoice('cancel',{workflowStatus:'cancelled'}),invoice('deleted',{deletedAt:today}),
  invoice('tombstone',{_deleted:true}),invoice('draft',{isAccountingPosted:false}),invoice('design',{workflowStatus:'design'})];
 const before=JSON.stringify(rows);
 assert.deepEqual([...salesFrequency(rows,now)],[['a',3],['b',1]]);
 assert.equal(JSON.stringify(rows),before);
 assert.equal(salesDateWindow(new Date('2026-12-25T22:10:00Z')).today,'2026-12-26');
});
test('price/quantity do not drive suggestions; exact code/barcode/name remain ahead of frequency',()=>{
 const rows=[{id:'a',name:'ورق مطبوع',code:'PRI-1',category:'print_raw',barcode:'A'},
  {id:'b',name:'ورق مطبوع خاص',code:'BOK-1',category:'stationery',barcode:'B'},
  {id:'c',name:'ورق آخر',code:'PRI-2',category:'print_raw',barcode:'C'}] as any[];
 const catalog=sortInventoryForDisplay(rows);
 const sales=sortInventoryForSales(catalog,new Map([['b',200],['c',10]]));
 assert.deepEqual(searchCashierItems(sales,'').map(x=>x.id),['b','c','a']);
 assert.deepEqual(searchCashierItems(sales,'ورق').map(x=>x.id),['b','c','a']);
 for(const q of ['PRI-1','A','ورق مطبوع'])assert.equal(searchCashierItems(sales,q)[0].id,'a');
 assert.deepEqual(catalog.map(x=>x.id),['a','c','b']);
});
test('server category ranks agree with approved application categories',()=>{
 const configured=[{id:'stationery',name:'قرطاسية',prefix:'BOK'},{id:'custom2',name:'مخصص',prefix:'NEW'},{id:'cat_1234567890',name:'قديم',prefix:'OLD'},{id:'other',name:'آخر',prefix:'OTH'}] as any[];
 assert.deepEqual([...catalogCategoryRanks(configured).keys()],approvedCatalogCategories(configured).map(c=>c.id));
});
