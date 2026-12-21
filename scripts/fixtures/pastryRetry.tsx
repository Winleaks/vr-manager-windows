import React from 'react';
import { createRoot } from 'react-dom/client';
const report={
  day:'2026-10-12',activeDay:'2026-10-12',states:{bun:{qty:5,version:'1'}},
  products:[{id:'bun',name:'Pateu',variant:null,stockUnit:'piece',shelf:50}],
  totals:[],lots:[],journal:[],pending:[],
};
const recoveries=location.search==='?recovery' ? (['pending','confirmed','review'] as const).map((status,i)=>({
  status,request:String(i),day:report.day,product:'bun',kind:'sale',qty:i+1,
})) : [];
const data={recoveries,writer:true,online:true,updated:'2026-10-12',report};
const state={calls:[] as unknown[],fail:true,closed:false};
(window as any).pastryTest=state;
async function submit(entry:unknown){
  state.calls.push(entry);
  await new Promise(resolve=>setTimeout(resolve,50));
  if(state.fail)throw Error('Confirmare pierdută');
}
(window as any).desktopApi={productions:{acknowledgePastry:async(request:string)=>{if(recoveries.length)state.calls.push(request)},pastryPost:submit,pastryEdit:submit,pastryReport:async()=>data}};
const {PastryDaily}=await import('../../src/pages/PastryDaily');
const {PastryEdit}=await import('../../src/pages/PastryEdit');
const refresh=async()=>{};
createRoot(document.getElementById('root')!).render(location.search==='?edit'
  ? <PastryEdit initial={report} product="bun" manual={0} refresh={refresh} close={()=>{state.closed=true}}/>
  : <PastryDaily data={data} error="" read={refresh}/>);
