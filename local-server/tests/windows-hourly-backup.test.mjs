import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {windowsHourlyBackupDispatcher} from '../windows-hourly-backup.mjs';

test('only the approved hourly Windows Task Scheduler job may be requested',async()=>{
 let launched=[];
 const spawnProcess=(exe,args,options)=>{
  launched.push({exe,args,options});
  const child=new EventEmitter();
  process.nextTick(()=>child.emit('close',0));
  return child;
 };
 let now=100000;
 const task=windowsHourlyBackupDispatcher({spawnProcess,platform:'win32',now:()=>now});
 const result=await task.request();
 assert.equal(result.accepted,true);
 assert.equal(result.operation,'windows-hourly-postgresql-backup');
 assert.equal(launched[0].exe,'schtasks.exe');
 assert.deepEqual(launched[0].args,['/Run','/TN','Lobnan Hourly PostgreSQL Backup']);
 assert.equal(launched[0].options.windowsHide,true);
 await assert.rejects(task.request(),/BACKUP_DISPATCH_RATE_LIMIT/);
 now+=121000;
 assert.equal((await task.request()).accepted,true);
});
test('manual backup cannot claim acceptance on other platforms or scheduler failure',async()=>{
 const missing=windowsHourlyBackupDispatcher({platform:'linux'});
 await assert.rejects(missing.request(),/WINDOWS_BACKUP_TASK_UNAVAILABLE/);
 const failing=windowsHourlyBackupDispatcher({platform:'win32',spawnProcess:()=>{
  const child=new EventEmitter();
  process.nextTick(()=>child.emit('close',1));
  return child;
 }});
 await assert.rejects(failing.request(),/BACKUP_SCHEDULER_TASK_NOT_ACCEPTED/);
});
