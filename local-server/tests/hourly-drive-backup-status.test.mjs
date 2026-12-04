import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readHourlyDriveBackupStatus} from '../hourly-drive-backup-status.mjs';

test('reports the latest confirmed cloud upload, not a historical success after failure',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-hourly-status-'));
 const file=path.join(dir,'hourly.log');
 try{
  await fs.writeFile(file,[
   '2026-11-19T14:33:37.5791456+02:00 | GOOGLE_DRIVE_ENCRYPTED_UPLOAD_CONFIRMED | private-details',
   '2026-12-04T18:33:07.0308202+02:00 | BACKUP_FAILURE | GOOGLE_DRIVE_ENCRYPTED_UPLOAD_FAILED',
   ''
  ].join('\n'));
  const s=await readHourlyDriveBackupStatus({file});
  assert.equal(s.remoteVerified,false);
  assert.equal(s.error,'GOOGLE_DRIVE_ENCRYPTED_UPLOAD_FAILED');
  assert.ok(s.lastAttemptAt>s.lastVerifiedAt);
  await fs.appendFile(file,'2026-12-04T19:33:37.5791456+02:00 | GOOGLE_DRIVE_ENCRYPTED_UPLOAD_CONFIRMED\n');
  const fresh=await readHourlyDriveBackupStatus({file});
  assert.equal(fresh.remoteVerified,true);
  assert.equal(fresh.error,null);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('missing log never falsely claims a verified remote backup',async()=>{
 const state=await readHourlyDriveBackupStatus({file:'z:/impossible/lobnan-backup.log'});
 assert.equal(state.remoteVerified,false);
 assert.equal(state.error,'HOURLY_BACKUP_STATUS_NOT_AVAILABLE');
});
