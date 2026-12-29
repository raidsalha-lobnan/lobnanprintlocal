import {addTraffic} from './server-traffic.mjs';
import {randomUUID} from 'node:crypto';

// One bucket per server process and Pacific calendar day. Replacing the same
// cumulative snapshot also makes a retry after a lost SQL reply idempotent.
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
export const quotaDay=date=>calendar.format(date);
const routes=new Map(Object.entries({
  '/api/v1/bootstrap':'bootstrap','/api/v1/records/manifest':'manifest',
  '/api/v1/bootstrap/manifest':'manifest','/api/v1/bootstrap/records':'bootstrap','/api/v1/bootstrap/scope':'other',
  '/api/v1/events':'events','/api/v1/head':'head','/api/v1/settings/current':'settings',
  '/api/v1/records/resolve':'other','/api/v1/invoices/record':'other',
  '/api/v1/auth/directory':'other','/api/v1/receipts/amendment-context':'other',
  '/api/v1/pos/held':'other','/api/v1/receipts/check':'other','/api/v1/pos/receipts/check':'other'
}));
export function measureRead(path,method,data){
  const source=routes.get(path);
  if(!source||(path==='/api/v1/pos/held'&&method!=='GET'))return null;
  let count=0;
  if(source==='head'||source==='settings')count=1;
  else if(source==='events')count=data.events.reduce((n,e)=>n+e.changes.length,0);
  else count=data.records?.length??data.receipts?.length??data.items?.length??(data.record?1:0);
  return {source,count};
}
const ddl=`CREATE TABLE IF NOT EXISTS sync_daily_reads_v1(
 workspace text NOT NULL, day date NOT NULL, instance uuid NOT NULL,
 first_seen timestamptz NOT NULL, totals jsonb NOT NULL, PRIMARY KEY(workspace,day,instance))`;
const save=`INSERT INTO sync_daily_reads_v1(workspace,day,instance,first_seen,totals)
 VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT(workspace,day,instance)
 DO UPDATE SET totals=excluded.totals,first_seen=excluded.first_seen`;
// Count individual committed changes, including server-generated side effects.
// A replay with the same command ID has no second sync event.
const reportSql=`WITH days AS (
 SELECT $2::date-i AS d FROM generate_series(0,30) AS n(i)
), coverage AS (
 SELECT (SELECT min(day) FROM sync_daily_reads_v1 WHERE workspace=$1 AND (totals->>'requests')::bigint>0) AS first_read,
 (SELECT (created_at AT TIME ZONE 'America/Los_Angeles')::date FROM sync_workspaces WHERE id=$1) AS first_write
), by_entity AS (
 SELECT (e.committed_at AT TIME ZONE 'America/Los_Angeles')::date AS d,
 coalesce(c->>'entity','unknown') AS entity,
 count(*) FILTER (WHERE c->>'value' IS NOT NULL AND c->>'version'='1') AS created,
 count(*) FILTER (WHERE c->>'value' IS NOT NULL AND c->>'version' IS DISTINCT FROM '1') AS updated,
 count(*) FILTER (WHERE c->>'value' IS NULL) AS deleted
 FROM sync_events e CROSS JOIN LATERAL jsonb_array_elements(e.changes) AS t(c)
 WHERE e.workspace=$1 AND e.committed_at >= (($2::date-30)::timestamp AT TIME ZONE 'America/Los_Angeles')
 GROUP BY 1,2
), edits AS (
 SELECT d,sum(created) AS created,sum(updated) AS updated,sum(deleted) AS deleted,
 jsonb_object_agg(entity,jsonb_build_object('created',created,'updated',updated,'deleted',deleted)) AS entities
 FROM by_entity GROUP BY d
), reads AS (
 SELECT day AS d, min(first_seen) FILTER (WHERE (totals->>'requests')::bigint>0) AS started,jsonb_agg(totals) AS buckets
 FROM sync_daily_reads_v1 WHERE workspace=$1 AND day >= $2::date-30 GROUP BY day
)
SELECT to_char(days.d,'YYYY-MM-DD') AS day,started,buckets,created,updated,deleted,entities,
 days.d>first_read AS read_ready,days.d>first_write AS write_ready
FROM days CROSS JOIN coverage LEFT JOIN edits USING(d) LEFT JOIN reads USING(d) ORDER BY days.d DESC`;
function empty(){
  return {bootstrap:0,manifest:0,events:0,head:0,settings:0,other:0,empty:0,requests:0,bytes:0};
}
export function summarize({day,started,buckets,created,updated,deleted,entities,read_ready,write_ready}){
  const sources=empty();
  for(const b of buckets||[])for(const k of Object.keys(sources))sources[k]+=Number(b[k]||0);
  const {bootstrap,manifest,events,head,settings,other}=sources;
  const traffic=(buckets??[]).flatMap(b=>Object.values(b.traffic??{}));
  const reads=sources.requests?bootstrap+manifest+events+head+settings+other:null;
  return {day,started,sources,reads,traffic,entities:entities??{},readReady:!!read_ready&&reads!==null,
    writeReady:!!write_ready,estimate:reads===null?null:reads+sources.empty,
    created:Number(created),updated:Number(updated),writes:Number(created)+Number(updated),deleted:Number(deleted)};
}
export function dailyUsage(pool,workspace,now=()=>new Date()){
  const instance=randomUUID(),days=new Map();
  let running,ready=false;
  function current(){
    const date=now(),day=quotaDay(date);
    if(!days.has(day))days.set(day,{first:date,totals:empty(),dirty:true});
    const bucket=days.get(day);
    bucket.dirty=true;
    bucket.revision=(bucket.revision||0)+1;
    return bucket;
  }
  function recordTraffic(kind,route,ok,ms){
    const t=current().totals;
    addTraffic(t.traffic??={},kind,route,ok,ms);
  }
  function record({source,count},bytes=0){
    const bucket=current(),t=bucket.totals;
    if(!t.requests)bucket.first=now();
    t[source]+=count;
    t.requests++;
    if(!count)t.empty++;
    t.bytes+=Number(bytes)||0;
    bucket.dirty=true;
  }
  function observe(path,method,status,data,bytes){
    if(status!==200)return;
    try{
      const measurement=measureRead(path,method,data);
      if(measurement)record(measurement,bytes);
    }catch{ /* malformed diagnostic input cannot block the response */ }
  }
  async function persist(){
    if(!ready){await pool.query(ddl);ready=true;}
    for(const [day,b] of days){
      if(b.dirty){
        const revision=b.revision;
        const snapshot=JSON.stringify(b.totals);
        await pool.query(save,[workspace,day,instance,b.first,snapshot]);
        b.dirty=b.revision!==revision;
      }
      if(!b.dirty&&day<quotaDay(now()))days.delete(day);
    }
  }
  async function flush(){
    if(running)await running;
    if(!running)running=persist().finally(()=>{running=null;});
    return running;
  }
  let pendingReport;
  async function report(){
    await flush();
    const today=quotaDay(now());
    const {rows}=await pool.query(reportSql,[workspace,today]);
    return {today,days:rows.map(summarize)};
  }
  return {recordTraffic,record,observe,flush,report:()=>pendingReport??=report().finally(()=>{pendingReport=null;})};
}
