/* Offline lookup and cash-customer policy. Local data is never official posting. */
(function(root){
 'use strict';
 const MAX_CACHE_AGE=30*24*3600000;
 function isUnavailable(error){
  if(!error)return false;
  if(error.httpStatus===401||error.httpStatus===403)return false;
  return error.unavailable===true||error.name==='AbortError'||error.name==='TypeError'||error.gateway===true||Number(error.httpStatus)>=500;
 }
 function validCache(cache,user,now){
  return !!cache&&/^\d+$/.test(user)&&cache.data?.ok===true&&String(cache.data.telegramUserId)===user&&!!cache.data.appUserId&&Array.isArray(cache.data.parties)&&Array.isArray(cache.items)&&Number.isFinite(cache.savedAt)&&now>=cache.savedAt&&now-cache.savedAt<MAX_CACHE_AGE;
 }
 // A previously server-verified cache can open entry UI without waiting for
 // a network timeout. It is a local draft capability, not a posting session.
 function safeBootstrap(data){
  return {...data,drafts:[],parties:(data.parties||[]).map(({phone,balance,...p})=>p),
   suppliers:(data.suppliers||[]).map(({phone,balance,...p})=>p)};
 }
 async function startup(cached,user,now,loadVerified){
  if(validCache(cached,user,now))return {data:safeBootstrap(cached.data),items:cached.items,verified:false,savedAt:cached.savedAt};
  const data=await loadVerified();
  if(data?.ok!==true||String(data.telegramUserId)!==user||!data.appUserId||!Array.isArray(data.parties))
   throw Error('OUTBOX_OWNER_UNVERIFIED');
  return {data,items:[],verified:true,savedAt:now};
 }
 function cashCustomerId(parties){return parties.find(p=>p.code==='CUST-0001')?.id||'';}
 // The same sales-frequency and category policy for online and offline results.
 const categoryRank=item=>Number.isInteger(item.categoryRank)?item.categoryRank:({print_raw:0,stationery:1,office_supplies:2}[item.category]??2147483647);
 const skuCompare=new Intl.Collator('en',{numeric:true,sensitivity:'base'}).compare;
 function catalogRank(item,q){
  const code=String(item.code||'').trim().toLowerCase(),barcode=String(item.barcode||'').toLowerCase(),name=String(item.name||'').toLowerCase(),id=String(item.id||'').toLowerCase();
  if(code===q||barcode===q||id===q)return 0;
  if(name===q)return 1;
  if(code.startsWith(q)||barcode.startsWith(q)||name.startsWith(q))return 2;
  return 3;
 }
 function orderCatalogMatches(items,query){
  const q=String(query||'').trim().toLowerCase();
  return items.map(item=>({item,rank:q?catalogRank(item,q):0})).sort((a,b)=>{
   const ac=String(a.item.code||'').trim(),bc=String(b.item.code||'').trim();
   return a.rank-b.rank||(Number(b.item.salesFrequency90)||0)-(Number(a.item.salesFrequency90)||0)||categoryRank(a.item)-categoryRank(b.item)||skuCompare(String(a.item.category||''),String(b.item.category||''))||Number(!ac)-Number(!bc)||skuCompare(ac,bc)||skuCompare(String(a.item.name||''),String(b.item.name||''))||skuCompare(String(a.item.id||''),String(b.item.id||''));
  }).map(row=>row.item);
 }
 function searchCatalog(items,query){
  const q=String(query||'').trim().toLowerCase();
  return orderCatalogMatches(q?items.filter(x=>[x.name,x.code,x.barcode,x.id].some(v=>String(v||'').toLowerCase().includes(q))):items,q).slice(0,35);
 }
 function selectCustomerText(input){if(input&&typeof input.select==='function')input.select();}
 // Arabic spelling variants, word fragments and small typos; exact codes rank first.
 const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/[ىئ]/g,'ي').replace(/ؤ/g,'و').replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 function distance(a,b){
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const row=[i];for(let j=1;j<=b.length;j++)row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=row;}
  return prev[b.length];
 }
 function matchParties(parties,query,limit=70){
  const q=normalize(query).slice(0,120);
  if(!q)return parties.slice(0,limit);
  const tokens=q.split(' ');
  return parties.map((p,index)=>{
   const name=normalize(p.name),code=normalize(p.code),words=name.split(' ');
   let score=code===q?1000:name===q?900:code.startsWith(q)?800:name.startsWith(q)?700:name.includes(q)?600:0;
   if(!score){
    const scores=tokens.map(t=>Math.max(0,...words.map(w=>w===t?30:w.startsWith(t)?25:w.includes(t)?20:t.length>=3&&Math.abs(w.length-t.length)<=2&&distance(t,w)<=Math.min(2,Math.floor(t.length/3))?10:0)));
    if(scores.every(Boolean))score=100+scores.reduce((a,b)=>a+b,0);
   }
   return {p,index,score};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,limit).map(x=>x.p);
 }
 const api={isUnavailable,validCache,safeBootstrap,startup,cashCustomerId,searchCatalog,orderCatalogMatches,selectCustomerText,matchParties,MAX_CACHE_AGE};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TelegramOffline=api;
})(typeof window!=='undefined'?window:globalThis);
