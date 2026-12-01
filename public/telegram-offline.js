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
 function cashCustomerId(parties){return parties.find(p=>p.code==='CUST-0001')?.id||'';}
 function searchCatalog(items,query){const q=String(query||'').trim().toLowerCase();return q?items.filter(x=>[x.name,x.code,x.barcode,x.id].some(v=>String(v||'').toLowerCase().includes(q))).slice(0,35):[];}
 function selectCustomerText(input){if(input&&typeof input.select==='function')input.select();}
 const api={isUnavailable,validCache,cashCustomerId,searchCatalog,selectCustomerText,MAX_CACHE_AGE};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TelegramOffline=api;
})(typeof window!=='undefined'?window:globalThis);
