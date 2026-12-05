import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pg from 'pg';
import {DriveAccountRegistry} from '../drive-account-registry.mjs';

// Run ONLY in the ephemeral PostgreSQL CI database, never lobnan_main.
const testUrl=process.env.TEST_DATABASE_URL||'';
const parsed=testUrl?new URL(testUrl):null;
const isolated=parsed&&['127.0.0.1','localhost'].includes(parsed.hostname)&&
  parsed.pathname==='/ci'&&parsed.username==='ci';

test('real isolated PostgreSQL persists original and replacement Google emails', {
  skip:!isolated
},async()=>{
  const schema='drive_account_ci_'+crypto.randomBytes(8).toString('hex');
  const admin=new pg.Pool({connectionString:testUrl});
  let scoped=null;
  try{
    await admin.query('CREATE SCHEMA '+schema);
    scoped=new pg.Pool({connectionString:testUrl,options:'-c search_path='+schema});
    await scoped.query('CREATE TABLE sync_workspaces(id TEXT PRIMARY KEY)');
    await scoped.query('CREATE TABLE sync_drive_attachments('+
      'workspace TEXT NOT NULL,file_id TEXT NOT NULL,original_name TEXT NOT NULL,'+
      'mime_type TEXT NOT NULL,file_size BIGINT NOT NULL,uploaded_by TEXT,'+
      'PRIMARY KEY(workspace,file_id))');
    await scoped.query("INSERT INTO sync_workspaces(id) VALUES('sandbox')");
    await scoped.query("INSERT INTO sync_drive_attachments "+
      "(workspace,file_id,original_name,mime_type,file_size) "+
      "VALUES('sandbox','att_sample_12345678','historic.psd','application/octet-stream',12)");
    const owner=new DriveAccountRegistry({pool:scoped,workspace:'sandbox'});
    await owner.prepare();
    await owner.activate({email:'original@gmail.com',actorId:'admin'});
    await owner.activate({email:'fresh@gmail.com',expectedPreviousEmail:'original@gmail.com',
      actorId:'admin'});
    assert.equal((await owner.current()).email,'fresh@gmail.com');
    assert.deepEqual((await owner.history()).map(row=>row.email),
      ['fresh@gmail.com','original@gmail.com']);
    const previous=(await scoped.query('SELECT drive_account_email FROM sync_drive_attachments '+
      "WHERE workspace='sandbox'")).rows[0].drive_account_email;
    assert.equal(previous,'original@gmail.com');
    await assert.rejects(owner.activate({email:'other@gmail.com',
      expectedPreviousEmail:'incorrect@gmail.com',actorId:'admin'}),
      /DRIVE_ACCOUNT_CHANGED_RETRY/);
    assert.equal((await owner.current()).email,'fresh@gmail.com');
  }finally{
    await scoped?.end();
    await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE').catch(()=>{});
    await admin.end();
  }
});
