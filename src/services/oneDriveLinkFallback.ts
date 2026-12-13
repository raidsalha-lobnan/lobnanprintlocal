/**
 * Only authentication-related OneDrive failures should open Microsoft's
 * consent screen. Incorrect URLs, unsafe redirects, oversized or corrupt
 * files must keep their own errors instead of triggering extra permissions.
 */
export function requiresOneDriveSignIn(error:unknown):boolean{
  const message=error instanceof Error?error.message:String(error??'');
  return [
    'ONEDRIVE_SHARE_HTTP_401',
    'ONEDRIVE_SHARE_HTTP_403',
    'ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX',
    'ONEDRIVE_SHARE_AUTH_REQUIRED'
  ].some(code=>message.includes(code));
}
