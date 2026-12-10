import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import type {StoredRecord,ServerCursor} from '../src/sync-next/types';

const cursor:ServerCursor={sequence:1,seconds:0,nanoseconds:0,eventId:'settings-session'};
const row=(value:Record<string,unknown>,version=4):StoredRecord=>({
  key:'settings\u001fglobal',entity:'settings',id:'global',version,
  value:{id:'global',...value}
});

test('same-version staff switch removes previously privileged cached settings without deleting outbox',async()=>{
  const db=new LocalSyncDb('settings-access-'+crypto.randomUUID());
  try{
    const admin=row({businessName:'Central',
      telegramConfig:{enabled:true,defaultChatId:'123'},
      headerImageUrl:'public'});
    await db.initializeAuthoritativeSnapshot([admin],cursor);
    const cashier=row({businessName:'Central',headerImageUrl:'public'});
    assert.equal(await db.adoptAuthoritativeRecords([cashier]),1);
    const now=(await db.listVisible('settings'))[0].value as Record<string,unknown>;
    assert.equal(now.businessName,'Central');
    assert.equal(now.telegramConfig,undefined);

    const cmd=await db.enqueue([{entity:'settings',id:'global',value:{
      id:'global',businessName:'pending offline edit'
    }}]);
    assert.equal(await db.adoptAuthoritativeRecords([
      row({businessName:'server changed'},5)
    ]),0);
    assert.equal((await db.pending())[0].id,cmd.id);
    const visible=(await db.listVisible('settings'))[0].value as Record<string,unknown>;
    assert.equal(visible.businessName,'pending offline edit');
  }finally{await db.close();}
});
