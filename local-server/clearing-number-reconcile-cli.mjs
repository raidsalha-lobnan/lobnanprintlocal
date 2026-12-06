import pg from 'pg';
import {reconcileClearingNumbers} from './clearing-number-reconcile.mjs';

const action=process.argv[2];
if(!['--audit','--apply'].includes(action))throw Error('CLEARING_RECONCILE_EXPLICIT_MODE_REQUIRED');
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL_NOT_CONFIGURED');
if(process.env.SYNC_WORKSPACE!=='lobnan_main')throw Error('CLEARING_RECONCILE_WRONG_WORKSPACE');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:5000});
try{
 const result=await reconcileClearingNumbers(pool,process.env.SYNC_WORKSPACE,{apply:action==='--apply'});
 console.log(JSON.stringify({mode:action,result}));
}catch(error){
 console.error('CLEARING_RECONCILE_ABORTED',String(error?.message||error));
 process.exitCode=1;
}finally{await pool.end();}
