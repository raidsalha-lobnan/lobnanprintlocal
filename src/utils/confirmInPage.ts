/** In-page confirmation: avoids native synchronous dialog keyboard loss.
 * Escape/cancel never authorizes a financial change.
 */
export function confirmInPage(message:string):Promise<boolean>{
 return new Promise(resolve=>{
  const previous=document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.dir='rtl';dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','تأكيد العملية');
  dialog.className='rounded-lg border border-slate-300 bg-white p-4 shadow-2xl max-w-[min(92vw,480px)] w-full';
  const title=document.createElement('h2');title.className='font-bold text-sm mb-3';title.textContent='تأكيد العملية';
  const body=document.createElement('p');body.className='whitespace-pre-wrap text-sm text-slate-700 mb-4';body.textContent=message;
  const actions=document.createElement('div');actions.className='flex justify-end gap-2';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='إلغاء';cancel.className='border rounded px-4 py-2 text-xs';
  const accept=document.createElement('button');accept.type='button';accept.textContent='تأكيد الحفظ';accept.className='bg-blue-700 text-white rounded px-4 py-2 text-xs';
  let finished=false;
  const finish=(confirmed:boolean)=>{
   if(finished)return;finished=true;
   if(dialog.open)dialog.close();dialog.remove();
   if(previous instanceof HTMLElement&&previous.isConnected&&!previous.matches(':disabled,[readonly]'))previous.focus({preventScroll:true});
   resolve(confirmed);
  };
  cancel.addEventListener('click',()=>finish(false));accept.addEventListener('click',()=>finish(true));
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
  dialog.addEventListener('close',()=>finish(false));
  actions.append(cancel,accept);dialog.append(title,body,actions);document.body.append(dialog);
  try{dialog.showModal();cancel.focus();}catch{finish(false);}
 });
}
