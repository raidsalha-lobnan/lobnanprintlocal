import type {RecordVersion} from './types';

/** Counts only the authorized, non-deleted PostgreSQL record identities.
 * A version manifest is NOT proof that local record contents match.
 * Never fetch entire invoices just to display count columns.
 */
export function countAuthorizedRecordManifest(
  records:readonly RecordVersion[]
):Readonly<Record<string,number>> {
  if(!Array.isArray(records))throw new Error('RECORD_COUNTS_INVALID_MANIFEST');
  const counts:Record<string,number>=Object.create(null);
  const seen=new Set<string>();
  for(const row of records){
    if(!row||typeof row.entity!=='string'||!/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(row.entity)||
       typeof row.id!=='string'||!row.id||!Number.isSafeInteger(row.version)||row.version<1)
      throw new Error('RECORD_COUNTS_INVALID_ENTRY');
    const key=row.entity+'\u001f'+row.id;
    if(seen.has(key))throw new Error('RECORD_COUNTS_DUPLICATE_ID');
    seen.add(key);
    counts[row.entity]=(counts[row.entity]||0)+1;
  }
  return Object.freeze(counts);
}
