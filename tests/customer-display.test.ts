import test from 'node:test';
import assert from 'node:assert/strict';
import {customerDisplaySnapshot,totalDigitsSize,formatCustomerAmount,cashierLedTextSize,cashierLedGeometry,fitPosPriceFontSize} from '../src/utils/customerDisplayData';

test('customer display shows only sold items, amounts, and currency',()=>{
 const data=customerDisplaySnapshot([
  {id:'1',itemName:'طباعة ورق A4',quantity:2310,unitPrice:.25,total:577.50,customerName:'SHOULD_NOT_APPEAR'},
  {id:'2',itemName:'شفافات',quantity:51,unitPrice:2,total:102},
  {id:'3',itemName:'',quantity:1,unitPrice:0,total:0}
 ] as any,679.50,'₪',true);
 assert.deepEqual(data,{
  type:'lobnan-customer-display-snapshot',
  active:true,
  itemCount:2,
  pieceCount:2361,
  items:[
   {name:'طباعة ورق A4',quantity:2310,price:.25,total:577.5},
   {name:'شفافات',quantity:51,price:2,total:102}
  ],amount:679.5,currency:'₪'
 });
 assert.equal(JSON.stringify(data).includes('SHOULD_NOT_APPEAR'),false);
});

test('no purchases or previous invoice content leak when POS is not a sale',()=>{
 const data=customerDisplaySnapshot([{id:'purchase',itemName:'مشتريات خاصة',quantity:10,unitPrice:2,total:20}],20,'₪',false);
 assert.deepEqual(data.items,[]);
 assert.equal(data.amount,0);
 assert.equal(data.itemCount,0);
 assert.equal(data.pieceCount,0);
});

test('piece counter uses physical count for dimension goods instead of square meters',()=>{
 const data=customerDisplaySnapshot([
  {id:'dim',itemName:'لوحات',quantity:30,hasDimensions:true,count:3,unitPrice:8,total:240},
  {id:'unit',itemName:'أقلام',quantity:2,unitPrice:1,total:2},
  {id:'blank',itemName:'',quantity:100,unitPrice:0,total:0}
 ],242,'₪',true);
 assert.equal(data.itemCount,2);
 assert.equal(data.pieceCount,5);
 assert.equal(data.items[0].quantity,30);
});

test('large totals scale down within a fixed box while short totals are larger',()=>{
 assert.equal(formatCustomerAmount(679.5),'679.50');
 assert.equal(formatCustomerAmount(12345678.9),'12,345,678.90');
 assert.equal(totalDigitsSize(100),72);
 assert.ok(totalDigitsSize(679.5)>=totalDigitsSize(12345678.9));
 assert.ok(totalDigitsSize(123456789123.12)<totalDigitsSize(100));
 assert.ok(cashierLedTextSize(679.5)>=35);
 assert.ok(cashierLedTextSize(0)>cashierLedTextSize(679.5));
 assert.ok(cashierLedTextSize(123456789123.12)<cashierLedTextSize(679.5));
});

test('non-finite and malformed monetary values never render NaN or sensitive data',()=>{
 const data=customerDisplaySnapshot([{id:'1',itemName:'ورق',quantity:1,unitPrice:NaN,total:Infinity}],Infinity,'ILS-VERY-LONG-CURRENCY',true);
 assert.equal(data.items[0].price,0);
 assert.equal(data.items[0].total,0);
 assert.equal(data.amount,0);
 assert.equal(data.currency.length,12);
});

test('customer-facing snapshot limits long rows and name length',()=>{
 const data=customerDisplaySnapshot(Array.from({length:100},(_,i)=>({id:String(i),itemName:'x'.repeat(200),quantity:1,unitPrice:1,total:1})),100,'₪',true);
 assert.equal(data.items.length,60);
 assert.equal(data.items[0].name.length,140);
});

test('black cashier box keeps the SAME 176x108 dimensions for 0.00 and 679.50',()=>{
 const geometry=cashierLedGeometry(null,1516,760);
 assert.deepEqual(geometry,{x:0,y:0,width:176,height:108});
 for(const amount of [0,679.50,12345.67,987654321.21]){
  const unchanged=cashierLedGeometry(null,1516,760);
  assert.deepEqual(unchanged,geometry);
  const size=cashierLedTextSize(amount,geometry.width,geometry.height);
  assert.ok(size>=14&&size<=104);
 }
});
test('last original saved black panel geometry is honored and never resized by shorter totals',()=>{
 const saved={x:3,y:0,w:176,h:106};
 const geometry=cashierLedGeometry(saved,1516,760);
 assert.deepEqual(geometry,{x:3,y:0,width:176,height:106});
 assert.ok(cashierLedTextSize(0,geometry.width,geometry.height)>
   cashierLedTextSize(679.50,geometry.width,geometry.height));
 assert.deepEqual(cashierLedGeometry(saved,1516,760),geometry);
});
test('legacy 0.00-sized preferences cannot shrink the black panel into a badge',()=>{
 const geometry=cashierLedGeometry({x:0,y:0,w:40,h:23},1516,760);
 assert.ok(geometry.width>=164);
 assert.ok(geometry.height>=96);
});
test('original position stays within viewport after screen resolution changes',()=>{
 const geometry=cashierLedGeometry({x:1500,y:500,w:200,h:115},900,600);
 assert.deepEqual(geometry,{x:700,y:485,width:200,height:115});
});
test('measured cashier glyph size uses nearly ALL available width rather than conservative estimate',()=>{
 const panel={width:176,height:108};
 const actualMeasured100={width:295,height:72};
 const size=cashierLedTextSize(679.5,panel.width,panel.height,actualMeasured100);
 assert.ok(size>cashierLedTextSize(679.5,panel.width,panel.height));
 assert.ok(size>=50);
 assert.ok(size*actualMeasured100.width/100<=panel.width-12);
 assert.ok(size*actualMeasured100.height/100<=panel.height-12);
 // The very next pixel size must cross a bound or we did not maximize text.
 assert.ok((size+1)*actualMeasured100.width/100>panel.width-12 ||
           (size+1)*actualMeasured100.height/100>panel.height-12);
});
test('short 0.00 fills most of the panel while larger totals get an appropriate fit',()=>{
 const zero=cashierLedTextSize(0,176,108,{width:215,height:74});
 const middle=cashierLedTextSize(679.5,176,108,{width:295,height:74});
 const long=cashierLedTextSize(1267950.75,176,108,{width:580,height:74});
 assert.ok(zero>=70,'0.00 must be large inside the fixed black rectangle');
 assert.ok(middle>=50,'679.50 must not be needlessly small');
 assert.ok(zero>middle);
 assert.ok(middle>long);
});

test('cashier price uses the maximum font size fitting the actual number and panel',()=>{
 const measure=(characters:number)=>(size:number)=>({width:characters*0.58*size,height:0.98*size});
 const short=fitPosPriceFontSize(184,76,measure(4)); // 0.00
 const long=fitPosPriceFontSize(184,76,measure(16)); // 1,234,567,890.00
 assert.ok(short>long);
 assert.ok(short>=75, 'short total should nearly fill the panel height');
 assert.ok(long>0);
 for(const [size,chars] of [[short,4],[long,16]] as const){
  const bounds=measure(chars)(size);
  assert.ok(bounds.width<=184 && bounds.height<=76,'all digits remain visible');
  const larger=measure(chars)(size+0.11);
  assert.ok(larger.width>184 || larger.height>76,'the next pixel fraction must not fit');
 }
 const narrow=fitPosPriceFontSize(110,76,measure(16));
 assert.ok(narrow<long,'resizing the cashier panel must shrink the digits');
 const wide=fitPosPriceFontSize(260,76,measure(16));
 assert.ok(wide>long,'more available space must enlarge the digits');
 assert.equal(fitPosPriceFontSize(0,76,measure(4)),0);
 assert.equal(fitPosPriceFontSize(184,0,measure(4)),0);
});
