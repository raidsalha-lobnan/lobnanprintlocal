import {spawn} from 'node:child_process';
import {InputError} from './sync-domain.mjs';

// This requests the already-approved Windows hourly task. Task Scheduler owns
// pg_dump and rclone upload; do not start a second unaudited backup worker.
const task='Lobnan Hourly PostgreSQL Backup';
export function windowsHourlyBackupDispatcher({spawnProcess=spawn,
  platform=process.platform,now=()=>Date.now()}={}){
  let running=false,lastAccepted=0;
  return {
    async request(){
      if(platform!=='win32')throw new InputError('WINDOWS_BACKUP_TASK_UNAVAILABLE',503);
      if(running)throw new InputError('BACKUP_DISPATCH_IN_PROGRESS',429);
      if(lastAccepted&&now()-lastAccepted<120_000)
        throw new InputError('BACKUP_DISPATCH_RATE_LIMIT',429);
      running=true;
      try{
        await new Promise((resolve,reject)=>{
          const child=spawnProcess('schtasks.exe',['/Run','/TN',task],{
            windowsHide:true,stdio:['ignore','ignore','ignore']
          });
          const guard=setTimeout(()=>{
            child.kill?.();
            reject(new InputError('BACKUP_SCHEDULER_TIMEOUT',503));
          },12000);
          guard.unref?.();
          let settled=false;
          const done=(err)=>{
            if(settled)return;
            settled=true;clearTimeout(guard);
            err?reject(err):resolve();
          };
          child.on('error',()=>done(new InputError('BACKUP_SCHEDULER_UNAVAILABLE',503)));
          child.on('close',code=>done(code===0?null:
            new InputError('BACKUP_SCHEDULER_TASK_NOT_ACCEPTED',503)));
        });
        lastAccepted=now();
        return {accepted:true,operation:'windows-hourly-postgresql-backup'};
      }finally{running=false;}
    }
  };
}
