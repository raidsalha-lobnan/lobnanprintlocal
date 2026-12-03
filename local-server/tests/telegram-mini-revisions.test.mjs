import test from 'node:test';
import assert from 'node:assert/strict';
import {listMiniRevisions,openMiniRevision,commitMiniRevision,miniRevisionCapabilities} from '../telegram-mini-revisions.mjs';
const base={id:'p1',isOfficial:true,invoiceNumber:'PUR-0001',date:'2026-12-01',supplierName:'Vendor',totalAmount:20,currency:'ILS',items:[{itemId:'paper',itemName:'Paper',quantity:2,unitPrice:10,discount:0,purchasePrice:2}],secret:'never expose'};
const rows=[{record_id:'p1',version:'1',value:base},{record_id:'p2',version:'1',value:{...base,id:'p2',invoiceNumber:'PUR-0002'}},{record_id:'p3',version:'1',value:{...base,isOfficial:false}}];
const auth={telegramUserId:'123',user:{id:'u'},access:{can:()=>true,canRead:(_e,_v,id)=>id!=='p2'}};
const service={workspace:'w',pool:{query:async(sql,args)=>({rows:args.length===3?rows.filter(r=>r.record_id===args[2]):rows})}};
test('revision list and open respect document access, official status and sanitize snapshot',async()=>{
 assert.equal((await listMiniRevisions(service,auth,'purchase')).documents.length,1);
 assert.equal((await listMiniRevisions(service,auth,'purchase','other')).documents.length,0);
 const r=await openMiniRevision(service,auth,'purchase','p1');assert.equal(r.version,1);assert.equal(r.document.items[0].purchasePrice,undefined);assert.equal(r.document.secret,undefined);
 await assert.rejects(openMiniRevision(service,auth,'purchase','p2'),/DOCUMENT_NOT_AVAILABLE/);
 await assert.rejects(openMiniRevision(service,auth,'purchase','p3'),/DOCUMENT_NOT_AVAILABLE/);
 const denied={...auth,access:{...auth.access,can:k=>k!=='edit'}};
 assert.deepEqual(miniRevisionCapabilities(denied.access),[]);
 await assert.rejects(listMiniRevisions(service,denied,'purchase'),/PERMISSION_DENIED/);
 await assert.rejects(commitMiniRevision(service,auth,{kind:'purchase',expectedOwner:'456:u'}),/OWNER_CHANGED/);
});
