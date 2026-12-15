import {pathToFileURL} from 'node:url';
import {runOneCaseCustomerCardRepair} from './one-case-customer-card-repair.mjs';
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const workspace=process.argv[2],invoiceNumber=process.argv[3];
 const apply=process.argv[4]==='--apply';
 if(workspace!=='lobnan_main'||invoiceNumber!=='INV-00001178'||
    (process.argv[4]&&!apply)||process.argv.length>5){
   throw Error('ONE_CASE_REPAIR_INVALID_ARGUMENTS');
 }
 if(!process.env.PGPASSWORD)throw Error('ONE_CASE_REPAIR_PRIVATE_PASSWORD_REQUIRED');
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({host:'127.0.0.1',port:5432,user:'lobnan_pg_admin',
   password:process.env.PGPASSWORD,database:workspace,max:1,connectionTimeoutMillis:10000});
 try{
  const result=await runOneCaseCustomerCardRepair(pool,{workspace,apply});
  console.log(JSON.stringify(result,null,2));
 }catch(error){
  console.error('ONE_CASE_REPAIR_REJECTED',String(error?.message||error)
    .replace(/inv-[0-9a-z-]{10,}/gi,'INVOICE-REDACTED'));
  process.exitCode=1;
 }finally{await pool.end()}
}
