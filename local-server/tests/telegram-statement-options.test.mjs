import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramServerReportWorker,telegramStatementOptions} from '../telegram-report-worker.mjs';

test('customer and supplier statement menu offers exactly three variants',()=>{
 const opts={fromDate:'2026-11-01',toDate:'2026-11-30'};
 for(const type of ['customer_statement','supplier_statement']){
  const buttons=telegramStatementOptions(type,'customer-a','this_month',opts).flat();
  assert.equal(buttons.length,3);
  assert.deepEqual(buttons.map(b=>b.text),['تفصيلي','مجمل','تفصيلي بصور']);
  assert.ok(buttons.every(b=>Buffer.byteLength(b.callback_data)<=64));
 }
 assert.equal(telegramStatementOptions('employee_statement','employee-a','all',{fromDate:'',toDate:''}).flat().length,2);
 assert.equal(telegramStatementOptions('sales_report','','today',opts).length,0);
});

test('period sends options first; selected variant preserves date and authorized account',async()=>{
 const requests=[],messages=[];
 const gateway={telegramRequest:async()=>({messageId:42}),progressStatus:async()=>{}};
 const pool={query:async()=>({rows:[],rowCount:1})};
 const drive={download:async()=>{throw Error('unexpected actual download')}};
 const worker=new TelegramServerReportWorker(pool,'test',gateway,'',drive,async opts=>{
  requests.push(opts);return {pdf:Buffer.from('%PDF-test'),filename:'statement.pdf'};
 });
 worker.config=async()=>'fixture-token';
 worker.session=async()=>({access:{can:()=>true}});
 worker.readSelection=async()=>({category:'customer_statement',party_id:'customer-a'});
 worker.saveSelection=async()=>{};
 worker.send=async(_token,_chat,message,buttons)=>{messages.push({message,buttons});return {messageId:1};};
 const payload={chatId:'12',telegramUserId:'12',data:'period_this_month'};
 await worker.handle(payload,{update_id:1});
 assert.equal(requests.length,0);
 const detailed=messages.at(-1).buttons[0][0].callback_data;
 await worker.handle({...payload,data:detailed},{update_id:11});
 assert.equal(requests[0].showItemDetails,true);
 assert.equal(requests[0].showImages,false);
 assert.equal(requests[0].partyId,'customer-a');
 assert.equal(requests[0].driveStorage,drive);
 const earlier={fromDate:'2026-10-01',toDate:'2026-10-31'};
 const variant=telegramStatementOptions('customer_statement','customer-a','last_month',earlier)[1][0].callback_data;
 await worker.handle({...payload,data:variant},{update_id:2});
 assert.equal(requests[1].showItemDetails,true);
 assert.equal(requests[1].showImages,true);
 assert.equal(requests[1].fromDate,earlier.fromDate);
 assert.equal(requests[1].toDate,earlier.toDate);
 worker.readSelection=async()=>({category:'customer_statement',party_id:'another-customer'});
 await worker.handle({...payload,data:variant},{update_id:3});
 assert.equal(requests.length,2);
 assert.ok(messages.at(-1).message.includes('لم يعد مطابقًا'));
});
