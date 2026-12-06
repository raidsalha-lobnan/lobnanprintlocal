import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
 PublicInvoiceDrive,invoiceDownloadUrl,fileIdFromDownloadUrl,validateInvoicePdf
} from '../public-invoice-drive.mjs';
import {
 InvoiceQrPublicationService,getAuthorizedInvoice,assertInvoiceTemplate
} from '../invoice-qr-publications.mjs';

const fileId='1kj2wfHyD5-OmcCYG6JiwXQ4-toT-vdJm';
const folderId='1abcdefghijkLMNOPQRSTUVWX';
const direct='https://drive.google.com/uc?export=download&id='+fileId;
function pdfFixture(){
 const stream='BT /F1 12 Tf 24 80 Td (Test PDF only) Tj ET';
 const objs=['<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 140] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream'];
 let pdf='%PDF-1.4\n';const offsets=[0];
 for(let i=0;i<objs.length;i++){offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+objs[i]+'\nendobj\n'}
 const xref=Buffer.byteLength(pdf);
 pdf+='xref\n0 '+(objs.length+1)+'\n0000000000 65535 f \n';
 for(const pos of offsets.slice(1))pdf+=String(pos).padStart(10,'0')+' 00000 n \n';
 pdf+='trailer\n<< /Size '+(objs.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(pdf,'utf8');
}
const pdf=pdfFixture();
test('Google QR is a single file direct download and rejects folder or external links',()=>{
 validateInvoicePdf(pdf);
 assert.equal(invoiceDownloadUrl('https://drive.google.com/open?id='+fileId),direct);
 assert.equal(fileIdFromDownloadUrl(direct),fileId);
 for(const invalid of [
  'https://drive.google.com/drive/folders/'+fileId,
  'https://evil.example/open?id='+fileId,
  'http://drive.google.com/open?id='+fileId,
  'https://drive.google.com/open?id=invalid',
  'https://drive.google.com/open?id='+fileId+'#bad'
 ])assert.throws(()=>invoiceDownloadUrl(invalid));
});
test('reserve generates a QR before any PDF exists; later upload is one file-only public permission',async()=>{
 const calls=[],stored=new Map();let shared=false;
 const filename='invoice-'+crypto.randomUUID()+'.pdf';
 const fetcher=async(url,opts={})=>{
  const u=new URL(url),pathname=u.pathname,method=opts.method||'GET';
  calls.push([method,pathname]);
  const reply=(body,status=200)=>new Response(JSON.stringify(body),{
    status,headers:{'Content-Type':'application/json'}
  });
  if(pathname.endsWith('/files/generateIds'))return reply({ids:[fileId]});
  if(pathname==='/drive/v3/files'&&method==='GET')return reply({files:[{id:folderId}]});
  if(pathname==='/drive/v3/files/'+folderId+'/permissions')return reply({permissions:[]});
  if(pathname==='/drive/v3/files/'+fileId&&method==='GET'){
   if(!stored.size)return reply({},404);
   return reply(stored.get(fileId));
  }
  if(pathname==='/upload/drive/v3/files'&&method==='POST'){
   const body=Buffer.from(opts.body);
   assert.ok(body.includes(pdf));
   assert.equal(opts.headers?.Authorization,'Bearer testtoken');
   assert.equal(opts.headers?.['Content-Type']?.startsWith('multipart/related; boundary='),true);
   const metadata={id:fileId,name:filename,mimeType:'application/pdf',parents:[folderId],
     size:String(pdf.length),md5Checksum:crypto.createHash('md5').update(pdf).digest('hex')};
   stored.set(fileId,metadata);
   return reply(metadata);
  }
  if(pathname==='/drive/v3/files/'+fileId+'/permissions'){
   if(method==='POST'){
    const permission=JSON.parse(opts.body);
    assert.deepEqual(permission,{type:'anyone',role:'reader',allowFileDiscovery:false});
    shared=true;return reply({id:'permission-id'});
   }
   return reply({permissions:shared?[{id:'permission-id',type:'anyone',role:'reader'}]:[]});
  }
  throw Error('UNEXPECTED_GOOGLE_CALL '+method+' '+pathname);
 };
 const drive=new PublicInvoiceDrive({
  env:{LOBNAN_RCLONE_PATH:'rclone'},fetcher,tokenSource:async()=> 'testtoken'
 });
 const url=await drive.reserve(filename);
 assert.equal(url,direct);
 assert.equal(stored.size,0,'reserve must NOT upload a PDF or placeholder');
 assert.deepEqual(calls.map(c=>c[0]),['GET']);
 const published=await drive.publish(filename,pdf,url);
 assert.equal(published,url);
 assert.equal(stored.get(fileId).name,filename);
 assert.equal(shared,true);
 assert.equal(calls.filter(([method,p])=>method==='POST'&&p.includes('permissions')).length,1);
 assert.equal(calls.some(([,p])=>p.includes('backups')||p.includes('attachments')),false);
});
test('only saved and authorized invoices may reserve public QR',async()=>{
 const invoice={id:'invoice-1',invoiceNumber:'INV-123',workflowStatus:'new',totalAmount:12};
 const pool={query:async sql=>{
  if(sql.includes("entity='invoices'"))return {rows:[{value:invoice}]};
  if(sql.includes("entity='settings'"))return {rows:[{value:{businessName:'Press'}}]};
  throw Error('UNEXPECTED_SQL');
 }};
 const auth={can:k=>k==='view'||k==='view_invoices',canRead:()=>true};
 assert.equal((await getAuthorizedInvoice(pool,'lobnan_main',auth,invoice.id)).record,invoice);
 await assert.rejects(()=>getAuthorizedInvoice(pool,'lobnan_main',null,invoice.id),/PERMISSION/);
 await assert.rejects(()=>getAuthorizedInvoice(pool,'lobnan_main',{...auth,canRead:()=>false},invoice.id),/NOT_AVAILABLE/);
 assert.throws(()=>assertInvoiceTemplate({printFormat:'../backups',orientation:'portrait',margins:'normal'}));
 assert.throws(()=>assertInvoiceTemplate({printFormat:'thermal',orientation:'landscape',margins:'normal'}));
 const drafts={query:async sql=>sql.includes("entity='invoices'")?
  {rows:[{value:{...invoice,invoiceNumber:'TEMP-1'}}]}:{rows:[]}};
 await assert.rejects(()=>getAuthorizedInvoice(drafts,'lobnan_main',auth,invoice.id),/UNPOSTED/);
});
test('invoice publication remains idempotent; any invoice edit allocates a separate QR',async()=>{
 const record={id:'invoice-1',invoiceNumber:'INV-123',workflowStatus:'new',totalAmount:12};
 const records=new Map();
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
 let allocations=0,published=0;
 const drive={
  filename:id=>'invoice-'+id+'.pdf',
  reserve:async()=>{allocations++;return direct},
  publish:async()=>{published++;return direct}
 };
 const service=new InvoiceQrPublicationService({pool,drive,driveAccount:async()=>({email:'owner@example.com'})});
 const actor={can:()=>true,canRead:()=>true};
 const args={workspace:'lobnan_main',access:actor,invoiceId:record.id,
  printFormat:'sales',orientation:'portrait',margins:'normal'};
 const first=await service.reserve(args);
 assert.equal(first.ready,false);
 assert.equal(first.url,direct);
 assert.equal(allocations,1);
 const second=await service.reserve(args);
 assert.equal(second.publicationId,first.publicationId);
 assert.equal(allocations,1);
 const result=await service.publish({workspace:args.workspace,access:actor,
  publicationId:first.publicationId,pdf});
 assert.equal(result.ready,true);assert.equal(published,1);
 const again=await service.reserve(args);
 assert.equal(again.ready,true);
 record.totalAmount=14;
 const revised=await service.reserve(args);
 assert.equal(revised.ready,false);
 assert.equal(records.size,2);
 await assert.rejects(()=>service.publish({workspace:args.workspace,access:actor,
  publicationId:first.publicationId,pdf}),/CHANGED/);
});

test('PDF uploads above 5 MB use Drive resumable transfer with reserved ID',async()=>{
 const large=Buffer.concat([pdf,Buffer.alloc(5*1024*1024+20,0),Buffer.from('%%EOF\n')]);
 const filename='invoice-'+crypto.randomUUID()+'.pdf';
 const calls=[];
 const metadata={id:fileId,name:filename,mimeType:'application/pdf',parents:[folderId],
   size:String(large.length),md5Checksum:crypto.createHash('md5').update(large).digest('hex')};
 const drive=new PublicInvoiceDrive({
  env:{LOBNAN_RCLONE_PATH:'rclone'},tokenSource:async()=> 'testtoken',
  fetcher:async(url,init)=>{
   const parsed=new URL(url);calls.push([init.method,parsed.pathname]);
   if(init.method==='POST'){
    assert.equal(JSON.parse(init.body).id,fileId);
    return new Response(null,{status:200,headers:{
      location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=test-id'
    }});
   }
   if(init.method==='PUT'){
    assert.ok(Buffer.from(init.body).equals(large));
    return new Response(JSON.stringify(metadata),{status:200});
   }
   throw Error('UNEXPECTED_RESUMABLE_METHOD');
  }
 });
 const result=await drive.uploadResumable(filename,large,fileId,folderId);
 assert.equal(result.md5Checksum,metadata.md5Checksum);
 assert.deepEqual(calls.map(x=>x[0]),['POST','PUT']);
});
