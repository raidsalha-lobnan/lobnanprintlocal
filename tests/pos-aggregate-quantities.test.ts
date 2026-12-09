import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canAggregatePosQuantity, type PosAggregationLine, type PosAggregationItem} from '../src/utils/posQuantityAggregation';

const item:PosAggregationItem={
  id:'paper-a4',code:'PAPER-01',name:'ورق A4',unit:'حبة',category:'paper'
};
const options={price:2,hasDimensions:false,taxEnabled:false};
const line:PosAggregationLine={
  inventoryItemId:'paper-a4',itemCode:'PAPER-01',itemName:'ورق A4',
  unit:'حبة',unitPrice:2,hasDimensions:false,length:0,width:0,
  quantity:3,discount:0,tax:0,notes:'',description:'',attachments:[]
};
const match=(patch:Partial<PosAggregationLine>, selection=item, o=options)=>
  canAggregatePosQuantity({...line,...patch},selection,o);

test('normal repeated scan of same inventory ID, unit and price can aggregate',()=>{
  assert.equal(match({}),true);
  assert.equal(match({inventoryItemId:'different'}),false);
  assert.equal(match({itemName:'ورق ملون'}),false);
  assert.equal(match({itemCode:'ANOTHER-CODE'}),false);
  assert.equal(match({unit:'رزمة'}),false);
  assert.equal(match({unitPrice:2.5}),false);
  assert.equal(match({quantity:0}),false);
});

test('customised invoice items never swallow a new standard scan',()=>{
  assert.equal(match({discount:1}),false);
  assert.equal(match({tax:0.2}),false);
  assert.equal(match({taxRate:17}),false);
  assert.equal(match({notes:'لون أزرق'}),false);
  assert.equal(match({description:'وجهين'}),false);
  assert.equal(match({attachments:[{id:'artwork'}]}),false);
  assert.equal(match({imageThumbnail:'CUSTOM-ARTWORK'}),false);
  assert.equal(match({sourceInvoiceLineIndex:0}),false);
});

test('dimensional goods combine only with identical default 1 x 1 measurements',()=>{
  const sheet:PosAggregationItem={id:'banner',code:'B-3',name:'بنر',unit:'م²'};
  const base:PosAggregationLine={...line,
    inventoryItemId:'banner',itemCode:'B-3',itemName:'بنر',
    unit:'م²',hasDimensions:true,length:1,width:1,quantity:3
  };
  const dim={price:2,hasDimensions:true,taxEnabled:false};
  assert.equal(canAggregatePosQuantity(base,sheet,dim),true);
  assert.equal(canAggregatePosQuantity({...base,length:2},sheet,dim),false);
  assert.equal(canAggregatePosQuantity({...base,width:0.7},sheet,dim),false);
  assert.equal(canAggregatePosQuantity({...base,hasDimensions:false},sheet,dim),false);
});

test('catalogue photo is okay, custom artwork remains a separate line',()=>{
  const photographed={...item,imageUrl:'CATALOGUE-PHOTO'};
  assert.equal(canAggregatePosQuantity({...line,imageThumbnail:'CATALOGUE-PHOTO'},photographed,options),true);
  assert.equal(canAggregatePosQuantity({...line,imageThumbnail:'CUSTOM-DESIGN'},photographed,options),false);
});

test('global tax can be recalculated, but a manually taxed line stays distinct',()=>{
  assert.equal(match({tax:0.5},item,{...options,taxEnabled:true}),true);
  assert.equal(match({tax:0.5},item,options),false);
});

test('checkbox, barcode and inventory selection share the safeguarded add handler',()=>{
  const src=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
  assert.ok(src.includes('checked={aggregateDuplicateItems}'));
  assert.ok(src.includes('onChange={e => setAggregateDuplicateItems(e.target.checked)}'));
  assert.ok(src.includes('savedPosDraft.aggregateDuplicateItems??true'));
  assert.ok(src.includes('aggregateDuplicateItems,useLastCustomerPrice'));
  assert.ok(src.includes('if (aggregateDuplicateItems || isReturnOperation)'));
  assert.ok(src.includes('canAggregatePosQuantity(line, item'));
  assert.ok(src.includes('const newCount = (Number(line.count) || 1) + 1'));
  assert.ok(src.includes('const newQty = (Number(line.quantity) || 0) + 1'));
  assert.ok(src.includes('tax: calc.tax, total: calc.total'));
  assert.ok(src.includes('handleAddItemToTable(item);'));
  assert.ok(src.includes('if (tableLines.length === 1 && !(tableLines[0].itemName'));
});
