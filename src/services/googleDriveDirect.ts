import {
  activeDirectGoogleToken,authenticateWithGoogleDrive,
  canOfferDirectGoogleConsent as oauthCanOfferGoogleConsent,
  prepareDirectGoogleConsent as oauthPrepareGoogleConsent,
  disconnectDirectGoogle,restoreNativeOwnerConsent
} from './googleDriveAuth';
import {DirectGoogleDriveClient,isDirectDriveId} from './googleDriveDirectCore';
import {LOBNAN_OWNER_FOLDER_ID} from './ownerGoogleFolder';
import {getBinaryAttachment,reserveOriginalGoogleFileId} from '../utils/fileStorage';

export {isDirectDriveId};
export const isDirectOwnerUploadEnabled=():boolean=>
  import.meta.env.VITE_DIRECT_GOOGLE_ATTACHMENTS_ENABLED==='1';
export const canOfferDirectGoogleConsent=():boolean=>
  isDirectOwnerUploadEnabled()&&oauthCanOfferGoogleConsent();
export const prepareDirectGoogleConsent=async():Promise<void>=>{
  if(canOfferDirectGoogleConsent())await oauthPrepareGoogleConsent();
};
export const directDriveConnected=():boolean=>
  isDirectOwnerUploadEnabled()&&Boolean(activeDirectGoogleToken());

// Public metadata for the single approved folder under lobnanprint@gmail.com.
const expectedFolderId=()=>LOBNAN_OWNER_FOLDER_ID;
function authorizedClient():DirectGoogleDriveClient{
  const token=activeDirectGoogleToken();
  if(!token)throw new Error('DIRECT_GOOGLE_SIGN_IN_REQUIRED');
  return new DirectGoogleDriveClient(token);
}
export async function restoreDirectOwnerConnection():Promise<boolean>{
  if(!isDirectOwnerUploadEnabled())return false;
  const restored=await restoreNativeOwnerConsent();
  if(!restored)return false;
  try{
    await authorizedClient().folder(expectedFolderId());
    window.dispatchEvent(new Event('lobnan-direct-drive-connected'));
    return true;
  }catch{
    disconnectDirectGoogle();
    return false;
  }
}
export async function connectDirectGoogleDrive():Promise<void>{
  if(!canOfferDirectGoogleConsent())throw Error('DIRECT_GOOGLE_WEB_AUTH_NOT_CONFIGURED');
  const {token}=await authenticateWithGoogleDrive();
  try{
    await new DirectGoogleDriveClient(token).folder(expectedFolderId());
    window.dispatchEvent(new Event('lobnan-direct-drive-connected'));
  }catch(error){
    disconnectDirectGoogle();
    throw error;
  }
}
export async function uploadOriginalDirectlyToGoogle(file:File,localAttachmentId?:string){
  const client=authorizedClient();
  if(!localAttachmentId)return client.upload(file,expectedFolderId());
  const row=await getBinaryAttachment(localAttachmentId);
  if(!row?.blob||row.size!==file.size)
    throw new Error('ORIGINAL_LOCAL_STAGE_NOT_FOUND');
  // Reserve an immutable Google ID in the local original's IndexedDB record
  // before the first byte is uploaded. Retries reuse it (409 is verified).
  const id=row.reservedGoogleFileId||await client.allocateFileId();
  const remembered=await reserveOriginalGoogleFileId(localAttachmentId,id);
  return client.upload(file,expectedFolderId(),remembered);
}
export async function downloadDirectGoogleOriginal(fileId:string):Promise<Blob>{
  if(!isDirectDriveId(fileId))throw new Error('INVALID_DIRECT_DRIVE_FILE_ID');
  return authorizedClient().download(fileId);
}
