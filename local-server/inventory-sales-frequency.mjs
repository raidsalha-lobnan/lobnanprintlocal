/** Read-only ranking shared by desktop/web and Telegram. One occurrence per
 * confirmed sale per catalog ID, independent of quantity/value or line splits. */
export function salesDateWindow(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Gaza',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const start = new Date(today+'T00:00:00Z');
  start.setUTCDate(start.getUTCDate()-89);
  return {today,start:start.toISOString().slice(0,10)};
}
export function salesFrequency(invoices, now = new Date()) {
  const {today,start}=salesDateWindow(now);
  const counts=new Map(),seen=new Set();
  for(const inv of invoices) {
    if(!inv?.id||seen.has(inv.id)||inv.deletedAt||inv._deleted===true||inv.isAccountingPosted===false)continue;
    if(!/^INV-\d+$/.test(String(inv.invoiceNumber||'').trim())||
       (inv.isOfficial===false&&inv.isAccountingPosted!==true))continue;
    if(inv.workflowStatus&&!['new','ready','delivered'].includes(inv.workflowStatus))continue;
    const day=String(inv.date||'').slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<start||day>today||
       !Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)continue;
    seen.add(inv.id);
    const items=new Set();
    for(const line of Array.isArray(inv.items)?inv.items:[]) {
      if(typeof line?.itemId==='string'&&line.itemId&&Number.isFinite(Number(line.quantity))&&Number(line.quantity)>0)items.add(line.itemId);
    }
    for(const id of items)counts.set(id,(counts.get(id)||0)+1);
  }
  return counts;
}
/** Mirror approvedCatalogCategories: built-ins, approved custom groups, then legacy. */
export function catalogCategoryRanks(configured=[]) {
  const rank=new Map([['print_raw',0],['stationery',1],['office_supplies',2]]);
  const prefixes=new Set(['PRI','BOK','ACC','TEX','STA','STAT','CAT','PRA','ITM','COPY','SVC']);
  for(const group of Array.isArray(configured)?configured:[]) {
    if(!group||typeof group.id!=='string'||!group.id.trim()||!group.name?.trim()||rank.has(group.id)||/^cat_\d{10,}$/.test(group.id))continue;
    const prefix=String(group.prefix||'').trim().toUpperCase();
    if(!/^[A-Z]{2,8}$/.test(prefix)||prefixes.has(prefix))continue;
    prefixes.add(prefix);rank.set(group.id,rank.size);
  }
  return rank;
}
