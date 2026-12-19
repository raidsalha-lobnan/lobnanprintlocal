// Called inside a React state updater. Never mutate the captured patch or
// the old list. Repeated notifications for identical values keep field focus.
export function patchVisibleRows<T extends {id:string}>(previous:T[],patch:ReadonlyMap<string,T|null>):T[]{
  let changed=false;
  const remaining=new Map(patch);
  const next:T[]=[];
  for(const row of previous){
    if(!patch.has(row.id)){next.push(row);continue;}
    const replacement=remaining.get(row.id);
    remaining.delete(row.id);
    if(!replacement){changed=true;continue;}
    if(JSON.stringify(row)===JSON.stringify(replacement))next.push(row);
    else{changed=true;next.push(replacement);}
  }
  for(const value of remaining.values()){
    if(value){changed=true;next.push(value);}
  }
  return changed?next:previous;
}
