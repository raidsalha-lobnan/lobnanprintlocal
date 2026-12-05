import pg from 'pg';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const adminURL=new URL(process.env.TEST_CLUSTER_ADMIN_URL||'postgres://127.0.0.1/postgres');
if(adminURL.hostname!=='127.0.0.1'||adminURL.pathname!=='/postgres')
 throw Error('TEST_CLUSTER_MUST_BE_LOOPBACK_POSTGRES');
const db='lobnan_cheque_test_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const testURL=new URL(adminURL);testURL.pathname='/'+db;
const admin=new pg.Pool({connectionString:adminURL.href,max:1});
let created=false;
try{
 await admin.query('CREATE DATABASE '+db);created=true;
 const result=spawnSync(process.execPath,['--test','local-server/tests/cheque-postgres.integration.test.mjs'],{
  cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024,
  env:{...process.env,TEST_DATABASE_URL:testURL.href}
 });
 if(result.stdout)console.log(result.stdout.slice(-24000));
 if(result.stderr)console.error(result.stderr.slice(-9000));
 if(result.error||result.status!==0)throw Error('ISOLATED_CHEQUE_LEDGER_TESTS_FAILED');
 console.log('ISOLATED_CHEQUE_TEST_SUCCESS');
}finally{
 if(created)await admin.query('DROP DATABASE '+db+' WITH (FORCE)');
 await admin.end();
 console.log('ISOLATED_CHEQUE_DATABASE_DESTROYED');
}