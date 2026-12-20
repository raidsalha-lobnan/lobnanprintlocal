const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj||{},key);
export const subCustomerRevisionIntent=invoice=>
 (Array.isArray(invoice?.statusHistory)?invoice.statusHistory:[]).filter(s=>
  typeof s?.id==='string'&&s.id.startsWith('revision-')&&own(s.revisionChanges,'subCustomerId'));
export function staleSubCustomerRevision(invoice){
 const last=subCustomerRevisionIntent(invoice).at(-1);
 return !!last && last.revisionChanges.subCustomerId.previous &&
  !last.revisionChanges.subCustomerId.current &&
  invoice.subCustomerId===last.revisionChanges.subCustomerId.previous;
}

