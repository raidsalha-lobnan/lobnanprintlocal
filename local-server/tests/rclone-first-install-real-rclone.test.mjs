import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {RcloneDriveStorage} from '../rclone-drive-storage.mjs';
import {createInitialRcloneConfig} from '../rclone-first-install.mjs';

const executable=process.env.LOBNAN_RCLONE_PATH||
  (process.platform==='win32'?'D:\\LobnanData\\tools\\rclone\\rclone.exe':'rclone');
// The Linux CI runner does not ship rclone. Run the integration when installed;
// all other first-install behavior is covered by dependency-free unit tests.
const installed=fs.existsSync(executable)||
  spawnSync(executable,['version'],{stdio:'ignore',timeout:2000}).status===0;

test('first install crypt secrets and folder names are accepted by a real rclone', {skip:!installed},async()=>{
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'lobnan-new-drive-crypt-'));
  const configFile=path.join(dir,'rclone.conf');
  try{
    const runner=new RcloneDriveStorage({
      env:{LOBNAN_RCLONE_PATH:executable,LOBNAN_RCLONE_REMOTE:'lobnan-encrypted:'}
    });
    const config=await createInitialRcloneConfig({
      clientId:'test-only-client.apps.googleusercontent.com',
      clientSecret:'test-only-secret',
      token:{refresh_token:'unit-test-token-do-not-use',access_token:'mock-access'},runner
    });
    assert.match(config,/remote = lobnan-gdrive:lobnan-accounting-[0-9a-f]{32}\/encrypted/);
    assert.match(config,/password = [A-Za-z0-9_-]+/);
    assert.match(config,/password2 = [A-Za-z0-9_-]+/);
    const value=(key)=>config.match(new RegExp('^'+key+' = (.+)$','m'))?.[1];
    assert.notEqual(value('password'),value('password2'));
    assert.equal(config.includes('test-only-client.apps.googleusercontent.com'),true);
    await fsp.writeFile(configFile,config,{mode:0o600,flag:'wx'});
    const remotes=await runner.run(['listremotes','--config',configFile],{maxBytes:2048});
    assert.deepEqual(Buffer.from(remotes).toString('utf8').trim().split(/\r?\n/),
      ['lobnan-gdrive:','lobnan-encrypted:']);
  }finally{
    await fsp.rm(dir,{recursive:true,force:true});
  }
});
