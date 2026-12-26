import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramMiniPos} from '../telegram-mini-pos.mjs';

const rows=[{record_id:'i-2',value:{name:'Two',code:'PRI-2',stockQuantity:9,sellingPrice:12}},
 {record_id:'i-10',value:{name:'Ten',code:'PRI-10',stockQuantity:8,sellingPrice:23}},
 {record_id:'not-visible',value:{name:'Hidden',code:'PRI-11'}}];
function miniFixture(){
 const calls=[];
 const mini=new TelegramMiniPos({query:async(sql,args)=>{calls.push({sql,args});return {rows};}},'lobnan_main',{});
 mini.session=async()=>({telegramUserId:'123',user:{id:'u1'},access:{canRead:(_entity,_value,id)=>id!=='not-visible'}});
 return {mini,calls};
}
test('Telegram directory orders exact matches and natural SKU before SQL limit, retaining access and record IDs',async()=>{
 const {mini,calls}=miniFixture();
 const result=await mini.search('signed','PRI');
 assert.equal(calls.length,1);
 const {sql,args}=calls[0];
 assert.match(sql,/ORDER BY CASE WHEN lower\(value->>'code'\)=lower\(\$4\)/);
 assert.match(sql,/regexp_replace\(btrim\(coalesce\(value->>'code',''\)\),'\[0-9\]\+\$',''\)/);
 assert.match(sql,/::numeric NULLS FIRST[\s\S]*record_id LIMIT 35/);
 assert.deepEqual(args,['lobnan_main','%PRI%','PRI%','PRI']);
 assert.deepEqual(result.items.map(x=>[x.id,x.code,x.stockQuantity,x.sellingPrice]),[['i-2','PRI-2',9,12],['i-10','PRI-10',8,23]]);
 assert.match(sql,/^SELECT /);
});
test('offline catalog keeps record-id cursor and owner guard unchanged',async()=>{
 const {mini,calls}=miniFixture();
 await assert.rejects(mini.offlineCatalog('signed','','wrong-owner'),/MINI_QUEUE_OWNER_CHANGED/);
 assert.equal(calls.length,0);
 const result=await mini.offlineCatalog('signed','i-1','123:u1');
 assert.match(calls[0].sql,/record_id>\$2 ORDER BY record_id LIMIT 201/);
 assert.deepEqual(result.items.map(x=>x.id),['i-2','i-10']);
});
