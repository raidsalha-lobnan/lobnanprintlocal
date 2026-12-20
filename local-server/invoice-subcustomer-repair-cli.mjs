import {runSubCustomerRepair} from './invoice-subcustomer-repair.mjs';
const apply=process.argv.includes('--apply');
if(process.argv.slice(2).some(arg=>arg!=='--apply')||!process.env.PGPASSWORD)
 throw Error('SUBCUSTOMER_REPAIR_REQUIRES_LOCAL_POSTGRES_PASSWORD');
const {default:pg}=await import('pg');
const pool=new pg.Pool({host:'127.0.0.1',port:5432,user:'lobnan_pg_admin',database:'lobnan_main',password:process.env.PGPASSWORD,max:1,connectionTimeoutMillis:10000});
try{console.log(JSON.stringify(await runSubCustomerRepair(pool,{apply}),null,2));}
finally{await pool.end();}
