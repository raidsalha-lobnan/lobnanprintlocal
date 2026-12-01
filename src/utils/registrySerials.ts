export function registryDisplaySerials(rows: readonly {id:string;serialNumber?:number}[]):Map<string,number>{
 const assigned=new Map<string,number>();
 for(const r of rows)if(Number.isSafeInteger(r.serialNumber)&&r.serialNumber!>0)assigned.set(r.id,r.serialNumber!);
 let max=Math.max(0,...assigned.values());
 for(const r of rows)if(!assigned.has(r.id))assigned.set(r.id,++max);
 return assigned;
}
export const formatRegistrySerial=(kind:"category"|"unit",n:number|undefined)=>n==null?"—":(kind==="category"?"CTG-":"UOM-")+String(n).padStart(4,"0");
