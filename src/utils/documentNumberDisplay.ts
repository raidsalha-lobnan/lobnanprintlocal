export function displayDocumentNumber(value: string | null | undefined): string {
  const s=String(value||'');
  return s.replace(/^(INV|PUR)-([0-9]{1,8})$/,(_,prefix,serial)=>prefix+'-'+serial.padStart(8,'0'));
}
export function displayDocumentReference(value:string|null|undefined):string {
  return String(value||'').replace(/(^|[-\s])(INV|PUR)-([0-9]{1,8})(?![0-9]|-[0-9])/g,(_,lead,prefix,serial)=>lead+prefix+'-'+serial.padStart(8,'0'));
}
export function matchesDocumentNumber(value:string|null|undefined,query:string):boolean {
  const original=String(value||'').toLowerCase(),q=query.trim().toLowerCase();
  if(original.includes(q)||displayDocumentNumber(original.toUpperCase()).toLowerCase().includes(q))return true;
  const a=/^(inv|pur)-(?:[0-9]{4}-)?([0-9]+)$/.exec(original);
  const b=/^(?:(inv|pur)-)?([0-9]+)$/.exec(q);
  return !!a&&!!b&&(!b[1]||a[1]===b[1])&&Number(a[2])===Number(b[2]);
}
