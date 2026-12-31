import {readFile,writeFile,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {peerMessage,peerCall,fromPeer} from './session-links.mjs';
import {toolEvents} from './workflow.mjs';
// Who is waiting for whom, read from the conversations themselves: HAPI keeps no such list and its delivered
// message does not name the sender. The sender's tool result and the receiver's message share one localId.
const textOf=m=>typeof m.content?.content==='string'?m.content.content:m.content?.content?.text??'';
export function trackPeers(state,messages){
 const s={calls:{...state?.calls},sent:[...state?.sent??[]],task:state?.task??null,links:[]};
 for(const m of messages){
  for(const e of toolEvents(m)){
   if('name' in e){if(/(ping|spawn)_peer$/.test(e.name))s.calls[e.id]=e.name;continue;}
   const name=s.calls[e.id];if(!name)continue;delete s.calls[e.id];
   const call=e.error?null:peerCall(name,e.output);if(!call)continue;
   if(call.localId)s.links.push({localId:call.localId,to:call.to});
   if(call.reply)s.sent.push({to:call.to,at:m.createdAt});
  }
  if(m.content?.role==='user'&&fromPeer(m.localId)&&m.invokedAt){
   const peer=peerMessage(textOf(m));
   if(peer?.kind==='reply'||peer?.kind==='ended'){const at=s.sent.findIndex(x=>x.to===peer.id);if(at>=0)s.sent.splice(at,1);}
   else s.task={localId:m.localId,from:peer?.id??null};
  }
  if(m.content?.content?.type==='event'&&m.content.content.data?.type==='ready')s.task=null;
 }
 return s;
}
// HAPI forwards an answer within 10 minutes of the receiver going idle and gives up after 6 hours.
const idleLimit=11*60000,waitLimit=6*3600000,keptLinks=2000;
export function createDelegations({hubUrl,file,now=Date.now}){
 const tracked=new Map(),scans=new Map();let links=null,saving=Promise.resolve();
 async function get(authorization,path){
  const r=await fetch(new URL(path,hubUrl),{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Object.assign(Error('Hub unavailable'),{status:r.status});return r.json();
 }
 const load=async()=>links??=file?await readFile(file,'utf8').then(JSON.parse).catch(()=>({})):{};
 function remember(from,rows){
  const added=rows.filter(r=>links[r.localId]?.from!==from);if(!added.length)return;
  for(const r of added)links[r.localId]={from,to:r.to};
  links=Object.fromEntries(Object.entries(links).slice(-keptLinks));if(!file)return;
  // Only ids are kept, never message text. A failed write costs a name on a card, not a conversation.
  saving=saving.then(async()=>{const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(links),{mode:0o600,flag:'wx'});await rename(temp,file);}).catch(()=>{});
 }
 async function scan(authorization,id){
  let t=tracked.get(id),more=true;
  while(more){
   const {messages,page}=await get(authorization,`/api/sessions/${id}/messages?limit=200`+(t?.at?`&afterAt=${t.at}&afterSeq=${t.seq}&epoch=${t.epoch}`:''));
   const state=trackPeers(page.reset?undefined:t?.state,messages);remember(id,state.links);
   const latest=!t?.at||page.reset;
   t={state,epoch:page.epoch??0,at:latest?page.snapshotHeadAt:page.nextAfterAt,seq:latest?page.snapshotHeadSeq:page.nextAfterSeq};tracked.set(id,t);
   more=!latest&&page.hasMore===true;
  }
 }
 return {async read(authorization,visible,selected){
  const {sessions}=await get(authorization,'/api/sessions'),shown=new Set(visible),rows=new Map(sessions.filter(s=>shown.has(s.id)).map(s=>[s.id,s]));await load();
  const active=[...rows.values()].filter(s=>s.active);
  for(const id of tracked.keys())if(!sessions.some(s=>s.id===id&&s.active))tracked.delete(id);
  // One reader at a time per conversation; a conversation that cannot be read simply shows no status.
  await Promise.all(active.map(({id})=>{if(!scans.has(id))scans.set(id,scan(authorization,id).catch(()=>{}).finally(()=>scans.delete(id)));return scans.get(id);}));
  await saving;const states={};
  for(const {id} of active){
   const s=tracked.get(id)?.state;if(!s)continue;
   const waiting=[...new Set(s.sent.filter(x=>{const to=rows.get(x.to);return to&&now()-x.at<waitLimit&&(to.thinking||to.pendingRequestsCount>0||now()-Math.max(x.at,to.updatedAt??0)<idleLimit);}).map(x=>x.to))];
   const from=s.task&&(s.task.from??links[s.task.localId]?.from);
   if(waiting.length||s.task)states[id]={...(waiting.length?{waiting}:{}),...(s.task?{task:true}:{}),...(rows.has(from)?{from}:{})};
  }
  return {states,senders:Object.fromEntries(Object.entries(links).filter(([,l])=>l.to===selected&&rows.has(l.from)).map(([localId,l])=>[localId,l.from]))};
 }};
}
