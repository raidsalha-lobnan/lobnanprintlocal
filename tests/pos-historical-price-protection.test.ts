import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
test('approved invoice and resumed held prices are protected at the shared repricing boundary',()=>{
 assert.match(pos,/const preserveInvoicePrices=\(\)=>Boolean\(currentEditingInvoiceIdRef.current \|\| editingPosInvoiceId \|\| resumedHeldInvoiceIdRef.current\)/);
 const reprice=pos.slice(pos.indexOf('const applyCustomerPricingToLines'),pos.indexOf('// Re-evaluate line prices'));
 assert.ok(reprice.indexOf('if (preserveInvoicePrices()) return currentLines;')<reprice.indexOf('currentLines.map'));
 assert.match(pos,/onPriceUpdated=\{\(itemId, newPrice\) => \{\s*if \(preserveInvoicePrices\(\)\) return;/);
});
test('reselecting the same saved item and scanning it do not replace historical prices',()=>{
 assert.match(pos,/preserveInvoicePrices\(\) && row.inventoryItemId === item.id/);
 assert.match(pos,/preserveInvoicePrices\(\) && line.inventoryItemId === item.id/);
 assert.match(pos,/const unitPriceVal = Number\(it.unitPrice !== undefined \? it.unitPrice : it.price\) \|\| 0/);
 assert.match(pos,/unitPrice: unitPriceVal/);
 assert.match(pos,/handleUpdateLine\(line.id, 'unitPrice', parseFloat\(e.target.value\) \|\| 0\)/);
});
test('posting honors explicitly supplied prices including zero',()=>{
 assert.match(context,/Number\(line.unitPrice\?\?line.item\?\.sellingPrice\?\?0\)/);
 assert.doesNotMatch(context,/isNaN\(unitPrice\) \|\| unitPrice <= 0/);
});
