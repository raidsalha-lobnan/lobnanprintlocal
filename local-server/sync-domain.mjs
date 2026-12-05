import crypto from 'node:crypto';
export const ENTITIES = new Set([
'invoices','parties','inventory','vouchers','purchases','purchaseReturns','salesReturns',
'accounts','treasuries','treasuryTransactions','employees','employeeAdvances',
'employeeDeductions','employeeIncentives','payrollSheets','journalEntries','expenses',
'stockMovements','printOrders','debtClearings','cheques','chequeActions','companies','branches','warehouses',
'warehouseOperations','roles','users','dailyEntrySheets','settings']);
export class InputError extends Error { constructor(message, status=422, detail=null) { super(message);this.status=status;this.detail=detail; } }
export const validId = v => typeof v==='string' && v.length>0 && v.length<=180 && !/[\/\u001f]/.test(v);
// Trust is an internal service argument, never a client-supplied command property.
export const isTrustedDeletion=(scope,c)=>!!scope && c?.expectedVersion>0 && c?.value===null && (((scope.entity||'invoices')===c.entity&&scope.id===c.id)||(['purchases','invoices'].includes(scope.entity||'invoices')&&c.entity==='vouchers'&&scope.voucherIds?.includes(c.id)));
export function validateCommand(cmd, workspace, trustedInvoiceDeletion=null) {
  if (!cmd || !validId(cmd.id) || cmd.workspaceId !== workspace ||
      !Array.isArray(cmd.changes) || cmd.changes.length<1 || cmd.changes.length>80)
    throw new InputError('INVALID_COMMAND');
  const seen = new Set();
  for (const c of cmd.changes) {
    if (!c || !ENTITIES.has(c.entity) || !validId(c.id) || !Number.isSafeInteger(c.expectedVersion) || c.expectedVersion<0)
      throw new InputError('INVALID_CHANGE');
    if (c.value !== null && (typeof c.value!=='object' || Array.isArray(c.value) || !c.value))
      throw new InputError('INVALID_RECORD');
    if (c.value && c.value.id!=null && c.value.id!==c.id) throw new InputError('RECORD_ID_MISMATCH');
    // Cheques are exclusively derived by the domain server. Clients submit
    // immutable action commands, never cheque balances or snapshots.
    if(c.entity==='cheques')throw new InputError('CHEQUE_SNAPSHOT_SERVER_ONLY',403);
    if(c.entity==='chequeActions'&&
       (c.expectedVersion!==0||c.value===null||c.value.id!==c.id||
        !/^[a-zA-Z0-9_-]{1,180}$/.test(c.value.chequeId||'')))
      throw new InputError('CHEQUE_ACTION_CREATE_ONLY',403);
    if(c.entity==='journalEntries'&&c.value?.referenceType==='cheque')
      throw new InputError('CHEQUE_JOURNAL_SERVER_ONLY',403);
    if(c.entity==='treasuryTransactions'&&c.value?.referenceType==='cheque')
      throw new InputError('CHEQUE_TREASURY_TRANSACTION_SERVER_ONLY',403);
    if(c.entity==='accounts'&&['1135','1136','1137','2185','2186'].includes(c.value?.code))
      throw new InputError('CHEQUE_SUSPENSE_ACCOUNT_SERVER_ONLY',403);
    const key=c.entity+'\u001f'+c.id;
    if (seen.has(key)) throw new InputError('DUPLICATE_RECORD_IN_COMMAND');
    seen.add(key);
    if(c.value===null && ['invoices','vouchers','journalEntries','stockMovements','purchases','purchaseReturns','salesReturns','expenses'].includes(c.entity) && !isTrustedDeletion(trustedInvoiceDeletion,c)) throw new InputError('FINANCIAL_RECORD_REQUIRES_REVERSAL');
    if (c.entity==='journalEntries' && c.value) validateJournal(c.value);
    if (c.entity==='invoices' && c.value && c.expectedVersion===0) {
      const n=c.value.invoiceNumber;
      if (n && !String(n).startsWith('TEMP-')) throw new InputError('NEW_INVOICE_REQUIRES_TEMP_NUMBER');
    }
  }
  return cmd;
}
export function validateJournal(value) {
  if (!Array.isArray(value.lines) || value.lines.length < 2) throw new InputError('JOURNAL_REQUIRES_LINES');
  let d=0, c=0;
  const minor=(amount)=>{
    if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0) throw new InputError('INVALID_JOURNAL_AMOUNT');
    const n=Math.round(amount*100);
    if(!Number.isSafeInteger(n)||Math.abs(n-amount*100)>0.000001)throw new InputError('INVALID_MONEY_PRECISION');
    return n;
  };
  for(const x of value.lines) {
    const key=x.accountId||x.accountCode;
    if(!validId(key))throw new InputError('INVALID_JOURNAL_ACCOUNT');
    // The minor-unit values are authoritative only if they agree with any
    // human-readable amounts supplied alongside them. Otherwise a client
    // could validate one amount while reports and posting read another.
    const md=x.debitMinor!==undefined?x.debitMinor:minor(x.debit);
    const mc=x.creditMinor!==undefined?x.creditMinor:minor(x.credit);
    if(!Number.isSafeInteger(md)||!Number.isSafeInteger(mc)||md<0||mc<0||(md>0&&mc>0)||(md===0&&mc===0)) throw new InputError('INVALID_JOURNAL_LINE');
    if((x.debitMinor!==undefined&&x.debit!==undefined&&minor(x.debit)!==md)||
       (x.creditMinor!==undefined&&x.credit!==undefined&&minor(x.credit)!==mc))
      throw new InputError('JOURNAL_MINOR_AMOUNT_MISMATCH');
    d+=md; c+=mc;
  }
  if(!Number.isSafeInteger(d)||!Number.isSafeInteger(c)||d===0||d!==c)throw new InputError('UNBALANCED_JOURNAL');
}

export function fingerprint(command) {
  // Preserve fingerprints of every legacy command for safe cross-version retries.
  const payload={workspaceId:command.workspaceId,changes:command.changes};
  if(command.atomicInvoiceId)payload.atomicInvoiceId=command.atomicInvoiceId;
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
export const makeNumber = seq => { if(!Number.isSafeInteger(seq)||seq<1||seq>99999999)throw new InputError('SALES_SERIAL_EXHAUSTED',409); return 'INV-'+String(seq).padStart(8,'0'); };
export const makeCursor = seq => ({sequence:Number(seq),seconds:0,nanoseconds:0,eventId:String(seq)});
