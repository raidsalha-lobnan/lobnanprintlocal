import {CASH_SUPPLIER_ID,CASH_SUPPLIER_NAME} from './cash-supplier.mjs';
export async function ensureCashSupplier(service,workspace){
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const rows=(await client.query("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND (record_id=$2 OR value->>'name'=$3)",[workspace,CASH_SUPPLIER_ID,CASH_SUPPLIER_NAME])).rows;
  if(rows.length){
   if(rows.length!==1||rows[0].record_id!==CASH_SUPPLIER_ID||rows[0].value?.type!=='supplier'||rows[0].value?.name!==CASH_SUPPLIER_NAME||rows[0].value?.balance!==0)throw Error('CASH_SUPPLIER_EXISTING_RECORD_REVIEW_REQUIRED');
   return {created:false,code:rows[0].value.code,id:CASH_SUPPLIER_ID};
  }
  const value={id:CASH_SUPPLIER_ID,name:CASH_SUPPLIER_NAME,code:'SUPP-0002',type:'supplier',balance:0,openingBalance:0,openingBalanceType:'credit',isSubCustomer:false,_serverAutoCode:true};
  const receipt=await service.pushInTx(workspace,{id:'seed-permanent-cash-supplier-v1',workspaceId:workspace,changes:[{entity:'parties',id:CASH_SUPPLIER_ID,expectedVersion:0,value}]},null,client);
  if(receipt.changes.length!==1||receipt.changes[0].entity!=='parties'||receipt.changes[0].id!==CASH_SUPPLIER_ID||receipt.changes[0].value.balance!==0)throw Error('CASH_SUPPLIER_UNEXPECTED_SIDE_EFFECT');
  return {created:true,id:CASH_SUPPLIER_ID,code:receipt.changes[0].value.code};
 });
}
