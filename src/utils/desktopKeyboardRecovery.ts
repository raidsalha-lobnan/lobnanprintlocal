/** Recover Electron's native keyboard ownership after synchronous dialogs
 * and print completion. Do not alter their return values or financial actions.
 * Never steal focus from a newly opened form, another application, or a modal.
 */
type KeyboardBridge={isElectron?:boolean;restoreKeyboardFocus?:()=>Promise<boolean>};
const editable='input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="file"]),textarea,select,[contenteditable="true"]';
export function installDesktopKeyboardRecovery(){
 const bridge=(globalThis as unknown as {electronAPI?:KeyboardBridge}).electronAPI;
 if(!bridge?.isElectron||!bridge.restoreKeyboardFocus)return;
 let lastField:HTMLElement|null=null;
 let generation=0;
 const canFocus=(el:HTMLElement|null):el is HTMLElement=>!!el&&el.isConnected&&el.getClientRects().length>0&&!el.matches(':disabled,[readonly]')&&!el.closest('[inert],[aria-hidden="true"]');
 document.addEventListener('focusin',event=>{
  generation++; // Cancel any pending recovery when the user focuses another control.
  if(event.target instanceof HTMLElement&&event.target.matches(editable)&&canFocus(event.target))lastField=event.target;
 });
 // Native Chromium keyboard ownership can be lost after a Windows modal.
 // Recover on an actual user gesture, not a timer that steals the DOM caret.
 document.addEventListener('pointerdown',event=>{
  generation++;
  const target=event.target;
  if(!(target instanceof HTMLElement))return;
  const field=target.closest<HTMLElement>(editable);
  if(!canFocus(field))return;
  void bridge.restoreKeyboardFocus?.().catch(()=>{});
 },true);
 const recover=(previous:HTMLElement|null,trigger:HTMLElement|null)=>{
  const attempt=++generation;
  requestAnimationFrame(()=>{
   if(attempt!==generation)return;
   void bridge.restoreKeyboardFocus?.().then(ok=>{
    if(!ok||attempt!==generation||!document.hasFocus())return;
    const active=document.activeElement;
    if(active instanceof HTMLElement&&active.matches(editable)&&canFocus(active))return;
    // Respect a newly focused button/control and do not focus behind a modal.
    if(active!==trigger&&active!==document.body&&active!==document.documentElement&&active!==null)return;
    const modal=document.querySelector('[aria-modal="true"]');
    if(canFocus(previous)&&(!modal||modal.contains(previous)))previous.focus({preventScroll:true});
   }).catch(()=>{});
  });
 };
 const originalAlert=window.alert.bind(window);
 const originalConfirm=window.confirm.bind(window);
 window.alert=(message?:any)=>{
  const trigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const field=trigger?.matches(editable)?trigger:lastField;
  try{originalAlert(message);}finally{recover(field,trigger);}
 };
 window.confirm=(message?:string)=>{
  const trigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const field=trigger?.matches(editable)?trigger:lastField;
  try{return originalConfirm(message);}finally{recover(field,trigger);}
 };
 window.addEventListener('afterprint',()=>recover(lastField,null));
 window.addEventListener('focus',()=>recover(lastField,null));
}
