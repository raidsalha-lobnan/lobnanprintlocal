import {useLayoutEffect,useRef} from 'react';

type DesktopBridge={isElectron?:boolean;restoreKeyboardFocus?:()=>Promise<boolean>};

// The departure dialog and its focused button disappear with the cashier.
// Restore keyboard ownership from the destination, after React commits the tab.
export function useCashierExitFocus(tab:string){
  const previous=useRef(tab);
  const main=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const from=previous.current;
    previous.current=tab;
    const root=main.current;
    if(from!=='pos'||tab==='pos'||!root)return;
    return restoreCashierExitFocus(root);
  },[tab]);
  return main;
}

export function restoreCashierExitFocus(root:HTMLElement){
  const bridge=(window as Window & {electronAPI?:DesktopBridge}).electronAPI;
  let cancelled=false;
  const cancel=()=>{
    cancelled=true;
    window.removeEventListener('focus',restore);
    document.removeEventListener('pointerdown',cancel,true);
    document.removeEventListener('keydown',cancel,true);
  };
  const restore=()=>{
    if(cancelled||!root.isConnected||document.hidden)return;
    if(document.querySelector('dialog[open],[aria-modal="true"],[data-receipt-voucher-modal="true"],[data-payment-voucher-modal="true"],.account-transfer-overlay'))return;
    const active=document.activeElement;
    if(active&&active!==document.body&&active!==document.documentElement&&active!==root)return;
    if(!document.hasFocus())return;
    // Avoid placing unsolicited keystrokes in a financial or editable data field.
    const field=Array.from(root.querySelectorAll<HTMLInputElement>('input[type="search"],input[role="searchbox"]'))
      .find(input=>!input.matches(':disabled,[readonly]')&&input.getClientRects().length>0&&
        !input.closest('[inert],[aria-hidden="true"]')&&getComputedStyle(input).visibility==='visible');
    (field||root).focus({preventScroll:true});
    cancel();
  };
  document.addEventListener('pointerdown',cancel,true);
  document.addEventListener('keydown',cancel,true);
  window.addEventListener('focus',restore,{once:true});
  // The native handler refuses background/minimized windows. A focused DOM
  // field alone does not guarantee the Windows webContents owns the keyboard.
  if(bridge?.isElectron&&bridge.restoreKeyboardFocus&&!document.hidden)
    void bridge.restoreKeyboardFocus().then(ok=>{if(ok)restore();}).catch(()=>{});
  restore(); // A fast first keystroke can arrive before the next paint.
  const frame=requestAnimationFrame(restore);
  return ()=>{
    cancel();
    cancelAnimationFrame(frame);
  };
}
