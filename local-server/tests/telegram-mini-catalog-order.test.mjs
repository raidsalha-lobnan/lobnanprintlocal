import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramMiniPos} from '../telegram-mini-pos.mjs';
import {salesDateWindow} from '../inventory-sales-frequency.mjs';

const rows=[{record_id:'i-2',value:{name:'Two',code:'PRI-2',category:'print_raw',stockQuantity:9,sellingPrice:12}},
 {record_id:'i-10',value:{name:'Ten',code:'PRI-10',category:'print_raw',stockQuantity:8,sellingPrice:23}},
 {record_id:'not-visible',value:{name:'Hidden',code:'PRI-11'}}];
function miniFixture(){
 const calls=[];
 const inv=(id,itemId)=>({entity:'invoices',record_id:id,value:{date:salesDateWindow().today,invoiceNumber:'INV-0001',isAccountingPosted:true,items:[{itemId,quantity:1}]}});
 const sales=[inv('sale-1','i-10'),inv('sale-2','i-10'),inv('not-visible','i-2')];
 const mini=new TelegramMiniPos({query:async(sql,args)=>{calls.push({sql,args});return {rows:sql.includes("SELECT entity,")?sales:rows};}},'lobnan_main',{});
 mini.session=async()=>({telegramUserId:'123',user:{id:'u1'},access:{canRead:(_entity,_value,id)=>id!=='not-visible'}});
 return {mini,calls};
}
test('Telegram directory ranks exact matches then scoped 90-day sales, category and natural SKU before SQL limit',async()=>{
 const {mini,calls}=miniFixture();
 const result=await mini.search('signed','PRI');
 assert.equal(calls.length,2);
 const {sql,args}=calls[1];
 assert.match(sql,/ORDER BY CASE WHEN \$4='' THEN 0 WHEN lower\(value->>'code'\)=lower\(\$4\)/);
 assert.match(sql,/\$5::jsonb->>record_id[\s\S]*DESC[\s\S]*\$6::jsonb/);
 assert.match(sql,/regexp_replace\(btrim\(coalesce\(value->>'code',''\)\),'\[0-9\]\+\$',''\)/);
 assert.match(sql,/::numeric NULLS FIRST[\s\S]*record_id LIMIT 35/);
 assert.deepEqual(args.slice(0,4),['lobnan_main','%PRI%','PRI%','PRI']);
 assert.deepEqual(JSON.parse(args[4]),{'i-10':2});
 assert.deepEqual(result.items.map(x=>[x.id,x.code,x.stockQuantity,x.sellingPrice,x.salesFrequency90]),[['i-2','PRI-2',9,12,0],['i-10','PRI-10',8,23,2]]);
 assert.match(sql,/^SELECT /);
 await mini.search('signed','');
 assert.equal(calls.length,3); // one analytics read, two ordinary lookups
 assert.equal(calls[2].args[3],'');
 // Changes to permissions apply even while the analytics cache is hot.
 mini.session=async()=>({telegramUserId:'123',user:{id:'u1'},access:{canRead:(entity)=>entity!=='invoices'}});
 const restricted=await mini.search('signed','PRI');
 assert.equal(restricted.items[1].salesFrequency90,0);
 assert.deepEqual(JSON.parse(calls[3].args[4]),{});
});
test('offline catalog keeps record-id cursor and owner guard unchanged',async()=>{
 const {mini,calls}=miniFixture();
 await assert.rejects(mini.offlineCatalog('signed','','wrong-owner'),/MINI_QUEUE_OWNER_CHANGED/);
 assert.equal(calls.length,0);
 const result=await mini.offlineCatalog('signed','i-1','123:u1');
 assert.match(calls[0].sql,/record_id>\$2 ORDER BY record_id LIMIT 201/);
 assert.deepEqual(result.items.map(x=>x.id),['i-2','i-10']);
 assert.deepEqual(result.items.map(x=>x.salesFrequency90),[0,2]);
});
