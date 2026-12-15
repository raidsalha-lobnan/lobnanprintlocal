import {checkSyncHealth,type SyncHealthStatus} from './syncHealthCheck';

/**
 * Validate a NEW API address without changing the active connection.
 * This check is deliberately credential-free: existing PostgreSQL session
 * tokens must never be forwarded to an untrusted operator-entered origin.
 */
export function normalizeCandidateServerOrigin(input:string):string{
  const text=input.trim();
  let parsed:URL;
  try { parsed=new URL(text); }
  catch { throw new Error('SERVER_ADDRESS_INVALID'); }
  if(parsed.protocol!=='https:' ||
     !parsed.hostname ||
     parsed.username||parsed.password||
     parsed.search||parsed.hash||
     parsed.pathname!=='/' ||
     parsed.origin==='null')
    throw new Error('SERVER_ADDRESS_MUST_BE_HTTPS_ORIGIN');
  return parsed.origin;
}

export type ServerCandidatePreflight=Readonly<{
  origin:string;
  status:SyncHealthStatus;
  safeForCutover:false;
}>;

/**
 * A healthy response checks network + SQL reachability and workspace name
 * ONLY. It does not establish that this is the same database, authenticate
 * the operator, or prove that all devices' outboxes are empty.
 * Therefore a candidate is NEVER applied automatically.
 */
export async function inspectServerCandidate(
  input:string,
  request:typeof fetch=fetch
):Promise<ServerCandidatePreflight>{
  const origin=normalizeCandidateServerOrigin(input);
  const status=await checkSyncHealth(origin,request);
  return {origin,status,safeForCutover:false};
}
