'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// The display renderer has ZERO access to invoices, storage, authentication,
// printer, network bridge or accounting IPC. It receives plain text/numbers.
contextBridge.exposeInMainWorld('customerDisplayBridge',{
  onSnapshot:(handler)=>{
    if(typeof handler!=='function')throw Error('INVALID_CUSTOMER_DISPLAY_LISTENER');
    ipcRenderer.on('lobnan:customer-display-snapshot',(_event,data)=>handler(data));
  },
  ready:()=>ipcRenderer.send('lobnan:customer-display-ready'),
  close:()=>ipcRenderer.send('lobnan:customer-display-request-close')
});
