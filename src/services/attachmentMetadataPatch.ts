import type {Invoice,LineAttachment} from '../types';

/** Only item.attachments may change. All financial and audit fields remain bytewise equivalent. */
export type AttachmentPatch={mode:'add'|'update'|'remove';itemIndexOrId:string|number;
 attachment:LineAttachment;};
export function patchInvoiceAttachment(invoice:Invoice,patch:AttachmentPatch):Invoice{
 if(!Array.isArray(invoice.items))throw new Error('INVOICE_ITEMS_UNAVAILABLE');
 let found=false,changed=false;
 const items=invoice.items.map((line,index)=>{
  const match=typeof patch.itemIndexOrId==='number'
    ?index===patch.itemIndexOrId
    :(line.itemId===patch.itemIndexOrId||String(index)===String(patch.itemIndexOrId));
  if(!match)return line;
  found=true;
  const current=line.attachments||[];
  let next:LineAttachment[];
  if(patch.mode==='add'){
   if(current.some(a=>a.id===patch.attachment.id))return line;
   next=[...current,patch.attachment];changed=true;
  }else if(patch.mode==='remove'){
   next=current.filter(a=>a.id!==patch.attachment.id);
   changed=next.length!==current.length;
  }else {
   if(!current.some(a=>a.id===patch.attachment.id))return line;
   next=current.map(a=>a.id===patch.attachment.id?
    {...a,...patch.attachment,id:a.id}:a);
   changed=current.some((a,i)=>a!==next[i]);
  }
  return changed?{...line,attachments:next}:line;
 });
 if(!found)throw new Error('INVOICE_ITEM_ATTACHMENT_TARGET_MISSING');
 return changed?{...invoice,items}:invoice;
}
