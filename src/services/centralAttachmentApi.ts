import {authHeaders, getCurrentSessionToken, publicSyncApiUrl, secureLoginEnabled} from './secureAuth';
import {downloadBlobFile} from '../utils/fileStorage';
import {directDriveConnected,downloadDirectGoogleOriginal,isDirectDriveId,
  isDirectOwnerUploadEnabled,uploadOriginalDirectlyToGoogle} from './googleDriveDirect';

// NEW originals upload directly to the owner's Google Drive from this device.
// The token is short-lived and stays in browser memory, never in invoices.
// OLD encrypted attachments remain readable from their historic server.
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
// Two reference formats: old encrypted IDs (att_UUID) and new direct Google
// references (gd3_ID). Neither format is an unauthenticated public link.
const VALID_ID = /^[A-Za-z0-9_-]{8,200}$/;

function connection() {
  if (!secureLoginEnabled()) throw new Error('ATTACHMENTS_REQUIRE_SECURE_LOGIN');
  const token = getCurrentSessionToken();
  if (!token) throw new Error('SESSION_LOGIN_REQUIRED');
  const base = publicSyncApiUrl();
  return {base, headers: authHeaders(base, token)};
}

async function failure(response: Response): Promise<Error> {
  const result = await response.json().catch(() => ({}));
  const code = typeof result?.code === 'string' ? result.code : 'ATTACHMENT_HTTP_' + response.status;
  return new Error(code);
}

export async function centralAttachmentStatus(): Promise<boolean> {
  if(isDirectOwnerUploadEnabled())return directDriveConnected();
  const {base,headers}=connection();
  const response=await fetch(base+'/api/v1/drive/status',{
    headers,cache:'no-store'
  });
  if(!response.ok)throw await failure(response);
  const body=await response.json();
  return body?.configured===true;
}

export interface CentralAttachmentReceipt {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  storageType: 'drive';
}

export async function uploadCentralAttachment(file: File,stagedAttachmentId?:string): Promise<CentralAttachmentReceipt> {
  if (!file.size) throw new Error('ATTACHMENT_EMPTY');
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('ATTACHMENT_TOO_LARGE');
  if(isDirectOwnerUploadEnabled()){
    // Once the new owner-Drive mode is enabled, NEVER fall back to the local
    // server for original bytes. A missing grant keeps the invoice pending.
    if(!directDriveConnected())throw new Error('GOOGLE_DRIVE_OWNER_CONSENT_REQUIRED');
    return uploadOriginalDirectlyToGoogle(file,stagedAttachmentId);
  }
  // Safe rollout: preserve the installed encrypted-rclone attachment path
  // while the per-device Google Cloud OAuth clients have not been provisioned.
  const {base,headers}=connection();
  const params=new URLSearchParams({
    name:file.name,mime:file.type||'application/octet-stream'
  });
  const response=await fetch(base+'/api/v1/attachments/upload?'+params.toString(),{
    method:'POST',headers:{...headers,
      'Content-Type':file.type||'application/octet-stream'},
    body:file,cache:'no-store'
  });
  if(!response.ok)throw await failure(response);
  const result=await response.json();
  if(!VALID_ID.test(String(result?.fileId||''))||result?.storageType!=='drive'||
     Number(result?.size)!==file.size)
    throw new Error('INVALID_CLOUD_ATTACHMENT_RECEIPT');
  return result as CentralAttachmentReceipt;
}

export function isCentralAttachmentId(id: string | undefined): boolean {
  // Both the legacy server-backed encrypted attachment and direct OAuth
  // reference are managed originals, not unauthenticated public links.
  return VALID_ID.test(id || '');
}

/** Retrieve an authenticated original image for a report without triggering a download. */
export async function fetchCentralAttachmentBlob(fileId:string):Promise<Blob>{
  if(!VALID_ID.test(fileId))throw new Error('INVALID_CLOUD_ATTACHMENT_ID');
  if(isDirectDriveId(fileId))return downloadDirectGoogleOriginal(fileId);
  const {base,headers}=connection();
  const response=await fetch(base+'/api/v1/attachments/content/'+encodeURIComponent(fileId),{
    headers,cache:'no-store'
  });
  if(!response.ok)throw await failure(response);
  return response.blob();
}

export async function downloadCentralAttachment(fileId: string, filename: string): Promise<void> {
  if (!VALID_ID.test(fileId)) throw new Error('INVALID_CLOUD_ATTACHMENT_ID');
  if(isDirectDriveId(fileId)){
    const original=await downloadDirectGoogleOriginal(fileId);
    downloadBlobFile(original,filename);
    return;
  }
  const {base, headers} = connection();
  const response = await fetch(base + '/api/v1/attachments/content/' + encodeURIComponent(fileId), {
    headers, cache: 'no-store'
  });
  if (!response.ok) throw await failure(response);
  const blob = await response.blob();
  downloadBlobFile(blob, filename);
}
