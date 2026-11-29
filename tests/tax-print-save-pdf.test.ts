import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
const service=readFileSync(new URL('../src/services/sharedTaxArchive.ts',import.meta.url),'utf8');
test('new tax invoice reads shared sequence and archive button toggles',()=>{assert.match(s,/const reset=async[\s\S]*?await refreshArchive\(\)/);assert.match(s,/if\(tab==='archive'\)\{setTab\('edit'\)/);});
test('tax PDF waits for central commit, using the committed image',()=>{assert.match(s,/const exportPdf=\(\)=>void saveInvoice\('pdf'\)/);assert.match(s,/await queueTaxSave\(record,saved\?\.updatedAt,action\)/);assert.match(s,/if\(result\?\.status==='done'\)await finishPending\(result\)/);assert.match(s,/if\(p.status!=='done'\)return/);assert.match(s,/await downloadTaxPdf\(record\)/);assert.match(service,/await updatePending\(complete\)/);});
