import crypto from 'node:crypto';
import fs from 'node:fs';
import {spawn} from 'node:child_process';

const MAX_PDF_BYTES = 24 * 1024 * 1024;
const PUBLIC_FOLDER = 'Lobnan_Invoice_QR_Downloads';
const REMOTE = 'lobnan-gdrive:';
const PDF_NAME = /^invoice-[0-9a-f-]{36}\.pdf$/;

/** Valid PDF placeholder; the public QR is not given to the operator until final publish completes. */
export function pendingInvoicePdf() {
  const stream='BT /F1 12 Tf 24 80 Td (Invoice PDF is being prepared) Tj ET';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 140] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream'
  ];
  let pdf='%PDF-1.4\n',offsets=[0];
  for(let i=0;i<objects.length;i++){
    offsets.push(Buffer.byteLength(pdf));
    pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';
  }
  const xref=Buffer.byteLength(pdf);
  pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  for(const offset of offsets.slice(1))pdf+=String(offset).padStart(10,'0')+' 00000 n \n';
  pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(pdf,'utf8');
}
export function validateInvoicePdf(bytes) {
  if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>MAX_PDF_BYTES||
    bytes.subarray(0,5).toString('ascii')!=='%PDF-'||
    !bytes.subarray(-1024).toString('ascii').includes('%%EOF'))
    throw new Error('PUBLIC_INVOICE_PDF_INVALID');
}
export function invoiceDownloadUrl(shareLink) {
  const url=new URL(String(shareLink).trim());
  if(url.protocol!=='https:'||url.hostname!=='drive.google.com'||
    url.username||url.password||url.hash)throw Error('PUBLIC_INVOICE_UNTRUSTED_DRIVE_LINK');
  let id=null;
  if(url.pathname==='/open')id=url.searchParams.get('id');
  else {
    const match=url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]{12,180})\/view\/?$/);
    if(match)id=match[1];
  }
  if(!id||!/^[A-Za-z0-9_-]{12,180}$/.test(id))
    throw Error('PUBLIC_INVOICE_DRIVE_FILE_ID_INVALID');
  return 'https://drive.google.com/uc?export=download&id='+encodeURIComponent(id);
}
const checksum=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
export function runRcloneCommand(executable,args,input=null,maxBytes=MAX_PDF_BYTES,spawnProcess=spawn){
  return new Promise((resolve,reject)=>{
    const child=spawnProcess(executable,[...args,'--log-level','ERROR'],{
      stdio:['pipe','pipe','pipe'],windowsHide:true
    });
    let size=0,finished=false;
    const chunks=[];
    const fail=()=>{
      if(finished)return;
      finished=true;child.kill?.();
      reject(Error('PUBLIC_INVOICE_RCLONE_OPERATION_FAILED'));
    };
    child.stdout.on('data',part=>{
      size+=part.length;
      if(size>maxBytes){fail();return;}
      chunks.push(part);
    });
    child.stderr.on('data',()=>{});
    child.on('error',fail);
    child.on('close',code=>{
      if(finished)return;
      finished=true;
      if(code!==0)reject(Error('PUBLIC_INVOICE_RCLONE_OPERATION_FAILED'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input??undefined);
  });
}
/** Uses plain owner Drive ONLY for individual customer-download PDFs.
 * Never touch the encrypted attachments and backups remote or publish a folder.
 * Scanned QR points at Google Drive itself; no application server is in the download path. */
export class PublicInvoiceDrive {
  constructor({env=process.env,runner=runRcloneCommand}={}){
    this.executable=env.LOBNAN_RCLONE_PATH||
      (process.platform==='win32'?'D:\\LobnanData\\tools\\rclone\\rclone.exe':'rclone');
    this.runner=runner;
    this.readyFolder=false;
  }
  configured(){return this.executable==='rclone'||fs.existsSync(this.executable);}
  filename(publicationId){
    if(!/^[0-9a-f-]{36}$/.test(publicationId))throw Error('PUBLIC_INVOICE_INVALID_PUBLICATION');
    return 'invoice-'+publicationId+'.pdf';
  }
  target(filename){
    if(!PDF_NAME.test(filename))throw Error('PUBLIC_INVOICE_INVALID_FILE_NAME');
    return REMOTE+PUBLIC_FOLDER+'/'+filename;
  }
  async run(args,input=null,maxBytes=MAX_PDF_BYTES){
    if(!this.configured())throw Error('PUBLIC_INVOICE_RCLONE_UNAVAILABLE');
    return this.runner(this.executable,args,input,maxBytes);
  }
  async folder(){
    if(!this.readyFolder){
      await this.run(['mkdir',REMOTE+PUBLIC_FOLDER],null,2048);
      this.readyFolder=true;
    }
  }
  async write(filename,bytes){
    validateInvoicePdf(bytes);
    await this.folder();
    const target=this.target(filename);
    await this.run(['rcat',target],bytes,4096);
    // This is the same checksum discipline as the private Drive attachments.
    const saved=await this.run(['cat',target]);
    if(checksum(saved)!==checksum(bytes))throw Error('PUBLIC_INVOICE_UPLOAD_CHECKSUM_MISMATCH');
  }
  async link(filename){
    const raw=(await this.run(['link',this.target(filename)],null,4096)).toString('utf8').trim();
    return invoiceDownloadUrl(raw);
  }
  async reserve(filename){
    await this.write(filename,pendingInvoicePdf());
    return this.link(filename);
  }
  async publish(filename,bytes,expectedUrl){
    await this.write(filename,bytes);
    const url=await this.link(filename);
    if(url!==expectedUrl)throw Error('PUBLIC_INVOICE_DRIVE_ID_CHANGED');
    return url;
  }
}
