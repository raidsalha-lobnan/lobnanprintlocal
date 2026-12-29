// Fixed route labels only. Never retain URLs, command data, user or device IDs.
const reads=new Map(Object.entries({
  'head':'head','settings/current':'settings','bootstrap':'bootstrap',
  'bootstrap/manifest':'bootstrap-manifest','bootstrap/records':'bootstrap-page','bootstrap/scope':'bootstrap-scope','records/manifest':'manifest',
  'records/resolve':'resolve','events':'events','invoices/record':'invoice','auth/directory':'directory',
  'receipts/amendment-context':'context','receipts/check':'receipts','pos/receipts/check':'receipts',
  'pos/held':'held','tax-print-archive':'tax','push/chunks/v2/status':'chunk-status'
}));
const mutations=new Set(['push','admin/directory','account-transfers','cashier/revise','invoices/revise',
  'invoices/confirm-quantities','vouchers/reverse','workshop/advance/reverse','workshop/advance/allocate',
  'tax-print-archive','pos/held','push/chunks/commit']);
export function trafficRoute(path,method){
  if(!path.startsWith('/api/v1/'))return null;
  const route=path.slice(8);
  if(method==='DELETE'&&route.startsWith('pos/held/'))return ['remove','held'];
  if(method==='POST'){
    if(route==='invoices/delete'||route==='purchases/delete')return ['remove',route];
    if(route==='push/chunks')return ['fragment','fragment'];
    if(route==='push/chunks/v2/commit')return ['write','push/chunks/commit'];
    if(route==='account-transfers/discounts-v1')return ['write','account-transfers'];
    if(mutations.has(route))return ['write',route];
    if(route==='reports/official-pdf'||route==='reports/print-surface-pdf')return ['report','pdf'];
  }
  if(reads.has(route))return ['read',reads.get(route)];
  return null;
}
export function pushKind(changes){
  if(!Array.isArray(changes)||!changes.some(c=>c?.value===null))return 'write';
  return changes.every(c=>c?.value===null)?'remove':'mixed';
}
export function trackResponse(res,path,method,record){
  const route=trafficRoute(path,method);
  if(!route)return;
  const start=performance.now();
  let counted=false;
  function finish(){
    if(counted)return;
    counted=true;
    const ok=res.writableFinished&&res.statusCode>=200&&res.statusCode<300;
    try{record(res.syncPushKind||route[0],route[1],ok,Math.round(performance.now()-start));}
    catch{/* diagnostics cannot interrupt the sync API */}
  }
  res.once('finish',finish);
  res.once('close',finish);
}
export function addTraffic(bins,kind,route,ok,ms){
  const key=kind+':'+route;
  const bin=bins[key]??={kind,route,success:0,failed:0,ms:0};
  if(ok)bin.success++;else bin.failed++;
  bin.ms+=ms;
}
