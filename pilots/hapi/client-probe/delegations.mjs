import {readFile,writeFile,rename} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {peerMessage,peerCall,peerResult,fromPeer} from './session-links.mjs';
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
   if(call.reply)s.sent.push({to:call.to,at:m.createdAt,callId:e.id});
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
 const tracked=new Map(),scans=new Map(),history=new Map(),backfills=new Map(),expired=new Set();
 let links,loading,saving=Promise.resolve();
 async function get(authorization,path){
  const r=await fetch(new URL(path,hubUrl),{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Object.assign(Error('Hub unavailable'),{status:r.status});return r.json();
 }
 async function load(){
  if(links)return;
  loading??=file?readFile(file,'utf8').then(JSON.parse).catch(()=>({})):Promise.resolve({});
  const saved=await loading;
  links??=saved;
 }
 function remember(from,rows){
  const added=rows.filter(r=>links[r.localId]?.from!==from);if(!added.length)return;
  for(const r of added)links[r.localId]={from,to:r.to};
  links=Object.fromEntries(Object.entries(links).slice(-keptLinks));if(!file)return;
  // Only ids are kept, never message text. A failed write costs a name on a card, not a conversation.
  saving=saving.then(async()=>{const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(links),{mode:0o600,flag:'wx'});await rename(temp,file);}).catch(()=>{});
 }
 // Only keep ids while walking backwards. A result can sit on the page after the tool call.
 function indexIncoming(h,session,messages){
  h.revision=session.contentRevision??session.updatedAt;
  h.count+=messages.length;
  for(const m of messages){
   if(m.content?.role==='user'&&fromPeer(m.localId)&&!peerMessage(textOf(m)))h.received.add(m.localId);
  }
  while(h.received.size>keptLinks)h.received.delete(h.received.values().next().value);
 }
 function indexPage(session,{messages,page},older=false){
  const {id}=session;
  const h=older?history.get(id):{pending:new Map(),received:new Set(),count:0,epoch:page.epoch??0};
  indexIncoming(h,session,messages);
  const found=[];
  for(const e of messages.flatMap(toolEvents).reverse()){
   if('name' in e){
    const link=h.pending.get(e.id);
    if(link&&/(ping|spawn)_peer$/.test(e.name))found.push(link);
    h.pending.delete(e.id);
   }else if(!e.error){
    const link=peerResult(e.output);
    if(link?.localId)h.pending.set(e.id,{localId:link.localId,to:link.to});
   }
  }
  const at=page.nextBeforeAt,seq=page.nextBeforeSeq;
  h.before=page.hasMore&&at!=null&&seq!=null&&(!older||at<h.before.at||at===h.before.at&&seq<h.before.seq)?{at,seq}:null;
  if(!h.before)h.pending.clear();
  history.set(id,h);remember(id,found.reverse());
 }
 async function scan(authorization,session){
  const {id}=session;
  let t=tracked.get(id),more=true;
  while(more){
   const {messages,page}=await get(authorization,`/api/sessions/${id}/messages?limit=200`+(t?.at?`&afterAt=${t.at}&afterSeq=${t.seq}&epoch=${t.epoch}`:''));
   const latest=!t?.at||page.reset;
   const state=trackPeers(latest?undefined:t.state,messages);
   if(latest)indexPage(session,{messages,page});
   else{
    remember(id,state.links);
    if(history.has(id))indexIncoming(history.get(id),session,messages);
   }
   t={state,epoch:page.epoch??0,at:latest?page.snapshotHeadAt:page.nextAfterAt,seq:latest?page.snapshotHeadSeq:page.nextAfterSeq};tracked.set(id,t);
   more=!latest&&page.hasMore===true;
  }
 }
 // Do not replay historical events into the live task or waiting state.
 function olderPage(authorization,session,h){
  const {id}=session;
  if(backfills.has(id))return backfills.get(id);
  const cursor=h?.before;
  // HAPI accepts epoch only with afterAt. Validate it on the response for backwards reads.
  const query=cursor?'&beforeAt='+cursor.at+'&beforeSeq='+cursor.seq:'';
  const read=get(authorization,'/api/sessions/'+id+'/messages?limit=200'+query).then(data=>{
   if(cursor&&(h!==history.get(id)||h.before!==cursor))return false;
   if(data.page.reset||cursor&&(data.page.epoch??0)!==h.epoch){history.delete(id);tracked.delete(id);return false;}
   indexPage(session,data,!!cursor);return true;
  }).catch(()=>false).finally(()=>backfills.delete(id));
  backfills.set(id,read);return read;
 }
 // Inspect only as much of the recipient's history as is displayed. Search other visible
 // conversations only for missing senders, advancing a limited number of pages per poll.
 async function recover(authorization,rows,selected,depth){
  const receiver=history.get(selected);
  if(!receiver||!rows.has(selected))return;
  let budget=8;
  while(receiver.before&&receiver.count<Math.min(depth,1000)&&budget>0){
   budget--;
   if(!await olderPage(authorization,rows.get(selected),receiver))break;
  }
  const missing=()=>[...receiver.received].some(key=>links[key]?.to!==selected);
  if(!missing())return;
  // Prefer conversations we have not looked at over repeatedly paging a single long transcript.
  const candidates=[...rows.values()].filter(s=>s.id!==selected&&!scans.has(s.id));
  candidates.sort((a,b)=>Number(history.has(a.id))-Number(history.has(b.id)));
  for(const session of candidates){
   const h=history.get(session.id);
   if(h&&!h.before)continue;
   if(!missing()||budget===0)return;
   budget--;
   if(await olderPage(authorization,session,h)&&history.get(session.id)?.before)candidates.push(session);
  }
 }
 return {async read(authorization,visible,selected,depth=0){
  const {sessions}=await get(authorization,'/api/sessions'),shown=new Set(visible),rows=new Map(sessions.filter(s=>shown.has(s.id)).map(s=>[s.id,s]));await load();
  const active=[...rows.values()].filter(s=>s.active);
  for(const id of tracked.keys())if(!rows.get(id)?.active)tracked.delete(id);
  for(const [id,h] of history){
   const row=rows.get(id);
   if(!row||!row.active&&h.revision!==(row.contentRevision??row.updatedAt))history.delete(id);
  }
  // One reader at a time per conversation; a conversation that cannot be read simply shows no status.
  const needed=[...active],chosen=rows.get(selected);
  if(chosen&&!chosen.active&&!history.has(selected))needed.push(chosen);
  await Promise.all(needed.map(session=>{
   const {id}=session;
   if(!scans.has(id))scans.set(id,scan(authorization,session).catch(()=>{}).finally(()=>scans.delete(id)));
   return scans.get(id);
  }));
  await recover(authorization,rows,selected,depth);
  await saving;const states={};
  for(const {id} of active){
   const s=tracked.get(id)?.state;if(!s)continue;
   // Expiry ends this request. Activity on a later, unrelated turn cannot restart it.
   const time=now();
   s.sent=s.sent.filter(x=>{
    const key=id+':'+x.at+':'+x.callId;
    if(time-x.at>=waitLimit||expired.has(key))return false;
    const to=rows.get(x.to);
    if(!to||to.thinking||to.pendingRequestsCount>0||time-Math.max(x.at,to.updatedAt??0)<idleLimit)return true;
    // A reset or resume replays the latest page. Retire the individual call, not the peer.
    expired.add(key);
    if(expired.size>keptLinks)expired.delete(expired.values().next().value);
    return false;
   });
   const waiting=[...new Set(s.sent.filter(x=>rows.has(x.to)).map(x=>x.to))];
   const from=s.task&&(s.task.from??links[s.task.localId]?.from);
   if(waiting.length||s.task)states[id]={...(waiting.length?{waiting}:{}),...(s.task?{task:true}:{}),...(rows.has(from)?{from}:{})};
  }
  return {states,senders:Object.fromEntries(Object.entries(links).filter(([,l])=>rows.has(selected)&&l.to===selected&&rows.has(l.from)).map(([localId,l])=>[localId,l.from]))};
 }};
}
