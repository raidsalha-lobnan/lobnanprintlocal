import type {AppliedChange,JsonObject,SyncCommand} from './types';

// An instruction to post a new voucher is not an official ledger row.
// PostgreSQL alone assigns the serial and posts all settlement effects.
export function queuedSettlement(cmd:SyncCommand){
  if(!cmd.id.startsWith('receipt-post-')||cmd.changes.length!==1)return;
  const c=cmd.changes[0];
  if(c.entity==='vouchers'&&c.expectedVersion===0&&c.value&&
    (c.value.voucherNumber==='AUTO-RECEIPT'||c.value.voucherNumber==='AUTO-PAYMENT'))return c.value;
}

export function matchesPendingSettlement(cmd:SyncCommand,value:JsonObject){
  const prior=queuedSettlement(cmd);
  if(!prior)return false;
  const keys=new Set([...Object.keys(value),...Object.keys(prior)]);
  keys.delete('id');
  return [...keys].every(key=>JSON.stringify(prior[key])===JSON.stringify(value[key]));
}

export function completeSettlementReceipt(voucher:JsonObject,changes:AppliedChange[]){
  if(!Array.isArray(changes))return false;
  const id=voucher.id;
  const saved=changes.find(c=>c.entity==='vouchers'&&c.id===id&&c.version>0)?.value;
  if(!saved||saved.id!==id||saved.type!==voucher.type||!saved.voucherNumber||
     saved.voucherNumber===voucher.voucherNumber||saved.partyId!==voucher.partyId||
     Number(saved.amount)!==Number(voucher.amount)||
     (voucher.date!==undefined&&saved.date!==voucher.date))return false;
  const debtor=saved.subCustomerId||voucher.partyId;
  const accounts=2+Number(Number(voucher.baseDiscountAmount||0)>0)+Number(Number(saved.fxRealizedAmount||0)!==0);
  return changes.some(c=>c.entity==='journalEntries'&&c.value?.referenceId===id)&&
    changes.some(c=>c.entity==='treasuries'&&c.value?.accountCode===voucher.treasuryAccountCode)&&
    changes.some(c=>c.entity==='parties'&&c.id===debtor&&c.value)&&
    new Set(changes.filter(c=>c.entity==='accounts'&&c.value).map(c=>c.id)).size===accounts;
}
