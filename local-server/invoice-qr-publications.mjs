import crypto from 'node:crypto';
import {PublicInvoiceDrive,validateInvoicePdf} from './public-invoice-drive.mjs';

const templateSet=new Set(['sales','a4','a4-custom','thermal']);
const orientations=new Set(['portrait','landscape']);
const marginsSet=new Set(['normal','compact']);
const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
const fail=(message,status=422)=>{
  const err=new Error(message);err.status=status;throw err;
};
export function assertInvoiceTemplate({printFormat,orientation,margins}){
  if(!templateSet.has(printFormat)||!orientations.has(orientation)||!marginsSet.has(margins))
    fail('INVOICE_QR_TEMPLATE_INVALID');
  if(printFormat==='thermal'&&orientation!=='portrait')
    fail('INVOICE_QR_THERMAL_LANDSCAPE_UNSUPPORTED');
}
export const invoiceRevisionDigest=(invoice,settings)=>sha(JSON.stringify({
  invoice,settings,renderer:'lobnan-invoice-qr-v1'
}));
export async function prepareInvoiceQrTable(pool){
  await pool.query('CREATE TABLE IF NOT EXISTS sync_invoice_qr_publications ('+
    'id uuid PRIMARY KEY,'+
    'workspace text NOT NULL REFERENCES sync_workspaces(id),'+
    'invoice_id text NOT NULL,'+
    'print_format text NOT NULL,'+
    'orientation text NOT NULL,'+
    'margins text NOT NULL,'+
    'source_digest char(64) NOT NULL,'+
    'drive_account_email text NOT NULL,'+
    'remote_filename text NOT NULL UNIQUE,'+
    'download_url text,'+
    "status text NOT NULL CHECK (status IN ('reserving','reserved','ready')),"+
    'pdf_sha256 char(64),'+
    'created_at timestamptz NOT NULL DEFAULT now(),'+
    'updated_at timestamptz NOT NULL DEFAULT now(),'+
    'UNIQUE(workspace,invoice_id,print_format,orientation,margins,source_digest,drive_account_email))');
}
export async function getAuthorizedInvoice(pool,workspace,access,id){
  if(!access?.can('view')||
     !['view_invoices','view_pos'].some(permission=>access.can(permission))||
     typeof id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(id))
    fail('INVOICE_QR_PERMISSION_DENIED',403);
  const result=await pool.query(
    "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
    [workspace,id]
  );
  const record=result.rows[0]?.value;
  if(!record||typeof record!=='object'||Array.isArray(record)||
     !access.canRead('invoices',record,id))
    fail('INVOICE_QR_INVOICE_NOT_AVAILABLE',404);
  if(record.workflowStatus==='quotation'||record.id==='draft-pos-preview'||
     String(record.invoiceNumber||'').startsWith('TEMP-'))
    fail('INVOICE_QR_UNPOSTED_DOCUMENT',409);
  const settingsRows=await pool.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='settings' AND record_id IN ('global','workspace-settings') ORDER BY CASE record_id WHEN 'global' THEN 0 ELSE 1 END LIMIT 1",
    [workspace]
  );
  return {record,digest:invoiceRevisionDigest(record,settingsRows.rows[0]?.value||{})};
}
export class InvoiceQrPublicationService {
  constructor({pool,drive=new PublicInvoiceDrive(),driveAccount=async()=>null}={}){
    this.pool=pool;this.drive=drive;this.driveAccount=driveAccount;
  }
  async account(){
    const value=await this.driveAccount();
    const email=String(value?.email||'').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      fail('INVOICE_QR_DRIVE_ACCOUNT_NOT_VERIFIED',503);
    return email;
  }
  async reserve({workspace,access,invoiceId,printFormat,orientation='portrait',margins='normal'}){
    assertInvoiceTemplate({printFormat,orientation,margins});
    const [{digest},account]=await Promise.all([
      getAuthorizedInvoice(this.pool,workspace,access,invoiceId),this.account()
    ]);
    const criteria=[workspace,invoiceId,printFormat,orientation,margins,digest,account];
    const where='workspace=$1 AND invoice_id=$2 AND print_format=$3 '+
      'AND orientation=$4 AND margins=$5 AND source_digest=$6 AND drive_account_email=$7';
    const existing=await this.pool.query(
      'SELECT id,remote_filename,download_url,status,updated_at '+
      'FROM sync_invoice_qr_publications WHERE '+where,criteria);
    let row=existing.rows[0];
    if(row?.download_url&&['ready','reserved'].includes(row.status))
      return {publicationId:row.id,url:row.download_url,ready:row.status==='ready'};
    const id=row?.id||crypto.randomUUID(), filename=this.drive.filename(id);
    if(row?.status==='reserving'){
      const age=Date.now()-new Date(row.updated_at).getTime();
      if(age<120000)fail('INVOICE_QR_PREPARATION_IN_PROGRESS',409);
      await this.pool.query('UPDATE sync_invoice_qr_publications '+
        'SET updated_at=now() WHERE id=$1',[id]);
    }else{
      const inserted=await this.pool.query(
        'INSERT INTO sync_invoice_qr_publications '+
        '(id,workspace,invoice_id,print_format,orientation,margins,source_digest,drive_account_email,remote_filename,status) '+
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserving') "+
        'ON CONFLICT DO NOTHING RETURNING id',
        [id,...criteria,filename]);
      if(!inserted.rowCount)fail('INVOICE_QR_PREPARATION_IN_PROGRESS',409);
    }
    try{
      const url=await this.drive.reserve(filename);
      await this.pool.query(
        "UPDATE sync_invoice_qr_publications SET status='reserved',download_url=$2,updated_at=now() WHERE id=$1",
        [id,url]);
      return {publicationId:id,url,ready:false};
    }catch(error){
      // A failed Drive call should not strand the invoice in a 2-minute lock.
      await this.pool.query(
        "UPDATE sync_invoice_qr_publications SET updated_at=now()-interval '3 minutes' WHERE id=$1 AND status='reserving'",
        [id]).catch(()=>{});
      throw error;
    }
  }
  async publish({workspace,access,publicationId,pdf}){
    if(typeof publicationId!=='string'||!/^[0-9a-f-]{36}$/.test(publicationId))
      fail('INVOICE_QR_PUBLICATION_INVALID');
    validateInvoicePdf(pdf);
    const {rows}=await this.pool.query(
      'SELECT * FROM sync_invoice_qr_publications WHERE id=$1 AND workspace=$2',
      [publicationId,workspace]);
    const row=rows[0];
    if(!row?.download_url||!['reserved','ready'].includes(row.status))
      fail('INVOICE_QR_RESERVATION_NOT_FOUND',404);
    const [{digest},account]=await Promise.all([
      getAuthorizedInvoice(this.pool,workspace,access,row.invoice_id),this.account()
    ]);
    if(digest!==row.source_digest||account!==row.drive_account_email)
      fail('INVOICE_QR_INVOICE_CHANGED_OR_DRIVE_SWITCHED',409);
    if(row.status==='ready'){
      if(row.pdf_sha256===sha(pdf))return {url:row.download_url,ready:true};
      fail('INVOICE_QR_ALREADY_PUBLISHED',409);
    }
    if(row.remote_filename!==this.drive.filename(publicationId))
      fail('INVOICE_QR_FILE_NAME_MISMATCH',403);
    await this.drive.publish(row.remote_filename,pdf,row.download_url);
    await this.pool.query(
      "UPDATE sync_invoice_qr_publications SET status='ready',pdf_sha256=$2,updated_at=now() WHERE id=$1",
      [publicationId,sha(pdf)]);
    return {url:row.download_url,ready:true};
  }
}
