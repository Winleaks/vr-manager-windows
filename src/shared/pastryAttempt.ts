// Keep separate retry identities for interleaved operations in the same window.
// Read the previous single-slot format without overwriting unrelated attempts.
export function pastryAttempt<T extends {request:string}>(
  scope:'pastry.office.pending'|'pastry.edit.pending', signature:string,
  create:(request:string)=>T, storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>=sessionStorage,
) {
  const key=scope+'.'+signature;
  const previous=storage.getItem(scope);
  const saved=storage.getItem(key);
  const legacy=previous && JSON.parse(previous);
  const match=legacy?.signature===signature;
  const entry:T=saved!==null ? JSON.parse(saved) :
    match ? legacy.entry ?? create(legacy.request) : create(crypto.randomUUID());
  if(!entry?.request || typeof entry.request!=='string')throw Error('Identificator de sincronizare invalid.');
  const value=JSON.stringify(entry);
  if(saved===null)storage.setItem(key,value);
  if(match)storage.removeItem(scope);
  return {entry:JSON.parse(value) as T,confirm(){
    // A late completion must not remove a newer attempt for the same inputs.
    if(storage.getItem(key)===value)storage.removeItem(key);
  }};
}

// A recovered operation may still have a retry handle in the original window.
export function forgetPastryAttempt(request:string){
  for(let index=sessionStorage.length-1;index>=0;index--){
    const key=sessionStorage.key(index);
    if(!key||!/^pastry\.(office|edit|production)\.pending\./.test(key))continue;
    const entry=JSON.parse(sessionStorage.getItem(key)??'null');
    if(entry?.request===request)sessionStorage.removeItem(key);
  }
}
