import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
 PublicInvoiceDrive,invoiceDownloadUrl,pendingInvoicePdf,validateInvoicePdf
} from '../public-invoice-drive.mjs';
import {
 InvoiceQrPublicationService,getAuthorizedInvoice,assertInvoiceTemplate
} from '../invoice-qr-publications.mjs';

const fileId='1kj2wfHyD5-OmcCYG6JiwXQ4-toT-vdJm';
const direct='https://drive.google.com/uc?export=download&id='+fileId;
test('Google link is only a specific file, never a Drive folder or external host',()=>{
 assert.equal(invoiceDownloadUrl('https://drive.google.com/open?id='+fileId),direct);
 assert.equal(invoiceDownloadUrl('https://drive.google.com/file/d/'+fileId+'/view'),direct);
 for(const invalid of [
  'https://drive.google.com/drive/folders/'+fileId,
  'https://evil.example/open?id='+fileId,
  'http://drive.google.com/open?id='+fileId,
  'https://drive.google.com/open?id=invalid',
  'https://drive.google.com/open?id='+fileId+'#bad'
 ])assert.throws(()=>invoiceDownloadUrl(invalid));
});
test('Drive writes only a generated PDF under a separate plain-Drive folder',async()=>{
 const calls=[],objects=new Map();
 const runner=async(_executable,args,input)=>{
  calls.push(args);
  const [op,target]=args;
  if(op==='mkdir')return Buffer.alloc(0);
  if(op==='rcat'){objects.set(target,Buffer.from(input));return Buffer.alloc(0);}
  if(op==='cat')return objects.get(target);
  if(op==='link')return Buffer.from('https://drive.google.com/open?id='+fileId+'\n');
  throw Error('UNEXPECTED_RCLONE_OP');
 };
 const drive=new PublicInvoiceDrive({env:{LOBNAN_RCLONE_PATH:'rclone'},runner});
 const uuid=crypto.randomUUID(),filename=drive.filename(uuid);
 const reserved=await drive.reserve(filename);
 assert.equal(reserved,direct);
 const final=pendingInvoicePdf();
 validateInvoicePdf(final);
 assert.equal(await drive.publish(filename,final,reserved),reserved);
 assert.equal(objects.get(drive.target(filename)).toString('hex'),final.toString('hex'));
 assert.deepEqual([...new Set(calls.map(c=>c[0]))].sort(),['cat','link','mkdir','rcat']);
 assert.ok(calls.every(c=>!c.some(v=>String(v).includes('lobnan-encrypted:'))));
 assert.throws(()=>drive.target('../backups/archive.pdf'));
});
test('only saved and authorized invoices may receive public QR downloads',async()=>{
 const invoice={id:'invoice-1',invoiceNumber:'INV-123',workflowStatus:'new',totalAmount:12};
 const pool={query:async sql=>{
  if(sql.includes("entity='invoices'"))return {rows:[{value:invoice}]};
  if(sql.includes("entity='settings'"))return {rows:[{value:{businessName:'Press'}}]};
  throw Error('UNEXPECTED_SQL');
 }};
 const authorized={can:k=>k==='view'||k==='view_invoices',canRead:()=>true};
 const a=await getAuthorizedInvoice(pool,'lobnan_main',authorized,invoice.id);
 assert.equal(a.record,invoice);
 await assert.rejects(()=>getAuthorizedInvoice(pool,'lobnan_main',null,invoice.id),/PERMISSION/);
 await assert.rejects(()=>getAuthorizedInvoice(pool,'lobnan_main',{...authorized,canRead:()=>false},invoice.id),/NOT_AVAILABLE/);
 assert.throws(()=>assertInvoiceTemplate({printFormat:'../backups',orientation:'portrait',margins:'normal'}));
 assert.throws(()=>assertInvoiceTemplate({printFormat:'thermal',orientation:'landscape',margins:'normal'}));
 const drafts={query:async sql=>{
  if(sql.includes("entity='invoices'"))return {rows:[{value:{...invoice,invoiceNumber:'TEMP-3'}}]};
  return {rows:[]};
 }};
 await assert.rejects(()=>getAuthorizedInvoice(drafts,'lobnan_main',authorized,invoice.id),/UNPOSTED/);
});

test('end-to-end reserve/publish: per-invoice PDF link survives replacement without a public app-server endpoint',async()=>{
 const record={id:'invoice-1',invoiceNumber:'INV-123',workflowStatus:'new',totalAmount:12};
 const records=new Map(),storedFiles=new Map();
 const pool={async query(sql,args=[]){
  if(sql.includes("entity='invoices'"))return {rows:[{value:record}]};
  if(sql.includes("entity='settings'"))return {rows:[{value:{name:'Press'}}]};
  if(sql.startsWith('SELECT id,remote_filename'))return {rows:[...records.values()].filter(row=>
   row.workspace===args[0]&&row.invoice_id===args[1]&&
   row.print_format===args[2]&&row.orientation===args[3]&&
   row.margins===args[4]&&row.source_digest===args[5]&&row.drive_account_email===args[6])};
  if(sql.startsWith('INSERT INTO sync_invoice_qr_publications')){
   const [id,workspace,invoiceId,format,orientation,margins,digest,account,filename]=args;
   records.set(id,{id,workspace,invoice_id:invoiceId,print_format:format,orientation,margins,
    source_digest:digest,drive_account_email:account,remote_filename:filename,
    status:'reserving',download_url:null,updated_at:new Date()});
   return {rowCount:1,rows:[{id}]};
  }
  if(sql.startsWith('UPDATE sync_invoice_qr_publications')){
   const row=records.get(args[0]);
   row.updated_at=new Date();
   if(sql.includes("status='reserved'")){row.status='reserved';row.download_url=args[1]}
   if(sql.includes("status='ready'")){row.status='ready';row.pdf_sha256=args[1]}
   return {rowCount:1};
  }
  if(sql.startsWith('SELECT * FROM sync_invoice_qr_publications')){
   const row=records.get(args[0]);
   return {rows:row&&row.workspace===args[1]?[row]:[]};
  }
  throw Error('UNEXPECTED_QUERY '+sql.slice(0,50));
 }};
 const runner=async(_exe,args,input)=>{
  const [operation,remote]=args;
  if(operation==='mkdir')return Buffer.alloc(0);
  if(operation==='rcat'){storedFiles.set(remote,Buffer.from(input));return Buffer.alloc(0)}
  if(operation==='cat')return storedFiles.get(remote);
  if(operation==='link')return Buffer.from('https://drive.google.com/open?id='+fileId);
  throw Error('UNEXPECTED_DRIVE_COMMAND');
 };
 const svc=new InvoiceQrPublicationService({
  pool,drive:new PublicInvoiceDrive({env:{LOBNAN_RCLONE_PATH:'rclone'},runner}),
  driveAccount:async()=>({email:'owner@example.com'})
 });
 const actor={can:()=>true,canRead:()=>true};
 const args={workspace:'lobnan_main',access:actor,invoiceId:record.id,
  printFormat:'sales',orientation:'portrait',margins:'normal'};
 const first=await svc.reserve(args);
 assert.equal(first.ready,false);assert.equal(first.url,direct);
 const published=await svc.publish({workspace:args.workspace,access:actor,
  publicationId:first.publicationId,pdf:pendingInvoicePdf()});
 assert.equal(published.ready,true);assert.equal(published.url,direct);
 const second=await svc.reserve(args);
 assert.equal(second.ready,true);assert.equal(second.publicationId,first.publicationId);
 assert.equal(records.size,1);
 record.totalAmount=14;
 const revised=await svc.reserve(args);
 assert.equal(revised.ready,false);
 assert.equal(records.size,2);
 await assert.rejects(()=>svc.publish({workspace:args.workspace,access:actor,
  publicationId:first.publicationId,pdf:pendingInvoicePdf()}),/CHANGED/);
});
