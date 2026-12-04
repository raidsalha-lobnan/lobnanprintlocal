// Compatibility facade: new originals go directly to the owner's Google Drive;
// old encrypted originals still use the accounting server for reads.
import {authHeaders, publicSyncApiUrl, secureLoginEnabled} from './secureAuth';
import {uploadCentralAttachment, isCentralAttachmentId,fetchCentralAttachmentBlob} from './centralAttachmentApi';

export interface DriveUploadResult {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  webViewLink?: string;
  webContentLink?: string;
}

export interface ProgramDriveStatus {
  configured: boolean;
  backend?: string;
  backup?: {ok: boolean; remoteVerified: boolean; lastCompletedAt: number; error?: string | null};
}

export async function getProgramDriveStatus(): Promise<ProgramDriveStatus> {
  if (!secureLoginEnabled()) return {configured: false};
  const base = publicSyncApiUrl();
  try {
    const response = await fetch(base + '/api/v1/drive/status', {
      headers: authHeaders(base), cache: 'no-store'
    });
    if (!response.ok) return {configured: false};
    const status = await response.json();
    return {configured: status?.configured === true, backend: status?.backend, backup: status?.backup};
  } catch {
    return {configured: false};
  }
}

export async function uploadFileToGoogleDrive(
  file: File, _customName?: string, onProgress?: (percent: number) => void
): Promise<DriveUploadResult> {
  onProgress?.(10);
  // The canonical upload path preserves the original browser file bytes.
  const receipt = await uploadCentralAttachment(file);
  onProgress?.(100);
  return receipt;
}

export async function downloadProgramDriveAttachment(fileId: string): Promise<Blob> {
  if(!isCentralAttachmentId(fileId))throw new Error('CENTRAL_ATTACHMENT_REQUIRED');
  return fetchCentralAttachmentBlob(fileId);
}
