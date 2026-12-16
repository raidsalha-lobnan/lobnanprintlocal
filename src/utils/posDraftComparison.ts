// Compare the exact persisted form, ignoring only navigation and autosave metadata.
// A restored session without an in-memory baseline must still ask before discard.
export function unchangedPosDraft(initial:string|null,current:string|null):boolean {
  if(!initial||!current)return false;
  if(initial===current)return true;
  const data=(serialized:string)=>{
    const {activeRowId,focusedInputId,timestamp,...fields}=JSON.parse(serialized);
    return JSON.stringify(fields);
  };
  try{return data(initial)===data(current);}catch{return false;}
}

// A populated form only implies unsaved work when it is a new document.
// Fail closed when recovering an edit without its original in-memory snapshot.
export function needsPosLeavePrompt(input:{
  savedDocument:boolean;
  initial:string|null;
  current:string|null;
  newDraftHasContent:boolean;
  busy:boolean;
}):boolean {
  if(input.busy)return true;
  return input.savedDocument
    ? !unchangedPosDraft(input.initial,input.current)
    : input.newDraftHasContent;
}
