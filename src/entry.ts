/**
 * Isolated HTML entry selector. Hosts and cached PWA shells occasionally
 * return accounting index.html for the public phone scanner deep link.
 * A phone capability must NEVER enter the accounting login UI.
 *
 * This bootstrap intentionally does not statically import the accounting
 * application. The scanner only loads its small, independent bundle.
 */
export function isRemoteBarcodeLaunch(pathname:string,hash:string):boolean {
  const route=pathname==='/barcode-remote.html'||pathname==='/barcode-scanner';
  if(route)return true;
  const fragment=new URLSearchParams(hash.startsWith('#')?hash.slice(1):hash);
  const pair=fragment.get('pair')||'';
  const api=fragment.get('api')||'';
  if(!/^[A-Za-z0-9_-]{24,110}$/.test(pair))return false;
  let validApi=false;
  try{
    const url=new URL(api);
    validApi=url.protocol==='https:'&&!url.username&&!url.password&&
      !url.search&&!url.hash&&url.pathname==='/';
  }catch{}
  return validApi&&(pathname==='/'||pathname==='/index.html');
}
export function ensureRemoteScannerRoot(doc:Document):void {
  const accountingRoot=doc.getElementById('root');
  if(accountingRoot)accountingRoot.remove();
  if(!doc.getElementById('remote-barcode-root')){
    const root=doc.createElement('div');
    root.id='remote-barcode-root';
    doc.body.appendChild(root);
  }
}
if(typeof window!=='undefined'){
  if(isRemoteBarcodeLaunch(window.location.pathname,window.location.hash)){
    ensureRemoteScannerRoot(document);
    // Frontend served as SPA fallback, but a phone QR is still handled by its
    // dedicated public camera UI, not the private accounting login screen.
    void import('./remoteBarcode/main');
  }else{
    void import('./main');
  }
}
