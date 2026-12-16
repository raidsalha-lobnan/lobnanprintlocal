import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePrintRetry,classifyQueueSafety,isRejectedPrintPatch} from '../src/sync-next/queueSafety';
import {explainSyncFailure} from '../src/sync-next/syncFailureGuide';
import type {SyncCommand} from '../src/sync-next/types';
const changes={reportHeaderHeightMm:48,reportHeaderGapMm:2,reportPaperOrientation:'portrait',
 printMargins:{reports:{first:{top:0},next:{top:6}}},reportPaperOrientationOverrides:{}};
const before=Object.fromEntries(Object.keys(changes).map(k=>[k,'2b3909dbc97b1747d572c243b149e763dad0122482935e6f1e4a0ce09d06112d']));
const value={id:'global',_settingsPatchV1:true,changes,before};
const cmd:SyncCommand={id:'original',workspaceId:'w',actorId:'admin',attempts:1,createdAt:1,retryAt:99,
 status:'rejected',error:'PermanentSyncError: SETTINGS_FIELD_NOT_ALLOWED: 422',
 changes:[{entity:'settings',id:'global',value,expectedVersion:37}]};
test('manual print retry preserves the exact command and concurrency checks',()=>{
 assert.equal(classifyQueueSafety(cmd).allowDiscard,false);
 assert.equal(explainSyncFailure(cmd.error,'settings').kind,'inspect');
 const next=preparePrintRetry(cmd,'admin','w',[cmd]);
 assert.deepEqual(next,{...cmd,status:'pending',retryAt:0,attempts:0,error:undefined});
 assert.equal(cmd.status,'rejected');
});
test('print recovery excludes different actors, workspaces, dependent or unrelated writes',()=>{
 assert.throws(()=>preparePrintRetry(cmd,'other','w',[cmd]));
 assert.throws(()=>preparePrintRetry(cmd,'admin','other',[cmd]));
 assert.throws(()=>preparePrintRetry(cmd,'admin','w',[cmd,{...cmd,id:'second'}]));
 for(const change of [{...cmd.changes[0],value:{...value,changes:{...changes,vatRate:9},before:{...before,vatRate:'a'.repeat(64)}}},
 {...cmd.changes[0],value:{...value,before:{}}},{...cmd.changes[0],entity:'invoices' as const}])
   assert.equal(isRejectedPrintPatch({...cmd,changes:[change]}),false);
 assert.equal(isRejectedPrintPatch({...cmd,error:'SETTINGS_FIELD_CONFLICT: 409'}),false);
 assert.equal(isRejectedPrintPatch({...cmd,status:'pending'}),false);
 assert.equal(isRejectedPrintPatch({...cmd,changes:[...cmd.changes,...cmd.changes]}),false);
});
