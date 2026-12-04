import fs from 'node:fs/promises';

// Windows Task Scheduler owns the hourly PostgreSQL backup. The in-process
// web scheduler must not falsely claim that the Windows task has not run.
// Read only event codes; never expose paths, tokens or raw log messages.
const defaultLog='D:\\LobnanData\\logs\\lobnan-hourly-backup.log';
const eventPattern=/^(\d{4}-\d{2}-\d{2}T[0-9:.+-]+)\s+\|\s+(GOOGLE_DRIVE_ENCRYPTED_UPLOAD_CONFIRMED|BACKUP_FAILURE)(?:\s+\|\s+([A-Z0-9_]+))?/;
export async function readHourlyDriveBackupStatus({file=defaultLog,reader=fs}={}){
  let fd;
  try{
    fd=await reader.open(file,'r');
    const info=await fd.stat();
    const size=Math.min(256*1024,info.size);
    const buffer=Buffer.alloc(size);
    await fd.read(buffer,0,size,info.size-size);
    const lines=buffer.toString('utf8').split(/\r?\n/);
    let latest=null,lastVerifiedAt=null;
    for(const line of lines){
      const match=line.match(eventPattern);
      if(!match)continue;
      const when=Date.parse(match[1]);
      if(!Number.isFinite(when))continue;
      if(match[2]==='GOOGLE_DRIVE_ENCRYPTED_UPLOAD_CONFIRMED')
        lastVerifiedAt=when;
      latest={
        at:when,verified:match[2]==='GOOGLE_DRIVE_ENCRYPTED_UPLOAD_CONFIRMED',
        error:match[2]==='BACKUP_FAILURE'?(
          /^[A-Z_]{6,80}$/.test(match[3]||'')?match[3]:'HOURLY_BACKUP_FAILED'
        ):null
      };
    }
    return {
      remoteVerified:latest?.verified===true,
      lastAttemptAt:latest?.at||null,
      lastVerifiedAt,
      error:latest?.error||null
    };
  }catch{
    return {remoteVerified:false,lastAttemptAt:null,lastVerifiedAt:null,error:'HOURLY_BACKUP_STATUS_NOT_AVAILABLE'};
  }finally{await fd?.close().catch(()=>{});}
}
