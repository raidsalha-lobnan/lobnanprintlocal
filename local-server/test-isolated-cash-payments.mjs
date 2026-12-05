// Fresh, disposable PostgreSQL test database. Never connects to lobnan_main.
import pg from 'pg';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const adminURL=new URL(process.env.TEST_CLUSTER_ADMIN_URL||'postgres://localhost/');
if(adminURL.pathname!=='/postgres'||adminURL.hostname!=='127.0.0.1')
 throw Error('TEST_CLUSTER_MUST_BE_LOCAL_POSTGRES_ADMIN');
const testDb='cash_payment_test_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const testURL=new URL(adminURL);
testURL.pathname='/'+testDb;
const admin=new pg.Pool({connectionString:adminURL.href,max:1});
let created=false;
try{
 await admin.query('CREATE DATABASE '+testDb);
 created=true;
 const result=spawnSync(process.execPath,['--test',
   'local-server/tests/cash-party-payment-postgres.integration.test.mjs',
   'local-server/tests/atomic-supplier-payment.test.mjs'],{
    cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:150000,maxBuffer:1024*1024,
    env:{...process.env,TEST_DATABASE_URL:testURL.href}
 });
 if(result.stdout)console.log(result.stdout.slice(-18000));
 if(result.stderr)console.error(result.stderr.slice(-12000));
 if(result.error||result.status!==0)throw Error('ISOLATED_CASH_PAYMENT_TEST_FAILED');
 console.log('ISOLATED_CASH_PAYMENTS_OK');
}finally{
 if(created)await admin.query('DROP DATABASE '+testDb+' WITH (FORCE)');
 await admin.end();
 console.log('ISOLATED_CASH_PAYMENT_DB_DESTROYED');
}