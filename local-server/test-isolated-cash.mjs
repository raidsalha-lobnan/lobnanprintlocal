// One-off verification only; never run against the production database.
// Requires TEST_CLUSTER_ADMIN_URL ending in /postgres (not lobnan_main).
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {SyncService} from './sync-service.mjs';
import {ensurePermanentCashParties} from './permanent-cash-parties.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.dirname(here);
const adminURL=new URL(process.env.TEST_CLUSTER_ADMIN_URL||'postgres://localhost/');
if(adminURL.pathname!=='/postgres'||adminURL.hostname!=='127.0.0.1')
 throw Error('ISOLATED_TEST_MUST_USE_LOCAL_POSTGRES_ADMIN_DATABASE');
const dbName='cash_identity_test_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const testURL=new URL(adminURL);
testURL.pathname='/'+dbName;
const dumpDir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-cash-test-'));
const backup=path.join(dumpDir,'isolated-test.dump');
const dumpBin='D:\\LobnanData\\pgsql-17\\pgsql\\bin';
const admin=new pg.Pool({connectionString:adminURL.href,max:1});
let testPool;
let dbCreated=false;
const run=(name,args,env={})=>{
 const output=spawnSync(name,args,{cwd:root,encoding:'utf8',timeout:150000,
  env:{...process.env,...env},maxBuffer:1024*1024*2});
 const summary={command:path.basename(name),args:args.filter(x=>!x.includes('://')),
  status:output.status,signal:output.signal};
 console.log('SUBPROCESS',JSON.stringify(summary));
 if(output.stdout)console.log(output.stdout.slice(0,15000));
 if(output.stderr)console.error(output.stderr.slice(0,12000));
 if(output.error||output.status!==0)throw Error('ISOLATED_TEST_SUBPROCESS_FAILED_'+path.basename(name));
};
try{
 await admin.query('CREATE DATABASE '+dbName);
 dbCreated=true;
 testPool=new pg.Pool({connectionString:testURL.href,max:5});
 await testPool.query(await fs.readFile(path.join(here,'schema.sql'),'utf8'));
 const service=new SyncService(testPool);
 const fresh=await ensurePermanentCashParties(service,'commercial-fresh');
 if(!fresh.createdCustomer||!fresh.createdSupplier||fresh.supplierCode!=='SUPP-0001')
   throw Error('FRESH_PROVISION_FAILED');
 const twice=await ensurePermanentCashParties(service,'commercial-fresh');
 if(twice.createdCustomer||twice.createdSupplier)throw Error('NOT_IDEMPOTENT');
 console.log('FRESH_WORKSPACE_PROVISION_OK');
 run(process.execPath,['--test',
  'local-server/tests/cash-supplier-postgres.integration.test.mjs',
  'local-server/tests/permanent-cash-parties.test.mjs'],{TEST_DATABASE_URL:testURL.href});
 const workspace='legacy-numbering';
 await testPool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
 const records=[
  ['pt-old-customer', {id:'pt-old-customer',code:'CUST-0001',name:'زبون نقدي',type:'customer',balance:0,openingBalance:0}],
  ['vendor', {id:'vendor',code:'SUPP-0001',name:'سكاي برنت',type:'supplier',balance:8010,openingBalance:0}],
  ['pt-cash-supplier', {id:'pt-cash-supplier',code:'SUPP-0002',name:'مورد نقدي',type:'supplier',balance:0,openingBalance:0}]
 ];
 for(const [id,value] of records)await testPool.query(
  "INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'parties',$2,1,$3::jsonb)",
  [workspace,id,JSON.stringify(value)]);
 // Financial evidence links by immutable supplier ID; swapping human codes
 // must never rewrite either the purchase, payment or posted journal.
 const linkedEvidence=[
  ['purchases','pur-vendor',{id:'pur-vendor',supplierId:'vendor',supplierName:'سكاي برنت',totalAmount:8010,paidAmount:0}],
  ['vouchers','pay-vendor',{id:'pay-vendor',partyId:'vendor',partyName:'سكاي برنت',amount:1000,type:'payment'}],
  ['journalEntries','je-vendor',{id:'je-vendor',referenceType:'purchase',referenceId:'pur-vendor',
    partyId:'vendor',lines:[{accountCode:'1201',debit:8010,credit:0},
      {accountCode:'2101',debit:0,credit:8010}]}]
 ];
 for(const [entity,id,value] of linkedEvidence)await testPool.query(
  "INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)",
  [workspace,entity,id,JSON.stringify(value)]);
 const financialBefore=(await testPool.query(
  "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity IN ('purchases','vouchers','journalEntries') ORDER BY entity,record_id",[workspace])).rows;
 const old=await ensurePermanentCashParties(service,workspace);
 if(!old.migrationRequired||old.createdCustomer||old.createdSupplier||old.customerId!=='pt-old-customer')
  throw Error('LEGACY_DEFAULT_PRESERVATION_FAILED');
 console.log('LEGACY_WORKSPACE_PRESERVATION_OK');
 const dumpEnv={PGPASSWORD:decodeURIComponent(adminURL.password)};
 run(path.join(dumpBin,'pg_dump.exe'),['-w','-h','127.0.0.1','-p','5432',
   '-U','lobnan_pg_admin','-d',dbName,'-Fc','--no-owner','--no-acl','-f',backup],dumpEnv);
 run(path.join(dumpBin,'pg_restore.exe'),['-l',backup],dumpEnv);
 const migrateEnv={DATABASE_URL:testURL.href,SYNC_WORKSPACE:workspace,
  PERMANENT_CASH_PARTY_BACKUP_FILE:backup};
 const script=path.join(here,'migrate-permanent-cash-party-codes.mjs');
 run(process.execPath,[script],migrateEnv);
 run(process.execPath,[script,'--apply'],migrateEnv);
 run(process.execPath,[script,'--apply'],migrateEnv);
 const after=await testPool.query(
  "SELECT record_id,version,value->>'code' AS code,value->>'balance' AS balance FROM sync_records WHERE workspace=$1 AND entity='parties' ORDER BY record_id",[workspace]);
 const event=await testPool.query('SELECT command_id,changes FROM sync_events WHERE workspace=$1',[workspace]);
 const financialAfter=(await testPool.query(
  "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND entity IN ('purchases','vouchers','journalEntries') ORDER BY entity,record_id",[workspace])).rows;
 if(JSON.stringify(financialAfter)!==JSON.stringify(financialBefore))
  throw Error('FINANCIAL_DOCUMENTS_CHANGED_DURING_PARTY_SERIAL_MIGRATION');
 if(after.rows.find(r=>r.record_id==='vendor')?.code!=='SUPP-0002'||
    Number(after.rows.find(r=>r.record_id==='vendor')?.balance)!==8010||
    after.rows.find(r=>r.record_id==='pt-cash-supplier')?.code!=='SUPP-0001'||
    after.rows.find(r=>r.record_id==='pt-old-customer')?.code!=='CUST-0001'||
    event.rowCount!==1||event.rows[0].changes.length!==2)
   throw Error('MIGRATION_POSTCHECK_FAILED');
 const third=await ensurePermanentCashParties(service,workspace);
 if(third.migrationRequired||third.createdCustomer||third.createdSupplier)
   throw Error('POST_MIGRATION_SEED_NOT_IDEMPOTENT');
 // Start a real authenticated API against the ISOLATED database and verify
 // both built-in parties are readable alongside branch-scoped invoices.
 run(process.execPath,['--test','local-server/tests/auth-postgres-integration.test.mjs'],
  {DATABASE_URL:testURL.href});
 console.log('ISOLATED_POSTGRES_COMPLETE_OK',JSON.stringify(after.rows));
}finally{
 if(testPool)await testPool.end();
 if(dbCreated)await admin.query('DROP DATABASE '+dbName+' WITH (FORCE)');
 await admin.end();
 await fs.rm(dumpDir,{recursive:true,force:true});
 console.log('ISOLATED_TEST_DATABASE_DESTROYED',dbName);
}
