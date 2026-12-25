import serverLocation from '../config/serverLocation.cjs';
import {TELEGRAM_CLOUD_SECRET_HEADER,matchesCloudSecret,validCloudSecret,routeCloudTelegramUpdate,probeCloudRelay} from '../local-server/telegram-cloud-webhook.mjs';

// Vercel hosts the static application only. PostgreSQL stays on the owner's server.
// Google consent can return via Vercel because public zrok GET requests show an
// interstitial unless the trusted reverse proxy supplies skip_zrok_interstitial.
// Never exchange/store Google OAuth tokens here: only the authenticated owner's
// server holds the PKCE verifier, single-use state, refresh token and crypt keys.
const CALLBACK='/api/v1/drive/oauth/callback';
const API_FALLBACK=serverLocation.apiOrigin;

function finish(res,status,message) {
  res.statusCode=status;
  res.setHeader('Content-Type','text/plain; charset=utf-8');
  res.end(message);
}

export async function relayGoogleDriveCallback(req,res,{
  fetcher=fetch,
  apiBase=process.env.GOOGLE_OAUTH_UPSTREAM_API_URL||API_FALLBACK
}={}){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  if(req.method!=='GET'){
    res.setHeader('Allow','GET');
    return finish(res,405,'Method not allowed');
  }
  let url,upstream;
  try{
    url=new URL(req.url,'https://app.invalid');
    upstream=new URL(String(apiBase));
    if(url.pathname!==CALLBACK||upstream.protocol!=='https:'||
      upstream.username||upstream.password||upstream.search||upstream.hash||
      upstream.pathname!=='/')
      return finish(res,400,'Invalid callback configuration');
  }catch{return finish(res,400,'Invalid callback configuration');}
  const state=url.searchParams.get('state');
  const code=url.searchParams.get('code');
  const error=url.searchParams.get('error');
  if(typeof state!=='string'||!/^lbr_[a-zA-Z0-9_-]{35,100}$/.test(state)||
    (!code&&!error)||(code&&(!error&&
      (code.length<4||code.length>4096||Array.from(code).some(ch=>ch.charCodeAt(0)<32))))||
    (error&&(!/^[a-zA-Z0-9_]{3,80}$/.test(error)||code)))
    return finish(res,400,'Invalid consent response');
  const target=new URL(CALLBACK,upstream);
  target.searchParams.set('state',state);
  if(code)target.searchParams.set('code',code);
  else target.searchParams.set('error',error);
  try{
    const reply=await fetcher(target.href,{
      method:'GET',headers:{skip_zrok_interstitial:'1',Accept:'text/html'},
      redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(90_000)
    });
    if(reply.status!==303)
      return finish(res,502,'Google consent could not be confirmed by the program server');
    const location=reply.headers.get('location');
    const destination=new URL(location);
    if(destination.protocol!=='https:'||destination.username||destination.password||
       destination.hash)
      return finish(res,502,'Unsafe consent return destination');
    res.statusCode=303;
    res.setHeader('Location',destination.href);
    return res.end();
  }catch{
    return finish(res,502,'Program server unavailable to complete Google consent');
  }
}


export async function telegramCloudWebhook(req,res,{
  secret=process.env.TELEGRAM_WEBHOOK_SECRET,fetcher=fetch
}={}){
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({ok:false});}
  if(!validCloudSecret(secret))return res.status(503).json({ok:false});
  if(!matchesCloudSecret(req.headers?.[TELEGRAM_CLOUD_SECRET_HEADER],secret))
    return res.status(403).json({ok:false});
  let body;
  try{
    const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
    if(!raw||Buffer.byteLength(raw)>65536)return res.status(400).json({ok:false});
    body=JSON.parse(raw);
  }catch{return res.status(400).json({ok:false});}
  // The server verifies authenticated deployment before switching off polling.
  if(body?.probe==='telegram-cloud-v1'){
    // Verify the entire Vercel-to-private-server path before installing a
    // webhook; matching environment variables alone do not prove delivery.
    const reachable=await probeCloudRelay({fetcher,origin:API_FALLBACK,secret});
    return res.status(reachable?200:503).json({ok:reachable,transport:'telegram-cloud-v1'});
  }
  const result=await routeCloudTelegramUpdate(body,{fetcher,origin:API_FALLBACK,secret});
  return res.status(200).json(result);
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');

  if(req.url?.split('?')[0]==='/api/telegram/webhook')return telegramCloudWebhook(req,res);

  if(req.url?.split('?')[0]===CALLBACK)
    return relayGoogleDriveCallback(req,res);

  if(req.method==='GET'&&req.url?.split('?')[0]==='/api/app-version'){
    return res.status(200).json({
      version:process.env.VERCEL_GIT_COMMIT_SHA||process.env.VERCEL_DEPLOYMENT_ID||'1.0.0',
      storage:'local-postgresql',syncApi:'external'
    });
  }

  // Never claim a committed financial write from a stateless function.
  res.setHeader('Allow','GET');
  return res.status(503).json({
    ok:false,code:'POSTGRES_SYNC_API_REQUIRED',
    message:'خادم Vercel لا يحفظ البيانات. يجب الاتصال بخادم PostgreSQL المحلي عبر جسر HTTPS الموثق.'
  });
}
