import {InputError,validateJournal} from './sync-domain.mjs';
// Commercial workspace invariant: cash parties are provisioned by the server,
// not created by an operator, a browser or an offline sync replay.
export const CASH_CUSTOMER_ID='pt-cust-1';
export const CASH_CUSTOMER_CODE='CUST-0001';
export const CASH_CUSTOMER_NAME='زبون نقدي';
export const CASH_SUPPLIER_ID='pt-cash-supplier';
export const CASH_SUPPLIER_CODE='SUPP-0001';
export const CASH_SUPPLIER_NAME='مورد نقدي';
const norm=s=>String(s||'').trim().toUpperCase();
const clean=r=>r?.value&&r.value._deleted!==true&&!r.value.deletedAt;
const validIdentity=(r,type)=>r&&clean(r)&&r.value?.id===r.record_id&&
  r.value?.type===type&&r.value?.status!=='inactive'&&!r.value?.isSubCustomer&&!r.value?.parentPartyId&&
  Number(r.value?.openingBalance||0)===0;
const validDefault=(r,type)=>validIdentity(r,type)&&Number(r.value?.balance)===0;
const minor=n=>typeof n==='number'&&Number.isFinite(n)&&Number.isSafeInteger(Math.round(n*100))&&
  Math.abs(n*100-Math.round(n*100))<0.00001?Math.round(n*100):null;

// An existing permanent supplier can legitimately acquire a signed balance
// through server-posted clearings/payments. The card is never reset or
// recreated. Require the exact signed sum of its balanced posted AP journals.
export function provenCashSupplierBalance(supplier,journalRows){
  const target=minor(supplier?.value?.balance);
  if(target===null||Number(supplier.value.initialBalance||0)!==0||!Array.isArray(journalRows))return false;
  if(target===0)return true;
  let net=0,found=false;
  const seen=new Set();
  for(const row of journalRows){
    const j=row?.value;
    if(!j||j._deleted===true||j.deletedAt)return false;
    if(!Array.isArray(j.lines))return false;
    const legs=j.lines.filter(l=>l?.counterpartyId===CASH_SUPPLIER_ID&&l.accountCode==='2101');
    if(!legs.length)continue;
    if(!row.record_id||j.id!==row.record_id||seen.has(row.record_id))return false;
    seen.add(row.record_id);
    try{validateJournal(j);}catch{return false;}
    for(const line of legs){
      if(line.counterpartyType!==undefined&&line.counterpartyType!=='supplier')return false;
      const d=minor(line.debit),c=minor(line.credit);
      if(d===null||c===null||d<0||c<0)return false;
      net+=d-c;found=true;
      if(!Number.isSafeInteger(net))return false;
    }
  }
  return found&&net===target;
}

export function planCashPartyProvision(rows,journalRows=[]){
  if(!Array.isArray(rows))throw Error('CASH_PARTIES_QUERY_INVALID');
  const byCode=code=>rows.filter(r=>norm(r.value?.code)===code);
  const customerCodeRows=byCode(CASH_CUSTOMER_CODE);
  const cashCustomerNames=new Set(['زبون نقدي','عميل نقدي','عميل كاشير نقدي','زبون عام']);
  const customerCandidates=rows.filter(r=>r.record_id===CASH_CUSTOMER_ID||
    norm(r.value?.code)===CASH_CUSTOMER_CODE||
    (r.value?.type==='customer'&&!r.value?.isSubCustomer&&cashCustomerNames.has(String(r.value.name||'').trim())));
  if(customerCandidates.length>1||customerCodeRows.length>1)
    throw Error('CASH_CUSTOMER_DUPLICATE_REVIEW_REQUIRED');
  const customer=customerCandidates[0]||null;
  if(customer&&(!validDefault(customer,'customer')||norm(customer.value.code)!==CASH_CUSTOMER_CODE||
    !cashCustomerNames.has(String(customer.value.name||'').trim())))
    throw Error('CASH_CUSTOMER_IDENTITY_REVIEW_REQUIRED');
  const supplierCandidates=rows.filter(r=>r.record_id===CASH_SUPPLIER_ID||
    String(r.value?.name||'').trim()===CASH_SUPPLIER_NAME);
  if(supplierCandidates.length>1)throw Error('CASH_SUPPLIER_DUPLICATE_REVIEW_REQUIRED');
  const supplier=supplierCandidates[0]||null;
  if(supplier&&(!validIdentity(supplier,'supplier')||supplier.record_id!==CASH_SUPPLIER_ID||
     supplier.value.name!==CASH_SUPPLIER_NAME||
     ![CASH_SUPPLIER_CODE,'SUPP-0002'].includes(norm(supplier.value.code))))
    throw Error('CASH_SUPPLIER_IDENTITY_REVIEW_REQUIRED');
  if(supplier&&!provenCashSupplierBalance(supplier,journalRows))
    throw Error('CASH_SUPPLIER_BALANCE_EVIDENCE_REVIEW_REQUIRED');
  const firstSupplierOwners=byCode(CASH_SUPPLIER_CODE);
  if(firstSupplierOwners.length>1)throw Error('CASH_SUPPLIER_CODE_COLLISION');
  if(!supplier&&firstSupplierOwners.length)
    throw Error('CASH_SUPPLIER_NUMBER_OCCUPIED_REQUIRES_MIGRATION');
  if(supplier&&norm(supplier.value.code)===CASH_SUPPLIER_CODE&&
    firstSupplierOwners[0]?.record_id!==CASH_SUPPLIER_ID)
    throw Error('CASH_SUPPLIER_CODE_COLLISION');
  return {
    customerId:customer?.record_id||CASH_CUSTOMER_ID,
    supplierId:CASH_SUPPLIER_ID,
    customerCode:CASH_CUSTOMER_CODE,
    supplierCode:supplier?.value?.code||CASH_SUPPLIER_CODE,
    newCustomer:!customer,
    newSupplier:!supplier,
    migrationRequired:!!supplier&&norm(supplier.value.code)!==CASH_SUPPLIER_CODE
  };
}

export function guardCashCustomerCreation(change,old,next,actorId,trustedSeed=false){
  if(change.entity!=='parties'||old||!next)return;
  const id=change.id,code=norm(next.code);
  const namedCash=['زبون نقدي','عميل نقدي','عميل كاشير نقدي','زبون عام']
    .includes(String(next.name||'').trim());
  if(id!==CASH_CUSTOMER_ID&&code!==CASH_CUSTOMER_CODE&&!namedCash)return;
  if(id!==CASH_CUSTOMER_ID||code!==CASH_CUSTOMER_CODE||
    next.id!==CASH_CUSTOMER_ID||next.name!==CASH_CUSTOMER_NAME||
    next.type!=='customer'||next.isSubCustomer||next.parentPartyId||
    Number(next.balance)!==0||Number(next.openingBalance||0)!==0||
    actorId!==null||!trustedSeed)
    throw new InputError('CASH_CUSTOMER_SERVER_ONLY',409);
}

export async function ensurePermanentCashParties(service,workspace){
  return service.withTx(async client=>{
    await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
    await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
    const rows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND value IS NOT NULL",
      [workspace])).rows;
    const existing=rows.find(r=>r.record_id===CASH_SUPPLIER_ID);
    const journalRows=existing&&minor(existing.value?.balance)!==0?(await client.query(
      `SELECT record_id,value FROM sync_records
       WHERE workspace=$1 AND entity='journalEntries' AND value IS NOT NULL
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(
         CASE WHEN jsonb_typeof(value->'lines')='array' THEN value->'lines' ELSE '[]'::jsonb END) AS line
         WHERE line->>'counterpartyId'=$2 AND line->>'accountCode'='2101')`,
      [workspace,CASH_SUPPLIER_ID])).rows:[];
    const plan=planCashPartyProvision(rows,journalRows);
    const changes=[];
    if(plan.newCustomer)changes.push({entity:'parties',id:CASH_CUSTOMER_ID,expectedVersion:0,
      value:{id:CASH_CUSTOMER_ID,code:CASH_CUSTOMER_CODE,name:CASH_CUSTOMER_NAME,
        type:'customer',phone:'',address:'',balance:0,openingBalance:0,
        openingBalanceType:'debit',isSubCustomer:false}});
    if(plan.newSupplier)changes.push({entity:'parties',id:CASH_SUPPLIER_ID,expectedVersion:0,
      value:{id:CASH_SUPPLIER_ID,code:CASH_SUPPLIER_CODE,name:CASH_SUPPLIER_NAME,
        type:'supplier',phone:'',address:'',balance:0,openingBalance:0,
        openingBalanceType:'credit',isSubCustomer:false}});
    if(changes.length){
      const receipt=await service.pushInTx(workspace,{
        id:'seed-permanent-cash-parties-v1-'+(plan.newCustomer?'c':'')+(plan.newSupplier?'s':''),
        workspaceId:workspace,changes
      },null,client,null,false,null,null,null,false,true);
      if(receipt.changes.length!==changes.length||changes.some(change=>
        !receipt.changes.some(row=>row.entity==='parties'&&row.id===change.id&&
          row.value?.code===change.value.code&&row.value?.balance===0)))
        throw Error('CASH_PARTY_SEED_UNEXPECTED_RESULT');
    }
    return {...plan,createdCustomer:plan.newCustomer,createdSupplier:plan.newSupplier};
  });
}
