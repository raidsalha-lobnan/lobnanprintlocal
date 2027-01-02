import {listMiniFinance,previewMiniPayroll} from './telegram-mini-finance.mjs';
import {readDocumentAudit} from './document-audit.mjs';
import {amendPostedVoucher} from './voucher-amendment-transaction.mjs';
import {reviseVoucherTreasury} from './voucher-treasury-revision.mjs';
import {inspectDocumentRecovery,recoverDocument} from './document-recovery.mjs';
import {recoverSettlementDate} from './settlement-date-recovery.mjs';
import {listMiniRevisions,openMiniRevision,commitMiniRevision} from './telegram-mini-revisions.mjs';
import {reviseCashierDocument} from './cashier-document-revision.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {SyncService} from './sync-service.mjs';
import {accountBootstrapScope,accountBootstrapManifest,assertAccountBootstrapDirectory,validateAccountBootstrapRequest,verifiedAccountBootstrapPage} from './account-bootstrap-pages.mjs';
import {readReceiptAmendmentContext} from './receipt-amendment-context.mjs';
import {reverseStandaloneVoucher} from './standalone-voucher-reversal.mjs';
import {applyWorkshopAdvanceToInvoice} from './workshop-advance-application-service.mjs';
import {readCentralFinancialReadiness} from './central-financial-readiness.mjs';
import {readManualJournalLedgerReadiness} from './manual-journal-ledger-readiness.mjs';
import {pushKind,trackResponse} from './server-traffic.mjs';
import {dailyUsage} from './daily-usage.mjs';
import {sendSyncTransportJson as sendTransport} from './optional-sync-json-gzip.mjs';
import {ensurePermanentCashParties} from './permanent-cash-parties.mjs';
import {revisePostedInvoice} from './invoice-revision-service.mjs';
import {confirmInvoiceQuantities} from './invoice-quantity-confirmation.mjs';
import {deletePostedPurchase} from './purchase-deletion-service.mjs';
import {generateOfficialReportPdf,generateOfficialDocumentPdf} from './official-report-renderer.mjs';
import {InvoiceQrPublicationService,prepareInvoiceQrTable} from './invoice-qr-publications.mjs';
import {renderPrintSurfacePdf} from './print-surface-pdf.mjs';
import {decodePdfSnapshot} from './pdf-snapshot-transport.mjs';
import {TelegramDelivery} from './telegram-delivery.mjs';
import {TelegramHub} from './telegram-hub.mjs';
import {TELEGRAM_CLOUD_RELAY_PATH,TELEGRAM_CLOUD_SECRET_HEADER,matchesCloudSecret} from './telegram-cloud-webhook.mjs';
import {telegramDriveAdminIdentity} from './telegram-drive-admin.mjs';
import {TelegramMiniPos} from './telegram-mini-pos.mjs';
import {getMiniControlCenter} from './telegram-mini-control-center.mjs';
import {TelegramReportGateway} from './telegram-report-gateway.mjs';
import {TelegramServerReportWorker} from './telegram-report-worker.mjs';
import {ensureTelegramReportSchema} from './telegram-report-schema.mjs';
import {InputError} from './sync-domain.mjs';
import {stageSyncPart,commitSyncParts,identifyChunkedRequest,receivedSyncParts} from './chunked-sync-ingest.mjs';
import {decodeGzipSyncPushBody} from './sync-gzip-push.mjs';
import {listHeldPosInvoices,storeHeldPosInvoice,deleteHeldPosInvoice} from './held-pos-invoices.mjs';
import {UserAuth,stripUserSecrets,isBackgroundGrant,backgroundRouteAllowed} from './user-auth.mjs';
import {RemoteBarcodeRelay} from './barcode-remote-relay.mjs';
import {TrustedBarcodeDevices} from './trusted-barcode-devices.mjs';
import {resolveAccess,filterSnapshot,filterEvents,authorizeCommand} from './access-policy.mjs';
import {postAccountTransfer} from './account-transfer-posting.mjs';
import {taxList,taxGet,taxSave,taxSavePayment} from './tax-print-archive.mjs';
import {stripPrivateFields} from './legacy-snapshot.mjs';
import {classifyApprovedCatalogError} from './approved-settings-guard.mjs';
import {settingsVisibleToUser} from './workspace-settings-public.mjs';
import {currentWorkspaceSettings} from './workspace-settings-current.mjs';
import {findVerifiedSettingsReceipts} from './settings-field-patch.mjs';
import {findVerifiedAtomicPosReceipts} from './atomic-pos-receipts.mjs';
import {createAccessVerifier} from './access-verifier.mjs';
import {adminDirectoryCommand} from './admin-directory.mjs';
import {auditLegacyInvoicesReadOnly} from './legacy-invoice-reconciliation.mjs';
import {auditInvoiceRevisionCaseReadOnly} from './invoice-revision-case-audit.mjs';
import {runWorkspaceReadOnlyAudit} from './operational-health-audit.mjs';
import {readSubledgerAuditCountsReadOnly} from './subledger-audit-counts.mjs';
import {DriveStorage,readAttachmentBody,prepareAttachmentTable,recordUploadedAttachment,findUploadedAttachment,startBackupScheduler,safeName,safeMime} from './drive-storage.mjs';
import {RcloneDriveStorage,useRcloneDrive} from './rclone-drive-storage.mjs';
import {RcloneOwnerWebOAuth} from './rclone-owner-web-oauth.mjs';
import {DriveAccountRegistry} from './drive-account-registry.mjs';
import {driveConsentReturnUrl} from './drive-owner-return-url.mjs';
import {readHourlyDriveBackupStatus} from './hourly-drive-backup-status.mjs';
import {windowsHourlyBackupDispatcher} from './windows-hourly-backup.mjs';
import {GoogleDriveAuthorization} from './drive-oauth.mjs';
import {sanitizedDriveHttpError} from './drive-error-response.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const PORT=Number(process.env.SYNC_PORT||4577);
const TOKEN=process.env.SYNC_DEVICE_TOKEN||'';
const DATABASE_URL=process.env.DATABASE_URL||'';
const WORKSPACE=process.env.SYNC_WORKSPACE||'lobnan_main';
const STRICT_AUTH=process.env.SYNC_AUTH_MODE==='users';
// Staging opt-in only; a normal production launch does not enable read gzip.
const SYNC_GZIP_READS=process.env.SYNC_ENABLE_GZIP_READS==='1';
// Staging opt-in only. A normal production deployment does NOT enable gzip.
const GZIP_PUSH_ENABLED=process.env.SYNC_GZIP_PUSH_ENABLED==='1';
const ADMIN_USER_ID=process.env.SYNC_ADMIN_USER_ID||'';
const authAttempts=new Map();
let officialPdfActive=0;

if(!DATABASE_URL || (!STRICT_AUTH && TOKEN.length<32))
  throw new Error('DATABASE_URL and legacy SYNC_DEVICE_TOKEN (32+ characters) are mandatory');
const enforceCloudflareAccess = process.env.CF_ACCESS_REQUIRED === '1';
const verifyAccess = enforceCloudflareAccess ? createAccessVerifier({
  teamDomain: process.env.CF_ACCESS_TEAM_DOMAIN,
  audience: process.env.CF_ACCESS_AUD
}) : null;

if(STRICT_AUTH && !process.env.SYNC_ALLOWED_ORIGINS)
  throw new Error('SYNC_ALLOWED_ORIGINS must explicitly list the HTTPS application origin in users auth mode');
const allowedOrigins = new Set((process.env.SYNC_ALLOWED_ORIGINS||
  'http://localhost:3000,http://127.0.0.1:3000,null').split(',').map(s=>s.trim()).filter(Boolean));
if(STRICT_AUTH && (allowedOrigins.has('*')||allowedOrigins.has('null')))
  throw new Error('Wildcard and null origins are prohibited in strict mode');
const pool=new pg.Pool({connectionString:DATABASE_URL,max:12});
const schema=fs.readFileSync(path.join(dir,'schema.sql'),'utf8');
await pool.query(schema);
await prepareInvoiceQrTable(pool);
// Existing audited catalog deployments retain their trigger and evolve only the registry rule.
const catalogGuard=(await pool.query("SELECT CASE WHEN to_regprocedure('sync_catalog_protect_permanent_identity()') IS NULL THEN false ELSE position('CATALOG_CATEGORY_DUPLICATE_OR_INVALID' in pg_get_functiondef(to_regprocedure('sync_catalog_protect_permanent_identity()')))=0 END AS needs_update")).rows[0]?.needs_update;
if(catalogGuard)await pool.query(fs.readFileSync(path.join(dir,'catalog-registry-v2.sql'),'utf8'));
await ensureTelegramReportSchema(pool);
const service=new SyncService(pool);
const cashDefaults=await ensurePermanentCashParties(service,WORKSPACE);
if(cashDefaults.migrationRequired)console.warn('CASH_SUPPLIER_CODE_MIGRATION_REQUIRED');
await prepareAttachmentTable(pool);
const driveAccounts=new DriveAccountRegistry({pool,workspace:WORKSPACE});
await driveAccounts.prepare();
const driveAuthorization=new GoogleDriveAuthorization({pool,workspace:WORKSPACE});
await driveAuthorization.prepare();
// Keep the existing encrypted original-file storage and hourly backups.
// Configuring a separate Google OAuth web client must NOT switch storage.
const driveStorage=useRcloneDrive()?new RcloneDriveStorage():
  driveAuthorization.ready()?new DriveStorage({refreshTokenProvider:()=>driveAuthorization.refreshToken()}):new DriveStorage();
const driveOwnerWeb=new RcloneOwnerWebOAuth({registry:driveAccounts});
const invoiceQrPublications=new InvoiceQrPublicationService({
  pool,driveAccount:async()=>{
    const current=await driveAccounts.current();
    const live=await driveOwnerWeb.activeAccountEmail();
    if(current?.email&&live&&current.email!==live)return {email:null};
    return {email:live||current?.email||null};
  }
});
const windowsBackup=windowsHourlyBackupDispatcher();
let lastBackupResult={ok:false,remoteVerified:false,error:'NOT_YET_RUN'};
let backupScheduler=null;
// The Windows hourly task remains untouched. A second, encrypted Google
// backup worker starts only after the admin has authorized this OAuth app.
async function enableVerifiedCloudBackups(){
  if(backupScheduler||driveStorage instanceof RcloneDriveStorage||
     process.env.LOBNAN_ENABLE_SERVER_BACKUPS==='0'||!driveAuthorization.ready())return false;
  if(!(await driveAuthorization.status()).connected)return false;
  backupScheduler=startBackupScheduler({
    drive:driveStorage,onResult:result=>{lastBackupResult=result;}
  });
  return true;
}
await enableVerifiedCloudBackups();
const currentBackupScheduler=()=>backupScheduler||{
  runOnce:async()=>{throw new InputError('DRIVE_ADMIN_CONSENT_REQUIRED',503);},
  stop:()=>{},getStatus:()=>({running:false,lastCompletedAt:0})
};
const telegramDelivery=new TelegramDelivery(pool,WORKSPACE);
const telegramHub=new TelegramHub(pool,WORKSPACE,fetch,async telegramId=>{
  const profile=await telegramDriveAdminIdentity(pool,WORKSPACE,telegramId,ADMIN_USER_ID);
  if(!profile)return {authorized:false};
  const encrypted=driveStorage instanceof RcloneDriveStorage;
  const hourly=encrypted?await readHourlyDriveBackupStatus():null;
  return {
    authorized:true,backend:encrypted?'encrypted-rclone':'google-oauth',
    remoteAccessible:encrypted?await driveStorage.ready():false,
    ownerOAuthReady:encrypted&&await driveOwnerWeb.ready(),
    backupRemoteVerified:hourly?hourly.remoteVerified:lastBackupResult.remoteVerified===true
  };
},ADMIN_USER_ID);
const telegramMiniPos=new TelegramMiniPos(pool,WORKSPACE,service,ADMIN_USER_ID);
const telegramReportGateway=new TelegramReportGateway(pool,WORKSPACE);
const telegramServerReportWorker=new TelegramServerReportWorker(pool,WORKSPACE,telegramReportGateway,ADMIN_USER_ID,driveStorage);
// New interactive report requests use the centrally authorised PostgreSQL report worker.
telegramHub.serverReportQueue=true;
// Committed inbox commands can start immediately; the periodic poll remains a
// recovery path if the worker was busy or the process restarted mid-request.
telegramHub.onServerReportQueued=()=>telegramServerReportWorker.pollOnce();
const telegramServerReportTimer=setInterval(()=>{
 void telegramServerReportWorker.pollOnce().catch(e=>console.error('server reports',e.message));
},900);
telegramServerReportTimer.unref?.();
const telegramTimer=setInterval(()=>{void telegramDelivery.drainOnce().catch(e=>console.error('telegram worker',e.message));},10000);
telegramTimer.unref?.();
// The private PostgreSQL server is the sole Telegram update consumer;
// the browser receives claimed commands, not a competing getUpdates stream.
const telegramPollingTimer=setInterval(()=>{
 void telegramHub.pollOnce().catch(e=>console.error('telegram hub',e.message));
},700);
telegramPollingTimer.unref?.();
const userAuth=new UserAuth(pool,WORKSPACE);
const remoteBarcodeRelay=new RemoteBarcodeRelay();
const trustedBarcodeDevices=new TrustedBarcodeDevices(pool,WORKSPACE);
await trustedBarcodeDevices.prepare();
const barcodeResumeAttempts=new Map();
function loginBlocked(key){
  const now=Date.now();
  const state=authAttempts.get(key);
  if(!state || now-state.started > 15*60_000)return false;
  return state.count >= 10;
}
function failedLogin(key){
  const now=Date.now();
  const state=authAttempts.get(key);
  authAttempts.set(key,!state||now-state.started>15*60_000?{started:now,count:1}:
    {started:state.started,count:state.count+1});
  if(authAttempts.size>20000)authAttempts.clear();
}
async function parseBody(req,maxBytes){
  const encoding=String(req.headers['content-encoding']||'identity').trim().toLowerCase();
  if(encoding!=='identity'&&encoding!=='gzip')
    throw new InputError('SYNC_CONTENT_ENCODING_UNSUPPORTED',415);
  if(encoding==='gzip'&&
     (req.method!=='POST'||new URL(req.url||'/', 'http://localhost').pathname!=='/api/v1/push'))
    throw new InputError('SYNC_GZIP_ROUTE_NOT_SUPPORTED',415);
  if(encoding==='gzip'&&!GZIP_PUSH_ENABLED)
    throw new InputError('SYNC_GZIP_NOT_ENABLED',415);
  let bytes=0;const chunks=[];
  for await (const chunk of req){
    bytes+=chunk.length;
    if(bytes>maxBytes)throw new InputError('PAYLOAD_TOO_LARGE',413);
    chunks.push(chunk);
  }
  const wire=Buffer.concat(chunks);
  if(encoding==='gzip')return decodeGzipSyncPushBody(wire,maxBytes,req.method,
    new URL(req.url||'/', 'http://localhost').pathname);
  try{return JSON.parse(wire.toString('utf8'));}
  catch{throw new InputError('INVALID_JSON',400);}
}
function safeSnapshot(snapshot,access){
  return {...snapshot,records:snapshot.records.map(row=>({
    ...row,value:row.entity==='settings'
      ? settingsVisibleToUser(row.value,access)
      : stripPrivateFields(row.entity==='users'?stripUserSecrets(row.value):row.value)
  }))};
}
function safeEvent(event,access){
  return {...event,changes:event.changes.map(change=>({
    ...change,value:change.entity==='settings'
      ? settingsVisibleToUser(change.value,access)
      : stripPrivateFields(change.entity==='users'?stripUserSecrets(change.value):change.value)
  }))};
}

const safeEq=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length && crypto.timingSafeEqual(x,y);};
const usage=dailyUsage(pool,WORKSPACE);
const usageTimer=setInterval(()=>usage.flush().catch(()=>console.warn('DAILY_USAGE_FLUSH_FAILED')),30000);
usageTimer.unref();
async function sendSyncTransportJson(res,status,data,origin,req,options){
  const result=await sendTransport(res,status,data,origin,req,options);
  usage.observe(res.syncPath,req.method,status,data,result.wireBytes);
  return result;
}
function json(res,status,data,origin){const body=JSON.stringify(data);
  usage.observe(res.syncPath,res.req?.method,status,data,Buffer.byteLength(body));
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','access-control-allow-origin':origin||'','vary':'Origin','access-control-allow-headers':'Authorization, Content-Type, Content-Encoding, skip_zrok_interstitial','access-control-allow-methods':'GET, POST, DELETE, OPTIONS','content-length':Buffer.byteLength(body)});res.end(body);}
// Per-process identity for read-only desktop invoice lookups on this host.
// Never offer a local path on deployments requiring a separate Access gateway.
const BIND_HOST=process.env.SYNC_BIND_HOST||(STRICT_AUTH?'127.0.0.1':'0.0.0.0');
const invoiceIdentity=STRICT_AUTH&&!verifyAccess&&BIND_HOST==='127.0.0.1'&&PORT===4577
  ?crypto.generateKeyPairSync('ed25519'):null;
const invoiceKey=invoiceIdentity?.publicKey.export({type:'spki',format:'der'}).toString('base64');
const srv=http.createServer(async(req,res)=>{
  const origin=req.headers.origin;
  const cors=origin&&allowedOrigins.has(origin)?origin:undefined;
  if(req.method==='OPTIONS'){res.writeHead(cors?204:403,cors?{'access-control-allow-origin':cors,'access-control-allow-headers':'Authorization, Content-Type, Content-Encoding, skip_zrok_interstitial','access-control-allow-methods':'GET,POST,DELETE,OPTIONS'}:{});res.end();return;}
  if(origin && !cors) {json(res,403,{code:'ORIGIN_NOT_ALLOWED'});return;}
  // Origin-side signature validation means a publicly misconfigured Tunnel
  // cannot leak data solely by adding an untrusted request header.
  // Google's redirect is a browser GET without the staff's API bearer token.
  // A single-use, expiring server-side OAuth state and verified email are required.
  // Cloudflare Access is bypassed ONLY for this exact callback route.
  const oauthCallbackPath='/api/v1/drive/oauth/callback';
  const requestPath=new URL(req.url||'/','http://localhost').pathname;
  res.syncPath=requestPath;
  const barcodeDeviceRoutes=new Set([
    '/api/v1/barcode-bridge/device/join',
    '/api/v1/barcode-bridge/device/resume',
    '/api/v1/barcode-bridge/device/forget',
    '/api/v1/barcode-bridge/device/scan',
    '/api/v1/barcode-bridge/device/poll',
    '/api/v1/barcode-bridge/device/signal',
    '/api/v1/barcode-bridge/device/leave'
  ]);
  // Phone possession of an expiring pairing/device capability replaces
  // Cloudflare staff login ONLY on these dedicated barcode-only endpoints.
  const barcodeDeviceRequest=STRICT_AUTH&&req.method==='POST'&&barcodeDeviceRoutes.has(requestPath);
  const isOauthCallback=req.method==='GET' && requestPath===oauthCallbackPath;
  if (verifyAccess && !isOauthCallback && !barcodeDeviceRequest) {
    try { await verifyAccess(req.headers['cf-access-jwt-assertion']); }
    catch (error) { return json(res,403,{code:'CLOUDFLARE_ACCESS_REQUIRED'},cors); }
  }
  if(invoiceKey&&req.method==='GET'&&requestPath.startsWith('/api/v1/')){
    res.setHeader('x-lobnan-invoice-key',invoiceKey);
    if(requestPath==='/api/v1/invoices/local-proof'){
      const nonce=req.headers['x-lobnan-challenge'];
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:4577'||
         origin||typeof nonce!=='string'||!/^[0-9a-f]{64}$/.test(nonce)){
        res.writeHead(403);res.end();return;
      }
      const proof=crypto.sign(null,Buffer.from('lobnan-invoice-v1:'+nonce+':'+req.socket.remotePort+':4577'),invoiceIdentity.privateKey);
      res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store'});
      res.end(proof);return;
    }
  }
  if(isOauthCallback){
    const callbackState=new URL(req.url,'http://localhost').searchParams.get('state');
    const approvedReturnOrigin=driveOwnerWeb.returnOriginForState(callbackState);
    try{
      const callbackUrl=new URL(req.url,'http://localhost');
      if(callbackUrl.searchParams.get('error'))throw new Error('GOOGLE_ACCESS_DENIED');
      const state=callbackUrl.searchParams.get('state');
      if(state?.startsWith('lbr_')){
        if(!(driveStorage instanceof RcloneDriveStorage))throw new InputError('ENCRYPTED_RCLONE_REQUIRED',503);
        await driveOwnerWeb.callback({state,code:callbackUrl.searchParams.get('code')});
        // The one-time Google code must not remain in the visible browser URL.
        const returnUrl=driveConsentReturnUrl({requestedOrigin:approvedReturnOrigin,
          allowedOrigins,result:'ok'});
        if(returnUrl){
          res.writeHead(303,{location:returnUrl,
            'cache-control':'no-store','referrer-policy':'no-referrer'});
          res.end();
        }else{
          res.writeHead(200,{'content-type':'text/html; charset=utf-8',
            'cache-control':'no-store'});
          res.end('<!doctype html><meta charset="utf-8"><p dir="rtl">تم ربط Google Drive بنجاح. ارجع إلى إعدادات البرنامج.</p>');
        }
        return;
      }else{
        await driveAuthorization.callback({state,code:callbackUrl.searchParams.get('code')});
        await enableVerifiedCloudBackups();
      }
      res.writeHead(200,{'content-type':'text/html; charset=utf-8',
        'cache-control':'no-store','x-content-type-options':'nosniff'});
      res.end('<!doctype html><meta charset="utf-8"><title>تم ربط Google Drive</title><p dir="rtl">تم ربط حساب Google Drive بالبرنامج. يمكنك إغلاق هذه الصفحة والعودة إلى إعدادات البرنامج.</p>');
    }catch(error){
      const ownerState=new URL(req.url,'http://localhost').searchParams.get('state');
      if(ownerState?.startsWith('lbr_')){
        const returnUrl=driveConsentReturnUrl({requestedOrigin:approvedReturnOrigin,
          allowedOrigins,result:'failed'});
        if(returnUrl){
          res.writeHead(303,{location:returnUrl,
            'cache-control':'no-store','referrer-policy':'no-referrer'});
          res.end();
        }else{
          res.writeHead(400,{'content-type':'text/html; charset=utf-8',
            'cache-control':'no-store'});
          res.end('<!doctype html><meta charset="utf-8"><p dir="rtl">لم يكتمل تفويض Google Drive. ارجع إلى إعدادات البرنامج.</p>');
        }
        return;
      }
      res.writeHead(400,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
      res.end('<!doctype html><meta charset="utf-8"><p dir="rtl">تعذر إتمام التفويض. ابدأ موافقة جديدة من إعدادات البرنامج.</p>');
    }
    return;
  }
  try {
    const url=new URL(req.url||'/', 'http://localhost');
    const workspace=url.searchParams.get('workspace')||WORKSPACE;
    if(workspace!==WORKSPACE)throw new InputError('WRONG_WORKSPACE',403);
    if(req.method==='GET' && url.pathname==='/api/v1/health'){
      // A reachable HTTP gateway alone is not proof that PostgreSQL can answer
      // a query. This is a read-only, bounded probe: no queue or data changes.
      let database='unreachable';
      try{
        const ping=await pool.query({text:'SELECT 1 AS ready',query_timeout:2000});
        if(ping.rows?.[0]?.ready===1)database='connected';
      }catch(error){console.warn('SYNC_HEALTH_DATABASE_UNAVAILABLE',String(error));}
      return json(res,200,{ok:true,workspace,database,authMode:STRICT_AUTH?'users':'legacy',
        telegramTransport:telegramHub.cloudWebhookActive?'cloud-webhook-configured':'polling',
        features:{voucherAmendmentsV1:STRICT_AUTH&&process.env.SYNC_ENABLE_VOUCHER_AMENDMENTS==='1'&&process.env.SYNC_ENABLE_INVOICE_REVISIONS!=='0',invoiceDriveDirectQrV1:true,atomicPosRebaseV1:true,partyOpeningRebaseV1:true,documentRecoveryV1:true,pdfDisplayOptionsV1:true,pdfSnapshotGzipV1:true,pdfSnapshotImageDictionaryV1:true,receiptDiscountV1:true,pushChunksV1:true,pushChunksV2:true,gzipPushV1:GZIP_PUSH_ENABLED,recordManifestV1:true,accountBootstrapPagesV1:STRICT_AUTH,invoiceDeletionV1:true,legacyInvoiceDeleteRecoveryV1:true,cashSupplierHierarchyV1:true,cashSupplierClearingV1:true,cashierDocumentRevisionV1:true,telegramCashierRevisionV1:true,invoiceCounterpartyPaymentRevisionV1:true,invoiceTreasuryLedgerRoutingV1:true,backgroundDevicePostingV1:STRICT_AUTH}},cors);
    }
    if(STRICT_AUTH&&req.method==='POST'&&url.pathname===TELEGRAM_CLOUD_RELAY_PATH){
      // A dedicated bot-update capability, never reusable as accounting auth.
      if(!matchesCloudSecret(req.headers[TELEGRAM_CLOUD_SECRET_HEADER],process.env.TELEGRAM_WEBHOOK_SECRET))
        return json(res,403,{ok:false,code:'TELEGRAM_CLOUD_AUTH_REQUIRED'},cors);
      const update=await parseBody(req,65536);
      if(update?.probe==='telegram-cloud-v1')return json(res,200,{ok:true,transport:'telegram-cloud-v1',probe:true},cors);
      if(!await telegramHub.ingestCloudUpdate(update))
        return json(res,503,{ok:false,code:'TELEGRAM_CLOUD_NOT_READY'},cors);
      return json(res,200,{ok:true,updateId:update.update_id,transport:'telegram-cloud-v1'},cors);
    }
    const bearer=(req.headers.authorization||'').replace(/^Bearer /i,'');
    const background=STRICT_AUTH&&isBackgroundGrant(bearer);
    if(background&&!backgroundRouteAllowed(req.method,url.pathname))
      return json(res,403,{code:'BACKGROUND_GRANT_ROUTE_DENIED'},cors);
    if(barcodeDeviceRequest){
      const body=await parseBody(req,22000);
      const path=url.pathname;
      let result;
      if(path==='/api/v1/barcode-bridge/device/join'){
        const joined=remoteBarcodeRelay.join(body?.pairCode,body?.label,req.socket.remoteAddress);
        const ownerId=remoteBarcodeRelay.session(joined.sessionId).ownerId;
        const trusted=await trustedBarcodeDevices.enroll(ownerId,body?.label);
        remoteBarcodeRelay.markTrusted(joined.sessionId,joined.deviceId,joined.deviceToken,trusted.trustedDeviceId);
        result={...joined,...trusted};
      }
      else if(path==='/api/v1/barcode-bridge/device/resume'){
        // Several trusted phones can share the same store router/public IP.
        const ip=String(req.socket.remoteAddress||'unknown');
        const rateKey=ip+':'+String(body?.trustedDeviceId||'').slice(0,100);
        const now=Date.now(),state=barcodeResumeAttempts.get(rateKey);
        if(!state||now-state.started>60000)barcodeResumeAttempts.set(rateKey,{started:now,count:1});
        else if(++state.count>20)throw new InputError('BARCODE_RESUME_RATE_LIMIT',429);
        if(barcodeResumeAttempts.size>5000)barcodeResumeAttempts.clear();
        const trusted=await trustedBarcodeDevices.authenticate(body?.trustedDeviceId,body?.trustedDeviceToken);
        result=remoteBarcodeRelay.attachTrusted(trusted.owner_id,trusted.device_id,trusted.label);
        await trustedBarcodeDevices.touch(trusted.device_id);
      }
      else if(path==='/api/v1/barcode-bridge/device/forget'){
        const trusted=await trustedBarcodeDevices.forgetSelf(body?.trustedDeviceId,body?.trustedDeviceToken);
        remoteBarcodeRelay.detachTrusted(trusted.owner_id,trusted.device_id);
        result={ok:true};
      }
      else if(path==='/api/v1/barcode-bridge/device/scan')
        result=remoteBarcodeRelay.scan(body||{});
      else if(path==='/api/v1/barcode-bridge/device/poll')
        result=remoteBarcodeRelay.deviceEvents(body?.sessionId,body?.deviceId,body?.deviceToken,body?.cursor);
      else if(path==='/api/v1/barcode-bridge/device/signal')
        result=remoteBarcodeRelay.deviceSignal(body?.sessionId,body?.deviceId,body?.deviceToken,body?.payload);
      else if(path==='/api/v1/barcode-bridge/device/leave')
        result=remoteBarcodeRelay.leave(body?.sessionId,body?.deviceId,body?.deviceToken);
      else throw new InputError('BARCODE_DEVICE_ROUTE_UNKNOWN',404);
      return json(res,200,result,cors);
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/auth/login'){
      const payload=await parseBody(req,4096);
      const key=String(req.socket.remoteAddress||'unknown')+':'+String(payload?.identifier||'').toLocaleLowerCase();
      if(loginBlocked(key))return json(res,429,{code:'LOGIN_RATE_LIMIT'},cors);
      const session=await userAuth.login(payload?.identifier,payload?.password,payload?.backgroundDeviceId);
      if(!session){failedLogin(key);return json(res,401,{code:'LOGIN_DENIED'},cors);}
      authAttempts.delete(key);
      return json(res,200,session,cors);
    }
    // Telegram Mini App uses signed Telegram initData, not a browser password
    // or the legacy shared device token. Account linking is mandatory.
    if(STRICT_AUTH && req.method==='POST' &&
       url.pathname.startsWith('/api/v1/telegram/mini/')&&
       url.pathname!=='/api/v1/telegram/mini/pair/start'){
      const data=await parseBody(req,100000);
      const method=url.pathname.slice('/api/v1/telegram/mini/'.length);
      if(method==='pair')return json(res,200,await telegramMiniPos.pairFinish(data?.initData,data?.code),cors);
      if(method==='menu/navigate'){
        const identity=await telegramMiniPos.identity(data?.initData);
        return json(res,200,await telegramHub.navigateFromLauncher(identity.telegramUserId,data?.action),cors);
       }
       if(method==='bootstrap')return json(res,200,await telegramMiniPos.bootstrap(data?.initData),cors);
       if(method==='control-center'){
        const auth=await telegramMiniPos.session(data?.initData);
        return json(res,200,await getMiniControlCenter({
         pool,workspace:WORKSPACE,auth,period:data?.period||'today'
        }),cors);
       }
      if(method==='finance/pdf'){
       const auth=await telegramMiniPos.session(data?.initData);
       const kind=({cheque:'cheque',payroll:'payroll',treasuryVoucher:'voucher'})[data?.kind],id=data?.recordId,version=data?.expectedVersion;
       if(!kind||typeof id!=='string'||id.length>200||!id||/[<>\x00-\x1f]/.test(id)||!Number.isSafeInteger(version)||version<1)throw new InputError('MINI_FINANCE_PDF_INVALID',422);
       const {pdf,filename}=await generateOfficialDocumentPdf({pool,workspace:WORKSPACE,access:auth.access,kind,id,expectedVersion:version});
       const {botToken}=await telegramReportGateway.config();
       const form=new FormData();form.append('chat_id',String(auth.telegramUserId));form.append('document',new Blob([pdf],{type:'application/pdf'}),filename);
       await telegramReportGateway.telegramRequest(botToken,'sendDocument',form,75000);
       return json(res,200,{ok:true,filename},cors);
      }
      if(method==='finance/list'||method==='finance/payroll-preview'){
       const auth=await telegramMiniPos.session(data?.initData);
       const result=method==='finance/list'?await listMiniFinance(telegramMiniPos,auth,data?.section):await previewMiniPayroll(telegramMiniPos,auth,data?.body);
       return json(res,200,result,cors);
      }
      if(method==='search')return json(res,200,await telegramMiniPos.search(data?.initData,data?.query),cors);
      if(method==='revision/list'||method==='revision/open'||method==='revision/commit'){
       const auth=await telegramMiniPos.session(data?.initData);
       const result=method==='revision/list'?await listMiniRevisions(telegramMiniPos,auth,data?.kind,data?.query):method==='revision/open'?await openMiniRevision(telegramMiniPos,auth,data?.kind,data?.documentId):await commitMiniRevision(telegramMiniPos,auth,data);
       return json(res,200,result,cors);
      }
      if(method==='return/sources')return json(res,200,await telegramMiniPos.returnSources(data?.initData,data?.documentType),cors);
      if(method==='catalog')return json(res,200,await telegramMiniPos.offlineCatalog(data?.initData,data?.cursor,data?.expectedOwner),cors);
      if(method==='customer/create')return json(res,200,await telegramMiniPos.createCustomer(data?.initData,data?.customer),cors);
      if(method==='draft')return json(res,200,await telegramMiniPos.saveDraft(data?.initData,data?.draftId,data?.body),cors);
      if(method==='commit')return json(res,200,await telegramMiniPos.commit(data?.initData,data?.draftId),cors);
      if(method==='revision/pdf'){
       const auth=await telegramMiniPos.session(data?.initData),kind=data?.kind,id=data?.documentId;
       const entity=({purchase:'purchases',saleReturn:'salesReturns',purchaseReturn:'purchaseReturns'})[kind];
       if(!entity||typeof id!=='string'||!/^tg-rev-[0-9a-f-]{36}$/i.test(data?.commandId||'')||!Number.isSafeInteger(data?.version))throw new InputError('MINI_REVISION_PDF_INVALID',422);
       const own=(await pool.query("SELECT receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2 AND actor_id=$3 AND invoice_id=$4 AND receipt->'cashierRevisionAudit'->>'entity'=$5",[WORKSPACE,data.commandId,auth.user.id,id,entity])).rows[0];
       const applied=own?.receipt?.changes?.find(c=>c.entity===entity&&c.id===id);
       const current=(await pool.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[WORKSPACE,entity,id])).rows[0];
       if(!applied||applied.version!==data.version||Number(current?.version)!==data.version||!current.value||!auth.access.canRead(entity,current.value,id))throw new InputError('MINI_REVISION_PDF_NOT_AUTHORIZED_OR_CHANGED',403);
       const {pdf,filename}=await generateOfficialDocumentPdf({pool,workspace:WORKSPACE,access:auth.access,kind,id});
       const {botToken}=await telegramReportGateway.config();
       const form=new FormData();form.append('chat_id',String(auth.telegramUserId));form.append('document',new Blob([pdf],{type:'application/pdf'}),filename);
       await telegramReportGateway.telegramRequest(botToken,'sendDocument',form,75000);
       return json(res,200,{ok:true,filename},cors);
      }
      if(method==='document/pdf'){
       const auth=await telegramMiniPos.session(data?.initData),kind=data?.kind,draftId=data?.draftId;
       if(typeof draftId!=='string'||!/^[0-9a-f-]{36}$/i.test(draftId)||!['invoice','purchase','saleReturn','purchaseReturn','voucher','clearing'].includes(kind))throw new InputError('MINI_PDF_DOCUMENT_INVALID',422);
       const id=({invoice:'inv-pos-',purchase:'pur-mini-',saleReturn:'srn-mini-',purchaseReturn:'prn-mini-',voucher:'vch-tg-',clearing:'clr-transfer-'})[kind]+draftId;
       const entity=({invoice:'invoices',purchase:'purchases',saleReturn:'salesReturns',purchaseReturn:'purchaseReturns',voucher:'vouchers',clearing:'debtClearings'})[kind];
       const record=(await pool.query('SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[WORKSPACE,entity,id])).rows[0]?.value;
       if(!record||!auth.access.canRead(entity,record,id))throw new InputError('MINI_PDF_DOCUMENT_NOT_AUTHORIZED',403);
       if(kind==='voucher'&&record.miniVoucherActor!==auth.user.id)throw new InputError('MINI_PDF_DOCUMENT_NOT_AUTHORIZED',403);
       if(['invoice','purchase','saleReturn','purchaseReturn'].includes(kind)){
        const own=await pool.query("SELECT 1 FROM sync_telegram_pos_drafts WHERE workspace=$1 AND draft_id=$2 AND telegram_user_id=$3 AND app_user_id=$4 AND status='posted' AND invoice_id=$5",[WORKSPACE,draftId,auth.telegramUserId,auth.user.id,id]);
        if(!own.rows.length)throw new InputError('MINI_PDF_DOCUMENT_NOT_AUTHORIZED',403);
       }
       if(kind==='clearing'){
        const own=await pool.query('SELECT 1 FROM sync_commands WHERE workspace=$1 AND command_id=$2 AND actor_id=$3',[WORKSPACE,'account-transfer-'+draftId,auth.user.id]);
        if(!own.rows.length)throw new InputError('MINI_PDF_DOCUMENT_NOT_AUTHORIZED',403);
       }
       const {pdf,filename}=await generateOfficialDocumentPdf({pool,workspace:WORKSPACE,access:auth.access,kind,id});
       const {botToken}=await telegramReportGateway.config();
       const form=new FormData();form.append('chat_id',String(auth.telegramUserId));form.append('document',new Blob([pdf],{type:'application/pdf'}),filename);
       await telegramReportGateway.telegramRequest(botToken,'sendDocument',form,75000);
       return json(res,200,{ok:true,filename},cors);
      }
      if(method==='queued/commit')return json(res,200,await telegramMiniPos.queuedCommit(data?.initData,data?.draftId,data?.kind,data?.body,data?.expectedOwner),cors);
      if(method==='voucher/commit')return json(res,200,await telegramMiniPos.commitVoucher(data?.initData,data?.draftId,data?.body),cors);
      throw new InputError('TELEGRAM_MINI_ROUTE_UNKNOWN',404);
    }
    const user=STRICT_AUTH?(background?await userAuth.authenticateBackground(bearer):await userAuth.authenticate(bearer)):null;
    if(STRICT_AUTH&&!user)return json(res,401,{code:'LOGIN_REQUIRED'},cors);
    const access=STRICT_AUTH?await resolveAccess(pool,workspace,user,ADMIN_USER_ID):null;
    if(!STRICT_AUTH&&!safeEq(bearer,TOKEN))return json(res,401,{code:'UNAUTHORIZED'},cors);
    trackResponse(res,url.pathname,req.method,usage.recordTraffic);
    if(url.pathname.startsWith('/api/v1/barcode-bridge/owner/')){
      if(!STRICT_AUTH||!access?.can('view_pos')||!access?.can('add'))
        throw new InputError('BARCODE_OWNER_PERMISSION_DENIED',403);
      const route=url.pathname.slice('/api/v1/barcode-bridge/owner/'.length);
      const sessionId=url.searchParams.get('sessionId');
      if(req.method==='POST'){
        const data=await parseBody(req,22000);
        const id=data?.sessionId;
        let result;
        if(route==='start'){
          // The API already knows the approved public deployments from its
          // CORS configuration. The first approved site is the default unless
          // an operator explicitly selects a different primary deployment.
          // No Vercel hostname is embedded in the server or client code.
          const scannerOrigins=[...allowedOrigins].filter(origin=>{
            try{
              const url=new URL(origin);
              return url.protocol==='https:'&&url.origin===origin&&
                !url.username&&!url.password&&url.pathname==='/';
            }catch{return false;}
          });
          const requested=String(process.env.SYNC_PUBLIC_SCANNER_ORIGIN||'').trim();
          const scannerPreferredOrigin=scannerOrigins.includes(requested)
            ?requested:scannerOrigins[0]||'';
          result={
            ...remoteBarcodeRelay.start(user.id),
            scannerOrigins,
            scannerPreferredOrigin
          };
        }
        else if(route==='refresh')result=remoteBarcodeRelay.refresh(user.id,id);
        else if(route==='close')result=remoteBarcodeRelay.close(user.id,id);
        else if(route==='revoke'){
          const trustedDeviceId=remoteBarcodeRelay.trustedDeviceFor(user.id,id,data?.deviceId);
          if(trustedDeviceId){
            await trustedBarcodeDevices.forget(user.id,trustedDeviceId);
          }
          result=remoteBarcodeRelay.revoke(user.id,id,data?.deviceId);
          if(trustedDeviceId)remoteBarcodeRelay.detachTrusted(user.id,trustedDeviceId);
        }
        else if(route==='forget'){
          result=await trustedBarcodeDevices.forget(user.id,data?.trustedDeviceId);
          remoteBarcodeRelay.detachTrusted(user.id,data?.trustedDeviceId);
        }
        else if(route==='ack')result=remoteBarcodeRelay.acknowledge(user.id,id,data);
        else if(route==='signal')result=remoteBarcodeRelay.ownerSignal(user.id,id,data?.deviceId,data?.payload);
        else throw new InputError('BARCODE_OWNER_ROUTE_UNKNOWN',404);
        return json(res,200,result,cors);
      }
      if(req.method==='GET'&&route==='trusted')
        return json(res,200,await trustedBarcodeDevices.list(user.id),cors);
      if(req.method==='GET'&&route==='events')
        return json(res,200,remoteBarcodeRelay.ownerEvents(
          user.id,sessionId,url.searchParams.get('cursor')),cors);
      throw new InputError('BARCODE_OWNER_ROUTE_UNKNOWN',404);
    }
    // QR publication is authenticated and only touches a newly created PDF
    // in the separate plain-Drive invoices folder. Attachments and backups
    // remain private/encrypted; QR scans go straight to Google's single file.
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/invoices/qr-reserve'){
      const input=await parseBody(req,2048);
      try {
        const result=await invoiceQrPublications.reserve({
          workspace,access,invoiceId:input?.invoiceId,
          printFormat:input?.printFormat,orientation:input?.orientation,
          margins:input?.margins
        });
        return json(res,200,result,cors);
      }catch(error){
        throw new InputError(error?.message||'INVOICE_QR_RESERVE_FAILED',
          Number(error?.status)||503);
      }
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/invoices/qr-publish'){
      if(req.headers['content-type']!=='application/pdf')
        throw new InputError('INVOICE_QR_PDF_CONTENT_TYPE',415);
      const max=49*1024*1024;
      if(Number(req.headers['content-length']||0)>max)
        throw new InputError('INVOICE_QR_PDF_TOO_LARGE',413);
      const chunks=[];let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>max)throw new InputError('INVOICE_QR_PDF_TOO_LARGE',413);
        chunks.push(chunk);
      }
      try{
        const result=await invoiceQrPublications.publish({
          workspace,access,publicationId:url.searchParams.get('id'),
          pdf:Buffer.concat(chunks)
        });
        return json(res,200,result,cors);
      }catch(error){
        throw new InputError(error?.message||'INVOICE_QR_PUBLISH_FAILED',
          Number(error?.status)||503);
      }
    }
    // Original attachments remain private; only individually approved invoice
    // PDFs are ever shared through the direct Google download service.
    if(url.pathname==='/api/v1/drive/status' && req.method==='GET'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const hourly=driveStorage instanceof RcloneDriveStorage
        ?await readHourlyDriveBackupStatus():null;
      const linked=driveStorage instanceof RcloneDriveStorage?
        await driveAccounts.current():null;
      const verifiedForThisAccount=!linked ||
        Number(hourly?.lastVerifiedAt||0)>=new Date(linked.connectedAt).getTime();
      return json(res,200,{
        configured:driveStorage instanceof RcloneDriveStorage
          ?driveStorage.configured() && await driveStorage.ready()
          :driveAuthorization.ready()?(await driveAuthorization.status()).connected:false,
        backend:driveStorage instanceof RcloneDriveStorage?'encrypted-rclone':'google-oauth',
        backup:{ok:hourly?hourly.remoteVerified&&verifiedForThisAccount:lastBackupResult.ok,
          remoteVerified:hourly?hourly.remoteVerified&&verifiedForThisAccount:lastBackupResult.remoteVerified,
          lastCompletedAt:hourly?(linked&&Number(hourly.lastAttemptAt||0)<
            new Date(linked.connectedAt).getTime()?null:hourly.lastAttemptAt):
            currentBackupScheduler().getStatus().lastCompletedAt,
          lastVerifiedAt:hourly&&verifiedForThisAccount?hourly.lastVerifiedAt:null,
          error:hourly?(!verifiedForThisAccount&&
            Number(hourly.lastAttemptAt||0)<new Date(linked.connectedAt).getTime()
              ?'BACKUP_NOT_VERIFIED_FOR_CURRENT_ACCOUNT':hourly.error):lastBackupResult.error||null}
      },cors);
    }
    // Owner-managed web consent never returns Google OAuth tokens to clients.
    if(url.pathname==='/api/v1/drive/owner/status'&&req.method==='GET'){
      if(!STRICT_AUTH||!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      const encrypted=driveStorage instanceof RcloneDriveStorage;
      const hourly=encrypted?await readHourlyDriveBackupStatus():null;
      const saved=await driveAccounts.current();
      const history=await driveAccounts.history();
      const linkedEmail=encrypted?(saved?.email||await driveOwnerWeb.activeAccountEmail()):null;
      const verifiedForThisAccount=!saved||
        Number(hourly?.lastVerifiedAt||0)>=new Date(saved.connectedAt).getTime();
      return json(res,200,{
        backend:encrypted?'encrypted-rclone':'google-oauth',
        ownerOAuthReady:encrypted&&await driveOwnerWeb.ready(),
        remoteAccessible:encrypted?await driveStorage.ready():false,
        activeAccountEmail:linkedEmail,
        savedAccountEmail:saved?.email||null,
        previousAccountEmails:history.filter(x=>x.switchedAt).map(x=>x.email),
        originalAttachmentVerifiedAt:driveOwnerWeb.lastVerifiedAt||null,
        backupRemoteVerified:hourly?hourly.remoteVerified&&verifiedForThisAccount:lastBackupResult.remoteVerified===true,
        lastBackupUploadAt:hourly&&verifiedForThisAccount?hourly.lastVerifiedAt:null
      },cors);
    }
    if(url.pathname==='/api/v1/drive/owner/start'&&req.method==='POST'){
      if(!STRICT_AUTH||!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      if(!(driveStorage instanceof RcloneDriveStorage))throw new InputError('ENCRYPTED_RCLONE_REQUIRED',503);
      const payload=await parseBody(req,1024);
      const consent=await driveOwnerWeb.begin({actorId:user.id,email:payload?.email,
        confirmNewStorage:payload?.confirmNewStorage===true,returnOrigin:cors||null});
      return json(res,200,consent,cors);
    }
    if(url.pathname==='/api/v1/drive/oauth/status'&&req.method==='GET'){
      if(!STRICT_AUTH||!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      return json(res,200,await driveAuthorization.status(),cors);
    }
    if(url.pathname==='/api/v1/drive/oauth/send'&&req.method==='POST'){
      if(!STRICT_AUTH||!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      const payload=await parseBody(req,1024);
      const result=await driveAuthorization.sendLink(payload?.email,user.id);
      return json(res,202,result,cors);
    }
    if(url.pathname==='/api/v1/backups/run' && req.method==='POST'){
      if(!STRICT_AUTH || !access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      // Real Windows hourly task for the existing encrypted rclone backend.
      // A 202 response confirms Task Scheduler accepted the request, NOT
      // that pg_dump or remote upload has finished successfully.
      if(driveStorage instanceof RcloneDriveStorage)
        return json(res,202,await windowsBackup.request(),cors);
      void currentBackupScheduler().runOnce().catch(error=>{
        lastBackupResult={ok:false,error:error.message};
      });
      return json(res,202,{accepted:true,operation:'postgresql-backup'},cors);
    }
    if(url.pathname==='/api/v1/attachments/upload' && req.method==='POST'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      if(!access?.can('view')||
         !['view_invoices','view_print_orders','view_pos'].some(key=>access.can(key))||
         !['add','edit'].some(key=>access.can(key)))
        throw new InputError('ATTACHMENT_PERMISSION_DENIED',403);
      if(!driveStorage.configured())throw new InputError('DRIVE_OAUTH_NOT_CONFIGURED',503);
      const filename=safeName(url.searchParams.get('name'));
      const mime=safeMime(url.searchParams.get('mime'));
      const content=await readAttachmentBody(req);
      const encrypted=driveStorage instanceof RcloneDriveStorage;
      const before=encrypted?await driveAccounts.current():null;
      const receipt=await driveStorage.uploadBuffer(content,filename,mime,'attachments');
      const after=encrypted?await driveAccounts.current():null;
      if(before?.email!==after?.email)
        throw new InputError('DRIVE_ACCOUNT_CHANGED_DURING_UPLOAD',409);
      await recordUploadedAttachment(pool,workspace,{
        id:receipt.id,name:filename,mime,size:content.length,
        driveAccountEmail:before?.email||null
      },user.id);
      return json(res,201,{fileId:receipt.id,name:filename,size:content.length,
        mimeType:mime,storageType:'drive'},cors);
    }
    if(req.method==='GET'&&url.pathname.startsWith('/api/v1/attachments/content/')){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      if(!access?.can('view')||
         !['view_invoices','view_print_orders','view_pos'].some(key=>access.can(key)))
        throw new InputError('ATTACHMENT_PERMISSION_DENIED',403);
      const id=decodeURIComponent(url.pathname.slice('/api/v1/attachments/content/'.length));
      if(!/^[a-zA-Z0-9_-]{8,200}$/.test(id))throw new InputError('INVALID_ATTACHMENT_ID',400);
      const row=await findUploadedAttachment(pool,workspace,id);
      if(!row)throw new InputError('ATTACHMENT_NOT_FOUND',404);
      if(driveStorage instanceof RcloneDriveStorage&&row.drive_account_email&&
        row.drive_account_email!==(await driveAccounts.current())?.email)
        throw new InputError('ATTACHMENT_PREVIOUS_GOOGLE_ACCOUNT',409);
      const bytes=await driveStorage.download(id);
      res.writeHead(200,{
        'content-type':safeMime(row.mime_type),
        'content-length':bytes.length,
        'cache-control':'no-store',
        'content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(safeName(row.original_name)),
        'x-content-type-options':'nosniff',
        'access-control-allow-origin':cors||'',
        'vary':'Origin'
      });
      return res.end(bytes);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/daily-usage'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      return json(res,200,await usage.report(),cors);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/operational-health'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      const report=await runWorkspaceReadOnlyAudit(pool,workspace);
      return json(res,200,report,cors);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/subledger-audit-counts'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      // One user-initiated read-only audit; response contains counts, never records.
      return json(res,200,await readSubledgerAuditCountsReadOnly(pool,workspace),cors);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/central-financial-readiness'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      return json(res,200,await readCentralFinancialReadiness(pool,workspace),cors);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/manual-journal-ledger-readiness'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      // Single explicitly requested count-only audit; no sync command, no write.
      return json(res,200,await readManualJournalLedgerReadiness(pool,workspace),cors);
    }
    if(STRICT_AUTH&&req.method==='GET'&&url.pathname==='/api/v1/admin/invoices/reconciliation'){
      if(!access?.admin)throw new InputError('ADMIN_REQUIRED',403);
      // Optional exact-ID diagnostic is intentionally read-only, indexed and
      // bounded. Do not fetch every invoice or change any finance posting.
      const invoiceId=url.searchParams.get('invoiceId');
      if(invoiceId!==null){
        if(!/^[a-zA-Z0-9_.:-]{3,160}$/.test(invoiceId))
          throw new InputError('INVOICE_AUDIT_INVALID_ID',400);
        const caseReport=await auditInvoiceRevisionCaseReadOnly(pool,workspace,invoiceId);
        if(!caseReport)throw new InputError('INVOICE_AUDIT_NOT_FOUND',404);
        return json(res,200,caseReport,cors);
      }
      const report=await auditLegacyInvoicesReadOnly(pool,workspace);
      return json(res,200,report,cors);
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/admin/directory'){
      const command=await parseBody(req,32768);
      const receipt=await adminDirectoryCommand(pool,workspace,access,command);
      return json(res,200,receipt,cors);
    }
    if(STRICT_AUTH && req.method==='GET' && url.pathname==='/api/v1/auth/directory'){
      // A small, authenticated user/role snapshot repairs privileged browsers
      // that were initialized under another actor or lost the directory cache.
      // No full invoice or ledger bootstrap; no database writes or permissions
      // inferred from client-supplied names.
      const data=await pool.query(
        "SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity IN ('users','roles') AND value IS NOT NULL",
        [workspace]);
      const all=data.rows.map(row=>({
        key:row.entity+'\u001f'+row.record_id,entity:row.entity,id:row.record_id,
        version:Number(row.version),value:row.value
      }));
      const authorized=filterSnapshot({records:all},access);
      return json(res,200,safeSnapshot(authorized,access),cors);
    }
    if(STRICT_AUTH && req.method==='GET' && url.pathname==='/api/v1/auth/me')
      return json(res,200,{user},cors);
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/auth/background/revoke'){
      const input=await parseBody(req,1024);
      if(!await userAuth.revokeBackground(user.id,input?.deviceId))throw new InputError('INVALID_BACKGROUND_DEVICE',422);
      return json(res,200,{ok:true},cors);
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/auth/logout'){
      await userAuth.logout(bearer);
      return json(res,200,{ok:true},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/telegram/mini/pair/start'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      return json(res,200,await telegramMiniPos.pairStart(user,access),cors);
    }
    if(req.method==='POST' && url.pathname.startsWith('/api/v1/telegram/')){
      if(!STRICT_AUTH||!access?.can('view_accounting')||!access?.can('view'))
        throw new InputError('TELEGRAM_FINANCIAL_REPORT_PERMISSION_REQUIRED',403);
      if(url.pathname==='/api/v1/telegram/report/send-message'){
        const payload=await parseBody(req,24000);
        return json(res,200,await telegramReportGateway.message(payload),cors);
      }
      if(url.pathname==='/api/v1/telegram/report/send-document'){
        const payload=await parseBody(req,30_000_000);
        return json(res,200,await telegramReportGateway.document(payload),cors);
      }
      if(url.pathname==='/api/v1/telegram/report/answer-callback'){
        const payload=await parseBody(req,8000);
        return json(res,200,await telegramReportGateway.callback(payload),cors);
      }
      if(url.pathname==='/api/v1/telegram/inbox/fail'){
        const payload=await parseBody(req,4096);
        const result=await telegramHub.failInbox(payload?.updateId,payload?.leaseToken,payload?.code);
        if(!result)throw new InputError('TELEGRAM_INBOX_LEASE_EXPIRED',409);
        if(result.terminal)try{
          await telegramReportGateway.notifyTerminalFailure(result);
        }catch(error){console.error('Telegram report failure notice pending',error.message);}
        return json(res,200,{ok:true,terminal:!!result.terminal,attempts:result.attempts},cors);
      }
      if(url.pathname==='/api/v1/telegram/inbox/release'){
        const payload=await parseBody(req,2048);
        const ok=await telegramHub.releaseInbox(payload?.updateId,payload?.leaseToken);
        if(!ok)throw new InputError('TELEGRAM_INBOX_LEASE_EXPIRED',409);
        return json(res,200,{ok:true},cors);
      }
    }
    if(req.method==='POST' && url.pathname==='/api/v1/telegram/inbox/claim'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      return json(res,200,{item:await telegramHub.claimInboxWait(12000)},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/telegram/inbox/ack'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const payload=await parseBody(req,2048);
      const ok=await telegramHub.ackInbox(payload?.updateId,payload?.leaseToken);
      if(!ok)throw new InputError('TELEGRAM_INBOX_LEASE_EXPIRED',409);
      return json(res,200,{ok:true},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/reports/print-surface-pdf'){
      // Render only the document submitted by an authenticated operator.
      // No database queries for report content, no external resources or scripts.
      if(!STRICT_AUTH||!access?.can('view'))throw new InputError('REPORT_PDF_PERMISSION_DENIED',403);
      if(officialPdfActive>=2)throw new InputError('REPORT_PDF_BUSY',429);
      officialPdfActive++;
      try{
        const started=Date.now();
        console.info('PDF_EXPORT_STARTED');
        let payload=await parseBody(req,64_000_000);
        const received=Date.now();
        const wireBytes=Buffer.byteLength(JSON.stringify(payload));
        try{payload=await decodePdfSnapshot(payload);}
        catch(error){throw new InputError(error.message,error.message==='PDF_SNAPSHOT_TOO_LARGE'?413:400);}
        const decoded=Date.now();
        if(res.destroyed)return;
        const pdf=await renderPrintSurfacePdf(payload);
        console.info('PDF_EXPORT_TIMING',JSON.stringify({receiveMs:received-started,decodeMs:decoded-received,renderMs:Date.now()-decoded,wireBytes,pdfBytes:pdf.length,clientDisconnected:res.destroyed}));
        if(res.destroyed)return;
        res.writeHead(200,{
          'content-type':'application/pdf','content-length':pdf.length,
          'content-disposition':'attachment; filename="document.pdf"',
          'cache-control':'no-store, private','x-content-type-options':'nosniff',
          'access-control-allow-origin':cors||'','vary':'Origin'
        });
        res.end(pdf);
      }finally{officialPdfActive--;}
      return;
    }
    if(req.method==='POST' && url.pathname==='/api/v1/reports/official-pdf'){
      // Chrome headless prints the existing React report with @media print,
      // avoiding canvas Arabic shaping errors and disappearing attachments.
      // The browser's session grants only its usual permitted report access.
      if(!STRICT_AUTH||!access?.can('view')||!access.can('view_accounting'))
        throw new InputError('REPORT_PDF_PERMISSION_DENIED',403);
      if(officialPdfActive>=2)
        throw new InputError('REPORT_PDF_BUSY',429);
      const payload=await parseBody(req,8192);
      const type=String(payload?.type||'');
      if(!['customer_statement','supplier_statement','employee_statement'].includes(type))
        throw new InputError('REPORT_PDF_TYPE_INVALID',400);
      const partyId=String(payload?.partyId||'');
      const employeeId=String(payload?.employeeId||'');
      const subPartyId=String(payload?.subPartyId||'all');
      // Keep the official PDF in sync with the visible report controls.
      const showItemDetails=payload?.showItemDetails ?? true;
      const showImages=payload?.showImages ?? true;
      if(typeof showItemDetails!=='boolean'||typeof showImages!=='boolean')
        throw new InputError('REPORT_PDF_DISPLAY_OPTIONS_INVALID',400);
      const fromDate=String(payload?.fromDate||'');
      const toDate=String(payload?.toDate||'');
      if((type==='employee_statement'?!/^[a-zA-Z0-9_-]{1,200}$/.test(employeeId):
          !/^[a-zA-Z0-9_-]{1,200}$/.test(partyId))||
         (fromDate&&!/^\d{4}-\d{2}-\d{2}$/.test(fromDate))||
         (toDate&&!/^\d{4}-\d{2}-\d{2}$/.test(toDate))||
         (fromDate&&toDate&&fromDate>toDate))
        throw new InputError('REPORT_PDF_REQUEST_INVALID',400);
      officialPdfActive++;
      try{
        const result=await generateOfficialReportPdf({
          pool,workspace,access,driveStorage,type,partyId,subPartyId,employeeId,
          fromDate,toDate,showItemDetails,showImages
        });
        // Never cache financial PDFs, and never upload their contents or
        // write another copy into PostgreSQL, Telegram, or Google Drive.
        res.writeHead(200,{
          'content-type':'application/pdf',
          'content-disposition':'attachment; filename="statement.pdf"',
          'cache-control':'no-store, private',
          'x-lobnan-pdf-options':'details='+(showItemDetails?'1':'0')+';images='+(showImages?'1':'0'),
          'access-control-expose-headers':'x-lobnan-pdf-options, content-disposition',
          'x-content-type-options':'nosniff',
          'content-length':result.pdf.length,
          'access-control-allow-origin':cors||'',
          'vary':'Origin'
        });
        res.end(result.pdf);
      }finally{officialPdfActive--;}
      return;
    }
    if(req.method==='GET' && url.pathname==='/api/v1/head')
      return json(res,200,{sequence:await service.head(workspace),posTenderCurrencyVersion:1,productionCostPostingVersion:1,invoiceInitialPostingVersion:1,...(STRICT_AUTH?{receiptAmendmentContextVersion:1}:{})},cors);
    if(req.method==='GET' && url.pathname==='/api/v1/settings/current'){
      // Never deliver private settings or letterhead assets anonymously.
      // A version match returns only metadata, avoiding a full image payload.
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const knownId=String(url.searchParams.get('knownId')||'');
      const knownVersion=Number(url.searchParams.get('knownVersion')||0);
      if(knownId&&!['global','workspace-settings'].includes(knownId))
        throw new InputError('INVALID_SETTINGS_RECORD_ID',400);
      if(!Number.isSafeInteger(knownVersion)||knownVersion<0)
        throw new InputError('INVALID_SETTINGS_VERSION',400);
      const current=await currentWorkspaceSettings(pool,workspace,access,
        {id:knownId,version:knownVersion});
      return await sendSyncTransportJson(res,200,current,cors,req,{enabled:SYNC_GZIP_READS});
    }
    // Initial account activation uses small verified pages, not one giant
    // response over the public tunnel. All three reads require a normal user
    // session; the background posting grant cannot read any of these routes.
    if(req.method==='GET' && url.pathname==='/api/v1/bootstrap/manifest'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const scope=accountBootstrapScope(workspace,access);
      const snapshot=await service.bootstrap(workspace);
      const authorized=safeSnapshot(filterSnapshot(snapshot,access),access);
      assertAccountBootstrapDirectory(authorized,workspace,access,scope);
      return await sendSyncTransportJson(res,200,accountBootstrapManifest(authorized,scope),cors,req,{enabled:true});
    }
    if(req.method==='POST' && url.pathname==='/api/v1/bootstrap/records'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const scope=accountBootstrapScope(workspace,access);
      const keys=validateAccountBootstrapRequest(await parseBody(req,192000),scope);
      const rows=await service.resolveAccountBootstrapRecords(workspace,keys);
      const authorized=safeSnapshot(filterSnapshot({records:rows},access),access);
      return await sendSyncTransportJson(res,200,verifiedAccountBootstrapPage(authorized.records,keys,scope),cors,req,{enabled:true});
    }
    if(req.method==='GET' && url.pathname==='/api/v1/bootstrap/scope'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      return json(res,200,{scope:accountBootstrapScope(workspace,access)},cors);
    }
    if(req.method==='GET' && url.pathname==='/api/v1/bootstrap'){
      const snapshot=await service.bootstrap(workspace);
      return await sendSyncTransportJson(res,200,STRICT_AUTH?safeSnapshot(filterSnapshot(snapshot,access),access):snapshot,cors,req,{enabled:SYNC_GZIP_READS});
    }
    if(req.method==='GET' && url.pathname==='/api/v1/records/manifest'){
      // Identity + version only; never expose unauthorised records or payload.
      // A cursor alone cannot reveal missing older records after local data loss.
      const snapshot=await service.recordManifest(workspace);
      const visible=STRICT_AUTH?filterSnapshot(snapshot,access).records:snapshot.records;
      return json(res,200,{
        cursor:snapshot.cursor,
        records:visible.map(row=>({entity:row.entity,id:row.id,version:row.version}))
      },cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/records/resolve'){
      // Only exact requested IDs, up to 80. Read-only and authenticated.
      const body=await parseBody(req,16000);
      const records=await service.resolveRecords(workspace,body?.keys);
      const visible=STRICT_AUTH?filterSnapshot({records},access).records:records;
      return await sendSyncTransportJson(res,200,{records:STRICT_AUTH
        ?safeSnapshot({records:visible},access).records:visible},cors,req,{enabled:SYNC_GZIP_READS});
    }
    if(req.method==='POST' && url.pathname==='/api/v1/receipts/amendment-context'){
      // This server-side capability is advertised by /head. The existing
      // browser keeps its legacy read path until a compatible server responds.
      // NEVER expose a journal body or change any financial record here.
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const input=await parseBody(req,4096);
      const context=await readReceiptAmendmentContext(service,workspace,access,input);
      return json(res,200,{
        records:safeSnapshot({records:context.records},access).records,
        linkedJournal:context.linkedJournal
      },cors);
    }
    if(req.method==='GET' && url.pathname==='/api/v1/events'){
      const pulled=await service.pull(workspace,Number(url.searchParams.get('after')||0),
        Math.min(500,Number(url.searchParams.get('limit')||100)));
      return await sendSyncTransportJson(res,200,{events:STRICT_AUTH?filterEvents(pulled,access).map(event=>safeEvent(event,access)):pulled},cors,req,{enabled:SYNC_GZIP_READS});
    }
    if(req.method==='GET' && url.pathname==='/api/v1/invoices/record'){
      // Read one versioned invoice instead of sending the whole workspace.
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const id=String(url.searchParams.get('id')||'');
      if(!/^[a-zA-Z0-9_-]{1,200}$/.test(id))
        throw new InputError('INVALID_INVOICE_ID',400);
      const result=await pool.query(
        "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 LIMIT 1",
        [workspace,id]
      );
      const value=result.rows[0]?.value;
      if(!value || !access?.canRead('invoices',value,id))
        throw new InputError('INVOICE_NOT_VISIBLE_IN_POSTGRES_SNAPSHOT',404);
      const row={key:'invoices:'+id,entity:'invoices',id,
        version:Number(result.rows[0].version),value};
      return await sendSyncTransportJson(res,200,{record:safeSnapshot({records:[row]},access).records[0]},cors,req,{enabled:SYNC_GZIP_READS});
    }
    if(url.pathname==='/api/v1/tax-print-archive'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      if(req.method==='GET'){
        const id=url.searchParams.get('id');
        return json(res,200,id?await taxGet(pool,workspace,id,access,url.searchParams.get('fieldsOnly')==='1'):await taxList(pool,workspace,access),cors);
      }
      if(req.method==='POST'){
        if(!access?.can('view_invoices')||!access.can('view'))throw new InputError('TAX_ARCHIVE_PERMISSION_DENIED',403);
        if(url.searchParams.get('payment')==='1')return json(res,200,await taxSavePayment(pool,workspace,await parseBody(req,24000),user.id,access),cors);
        return json(res,200,await taxSave(pool,workspace,await parseBody(req,26_000_000),user.id,access),cors);
      }
    }
    if(req.method==='POST' && (url.pathname==='/api/v1/account-transfers'||url.pathname==='/api/v1/account-transfers/discounts-v1')){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,16000);
      if(url.pathname.endsWith('/discounts-v1')?(request?.discountContract!==1):(request?.discountContract!==undefined||request?.sourceDiscount!==undefined||request?.targetDiscount!==undefined))
       throw new InputError('ACCOUNT_TRANSFER_DISCOUNT_CONTRACT_REQUIRED',422);
      const result=await postAccountTransfer(service,workspace,request,user.id,access);
      return json(res,200,result,cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/cashier/revise'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const receipt=await reviseCashierDocument(service,workspace,await parseBody(req,3000000),user.id,access);
      return json(res,200,{commandId:receipt.commandId,changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/purchases/delete'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,16000);
      const receipt=await deletePostedPurchase(service,workspace,request,user.id,access);
      return json(res,200,{commandId:receipt.commandId,changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes},cors);
    }
    // One-click confirmation for an already persisted, failed invoice
    // quantity edit. The server refuses all unproved accounting history.
    if(req.method==='POST' && url.pathname==='/api/v1/invoices/confirm-quantities'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')
        throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,180000);
      const result=await confirmInvoiceQuantities(service,workspace,request,user.id,access);
      // Expose only the approved versioned invoice; never leak journal lines
      // or unrelated party balances to staff without ledger privileges.
      const authorized=safeSnapshot(filterSnapshot({records:[{
        key:'invoices\u001f'+result.record.id,...result.record
      }]},access),access).records[0];
      if(!authorized)throw new InputError('CONFIRMED_QUANTITY_INVOICE_NOT_VISIBLE',403);
      return json(res,200,{...result,record:{
        entity:authorized.entity,id:authorized.id,
        version:authorized.version,value:authorized.value
      }},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/invoices/delete'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,16000);
      const receipt=await revisePostedInvoice(service,workspace,request,user.id,access,{deleteConfirmed:true});
      return json(res,200,{commandId:receipt.commandId,changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/vouchers/amend'){
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      if(process.env.SYNC_ENABLE_VOUCHER_AMENDMENTS!=='1'||process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')throw new InputError('VOUCHER_AMENDMENT_MAINTENANCE_MODE',503);
      const receipt=await amendPostedVoucher(service,workspace,await parseBody(req,16000),user.id,access);
      return json(res,200,{commandId:receipt.commandId,changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/vouchers/revise-treasury'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')throw new InputError('FINANCIAL_REVERSALS_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const receipt=await reviseVoucherTreasury(service,workspace,await parseBody(req,4096),user.id,access);
      return json(res,200,{commandId:receipt.commandId,
        changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/vouchers/reverse'){
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')
        throw new InputError('FINANCIAL_REVERSALS_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,4096);
      const receipt=await reverseStandaloneVoucher(service,workspace,
        request,user.id,access);
      return json(res,200,{
        commandId:receipt.commandId,
        changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes
      },cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/workshop/advance/reverse'){
      // Disabled by default. Reversal must prove the original receipt, cash
      // journal, treasury funds, verified workshop and optional posted invoice.
      if(process.env.SYNC_ENABLE_WORKSHOP_ADVANCE_REVERSAL!=='1')
        throw new InputError('WORKSHOP_ADVANCE_REVERSAL_NOT_ENABLED',503);
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')
        throw new InputError('FINANCIAL_REVERSALS_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,4096);
      const receipt=await reverseStandaloneVoucher(
        service,workspace,request,user.id,access,{allowWorkshopAdvance:true});
      return json(res,200,{
        commandId:receipt.commandId,
        changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes
      },cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/workshop/advance/allocate'){
      // Always disabled by default. Enable ONLY for controlled staging after
      // the complete refund/reversal and customer-credit presentation gates.
      if(process.env.SYNC_ENABLE_WORKSHOP_ADVANCE_ALLOCATION!=='1')
        throw new InputError('WORKSHOP_ADVANCE_ALLOCATION_NOT_ENABLED',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,8192);
      const receipt=await applyWorkshopAdvanceToInvoice(
        service,workspace,request,user.id,access);
      return json(res,200,{
        commandId:receipt.commandId,
        changes:safeEvent(filterEvents([{changes:receipt.changes}],access)[0],access).changes
      },cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/invoices/revise'){
      // Financial amendments are routed through the authenticated, auditable
      // PostgreSQL correction engine instead of the legacy browser repost.
      // Operators can explicitly disable revisions during emergency recovery.
      if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0')
        throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
      if(!STRICT_AUTH)throw new InputError('SESSION_LOGIN_REQUIRED',401);
      const request=await parseBody(req,3_000_000);
      const receipt=await revisePostedInvoice(service,workspace,request,user.id,access);
      return json(res,200,receipt,cors);
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/receipts/check'){
      // Verify an already-committed SETTINGS command by owner and exact payload
      // fingerprint. Read-only: never reapply a posting or expose record values.
      const input=await parseBody(req,12000);
      const receipts=await findVerifiedSettingsReceipts(pool,workspace,user.id,input?.proofs);
      return json(res,200,{receipts},cors);
    }
    // Held POS invoices live in a private, non-financial PostgreSQL table.
    if(url.pathname==='/api/v1/pos/held'||url.pathname.startsWith('/api/v1/pos/held/')){
      if(!STRICT_AUTH||!access?.can('view_pos'))
        throw new InputError('HELD_INVOICE_PERMISSION_DENIED',403);
      if(req.method==='GET'&&url.pathname==='/api/v1/pos/held'){
        return json(res,200,{items:await listHeldPosInvoices(
          pool,workspace,user.id,String(url.searchParams.get('kind')||''))},cors);
      }
      if(req.method==='POST'&&url.pathname==='/api/v1/pos/held'){
        const input=await parseBody(req,8_000_000);
        return json(res,200,await storeHeldPosInvoice(
          pool,workspace,user.id,input?.kind,input?.held),cors);
      }
      if(req.method==='DELETE'&&url.pathname.startsWith('/api/v1/pos/held/')){
        const id=decodeURIComponent(url.pathname.slice('/api/v1/pos/held/'.length));
        return json(res,200,await deleteHeldPosInvoice(pool,workspace,user.id,id),cors);
      }
      throw new InputError('HELD_INVOICE_METHOD_NOT_ALLOWED',405);
    }
    if(STRICT_AUTH && req.method==='POST' && url.pathname==='/api/v1/pos/receipts/check'){
      if(!access?.can('view')||!access.can('view_pos'))
        throw new InputError('POS_RECEIPT_PERMISSION_DENIED',403);
      const input=await parseBody(req,12000);
      const verified=await findVerifiedAtomicPosReceipts(pool,workspace,user.id,input?.proofs);
      // Only receipt for this actor, exact original fingerprint, and authorized invoice.
      const receipts=verified.filter(r=>{
        const invoice=r.changes.find(c=>c.entity==='invoices');
        return access.canRead('invoices',invoice?.value,invoice?.id);
      }).map(r=>({commandId:r.commandId,changes:r.changes.map(c=>({
        ...c,value:stripPrivateFields(c.entity==='users'?stripUserSecrets(c.value):c.value)
      }))}));
      return json(res,200,{receipts},cors);
    }
    // Oversized offline commands travel as bounded private chunks. These
    // endpoints NEVER post individual fragments. Only commit reassembles
    // and passes the ORIGINAL immutable command to the normal domain service.
    if(req.method==='POST' && url.pathname==='/api/v1/push/chunks'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const fragment=await parseBody(req,350_000);
      const stored=await stageSyncPart(pool,workspace,user.id,fragment);
      return json(res,200,stored,cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/push/chunks/v2/status'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      return json(res,200,await receivedSyncParts(pool,workspace,user.id,await parseBody(req,1024)),cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/push/chunks/v2/commit'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const manifest=await parseBody(req,1024);
      const receipt=await commitSyncParts(pool,workspace,user.id,manifest,
        async({kind,request})=>{
          if(background&&!["push","invoices/revise"].includes(kind))throw new InputError('BACKGROUND_GRANT_ROUTE_DENIED',403);
          if(kind==='push'){
            res.syncPushKind=pushKind(request?.changes);
            if(request?.changes?.some(c=>c?.entity==='users'||c?.entity==='roles'))
              throw new InputError('AUTH_ADMIN_WRITE_REQUIRES_SECURE_API',403);
            await authorizeCommand(pool,workspace,access,request);
          }else if(process.env.SYNC_ENABLE_INVOICE_REVISIONS==='0'){
            throw new InputError('INVOICE_REVISION_MAINTENANCE_MODE',503);
          }
        },
        async({kind,request})=>{
          if(kind==='invoices/revise')
            return revisePostedInvoice(service,workspace,request,user.id,access);
          if(kind==='cashier/revise'){
            const result=await reviseCashierDocument(service,workspace,request,user.id,access);
            return {commandId:result.commandId,changes:safeEvent(filterEvents([{changes:result.changes}],access)[0],access).changes};
          }
          const result=await service.push(workspace,request,user.id);
          return {...result,changes:result.changes.map(c=>({
            ...c,value:stripPrivateFields(c.entity==='users'?stripUserSecrets(c.value):c.value)
          }))};
        },identifyChunkedRequest);
      return json(res,200,receipt,cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/push/chunks/commit'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const manifest=await parseBody(req,1024);
      const receipt=await commitSyncParts(pool,workspace,user.id,manifest,
        async(command)=>{
          res.syncPushKind=pushKind(command?.changes);
          if(command?.changes?.some(change=>change?.entity==='users'||change?.entity==='roles'))
            throw new InputError('AUTH_ADMIN_WRITE_REQUIRES_SECURE_API',403);
          await authorizeCommand(pool,workspace,access,command);
        },
        command=>service.push(workspace,command,user.id));
      return json(res,200,{...receipt,changes:receipt.changes.map(c=>({
        ...c,value:stripPrivateFields(c.entity==='users'?stripUserSecrets(c.value):c.value)
      }))},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/documents/audit'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const result=await readDocumentAudit(pool,workspace,access,await parseBody(req,12000));
      return json(res,200,result,cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/documents/recovery/inspect'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const result=await inspectDocumentRecovery(service,workspace,await parseBody(req,6_000_000),user.id,access);
      return json(res,200,{...result,record:result.record?{...result.record,value:stripPrivateFields(result.record.value)}:null},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/documents/recover'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const receipt=await recoverDocument(service,workspace,await parseBody(req,6_000_000),user.id,access);
      return json(res,200,{...receipt,changes:receipt.changes.map(c=>({...c,value:stripPrivateFields(c.value)}))},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/vouchers/recover-date'){
      if(!STRICT_AUTH)throw new InputError('SECURE_LOGIN_REQUIRED',403);
      const body=await parseBody(req,131072);
      const receipt=await recoverSettlementDate(service,workspace,body,user.id,access);
      return json(res,200,{...receipt,changes:receipt.changes.map(c=>({
        ...c,value:stripPrivateFields(c.value)
      }))},cors);
    }
    if(req.method==='POST' && url.pathname==='/api/v1/push'){
      const command=await parseBody(req,6_000_000);
      res.syncPushKind=pushKind(command?.changes);
      if(STRICT_AUTH){
        if(command?.changes?.some(change=>change?.entity==='users'||
           change?.entity==='roles')){
          // Admin-managed user and role changes need separate credential-aware APIs.
          throw new InputError('AUTH_ADMIN_WRITE_REQUIRES_SECURE_API',403);
        }
        await authorizeCommand(pool,workspace,access,command);
        // Role permissions do NOT replace domain-specific accounting validation.
        // Finalized financial operations need further end-to-end validation.
      }
      const receipt=await service.push(workspace,command,STRICT_AUTH?user.id:null);
      return json(res,200,STRICT_AUTH?{...receipt,changes:receipt.changes.map(c=>({
        ...c,value:stripPrivateFields(c.entity==='users'?stripUserSecrets(c.value):c.value)
      }))}:receipt,cors);
    }
    json(res,404,{code:'NOT_FOUND'},cors);
  }catch(e){
    const err=classifyApprovedCatalogError(e);
    console.error('sync request',err?.message);
    const driveProblem=sanitizedDriveHttpError(err);
    // Expected OAuth configuration failures are actionable errors, not generic
    // SERVER_ERROR 500. Only explicitly allowlisted codes can be returned.
    const safeStatus=driveProblem?.status||
      (err instanceof InputError?err.status:err?.status===403?403:500);
    json(res,safeStatus,
      {code:driveProblem?.code||(safeStatus===500?'SERVER_ERROR':err.message),
       detail:err instanceof InputError?err.detail:undefined},cors);
  }
});
if(STRICT_AUTH && BIND_HOST!=='127.0.0.1' && BIND_HOST!=='::1')
  throw new Error('Strict authentication API must bind to loopback; access it through zrok instead');
srv.listen(PORT,BIND_HOST,()=>console.log(`Lobnan private sync API listening on ${BIND_HOST}:${PORT}`));
process.on('SIGTERM',()=>{currentBackupScheduler().stop();clearInterval(telegramTimer);clearInterval(telegramPollingTimer);clearInterval(usageTimer);srv.close(()=>usage.flush().catch(()=>{}).finally(()=>pool.end().finally(()=>process.exit(0))));});
