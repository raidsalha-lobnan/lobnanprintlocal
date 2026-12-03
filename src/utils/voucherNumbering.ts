/** Official voucher numbering: two independent, continuous sequences.
 * Legacy year-qualified numbers remain immutable; their sequence is reserved.
 * Invoice payment evidence and non-numeric internal identifiers are excluded.
 */
export function voucherSequence(number:unknown,prefix?:'RCT'|'PAY'):number|null{
 const m=/^(RCT|PAY)-(?:\d{4}-)?(\d{1,8})$/.exec(String(number||''));
 if(!m||prefix&&m[1]!==prefix)return null;
 const n=Number(m[2]);return n>0&&n<=99999999?n:null;
}
export function formatVoucherSequence(prefix:'RCT'|'PAY',n:number):string{
 if(!Number.isSafeInteger(n)||n<1||n>99999999)throw Error('VOUCHER_SERIAL_EXHAUSTED');
 return prefix+'-'+String(n).padStart(8,'0');
}
export function nextVoucherNumber(prefix:'RCT'|'PAY',numbers:readonly unknown[]):string{
 return formatVoucherSequence(prefix,Math.max(0,...numbers.map(n=>voucherSequence(n,prefix)||0))+1);
}
export function compareVoucherNumbers(a:{voucherNumber:string;date:string;id:string},b:{voucherNumber:string;date:string;id:string}):number{
 const x=voucherSequence(a.voucherNumber),y=voucherSequence(b.voucherNumber);
 if(x!==null&&y!==null&&x!==y)return x-y;
 if(x!==null&&y===null)return 1;
 if(x===null&&y!==null)return -1;
 return a.date.localeCompare(b.date)||a.voucherNumber.localeCompare(b.voucherNumber,'en',{numeric:true})||a.id.localeCompare(b.id);
}

/** Display legacy issued numbers without rewriting historic journals. Ambiguous aliases retain their original identity. */
export function displayVoucherNumber(v:{id:string;voucherNumber:string},rows:readonly {id:string;voucherNumber:string}[]):string{
 const match=/^(RCT|PAY)-[0-9]{4}-[0-9]+$/.exec(v.voucherNumber);
 if(!match)return v.voucherNumber;
 const prefix=match[1] as "RCT"|"PAY",seq=voucherSequence(v.voucherNumber,prefix);
 if(seq===null||rows.some(r=>r.id!==v.id&&voucherSequence(r.voucherNumber,prefix)===seq))return v.voucherNumber;
 return formatVoucherSequence(prefix,seq);
}
