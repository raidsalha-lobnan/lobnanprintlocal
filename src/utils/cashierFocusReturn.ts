/**
 * Return focus after a cashier dialog closes, without restoring a removed,
 * disabled, invisible or modal-owned input. No financial state is changed.
 */
export function eligibleCashierField(root: HTMLElement|null, el: HTMLElement|null): el is HTMLElement {
  return !!root&&!!el&&root.contains(el) && el.isConnected&&el.getClientRects().length>0&&
    !el.matches(':disabled,[readonly]')&&!el.closest('[inert],[aria-hidden="true"]');
}
export function chooseCashierReturnField(
  root:HTMLElement|null,
  options:{
    barcodeHandMode:boolean;
    barcode:HTMLElement|null;
    previous:HTMLElement|null;
    rowFields:readonly (HTMLElement|null)[];
    firstItem:HTMLElement|null;
    customer:HTMLElement|null;
  }
):HTMLElement|null {
  const candidates=options.barcodeHandMode
    ? [options.barcode,options.previous,...options.rowFields,options.firstItem,options.customer]
    : [options.previous,...options.rowFields,options.firstItem,options.barcode,options.customer];
  return candidates.find(candidate=>eligibleCashierField(root,candidate))||null;
}
export function cashierReturnAllowed(args:{
  foreground:boolean;
  modalOpen:boolean;
  posting:boolean;
}):boolean {
  return args.foreground&&!args.modalOpen&&!args.posting;
}

// A pause to read a price or note is not permission to leave the editor.
export function barcodeIdleAllowed(active:Element|null){
  return !active?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[data-pos-daily-invoices]');
}

// Wait for React to mount the next field, but abandon a stale handoff on
// subsequent input, navigation, a new modal, or another field taking focus.
export function scheduleCashierFocus(root:{current:HTMLElement|null},move:()=>void,delay:number){
  const panel=root.current,origin=document.activeElement;
  if(!panel)return;
  const controller=new AbortController();
  const stop=()=>controller.abort();
  for(const event of ['pointerdown','keydown','beforeinput','compositionstart','focusin']){
    document.addEventListener(event,stop,{capture:true,signal:controller.signal});
  }
  window.addEventListener('blur',stop,{signal:controller.signal});
  setTimeout(()=>{
    if(controller.signal.aborted)return;
    stop();
    if(!panel.isConnected||root.current!==panel||!document.hasFocus()||
       (document.activeElement!==origin&&document.activeElement!==document.body)||
       document.querySelector('dialog[open],[aria-modal="true"],[data-receipt-voucher-modal="true"],[data-payment-voucher-modal="true"],.account-transfer-overlay'))return;
    move();
  },delay);
}
