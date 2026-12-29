'use strict';
const {contextBridge,ipcRenderer}=require('electron');
// Strictly scoped storage and API bridge; no shell, arbitrary filesystem,
// arbitrary SQL or developer tools are exposed to the React renderer.
contextBridge.exposeInMainWorld('electronAPI',{
 isElectron:true,
 sqliteLocalStorage:true,
 platform:process.platform,
 savePdfDownload:(request)=>ipcRenderer.invoke('lobnan:save-pdf-download',request),
 openPdfForPrint:(request)=>ipcRenderer.invoke('lobnan:open-pdf-for-print',request),
 renderPrintPdf:(request)=>ipcRenderer.invoke('lobnan:render-print-pdf',request),
 getReportA4Preview:()=>ipcRenderer.invoke('lobnan:report-a4-preview'),
 controlWindow:(action)=>ipcRenderer.invoke('lobnan:window-control',action),
 getWindowState:()=>ipcRenderer.invoke('lobnan:window-state'),
 restoreKeyboardFocus:()=>ipcRenderer.invoke('lobnan:restore-keyboard-focus'),
 onWindowState:(handler)=>{
  if(typeof handler!=='function')throw Error('INVALID_WINDOW_LISTENER');
  const listener=(_event,state)=>handler(state);
  ipcRenderer.on('lobnan:window-state',listener);
  return ()=>ipcRenderer.removeListener('lobnan:window-state',listener);
 },
 openDisplaySettings:()=>ipcRenderer.invoke('lobnan:display-menu'),
 listCustomerDisplays:()=>ipcRenderer.invoke('lobnan:customer-display-list'),
 openCustomerDisplay:(targetId,options=null)=>ipcRenderer.invoke('lobnan:customer-display-open',targetId,options),
 closeCustomerDisplay:()=>ipcRenderer.invoke('lobnan:customer-display-close'),
 updateCustomerDisplay:(snapshot)=>ipcRenderer.invoke('lobnan:customer-display-update',snapshot),
 onCustomerDisplayStatus:(handler)=>{
  if(typeof handler!=='function')throw Error('CUSTOMER_DISPLAY_INVALID_LISTENER');
  const listener=(_event,data)=>handler(data);
  ipcRenderer.on('lobnan:customer-display-status',listener);
  return ()=>ipcRenderer.removeListener('lobnan:customer-display-status',listener);
 },
 driveReconnectCapability:()=>ipcRenderer.invoke('lobnan:drive-reconnect-capability'),
 startDriveReconnect:(token,email)=>ipcRenderer.invoke('lobnan:drive-reconnect-start',token,email),
 googleOwnerDriveCapability:()=>ipcRenderer.invoke('lobnan:google-owner-direct-capability'),
 googleOwnerDriveToken:(interactive)=>ipcRenderer.invoke('lobnan:google-owner-direct-token',interactive),
 oneDrivePublicExcel:(url)=>ipcRenderer.invoke('lobnan:onedrive-public-excel',url),
 excelDraftsLoad:()=>ipcRenderer.invoke('lobnan:excel-drafts-load'),
 excelDraftsSave:(request)=>ipcRenderer.invoke('lobnan:excel-drafts-save',request),
 oneDriveLocalState:()=>ipcRenderer.invoke('lobnan:onedrive-local-state'),
 oneDriveLocalPick:()=>ipcRenderer.invoke('lobnan:onedrive-local-pick'),
 oneDriveLocalRead:(options)=>ipcRenderer.invoke('lobnan:onedrive-local-read',options),
 oneDriveLocalDisconnect:()=>ipcRenderer.invoke('lobnan:onedrive-local-disconnect'),
 oneDrivePersonalState:()=>ipcRenderer.invoke('lobnan:onedrive-personal-state'),
 oneDrivePersonalConfigure:(clientId)=>ipcRenderer.invoke('lobnan:onedrive-personal-configure',clientId),
 oneDrivePersonalAuthorize:()=>ipcRenderer.invoke('lobnan:onedrive-personal-authorize'),
 oneDrivePersonalPoll:()=>ipcRenderer.invoke('lobnan:onedrive-personal-poll'),
 oneDrivePersonalFiles:(search)=>ipcRenderer.invoke('lobnan:onedrive-personal-files',search),
 oneDrivePersonalSelect:(itemId)=>ipcRenderer.invoke('lobnan:onedrive-personal-select',itemId),
 oneDrivePersonalRead:(options)=>ipcRenderer.invoke('lobnan:onedrive-personal-read',options),
 oneDrivePersonalReadLink:(options)=>ipcRenderer.invoke('lobnan:onedrive-personal-read-link',options),
 oneDrivePersonalDisconnect:()=>ipcRenderer.invoke('lobnan:onedrive-personal-disconnect'),
 rememberLogin:(credentials)=>ipcRenderer.invoke('lobnan:remember-login',credentials),
 listRememberedLogins:()=>ipcRenderer.invoke('lobnan:list-remembered-logins'),
 readRememberedLogin:(identifier)=>ipcRenderer.invoke('lobnan:read-remembered-login',identifier),
 forgetLogin:(identifier)=>ipcRenderer.invoke('lobnan:forget-login',identifier),
 readOfflineAuth:(key)=>ipcRenderer.invoke('lobnan:read-offline-auth',key),
 writeOfflineAuth:(key,value)=>ipcRenderer.invoke('lobnan:write-offline-auth',key,value),
 getStorageInfo:()=>ipcRenderer.invoke('lobnan:storage-info'),
 backgroundSyncAcquire:(actor)=>ipcRenderer.invoke('lobnan:background-sync-acquire',actor),
 backgroundSyncDrain:(lease)=>ipcRenderer.invoke('lobnan:background-sync-drain',lease),
 backgroundSyncRelease:(lease)=>ipcRenderer.invoke('lobnan:background-sync-release',lease),
 backgroundSyncOutcomes:(lease,token)=>ipcRenderer.invoke('lobnan:background-sync-outcomes',lease,token),
 backgroundSyncStatus:()=>ipcRenderer.invoke('lobnan:background-sync-status'),
 readStoreManifest:(name)=>ipcRenderer.invoke('lobnan:read-store-manifest',name),
 readStores:(name)=>ipcRenderer.invoke('lobnan:read-stores',name),
 writeStores:(name,rows)=>ipcRenderer.invoke('lobnan:write-stores',name,rows),
 readPosAttempt:(key)=>ipcRenderer.invoke('lobnan:read-pos-attempt',key),
 savePosAttempt:(key,value)=>ipcRenderer.invoke('lobnan:save-pos-attempt',key,value),
 deletePosAttempt:(key)=>ipcRenderer.invoke('lobnan:delete-pos-attempt',key),
 syncApiFetch:(request)=>ipcRenderer.invoke('lobnan:sync-api-fetch',request),
 getDesktopUpdateStatus:()=>ipcRenderer.invoke('lobnan:desktop-update-status'),
 checkDesktopUpdate:()=>ipcRenderer.invoke('lobnan:desktop-update-check'),
 restartForDesktopUpdate:()=>ipcRenderer.invoke('lobnan:desktop-update-restart'),
 onDesktopUpdateStatus:(handler)=>{
  if(typeof handler!=='function')throw Error('DESKTOP_UPDATE_INVALID_LISTENER');
  const listener=(_event,status)=>handler(status);
  ipcRenderer.on('lobnan:desktop-update-status',listener);
  return ()=>ipcRenderer.removeListener('lobnan:desktop-update-status',listener);
 }
});
