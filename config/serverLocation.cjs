'use strict';
/**
 * SECURITY: read the one approved Sync API origin from active-server.json.
 * Only the single owner-approved origin may reach Electron's privileged API
 * transport. A URL sent by an untrusted renderer never changes this policy.
 */
const config=require('./active-server.json');
const raw=String(config.apiOrigin||'');
let parsed;
try{parsed=new URL(raw);}catch{throw new Error('SERVER_ORIGIN_CONFIGURATION_INVALID');}
if(parsed.protocol!=='https:'||parsed.username||parsed.password||
   parsed.pathname!=='/'||parsed.search||parsed.hash||
   parsed.origin!==raw||parsed.hostname.length===0)
  throw new Error('SERVER_ORIGIN_MUST_BE_EXACT_HTTPS_ORIGIN');
module.exports=Object.freeze({apiOrigin:parsed.origin});
