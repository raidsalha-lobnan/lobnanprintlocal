/**
 * Browser -> Google Drive upload/download of ORIGINAL bytes.
 * No local PostgreSQL server, crypt key or shared refresh token is needed.
 * Legacy att_UUID files remain on the encrypted owner server.
 *
 * drive.file is intentionally narrow. Google permission is per account/file:
 * a distinct Google account may require Google Picker to access shared files.
 */
export const DIRECT_DRIVE_ID_PREFIX = 'gd3_';
export const MAX_DIRECT_BYTES = 50 * 1024 * 1024;
export const DIRECT_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
// The owner-approved folder ID is public metadata, not an OAuth credential.
// Requiring it prevents different devices from silently creating separate
// folders under different Google accounts.
const FOLDER_NAME = 'LobnanPrint Originals';
const GOOGLE_API = 'https://www.googleapis.com/drive/v3';
const GOOGLE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const idFormat = /^[A-Za-z0-9_-]{12,180}$/;

export const isDirectDriveId = (id: string | undefined): boolean =>
  typeof id === 'string' && id.startsWith(DIRECT_DRIVE_ID_PREFIX) &&
  idFormat.test(id.slice(DIRECT_DRIVE_ID_PREFIX.length));

export function rawGoogleDriveId(id: string): string {
  if (!isDirectDriveId(id)) throw new Error('INVALID_DIRECT_DRIVE_FILE_ID');
  return id.slice(DIRECT_DRIVE_ID_PREFIX.length);
}

type NativeFetch = typeof fetch;
type Metadata = {id?:string;name?:string;size?:string;mimeType?:string;trashed?:boolean;webViewLink?:string};
export type DirectDriveReceipt = {
  fileId: string; name:string; size:number; mimeType:string;storageType:'drive';
};

function mustBeGoogleUrl(value:string):string {
  const url=new URL(value);
  if (url.protocol!=='https:' || url.hostname!=='www.googleapis.com' ||
      url.username || url.password || url.hash)
    throw new Error('UNTRUSTED_DRIVE_UPLOAD_SESSION');
  return url.toString();
}
function mimeOf(file: Blob):string {
  return file.type || 'application/octet-stream';
}
function safeFileName(name:string):string{
  const value=String(name||'').replace(/[\/\\\u0000-\u001f]/g,'_').trim();
  if (!value || value.length>240) throw new Error('INVALID_ORIGINAL_ATTACHMENT_NAME');
  return value;
}

export class DirectGoogleDriveClient {
  private readonly fetcher:NativeFetch;
  constructor(private readonly token:string,fetcher:NativeFetch=fetch){
    if(!token || typeof token!=='string') throw new Error('DIRECT_DRIVE_AUTH_REQUIRED');
    this.fetcher=fetcher;
  }
  private async request(url:string,init:RequestInit={},retry=false):Promise<Response>{
    const u=new URL(url);
    if(u.protocol!=='https:' || u.hostname!=='www.googleapis.com')
      throw new Error('UNTRUSTED_GOOGLE_DRIVE_ENDPOINT');
    const headers=new Headers(init.headers||{});
    headers.set('Authorization','Bearer '+this.token);
    const response=await this.fetcher(u.toString(),{
      ...init,headers,cache:'no-store',redirect:'error'
    });
    if(response.status===401||response.status===403)
      throw new Error('DIRECT_DRIVE_PERMISSION_OR_TOKEN_EXPIRED');
    if(!response.ok && !retry)
      throw new Error('DIRECT_DRIVE_HTTP_'+response.status);
    return response;
  }
  async folder(configuredFolderId?:string):Promise<string>{
    // Every device must target ONE explicitly provisioned folder under the
    // verified lobnanprint@gmail.com Drive; never create accidental copies.
    if(!configuredFolderId)throw new Error('LOBNAN_OWNER_DRIVE_FOLDER_NOT_CONFIGURED');
    if(configuredFolderId){
      if(!idFormat.test(configuredFolderId)) throw new Error('INVALID_DIRECT_DRIVE_FOLDER_ID');
      const result=await this.request(GOOGLE_API+'/files/'+encodeURIComponent(configuredFolderId)+
        '?fields=id,mimeType,trashed');
      const data=await result.json() as Metadata;
      if(data.mimeType!=='application/vnd.google-apps.folder'||data.trashed)
        throw new Error('DIRECT_DRIVE_TARGET_NOT_A_FOLDER');
      return configuredFolderId;
    }
    // Files of one Google identity and app client can be read on that user's
    // other devices. A folder shared to another identity is NOT a drive.file
    // grant for all of its future child files.
    const q="mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '"+
      FOLDER_NAME+"' and appProperties has { key='lobnanWorkspace' and value='lobnan_main' }";
    const url=GOOGLE_API+'/files?'+new URLSearchParams({
      q,fields:'nextPageToken,files(id,name)',pageSize:'10',spaces:'drive'
    });
    const list=await this.request(url);
    const result=await list.json() as {files?: Array<{id:string}>;nextPageToken?:string};
    if(result.nextPageToken|| (result.files?.length||0)>1)
      throw new Error('MULTIPLE_LOBNAN_DRIVE_FOLDERS');
    if(result.files?.[0]?.id)return result.files[0].id;
    const folder=await this.request(GOOGLE_API+'/files?fields=id',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        name:FOLDER_NAME,mimeType:'application/vnd.google-apps.folder',
        appProperties:{lobnanWorkspace:'lobnan_main'}
      })
    });
    const created=await folder.json() as Metadata;
    if(!created.id||!idFormat.test(created.id))throw new Error('GOOGLE_FOLDER_CREATE_INVALID');
    return created.id;
  }
  async allocateFileId():Promise<string>{
    const response=await this.request(GOOGLE_API+'/files/generateIds?count=1&space=drive');
    const body=await response.json() as {ids?:string[]};
    const id=body.ids?.[0];
    if(!id||!idFormat.test(id))throw new Error('DIRECT_DRIVE_GENERATED_ID_INVALID');
    return id;
  }
  async upload(file:File,folderId?:string,reservedId?:string):Promise<DirectDriveReceipt>{
    if(!(file instanceof Blob)||!file.size)throw new Error('ATTACHMENT_EMPTY');
    if(file.size>MAX_DIRECT_BYTES)throw new Error('ATTACHMENT_TOO_LARGE');
    const filename=safeFileName(file.name);
    const parent=await this.folder(folderId);
    const id=reservedId||await this.allocateFileId();
    if(!idFormat.test(id))throw new Error('INVALID_DIRECT_DRIVE_FILE_ID');
    const init=await this.request(GOOGLE_UPLOAD+'?'+new URLSearchParams({
      uploadType:'resumable',fields:'id,name,size,mimeType,webViewLink'
    }),{
      method:'POST',
      headers:{
        'Content-Type':'application/json; charset=UTF-8',
        'X-Upload-Content-Type':mimeOf(file),
        'X-Upload-Content-Length':String(file.size)
      },
      body:JSON.stringify({
        id,name:filename,mimeType:mimeOf(file),parents:[parent],
        appProperties:{lobnanWorkspace:'lobnan_main',lobnanOriginal:'true'}
      })
    },true);
    // Retrying after a crash or uncertain acknowledgement must never create
    // a second Drive object. Google rejects duplicate pre-generated IDs.
    if(init.status===409||init.status===400){
      // Google Drive can return 400 rather than 409 when the pre-generated
      // file ID has already been committed. Never infer success from that
      // status: read back the exact object and verify its ORIGINAL SHA-256.
      // Other 400 errors will fail this strict verification and remain queued.
      await this.verifyOriginalBytes(file,DIRECT_DRIVE_ID_PREFIX+id);
      return {fileId:DIRECT_DRIVE_ID_PREFIX+id,name:filename,size:file.size,
        mimeType:mimeOf(file),storageType:'drive'};
    }
    if(!init.ok)throw new Error('DIRECT_DRIVE_RESUMABLE_INIT_HTTP_'+init.status);
    const location=init.headers.get('location');
    if(!location)throw new Error('DIRECT_DRIVE_SESSION_MISSING');
    const session=mustBeGoogleUrl(location);
    const complete=await this.request(session,{
      method:'PUT',headers:{'Content-Type':mimeOf(file)},body:file
    });
    const receipt=await complete.json() as Metadata;
    if(!receipt.id||receipt.id!==id||
       receipt.size===undefined||Number(receipt.size)!==file.size)
      throw new Error('INVALID_DIRECT_DRIVE_UPLOAD_RECEIPT');
    await this.verifyOriginalBytes(file,DIRECT_DRIVE_ID_PREFIX+id);
    return {fileId:DIRECT_DRIVE_ID_PREFIX+id,
      name:filename,size:file.size,mimeType:mimeOf(file),storageType:'drive'};
  }
  async verifyOriginalBytes(original:Blob,directId:string):Promise<void>{
    const downloaded=await this.download(directId);
    if(downloaded.size!==original.size)
      throw new Error('DIRECT_DRIVE_ORIGINAL_SIZE_MISMATCH');
    const [expected,actual]=await Promise.all([
      crypto.subtle.digest('SHA-256',await original.arrayBuffer()),
      crypto.subtle.digest('SHA-256',await downloaded.arrayBuffer())
    ]);
    const a=new Uint8Array(expected),b=new Uint8Array(actual);
    if(a.length!==b.length||!a.every((part,index)=>part===b[index]))
      throw new Error('DIRECT_DRIVE_ORIGINAL_HASH_MISMATCH');
  }
  async download(directId:string):Promise<Blob>{
    const id=rawGoogleDriveId(directId);
    const response=await this.request(GOOGLE_API+'/files/'+encodeURIComponent(id)+'?alt=media');
    return response.blob();
  }
}
