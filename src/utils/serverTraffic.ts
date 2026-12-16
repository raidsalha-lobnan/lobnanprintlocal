export type TrafficBin={kind:'read'|'write'|'remove'|'mixed'|'fragment'|'report';route:string;success:number;failed:number;ms:number};
export type TrafficDay={day:string;traffic?:TrafficBin[]};
export function summarizeTraffic(days:TrafficDay[]){
  const routes=new Map<string,TrafficBin>();
  const counts={read:0,write:0,remove:0,mixed:0,fragment:0,report:0};
  let failed=0,ms=0,total=0,samples=0,peak=0,peakDay='';
  for(const day of days){
    if(!day.traffic?.length)continue;
    samples++;
    let daily=0;
    for(const b of day.traffic){
      const key=b.kind+':'+b.route;
      const row=routes.get(key)??{kind:b.kind,route:b.route,success:0,failed:0,ms:0};
      row.success+=b.success;
      row.failed+=b.failed;
      row.ms+=b.ms;
      routes.set(key,row);
      counts[b.kind]+=b.success;
      failed+=b.failed;
      ms+=b.ms;
      daily+=b.success+b.failed;
    }
    if(daily>peak){peak=daily;peakDay=day.day;}
    total+=daily;
  }
  const ranked=[...routes.values()].map(r=>({...r,requests:r.success+r.failed})).sort((a,b)=>b.requests-a.requests);
  return {counts,failed,total,samples,peak,peakDay,ranked,averageMs:total?ms/total:null};
}
