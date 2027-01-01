// Sessions are cited the way HAPI's peer tools read them: [title](/sessions/<id>). The id decides; the title is a label.
const uuid='[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const target=new RegExp(`^/sessions/(${uuid})$`),citation=new RegExp(String.raw`\[((?:\\.|[^\\\]\n])*)\]\(/sessions/(${uuid})\)`,'g');
const plain=title=>title.replace(/\\([\\[\]])/g,'$1');
export const sessionTarget=href=>target.exec(href)?.[1]??null;
export const sessionReference=(id,title='')=>`[${title.replace(/[\s[\]\\]+/g,' ').trim()||id.slice(0,8)}](/sessions/${id})`;
// Both the composer and sent messages use the same source offsets and session IDs.
export function* sessionCitations(text){
 for(const m of text.matchAll(citation))yield {from:m.index,to:m.index+m[0].length,id:m[2],title:plain(m[1])};
}
export function sessionParts(text){
 const parts=[];let start=0;
 for(const {from,to,id,title} of sessionCitations(text)){if(from>start)parts.push(text.slice(start,from));parts.push({id,title});start=to;}
 if(start<text.length)parts.push(text.slice(start));
 return parts;
}
// HAPI 0.37.2 delivers peer traffic as ordinary user messages; only their fixed opening tells them apart
// (cli pingPeer.ts forwardPeerReply, shared peerParentStamp.ts). Anything else stays the person's own message.
const reply=new RegExp(String.raw`^Reply from peer \[(.{1,300}?)\]\(/sessions/(${uuid})\):\n\n([\s\S]*)$`);
const ended=new RegExp(String.raw`^(?:The task sent to peer|Peer) \[(.{1,300}?)\]\(/sessions/(${uuid})\) (was canceled before it ran|stopped without replying|has not finished after)[^\n]*$`);
const request=new RegExp(String.raw`^## Parent\n- Orchestrator chip \(mandatory\): \[((?:\\.|[^\\\]\n])*)\]\(/sessions/(${uuid})\)\n  Title is [^\n]*\n(?:- agentSessionId: [^\n]*\n)?\n([\s\S]+)$`);
const outcome={'was canceled before it ran':'맡긴 작업이 시작되기 전에 취소되었습니다.','stopped without replying':'답변 없이 작업이 끝났습니다. 그 대화를 열어 확인하세요.','has not finished after':'오래 끝나지 않아 기다리기를 멈췄습니다. 그 대화를 열어 확인하세요.'};
export function peerMessage(text){
 let m;
 if((m=reply.exec(text)))return {kind:'reply',title:m[1],id:m[2],text:m[3]};
 if((m=ended.exec(text)))return {kind:'ended',title:m[1],id:m[2],text:outcome[m[3]]};
 if((m=request.exec(text)))return {kind:'request',title:plain(m[1]),id:m[2],text:m[3]};
 return null;
}
// Every message another conversation sent carries this id prefix (pingPeer.ts); a person's own message never does.
export const fromPeer=localId=>typeof localId==='string'&&localId.startsWith('ping-peer-');
// The latest delivered outcome and a newer outstanding request can coexist.
// Resolve names from the current visible catalog, never from a quoted title.
export function delegatedResults(rows,messages,waiting,filter='all'){
 const allowed=new Map(rows.map(r=>[r.id,r])),byId=new Map();
 for(const m of messages.slice().reverse()){
  if(m.content?.role!=='user'||!fromPeer(m.localId))continue;
  const body=m.content.content,peer=peerMessage(typeof body==='string'?body:body?.text);
  if(!peer||peer.kind==='request'||!allowed.has(peer.id)||byId.has(peer.id))continue;
  const text=peer.text.trim();
  byId.set(peer.id,{...allowed.get(peer.id),ended:peer.kind==='ended',
   reply:text.length>600?text.slice(0,600)+'…':text,at:m.createdAt});
 }
 for(const id of waiting){
  if(allowed.has(id))byId.set(id,{...byId.get(id)??allowed.get(id),waiting:true});
 }
 return [...byId.values()].filter(r=>filter==='replied'?r.reply&&!r.ended:filter==='waiting'?r.waiting:true);
}
export function peerDraft(target,rows){
 const ref=id=>{
  const peer=rows.find(r=>r.id===id);
  if(!peer||!sessionTarget('/sessions/'+id))throw Error('대화 목록이 바뀌었어요. 대상을 다시 확인해 주세요.');
  return sessionReference(id,peer.title);
 };
 if(target.action==='compare'&&target.id!==target.otherId){
  return ref(target.id)+' 및 '+ref(target.otherId)+' 두 대화의 의견을 비교해 줘. 이 대화에 도착한 답변을 우선 사용하고 부족하면 inspect_peer로만 확인해 줘. 공통점, 차이점, 근거와 권장안을 정리해 줘. 다른 대화를 깨우거나 메시지를 보내지 마.';
 }
 if(target.action==='delegate'&&target.text?.trim()&&!target.text.includes('/sessions/')){
  return ref(target.id)+' 이 대화에 다음 작업을 맡기고 답변을 여기로 받아 줘.\n'+target.text.trim();
 }
 throw Error('맡길 대화와 요청을 다시 확인해 주세요.');
}
// An accepted ping_peer/spawn_peer result (startHappyServer.ts). `reply`: HAPI will post the answer back here.
const accepted=new RegExp(String.raw`^(?:Accepted for|queued to|steered to|Spawned) (${uuid})(?: \(resumed\))? \((.*?)\)(?: localId=(ping-peer-[\w-]+)| *(?=;|$))`);
export const resultText=o=>typeof o==='string'?o:Array.isArray(o)?o.map(b=>b?.text??'').join('\n'):o?.content!==undefined?resultText(o.content):'';
export function peerCall(name,output){
 return /(ping|spawn)_peer$/.test(name??'')?peerResult(output):null;
}
// When reading older pages, pair this candidate with the actual tool name before using it.
export function peerResult(output){
 const text=resultText(output),m=accepted.exec(text);
 return m?{to:m[1],name:m[2],localId:m[3]??null,reply:text.includes('; its reply will be posted here')}:null;
}
// Entries for the composer's # list. Search without spaces so multiword titles can match a single term.
export function sessionMentions(sessions,term,max=Infinity){
 const flat=v=>v.toLowerCase().replace(/\s+/g,''),wanted=flat(term);
 const counts=new Map();
 for(const s of sessions)counts.set(s.title,(counts.get(s.title)??0)+1);
 return sessions.filter(s=>flat(s.title).includes(wanted)||flat(s.location??'').includes(wanted)).slice(0,max)
  .map(s=>({fileName:s.title,location:s.location,dot:s.dot,filePath:[counts.get(s.title)>1&&s.id.slice(0,8),s.detail].filter(Boolean).join(' · '),
    fullPath:s.id,insert:sessionReference(s.id,s.title)}));
}
