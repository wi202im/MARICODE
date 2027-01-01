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
