import React from 'react';

/** The separator belongs to the RTL field, not to either auto-direction text run. */
export function ItemNameWithNote({name,notes,description,noteClassName='',boldName=false}:{
 name?:string;notes?:string;description?:string;noteClassName?:string;boldName?:boolean;
}){
 const note=String(notes||'').trim()||String(description||'').trim();
 const showNote=!!note&&note!==String(name||'').trim();
 const label=<bdi dir="auto" data-item-name="true">{name}</bdi>;
 return <span dir="rtl" style={{unicodeBidi:'isolate'}} data-item-name-note="true">
  {boldName?<strong>{label}</strong>:label}
  {showNote&&<span dir="rtl" style={{unicodeBidi:'isolate'}} className={noteClassName}>
   <span data-item-note-separator="true">{' / '}</span><bdi dir="auto" data-item-note="true">{note}</bdi>
  </span>}
 </span>;
}
