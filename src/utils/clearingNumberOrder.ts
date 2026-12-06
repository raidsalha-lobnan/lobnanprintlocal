/**
 * Public clearing numbers are a perpetual eight-digit sequence.
 * Sort the register by the document serial, not its editable date.
 * Reversal/edit operations share the same public serial and are shown
 * newest-first within that number when history is enabled.
 */
export interface ClearingSortItem {
  clearingNumber: string;
  createdAt?: string;
  date?: string;
  id?: string;
}

const sequenceOf=(number:string):number|null=>{
  const match=/^CLR-(\d{8})$/.exec(number||'');
  return match?Number(match[1]):null;
};

export const compareClearingNumbersDescending=(a:ClearingSortItem,b:ClearingSortItem):number=>{
  const first=sequenceOf(a.clearingNumber),second=sequenceOf(b.clearingNumber);
  if(first!==null&&second!==null&&first!==second)return second-first;
  if(first!==null&&second===null)return -1;
  if(first===null&&second!==null)return 1;
  if(first===null&&second===null&&a.clearingNumber!==b.clearingNumber){
    const oldFormatComparison=b.clearingNumber.localeCompare(a.clearingNumber,undefined,{numeric:true});
    if(oldFormatComparison)return oldFormatComparison;
  }
  return String(b.createdAt||'').localeCompare(String(a.createdAt||''))||
   String(b.date||'').localeCompare(String(a.date||''))||
   String(b.id||'').localeCompare(String(a.id||''));
};
