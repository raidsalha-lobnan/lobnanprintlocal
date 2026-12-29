import type {AccountBootstrapProgress} from './accountBootstrapPages';
import {holdBackgroundActor} from './backgroundSyncHandoff';
import {registerLocalRepositoryWriter} from '../services/localRepositoryWrites';
import {createCanonicalDataRuntime,matchingLocalDirectory,readOwnedLegacyCommands} from '../data/dataRuntime';
import type {EntityName,JsonObject} from './types';
import type {SystemUser} from '../types';
import {secureLoginEnabled,getCurrentSessionActorId,getCurrentSessionToken,getCurrentSessionProfile,invalidateSession,sameAccess,sameRoleAccess,waitForLoginCheck} from '../services/secureAuth';

export type AccountStartupPhase='local-cache'|'permissions'|'initial-download'|'projection';
type StartupOptions={onProgress?:(phase:AccountStartupPhase)=>void;onDownloadProgress?:(value:AccountBootstrapProgress)=>void;deferBackgroundWork?:boolean};
/** New database is intentionally isolated from historical old cloud IndexedDB queues. */
export async function createUnifiedDataLayer(workspaceId:string,options:StartupOptions={}){
  options.onProgress?.('local-cache');
  const background=await holdBackgroundActor();
  const runtime=await createCanonicalDataRuntime(workspaceId).catch(async error=>{await background.release().catch(()=>{});throw error;});
  const {local,remote,coordinator,repository,commandBus,operations}=runtime;
  // Best-effort protection against browser quota eviction. This does not
  // override private-mode deletion or explicit clearing of site storage.
  if(typeof navigator!=='undefined' && navigator.storage?.persist){
    void navigator.storage.persist().catch(error=>{
      console.warn('Persistent browser storage request unavailable',error);
    });
  }
  // Every supported UI record write is durably queued in IndexedDB, then synced to PostgreSQL.
  const supported=new Set<string>([
    'invoices','parties','inventory','vouchers','purchases','purchaseReturns','salesReturns',
    'accounts','treasuries','treasuryTransactions','employees','employeeAdvances',
    'employeeDeductions','employeeIncentives','payrollSheets','journalEntries','expenses',
    'stockMovements','printOrders','debtClearings','cheques','chequeActions','companies','branches','warehouses',
    'warehouseOperations','roles','users','dailyEntrySheets','settings']);
  const unregister=registerLocalRepositoryWriter(async(operation,ref,payload,options)=>{
    const segments=String(ref?.path||'').split('/');
    if(segments.length!==2)return false;
    const entity=segments[0]==='journals'?'journalEntries':segments[0];
    if(!supported.has(entity))return false;
    const id=segments[1];
    if(!id)throw new Error('Missing stable record identity');
    // Existing legacy UI writes now enter the shared business command boundary.
    // The bus saves locally first; the coordinator handles server approval later.
    if(operation==='delete') {
      await commandBus.execute({type:'record.delete',entity:entity as EntityName,id});
    } else {
      if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('Invalid payload');
      await commandBus.execute({
        type:'record.save',entity:entity as EntityName,id,
        value:payload as JsonObject,merge:options?.merge
      });
    }
    return true;
  });
  let stopped=false;
  let disposeVerification=()=>{};
  let startBackgroundWork=()=>{};
  try {
    let status=await local.bootstrapStatus();
    // A historic browser can retain thousands of SQL-proven records, a
    // replay cursor and two authenticated same-user identity proofs while
    // missing ONLY the authoritativeBootstrap metadata marker. Recover that
    // marker atomically; never reset IndexedDB, replace records, or drain
    // the outbox to fix startup.
    if(status==='existing-data' && secureLoginEnabled()){
      const actor=getCurrentSessionActorId();
      if(actor && await local.repairVerifiedBootstrapMetadata(actor)){
        status='initialized';
        console.info('Verified offline cache metadata restored without changing records or outbox');
      }
    }
    // Read-only startup evidence: this lets an operator distinguish a lost
    // browser database from ordinary IndexedDB rehydration after an F5 refresh.
    try {
      sessionStorage.setItem('lobnan_accounting_boot_source_v1',JSON.stringify({
        source:status==='empty'?'postgres-initial':status==='initialized'?'indexeddb-cache':'indexeddb-review',
        at:new Date().toISOString()
      }));
    } catch { /* Browsers may disable session storage. */ }
    options.onProgress?.('permissions');
    const actor=getCurrentSessionActorId();
    const accountRefresh=secureLoginEnabled()&&status!=='empty'&&
      (!(await local.canOpenVerifiedOfflineCache(actor))||
       !(await matchingLocalDirectory(local,getCurrentSessionProfile())));
    if(status==='empty'||accountRefresh) {
      options.onProgress?.('initial-download');
      // Never upload historical device localStorage or retired cloud cache automatically.
      const snapshot=secureLoginEnabled()?await remote.fetchAccountBootstrap(options.onDownloadProgress):await remote.fetchAuthoritativeBootstrap();
      if(secureLoginEnabled()){
        const legacy=status==='empty'?await readOwnedLegacyCommands(actor,snapshot.records):[];
        await local.initializeAuthorizedAccountSnapshot(snapshot.records,snapshot.cursor,legacy,accountRefresh);
      }else await local.initializeAuthoritativeSnapshot(snapshot.records,snapshot.cursor);
      status='initialized';
    } else if(status==='existing-data' && !(await local.cursor())) {
      localStorage.setItem('lobnan_postgres_reconciliation_required','true');
      throw new Error('EXISTING_LOCAL_DATA_REQUIRES_RECONCILIATION');
    } else {
      // Device already has an authoritative snapshot and durable event cursor.
      // DO NOT download the whole database again on every launch. The sync
      // coordinator resumes from this cursor and pulls incremental events,
      // preserving local records, financial outbox and pending user changes.
      // Full refresh remains an explicit read-only repair workflow only.
      const cursor=await local.cursor();
      if(!cursor)throw new Error('EXISTING_LOCAL_DATA_REQUIRES_RECONCILIATION');
    }
    // The old global migration gate must remain for an unbootstrapped device.
    // Once a valid PostgreSQL cursor exists, it is safe to resume the durable
    // outbox with its original command IDs (idempotent server receipts).
    // Do not let a past local acknowledgement failure freeze every other item.
    const confirmedCursor=await local.cursor();
    if(confirmedCursor &&
       Number.isSafeInteger(confirmedCursor.sequence) &&
       confirmedCursor.sequence>=0 &&
       localStorage.getItem('lobnan_postgres_reconciliation_required')==='true'){
      localStorage.removeItem('lobnan_postgres_reconciliation_required');
    }
    // The incremental event cursor cannot supply pre-existing directory rows
    // when this browser was previously bootstrapped under a narrower role.
    // Fetch ONLY the authorized user/role directory, not the entire ledger.
    // Offline users keep the existing local directory without mutation.
    const actorId=getCurrentSessionActorId();
    const directoryKey='lobnan_verified_directory_'+workspaceId;
    if(secureLoginEnabled()&&!actorId)throw new Error('SESSION_LOGIN_REQUIRED');
    const syncDirectory=async()=>{
      if(!secureLoginEnabled()||!actorId||stopped)return;
      await waitForLoginCheck();
      const token=getCurrentSessionToken();
      if(stopped||!token||actorId!==getCurrentSessionActorId())throw Error('SESSION_LOGIN_REQUIRED');
      const directory=await remote.fetchAuthorizedDirectory();
      if(stopped||actorId!==getCurrentSessionActorId()||token!==getCurrentSessionToken())
        throw new Error('SESSION_CHANGED_DURING_DIRECTORY_REFRESH');
      const profile=getCurrentSessionProfile();
      const person=directory.records.find(r=>r.entity==='users'&&r.id===actorId)?.value;
      const role=directory.records.find(r=>r.entity==='roles'&&r.id===profile?.roleId)?.value;
      if(!profile||!role?.permissions||!sameAccess(profile,person as unknown as SystemUser)){
        await local.markAccountScopeRefreshRequired();
        invalidateSession(token);
        throw Error('SESSION_ACCESS_CHANGED');
      }
      const cached=await local.listVisibleByKeys([{entity:'roles',id:profile.roleId}]);
      if(!sameRoleAccess(cached['roles\u001f'+profile.roleId]?.value,role)){
        await local.markAccountScopeRefreshRequired();
        invalidateSession(token);
        throw Error('SESSION_ACCESS_CHANGED');
      }
      await local.refreshAuthorizedDirectory(directory.records,getCurrentSessionActorId());
      try{sessionStorage.setItem(directoryKey,actorId)}catch{ /* optional session hint */ }
      await background.drain();
      await background.reconcile(local).catch(()=>console.warn('BACKGROUND_RECEIPT_HANDOFF_DEFERRED'));
    };
    // A valid PostgreSQL-cached, SAME-user IndexedDB is fully functional
    // without the internet. Do not await a network directory fetch (which may
    // hang until timeout) BEFORE offering the POS its durable local writer.
    // SessionStorage is NOT identity evidence. The durable, dual-actor
    // SQL-proven IDB proof also works after the browser fully reopens offline.
    const verifiedCachedActor=status==='initialized'&&!!actorId&&
      await local.canOpenVerifiedOfflineCache(actorId)&&
      await matchingLocalDirectory(local,getCurrentSessionProfile());
    if(secureLoginEnabled() && !verifiedCachedActor){
      // A new device or another actor MUST revalidate its access online.
      // Never reveal a different user's cached financial/HR directory when
      // the gateway cannot be reached.
      await syncDirectory();
    }
    if(!verifiedCachedActor){
      startBackgroundWork=()=>{
        if(!stopped&&actorId===getCurrentSessionActorId())void coordinator.start().catch(()=>{});
      };
    }else{
      // A local unlock can accept durable writes immediately. Keep the
      // outbox paused until the server verifies the same active user and role.
      let busy=false,started=false;
      let retry:ReturnType<typeof setTimeout>|undefined;
      const count=()=>{if(!started)void coordinator.refreshCounts().catch(()=>{});};
      const unsubscribe=local.subscribe(count);
      const verify=()=>{
        if(stopped||busy||actorId!==getCurrentSessionActorId())return;
        clearTimeout(retry);
        if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
        busy=true;
        void syncDirectory().then(async()=>{
          if(stopped||actorId!==getCurrentSessionActorId()||!getCurrentSessionProfile())return;
          if(!started){await coordinator.start();started=true;unsubscribe();}
          else coordinator.requestSync();
        }).catch(()=>{
          if(!stopped&&actorId===getCurrentSessionActorId())retry=setTimeout(verify,20000);
        }).finally(()=>{busy=false;});
      };
      let activated=false;
      startBackgroundWork=()=>{
        if(activated||stopped)return;
        activated=true;
        if(typeof window!=='undefined')window.addEventListener('online',verify);
        count();verify();
      };
      disposeVerification=()=>{
        unsubscribe();
        clearTimeout(retry);
        if(typeof window!=='undefined')window.removeEventListener('online',verify);
      };
    }
    options.onProgress?.('projection');
    if(!options.deferBackgroundWork)startBackgroundWork();
  }catch(error){
    unregister();
    // An unsuccessful bootstrap previously leaked its IndexedDB connection,
    // BroadcastChannel and coordinator instance. Repeated startup attempts
    // must use fresh, explicitly cleaned-up resources, never a second writer.
    coordinator.stop();
    void local.close().catch(closeError => {
      console.warn('Unable to close failed repository startup', closeError);
    }).finally(()=>background.release().catch(()=>{}));
    console.error('Local server initialization failed; no hidden legacy cloud fallback',error);
    throw error;
  }
  return {repository,commandBus,operations,coordinator,local,remote,stop:()=>{
    stopped=true;
    disposeVerification();
    unregister();
    coordinator.stop();
    void local.close().catch(closeError => {
      console.warn('Unable to close stopped repository', closeError);
    }).finally(()=>background.release().catch(()=>{}));
  },startBackgroundWork};
}
