/**
 * Runtime scanner-host discovery. Never hardcode an accounting deployment URL.
 * Only expose QR pairing capabilities to a verified HTTPS scanner page.
 */
export const SCANNER_PAGE_PATH='/barcode-remote.html';
export const SCANNER_ORIGIN_SETTING='lobnan_barcode_scanner_origin_v2';

export function normalizeScannerOrigin(value:unknown):string|null {
  if(typeof value!=='string'||value.length>2048)return null;
  try{
    const url=new URL(value.trim());
    if(url.protocol!=='https:' || !url.hostname || url.username || url.password ||
       url.search || url.hash || url.pathname!=='/' ||
       url.hostname.endsWith('.') || url.hostname==='0.0.0.0')return null;
    return url.origin;
  }catch{return null;}
}

/** Prefer operator-pinned domain, then this HTTPS origin, env and API config. */
export function scannerOriginCandidates({
  saved='',current='',configured='',serverOrigins=[]
}:{
  saved?:string;current?:string;configured?:string;serverOrigins?:readonly string[];
}):string[] {
  const candidates=[saved,current,configured,...serverOrigins];
  return [...new Set(candidates.map(normalizeScannerOrigin)
    .filter((value):value is string=>Boolean(value)))].slice(0,12);
}
/**
 * Older API servers may omit the optional authorized origins list.
 * Newer servers can positively confirm that a verified scanner frontend is
 * permitted to send browser requests to the synchronization API.
 */
export function scannerHostAuthorizedByServer(
  origin:string,allowedOrigins:readonly string[]|undefined
):boolean {
  if(!Array.isArray(allowedOrigins))return true; // backward-compatible API
  const normalized=normalizeScannerOrigin(origin);
  return Boolean(normalized)&&scannerOriginCandidates({
    serverOrigins:allowedOrigins
  }).includes(normalized);
}

/**
 * Auto discovery works in both browser and Electron:
 * - user-verified selection remains the first choice
 * - web app uses its actual HTTPS origin
 * - desktop asks the authenticated API for its designated public site
 * - installer environment provides a fallback until the API is upgraded
 *
 * When an API provides an approved-origin list, never probe unapproved hosts.
 * It is ordered so the published primary site precedes permitted alternates.
 */
export function scannerAutoCandidates({
  saved='',current='',configured='',serverPreferred='',serverOrigins
}:{
  saved?:string;current?:string;configured?:string;
  serverPreferred?:string;serverOrigins?:readonly string[];
}):string[] {
  const serverList=scannerOriginCandidates({serverOrigins:serverOrigins||[]});
  const serverPrimary=normalizeScannerOrigin(serverPreferred)||serverList[0]||'';
  const candidates=scannerOriginCandidates({
    saved,current,
    configured:serverPrimary,
    serverOrigins:[configured,...serverList]
  });
  return Array.isArray(serverOrigins)
    ?candidates.filter(origin=>serverList.includes(origin))
    :candidates;
}

export function scannerHostPage(origin:string):string {
  const safe=normalizeScannerOrigin(origin);
  if(!safe)throw new Error('SCANNER_HOST_HTTPS_REQUIRED');
  return safe+SCANNER_PAGE_PATH;
}
export function scannerPairLink(origin:string,pair:string,api:string):string {
  const page=scannerHostPage(origin);
  if(!/^[A-Za-z0-9_-]{24,110}$/.test(pair))throw new Error('SCANNER_PAIR_INVALID');
  const backend=new URL(api);
  if(backend.protocol!=='https:'||backend.username||backend.password||
     backend.search||backend.hash||backend.pathname!=='/')
    throw new Error('SCANNER_API_HTTPS_REQUIRED');
  const fragment=new URLSearchParams({pair,api:backend.origin});
  return page+'#'+fragment.toString();
}

export type ScannerHostCheck={valid:boolean;reason:string;origin:string};
/** 
 * Probe is public and carries NO session token, barcode data, or credentials.
 * Cross-origin hosts must allow GET of barcode-remote.html with CORS:*.
 * Protects users from Vercel SPA rewrites that return index.html instead.
 */
export async function verifyScannerHost(
  input:string,
  fetcher:typeof fetch=fetch
):Promise<ScannerHostCheck> {
  const origin=normalizeScannerOrigin(input);
  if(!origin)return {valid:false,origin:'',reason:'SCANNER_HOST_HTTPS_REQUIRED'};
  try{
    const url=scannerHostPage(origin)+'?scanner-check=1';
    const response=await fetcher(url,{
      method:'GET',mode:'cors',credentials:'omit',
      redirect:'follow',cache:'no-store',
      signal:AbortSignal.timeout(7000)
    });
    if(!response.ok)return {valid:false,origin,reason:'SCANNER_HOST_HTTP_'+response.status};
    const actual=response.url||url;
    const final=new URL(actual);
    if(final.origin!==origin||final.pathname!==SCANNER_PAGE_PATH)
      return {valid:false,origin,reason:'SCANNER_HOST_REDIRECTED'};
    const type=response.headers.get('content-type')||'';
    if(!type.toLowerCase().includes('text/html'))
      return {valid:false,origin,reason:'SCANNER_HOST_NOT_HTML'};
    const html=(await response.text()).slice(0,120000);
    const scannerRoot=html.includes('id="remote-barcode-root"')&&
      !html.includes('id="root"');
    // Vite/Rollup can name this entry main-<hash>.js even when the HTML
    // input is barcode-remote.html. Verify a real module script within the
    // dedicated scanner document, not a particular generated filename.
    const scannerApp=
      /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["'](?:\/|\.\/)assets\/[^"'\s]+\.js["'])[^>]*>/i.test(html)||
      /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']\/src\/remoteBarcode\/main\.tsx["'])[^>]*>/i.test(html);
    if(scannerRoot&&scannerApp)
      return {valid:true,origin,reason:'SCANNER_HOST_VERIFIED'};

    // Some frontend hosts rewrite a missing standalone HTML entry to their
    // accounting SPA shell. The bootstrap in src/entry.ts intentionally
    // selects the isolated scanner BEFORE the accounting login when this
    // exact pathname is requested. Accept ONLY a shell stamped by that
    // scanner-aware build and containing a real module entry bundle; never
    // accept an unmarked legacy accounting login page as a QR destination.
    const safeFallback=html.includes('name="lobnan-scanner-fallback" content="entry-v1"')&&
      html.includes('id="root"')&&
      /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["'](?:\/|\.\/)assets\/[^"'\s]+\.js["'])[^>]*>/i.test(html);
    if(safeFallback)
      return {valid:true,origin,reason:'SCANNER_HOST_FALLBACK_VERIFIED'};

    return {valid:false,origin,reason:'SCANNER_HOST_ACCOUNTING_APP'};
  }catch {
    return {valid:false,origin,reason:'SCANNER_HOST_FETCH_UNAVAILABLE'};
  }
}
export async function findVerifiedScannerHost(
  candidates:readonly string[],fetcher:typeof fetch=fetch
):Promise<ScannerHostCheck> {
  let reason='SCANNER_HOST_NOT_CONFIGURED';
  for(const origin of scannerOriginCandidates({serverOrigins:candidates})){
    const check=await verifyScannerHost(origin,fetcher);
    if(check.valid)return check;
    reason=check.reason;
  }
  return {valid:false,origin:'',reason};
}
