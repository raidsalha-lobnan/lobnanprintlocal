import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {saleDiscountAmounts,invoiceLevelDiscount} from '../src/utils/salesDiscount';
const read=(p:string)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('cashier never passes combined discount into the global-only save option',()=>{
 const pos=read('src/components/PosView.tsx'),ctx=read('src/context/AccountingContext.tsx');
 assert.match(pos,/overallDiscount: saleDiscounts.overallDiscount/);
 assert.doesNotMatch(pos,/overallDiscount: calculatedDiscountTotal/);
 assert.match(ctx,/discountTotal=round\(lineDiscounts\+Number\(extraOptions\?\.overallDiscount\?\?0\)\)/);
 assert.equal((ctx.match(/overallDiscount: invoiceLevelDiscount\(invoiceData.discountTotal,itemsForSale\)/g)||[]).length,2);
 assert.match(read('src/utils/posDescriptionEdit.ts'),/invoiceLevelDiscount\(original.discountTotal,original.items\)/);
});
test('rounding and old invoice restore do not invent discounts',()=>{
 assert.deepEqual(saleDiscountAmounts([{discount:10},{discount:5.25}],100,2.5,'percent'),{lineDiscount:15.25,overallDiscount:2.5,discountTotal:17.75});
 assert.equal(invoiceLevelDiscount(17.75,[{discount:10},{discount:5.25}]),2.5);
 assert.equal(invoiceLevelDiscount(20,[{discount:10}]),10);
});
