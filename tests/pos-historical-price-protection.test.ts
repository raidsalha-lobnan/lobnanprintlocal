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

test('reopening and posting old rows resolves exact inventory identity instead of reused code or barcode',()=>{
 assert.match(pos,/for\(const item of inventory\)if\(!byId\.has\(item\.id\)\)byId\.set\(item\.id,item\)/);
 assert.match(pos,/const invItem = it\.itemId \? inventoryById\.get\(it\.itemId\) : inventory\.find/);
 assert.match(pos,/const matched = \(line\.inventoryItemId \? inventoryById\.get\(line\.inventoryItemId\) : inventory\.find/);
 assert.match(pos,/const foundInv = \(line\.inventoryItemId \? inventoryById\.get\(line\.inventoryItemId\) : inventory\.find/);
 assert.match(pos,/sourceInvoiceLineIndex: idx/);
 assert.match(pos,/sourceInvoiceLineIndex: line\.sourceInvoiceLineIndex/);
 assert.match(context,/const prior=sourceIndex===undefined\?undefined:original\.items\[sourceIndex\]/);
 assert.match(context,/const same=prior\?\.itemId===it\.itemId\?prior:undefined/);
 assert.match(context,/itemCode:same\?same\.itemCode:it\.itemCode/);
 assert.match(context,/barcode:same\?same\.barcode:it\.barcode/);
});
test('reopening old invoice does not borrow VAT from prior screen or turn a saved zero quantity into one',()=>{
 assert.match(pos,/setTaxRate\(0\);\s*setTaxEnabled\(effectiveTaxAmount > 0\)/);
 assert.match(pos,/const qtyVal = Number\(it\.quantity \?\? it\.qty \?\? 1\)/);
});
