/**
 * Optional legacy LocalStorage mirror: best-effort only.
 * Never let a full (typically 5-10 MB) browser quota crash React or change
 * the canonical IndexedDB / PostgreSQL outbox flow.
 */
export function writeOptionalLegacyJson(
  key: string,
  value: unknown,
  storage: Pick<Storage,'setItem'> | null =
    typeof localStorage === 'undefined' ? null : localStorage
): boolean {
  if(!storage) return false;
  try {
    const serialized=JSON.stringify(value);
    if(typeof serialized!=='string')return false;
    storage.setItem(key,serialized);
    return true;
  }catch{
    return false;
  }
}
