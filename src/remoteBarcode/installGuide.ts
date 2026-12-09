/** Installation UX is browser-controlled; never promise an APK download. */
export type ScannerInstallPlatform='ios'|'android'|'other';

export function scannerInstallPlatform(userAgent:string,maxTouchPoints=0):ScannerInstallPlatform {
  const ua=String(userAgent||'');
  if(/iPhone|iPad|iPod/i.test(ua)||
    (/Macintosh/i.test(ua)&&maxTouchPoints>1))return 'ios';
  if(/Android/i.test(ua))return 'android';
  return 'other';
}

export function scannerInstallUrl(origin:string):string {
  try{
    const url=new URL(origin);
    if(url.protocol!=='https:'||url.username||url.password||
       url.pathname!=='/'||url.search||url.hash)return '';
    return new URL('/barcode-remote.html',url.origin).href;
  }catch{return '';}
}

export function scannerAlreadyInstalled(displayModeStandalone:boolean,iosStandalone:boolean):boolean {
  return displayModeStandalone===true||iosStandalone===true;
}
