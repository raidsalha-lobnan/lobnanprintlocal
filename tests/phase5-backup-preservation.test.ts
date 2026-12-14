import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const script=fs.readFileSync(fileURLToPath(new URL('../scripts/backup-local-db.ps1',import.meta.url)),'utf8');
test('Windows SQL backup names cannot collide on identical timestamp and do not overwrite a completed backup',()=>{
 assert.match(script,/\[guid\]::NewGuid\(\)/i);
 assert.match(script,/\$backup=Join-Path\s+\$BackupDirectory/);
 assert.match(script,/\$partial=\$backup\+'\.partial'/);
 assert.match(script,/BACKUP_OUTPUT_COLLISION/);
 assert.match(script,/Move-Item\s+-LiteralPath\s+\$partial\s+-Destination\s+\$backup/);
 assert.match(script,/&\s+\$pgdump[^\n]+-Fc\s+--no-owner\s+--no-acl\s+-f\s+\$partial/);
 assert.match(script,/&\s+\$restore\s+-l\s+\$partial/);
 assert.doesNotMatch(script,/Remove-Item\s+-LiteralPath\s+\$backup/);
});
test('failed backup may clean only its incomplete file; restoring has a separate isolated verification contract',()=>{
 const failure=script.slice(script.indexOf('}catch{'));
 assert.ok(failure.length>0);
 assert.match(failure,/Remove-Item\s+-LiteralPath\s+\$partial/);
 assert.doesNotMatch(failure,/Remove-Item\s+-LiteralPath\s+\$backup/);
 assert.match(script,/BACKUP_FORMAT_ONLY/);
 const rehearsal=fs.readFileSync(fileURLToPath(new URL('../scripts/test-backup-restore-windows.ps1',import.meta.url)),'utf8');
 assert.match(rehearsal,/lobnan_restore_test_/);
 assert.match(rehearsal,/pg_restore\.exe/);
 assert.doesNotMatch(rehearsal,/dropdb\.exe[^\n]*lobnan_main/);
});
