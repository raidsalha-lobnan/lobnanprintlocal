type Schedule=(run:()=>void)=>()=>void;
const scheduleIdle:Schedule=(run)=>{
 if(typeof requestIdleCallback==='function'){
  const id=requestIdleCallback(()=>run(),{timeout:1500});
  return ()=>cancelIdleCallback(id);
 }
 const id=setTimeout(run,32);
 return ()=>clearTimeout(id);
};
/** Optional compatibility work only. Real financial writes must never use
 * this queue. Replace repeated versions of a slice, and yield between slices. */
export function createDeferredCompatibilityMirror(schedule:Schedule=scheduleIdle){
 const pending=new Map<string,()=>void>();
 let cancelCallback:(()=>void)|undefined;
 const arm=()=>{
  if(cancelCallback||!pending.size)return;
  cancelCallback=schedule(()=>{
   cancelCallback=undefined;
   const next=pending.entries().next().value as [string,()=>void]|undefined;
   if(!next)return;
   pending.delete(next[0]);
   try{next[1]();}finally{arm();}
  });
 };
 return {
  set(key:string,run:()=>void){pending.set(key,run);arm();},
  delete(key:string){pending.delete(key);if(!pending.size){cancelCallback?.();cancelCallback=undefined;}},
  cancel(){cancelCallback?.();cancelCallback=undefined;pending.clear();}
 };
}
