import {pathToFileURL} from 'node:url';
import {runCentralAccountingGate} from './central-accounting-final-audit.mjs';
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv[2]!=='lobnan_main'||process.argv.length!==3)
  throw Error('CENTRAL_GATE_INVALID_ARGUMENTS');
 if(!process.env.PGPASSWORD)throw Error('CENTRAL_GATE_PRIVATE_PASSWORD_REQUIRED');
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({host:'127.0.0.1',port:5432,
  user:'lobnan_pg_admin',password:process.env.PGPASSWORD,
  database:'lobnan_main',max:1,connectionTimeoutMillis:10000});
 try{
  const report=await runCentralAccountingGate(pool,'lobnan_main');
  console.log(JSON.stringify(report,null,2));
 }catch(error){
  console.error('CENTRAL_GATE_READ_ONLY_FAILED',String(error?.message||error)
   .replace(/INV-[0-9]+/g,'INV-REDACTED'));
  process.exitCode=1;
 }finally{await pool.end()}
}
