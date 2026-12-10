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
