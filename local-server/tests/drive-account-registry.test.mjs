import test from 'node:test';
import assert from 'node:assert/strict';
import {DriveAccountRegistry} from '../drive-account-registry.mjs';

function database(){
  let rows=[],attachments=[{email:null}],next=1;
  const statements=[];
  const execute=async(sql,args=[])=>{
    statements.push([sql,args]);
    if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK'||
      /^CREATE |^ALTER /.test(sql))return {rows:[]};
    if(sql.startsWith('SELECT id FROM sync_workspaces'))return {rows:[{id:'lobnan_main'}]};
    if(sql.includes('FROM sync_drive_account_bindings')&&sql.includes('FOR UPDATE'))
      return {rows:rows.filter(x=>!x.switched_at).map(x=>({email:x.email}))};
    if(sql.startsWith('SELECT email,connected_at FROM'))
      return {rows:rows.filter(x=>!x.switched_at)};
    if(sql.startsWith('SELECT email,connected_at,switched_at'))
      return {rows:[...rows].reverse()};
    if(sql.startsWith('INSERT INTO sync_drive_account_bindings')){
      const shifted=sql.includes('switched_at)');
      rows.push({generation:next++,email:args[1],connected_at:new Date(),switched_at:
        shifted?new Date():null});
      return {rows:[]};
    }
    if(sql.startsWith('UPDATE sync_drive_account_bindings')){
      rows.filter(x=>!x.switched_at).forEach(x=>x.switched_at=new Date());
      return {rows:[]};
    }
    if(sql.startsWith('UPDATE sync_drive_attachments')){
      attachments.filter(x=>!x.email).forEach(x=>x.email=args[1]);
      return {rows:[]};
    }
    throw Error('unrecognized query '+sql);
  };
  const pool={query:execute,connect:async()=>({query:execute,release(){}})};
  return {pool,statements,rows:()=>rows,attachments:()=>attachments};
}
const registry=(db)=>new DriveAccountRegistry({pool:db.pool,workspace:'lobnan_main'});

test('publisher records the Google owner email in PostgreSQL without secrets',async()=>{
  const db=database(),reg=registry(db);
  await reg.prepare();
  assert.ok(db.statements.some(([s])=>s.includes('CREATE TABLE IF NOT EXISTS sync_drive_account_bindings')));
  assert.ok(db.statements.some(([s])=>s.includes('ADD COLUMN IF NOT EXISTS drive_account_email')));
  await reg.activate({email:' FIRST@gmail.com ',actorId:'admin-1'});
  assert.equal((await reg.current()).email,'first@gmail.com');
  assert.deepEqual((await reg.history()).map(r=>r.email),['first@gmail.com']);
  assert.equal(JSON.stringify(db.statements).includes('refresh_token'),false);
  await reg.activate({email:'first@gmail.com',expectedPreviousEmail:'first@gmail.com',actorId:'admin-1'});
  assert.equal(db.rows().length,1,'re-authorizing same account does not switch vault');
});

test('confirmed switch keeps previous owner in database and labels legacy attachments',async()=>{
  const db=database(),reg=registry(db);
  await reg.activate({email:'first@gmail.com',actorId:'admin-1'});
  await reg.activate({email:'different@gmail.com',expectedPreviousEmail:'first@gmail.com',
    actorId:'admin-2'});
  assert.equal((await reg.current()).email,'different@gmail.com');
  assert.deepEqual((await reg.history()).map(x=>x.email),
    ['different@gmail.com','first@gmail.com']);
  assert.ok((await reg.history())[1].switchedAt);
  assert.equal(db.attachments()[0].email,'first@gmail.com');
  assert.equal(db.rows().filter(x=>!x.switched_at).length,1);
});

test('previous account predating registry is recorded before switching',async()=>{
  const db=database(),reg=registry(db);
  await reg.activate({email:'new@gmail.com',expectedPreviousEmail:'historic@gmail.com',
    actorId:'admin'});
  assert.deepEqual((await reg.history()).map(x=>x.email),['new@gmail.com','historic@gmail.com']);
  assert.equal(db.attachments()[0].email,'historic@gmail.com');
});

test('concurrent change and invalid values fail closed without changing account',async()=>{
  const db=database(),reg=registry(db);
  await reg.activate({email:'original@gmail.com',actorId:'admin'});
  await assert.rejects(reg.activate({email:'new@gmail.com',
    expectedPreviousEmail:'wrong@gmail.com',actorId:'admin'}),/DRIVE_ACCOUNT_CHANGED_RETRY/);
  await assert.rejects(reg.activate({email:'invalid',actorId:'admin'}),/DRIVE_ACCOUNT_RECORD_INVALID/);
  assert.equal((await reg.current()).email,'original@gmail.com');
});
