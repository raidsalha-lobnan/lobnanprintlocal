/**
 * Optional Google Drive OAuth via Google Identity Services.
 * Uses the standard Google Identity Services token flow.
 * Requires a Web OAuth client ID configured by the deployment administrator.
 */
type GoogleTokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};
type GoogleTokenClient = { requestAccessToken: (options?: {prompt?: string}) => void };
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: {
      initTokenClient: (settings: {
        client_id: string;
        scope: string;
        callback: (result: GoogleTokenResponse) => void;
        error_callback?: (result: { type?: string }) => void;
      }) => GoogleTokenClient;
    } } };
  }
}
type DesktopGoogleBridge={
 isElectron?:boolean;
 googleOwnerDriveToken?:(interactive:boolean)=>Promise<{accessToken:string;expiresAt:number}|null>;
};
const nativeBridge=():DesktopGoogleBridge|null=>
  (globalThis as unknown as {electronAPI?:DesktopGoogleBridge}).electronAPI||null;
export function canOfferNativeOwnerConsent():boolean{
 return Boolean(nativeBridge()?.isElectron&&nativeBridge()?.googleOwnerDriveToken);
}
// Short-lived token exists only in this renderer's memory. It is never sent
// to the local PostgreSQL API, written to IndexedDB, or placed in an attachment.
let directAccess: {token:string;expiresAt:number}|null=null;
export function canOfferDirectGoogleConsent():boolean {
  if(typeof window==='undefined')return false;
  if(canOfferNativeOwnerConsent())return true;
  const clientId=String(import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID||'').trim();
  const origin=window.location.origin;
  return Boolean(clientId && (origin.startsWith('https://') ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)));
}
export function activeDirectGoogleToken():string|null{
  if(!canOfferDirectGoogleConsent()||!directAccess||Date.now()>directAccess.expiresAt-60000)
    return null;
  return directAccess.token;
}
export function disconnectDirectGoogle():void{directAccess=null;}
export async function prepareDirectGoogleConsent():Promise<void>{
  if(canOfferDirectGoogleConsent()&&!canOfferNativeOwnerConsent())
    await loadIdentityService();
}
export async function restoreNativeOwnerConsent():Promise<boolean>{
  const bridge=nativeBridge();
  if(!canOfferNativeOwnerConsent()||!bridge?.googleOwnerDriveToken)return false;
  try{
    const grant=await bridge.googleOwnerDriveToken(false);
    if(!grant?.accessToken||grant.expiresAt<Date.now()+60000)return false;
    directAccess={token:grant.accessToken,expiresAt:grant.expiresAt};
    // Caller verifies approved folder before notifying the uploader.
    return true;
  }catch{return false;}
}
let scriptLoad: Promise<void> | null = null;
function loadIdentityService(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!scriptLoad) {
    scriptLoad = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => window.google?.accounts?.oauth2
        ? resolve()
        : reject(new Error('GOOGLE_IDENTITY_SERVICE_UNAVAILABLE'));
      script.onerror = () => reject(new Error('GOOGLE_IDENTITY_SERVICE_LOAD_FAILED'));
      document.head.appendChild(script);
    }).catch(error => {
      scriptLoad = null;
      throw error;
    });
  }
  return scriptLoad;
}
export async function authenticateWithGoogleDrive():
Promise<{ token: string; user: { email: string; displayName: string } }> {
  if(canOfferNativeOwnerConsent()){
    const grant=await nativeBridge()!.googleOwnerDriveToken!(true);
    if(!grant?.accessToken||grant.expiresAt<Date.now()+60000)
      throw new Error('GOOGLE_OWNER_DESKTOP_GRANT_NOT_READY');
    directAccess={token:grant.accessToken,expiresAt:grant.expiresAt};
    return {token:grant.accessToken,user:{email:'lobnanprint@gmail.com',displayName:''}};
  }
  const clientId = import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId || typeof clientId !== 'string') {
    throw new Error('DIRECT_GOOGLE_WEB_OAUTH_CLIENT_NOT_CONFIGURED');
  }
  if (!canOfferDirectGoogleConsent()) throw new Error('DIRECT_GOOGLE_REQUIRES_AUTHORIZED_WEB_ORIGIN');
  if (typeof window === 'undefined') throw new Error('GOOGLE_OAUTH_REQUIRES_BROWSER');
  await loadIdentityService();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) throw new Error('GOOGLE_IDENTITY_SERVICE_UNAVAILABLE');
  let grantDurationSeconds=3600;
  const token = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email',
      callback: result => {
        if (result.error || !result.access_token) reject(
          new Error(result.error_description || result.error || 'GOOGLE_OAUTH_NO_ACCESS_TOKEN')
        );
        else {
          grantDurationSeconds=Math.max(60,Number(result.expires_in)||3600);
          resolve(result.access_token);
        }
      },
      error_callback: result => reject(
        new Error('GOOGLE_OAUTH_' + (result.type || 'POPUP_ERROR'))
      )
    });
    client.requestAccessToken({ prompt: 'consent' });
  });
  // The original must land in the proprietor's designated Google account,
  // not a technician's unrelated personal Drive. Never publish a completed
  // attachment or retain the OAuth token on the wrong account.
  try {
    const response=await fetch('https://www.googleapis.com/oauth2/v3/userinfo',{
      headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'
    });
    if(!response.ok)throw new Error('GOOGLE_OWNER_IDENTITY_UNVERIFIED');
    const profile=await response.json() as {email?:string;email_verified?:boolean;name?:string};
    if(profile.email_verified!==true ||
      String(profile.email||'').toLowerCase()!=='lobnanprint@gmail.com')
      throw new Error('GOOGLE_ACCOUNT_MUST_BE_LOBNANPRINT');
    directAccess={token,expiresAt:Date.now()+grantDurationSeconds*1000};
    return {token,user:{email:'lobnanprint@gmail.com',displayName:String(profile.name||'')}};
  } catch(error) {
    disconnectDirectGoogle();
    throw error;
  }
}
