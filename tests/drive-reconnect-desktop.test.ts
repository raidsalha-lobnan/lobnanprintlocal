import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('owner-only Google Drive desktop authorization is guarded by device, server session and consent',()=>{
 const s=read('electron/main.cjs');
 assert.match(s,/DRIVE_SERVER_HOST='DESKTOP-DFLR51F'/);
 assert.match(s,/os\.hostname\(\)\.toUpperCase\(\)===DRIVE_SERVER_HOST/);
 assert.match(s,/\/api\/v1\/drive\/oauth\/status/);
 assert.match(s,/DRIVE_ADMIN_PERMISSION_REQUIRED/);
 assert.match(s,/ipcMain\.handle\('lobnan:drive-reconnect-start'/);
 assert.match(s,/answer|approval\.response!==1/);
});
test('installer includes reconnect code but not OAuth credentials',()=>{
 const p=JSON.parse(read('package.json'));
 assert.ok(p.build.extraResources.some((x:any)=>x.from==='electron/drive-reconnect.ps1'));
 const s=read('electron/drive-reconnect.ps1');
 assert.match(s,/config reconnect 'lobnan-gdrive:'/);
 assert.match(s,/\('y','y'\) \| & \$rclone config reconnect/);
 assert.match(s,/HISTORICAL_BACKUPS_NOT_FOUND/);
 assert.match(s,/rclone lsf 'lobnan-encrypted:'/);
 assert.doesNotMatch(s,/rclone lsf 'lobnan-encrypted:backups'/);
 assert.match(s,/ATTACHMENT_ORIGINAL_READBACK_FAILED/);
 assert.match(s,/GOOGLE_OWNER_EMAIL_MISMATCH/);
 assert.match(s,/--config \$candidate/);
 assert.match(s,/\[IO\.File\]::Replace\(\$candidate,\$cfg,\$backup\)/);
 assert.doesNotMatch(s,/client_secret\s*=|refresh_token\s*=/i);
});
test('only server desktop shows reconnect UI',()=>{
 const s=read('src/components/settings/GoogleDriveBackupSettings.tsx');
 assert.match(s,/ownerDrive\?\.available/);
 assert.match(s,/getCurrentSessionToken\(\)/);
 assert.match(s,/حساب Google Drive للمرفقات والنسخ الاحتياطية/);
 assert.match(s,/type="email"/);
 assert.match(s,/ربط الحساب والتحقق الفعلي/);
 assert.match(s,/body:JSON\.stringify\(\{email:ownerEmail\.trim\(\)\.toLowerCase\(\),/);
 assert.match(s,/confirmNewStorage:changingDriveAccount&&confirmNewStorage/);
});
