// Local High-Capacity Binary Storage using IndexedDB for 100% Original Quality Files
const DB_NAME = 'LobnanPrintFileStorage';
const DB_VERSION = 1;
const STORE_NAME = 'original_attachments';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db=request.result;
      db.onversionchange=()=>db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

export interface StoredBinaryFile {
  id: string;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  createdAt: string;
  reservedGoogleFileId?:string;
}

export async function saveBinaryAttachment(id: string, file: File | Blob, name: string, type: string): Promise<string> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const record: StoredBinaryFile = {
        id,
        name,
        type,
        size: file.size,
        blob: file,
        createdAt: new Date().toISOString()
      };

      // The IndexedDB request may succeed before its transaction commits.
      // Do not allow invoice saving until the original Blob is truly durable.
      tx.oncomplete=()=>{db.close();resolve(id);};
      tx.onabort=()=>{db.close();reject(tx.error||new Error('ORIGINAL_LOCAL_STAGE_ABORTED'));};
      tx.onerror=()=>{db.close();reject(tx.error||new Error('ORIGINAL_LOCAL_STAGE_FAILED'));};
      store.put(record);
    });
  } catch (err) {
    console.error('Failed to save binary file to IndexedDB:', err);
    throw err;
  }
}

export async function getBinaryAttachment(id: string): Promise<StoredBinaryFile | null> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);

      req.onsuccess=()=>{const value=req.result||null;db.close();resolve(value);};
      req.onerror=()=>{db.close();reject(req.error);};
    });
  } catch (err) {
    console.error('Failed to retrieve binary file from IndexedDB:', err);
    return null;
  }
}

export async function deleteBinaryAttachment(id: string): Promise<boolean> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      tx.oncomplete=()=>{db.close();resolve(true);};
      tx.onabort=()=>{db.close();reject(tx.error||new Error('TEMPORARY_ORIGINAL_DELETE_ABORTED'));};
      tx.onerror=()=>{db.close();reject(tx.error||new Error('TEMPORARY_ORIGINAL_DELETE_FAILED'));};
      store.delete(id);
    });
  } catch (err) {
    console.error('Failed to delete binary file from IndexedDB:', err);
    return false;
  }
}

// Download or view a file directly in original format
export function downloadBlobFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Atomic, local-first reservation for Google-generated Drive file IDs.
// The same Drive ID is reused on retries, preventing duplicate remote files
// after an interrupted upload or a crash before invoice metadata is updated.
export async function reserveOriginalGoogleFileId(id:string,remoteId:string):Promise<string>{
  if(!/^[A-Za-z0-9_-]{12,180}$/.test(remoteId))
    throw new Error('INVALID_RESERVED_GOOGLE_FILE_ID');
  const db=await openDB();
  return new Promise<string>((resolve,reject)=>{
    const tx=db.transaction(STORE_NAME,'readwrite');
    const store=tx.objectStore(STORE_NAME);
    let remembered:string|undefined;
    const req=store.get(id);
    req.onsuccess=()=>{
      const row=req.result as StoredBinaryFile|undefined;
      if(!row?.blob){tx.abort();return;}
      remembered=row.reservedGoogleFileId||remoteId;
      if(row.reservedGoogleFileId && row.reservedGoogleFileId!==remoteId){
        // Never overwrite a previously committed reservation.
        return;
      }
      store.put({...row,reservedGoogleFileId:remembered});
    };
    tx.oncomplete=()=>{db.close();resolve(remembered||remoteId);};
    tx.onabort=()=>{db.close();reject(new Error('GOOGLE_FILE_RESERVATION_NOT_COMMITTED'));};
    tx.onerror=()=>{db.close();reject(new Error('GOOGLE_FILE_RESERVATION_STORAGE_FAILED'));};
  });
}

/** One read-only IndexedDB transaction, not one DB open per old invoice row. */
export async function listBinaryAttachmentIds():Promise<Set<string>>{
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE_NAME,'readonly');
    const request=tx.objectStore(STORE_NAME).getAllKeys();
    let keys:Set<string>|null=null;
    request.onsuccess=()=>{
      keys=new Set(request.result.map(v=>String(v)));
    };
    tx.oncomplete=()=>{db.close();resolve(keys||new Set<string>());};
    tx.onerror=()=>{db.close();reject(tx.error||new Error('ORIGINAL_IDS_LIST_FAILED'));};
    tx.onabort=()=>{db.close();reject(tx.error||new Error('ORIGINAL_IDS_LIST_ABORTED'));};
  });
}
