import {icon} from './icons.mjs';
import {chatTimeline,describeTool,editPreview,formatDuration} from './chat-presentation.mjs';
import {renderMarkdown,copyButton,sessionLink} from './markdown.mjs';
import {peerMessage,fromPeer,sessionParts} from './session-links.mjs';
import {formatSize,sentPreview} from './attachments.mjs';
import {limitText} from './usage-limits.mjs';
const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
const readable=v=>typeof v==='string'?v:JSON.stringify(v??null,null,2);
const rendered=new WeakMap(),rowNodes=new WeakMap();
export function renderEdit(input){
 const value=editPreview(input);if(!value)return null;
 const box=node('div','edit-preview');
 for(const [key,label] of [['before','변경 전'],['after','변경 후'],['patch','변경 내용']])if(typeof value[key]==='string'){
  const section=node('section',key);section.append(node('small','',label),node('pre','',value[key].slice(0,12000)+(value[key].length>12000?'\n… 표시 생략':'')));box.append(section);
 }
 return box;
}
export function renderTool(tool,open=false,root=null){
 const v=describeTool(tool),detail=node('details','activity-tool');detail.dataset.callId=tool.id;detail.open=open;
 // Project paths read better relative; the full value stays in the tooltip.
 const target=root&&v.summary.startsWith(root+'/')?v.summary.slice(root.length+1):v.summary,description=node('span','tool-description',target);description.title=v.summary;
 const summary=node('summary');summary.append(node('span','tool-kind',v.label),description,node('span','tool-state '+tool.state,v.status),node('time','',formatDuration(tool.duration)));detail.append(summary);
 if(tool.parent)detail.append(node('p','nested-label','하위 에이전트의 작업'));
 const plan=tool.input?.todos??tool.input?.plan;
 if(v.plan&&Array.isArray(plan)){
  const list=node('ul','plan-list');for(const p of plan){const item=node('li',p.status,` ${p.content??p.step??''}`);item.prepend(icon(p.status==='completed'?'pass':p.status==='in_progress'?'circle-filled':'circle-large-outline'));list.append(item);}detail.append(list);
 }
 const edit=v.edit?renderEdit(tool.input):null;if(edit)detail.append(edit);
 const raw=node('details','activity-raw');raw.append(node('summary','','입력·결과 원문'),node('pre','',`입력\n${readable(tool.input).slice(0,12000)}\n\n결과\n${tool.state==='waiting'?'아직 결과가 전달되지 않았습니다.':readable(tool.output).slice(0,16000)}`));detail.append(raw);
 return detail;
}
// Two-step confirm survives re-renders: the first click arms one message, the second forks.
let armedFork=null,armedTimer=null;
function forkButton(localId,onFork){
 const b=document.createElement('button');b.type='button';b.className='copy-button fork-button';const armed=armedFork===localId;
 b.textContent=armed?'새 대화로 분기 확인 · 원래 대화·파일은 그대로':'여기서 분기';
 b.title='이 메시지 직전까지의 대화로 새 세션을 만듭니다. 파일 변경은 되돌리지 않습니다.';
 b.onclick=()=>{if(armedFork!==localId){armedFork=localId;clearTimeout(armedTimer);armedTimer=setTimeout(()=>{armedFork=null;},8000);b.textContent='새 대화로 분기 확인 · 원래 대화·파일은 그대로';return;}armedFork=null;onFork(localId);};
 return b;
}
export function renderConversation(container,messages,{engine,session,onFork,queued,onDiff,onGitReview,peers}={}){
 const signature=JSON.stringify([session?.id,engine,messages,peers,session?.agentState?.completedRequests,!!onFork,armedFork,[...(queued?.ids??[])],[...(queued?.busy??[])],!!queued?.steer,!!queued?.onInterrupt,!!queued?.stopping]);
 if(rendered.get(container)===signature)return;rendered.set(container,signature);
 const opened=new Set([...container.querySelectorAll('details[open]')].map(e=>e.dataset.key??e.dataset.callId));
 // Activity groups open on their own while a step runs and close when done, unless the person toggled them.
 const manual=new Map([...container.querySelectorAll('details.activity-group[data-manual]')].map(e=>[e.dataset.key,e.open]));
 const rel=(text,root)=>root&&text.startsWith(root+'/')?text.slice(root.length+1):text;
 // Rows that look the same keep their element, so a new message neither rebuilds a long conversation nor drops a text selection.
 const before=rowNodes.get(container)??new Map(),after=new Map(),base=JSON.stringify([session?.id,engine,session?.metadata?.path]);
 // `peers`: current titles by conversation id, and which conversation sent a delivered request (HAPI does not say).
 const titleOf=(id,known)=>peers?.titles?.[id]??known,peerOf=row=>{
  if(row.kind==='delegation')return {...row,id:row.to,title:titleOf(row.to,row.name)};
  if(row.view?.role!=='user'||row.parent||!fromPeer(row.localId))return null;
  const peer=peerMessage(row.view.text)??{kind:'request',id:peers?.senders?.[row.localId]??null,title:'',text:row.view.text};return {...peer,title:titleOf(peer.id,peer.title)};
 };
 const nodes=chatTimeline(messages).map(row=>{
  const look=base+JSON.stringify([row,peerOf(row),row.view?.role==='user'?[!!onFork,armedFork===row.localId,queued?.ids?.has(row.key),queued?.busy?.has(row.key),!!queued?.steer,!!queued?.onInterrupt,!!queued?.stopping]:0,row.attachments?.map(a=>!!sentPreview(a))]);
  const element=before.get(look)?.shift()??build(row);after.set(look,[...(after.get(look)??[]),element]);return element;
 });
 rowNodes.set(container,after);
 function stamp(label,at){if(Number.isFinite(at)){const time=node('time','',new Date(at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}));time.title=new Date(at).toLocaleString('ko-KR');label.append(time);}}
 function byline(peer,relation,at){
  const label=node('small','message-byline'),from=node('span','',peer.id||peer.title?' 대화'+relation:'다른 대화'+relation);
  if(peer.id)from.prepend(sessionLink(peer.id,peer.title||peer.id.slice(0,8)));else if(peer.title)from.prepend(node('strong','',peer.title));label.append(from);stamp(label,at);return label;
 }
 function build(row){
  if(row.kind==='command'){const box=node('section','cli-output'+(row.error?' error':''));box.append(node('small','',row.error?'Claude Code 명령 오류':'Claude Code 명령 결과'),node('pre','',row.text),copyButton(row.text,'명령 결과 복사'));return box;}
  if(row.kind==='duration')return node('p','turn-duration',row.text);
  if(row.kind==='limit'){const e=row.limit,p=node('p','session-notice usage-limit'+(e.state==='reached'?' error':''),limitText(e));p.title='Claude가 보고한 구독 사용량 한도 알림입니다. 시각은 이 기기 기준으로 표시합니다.';return p;}
  if(row.kind==='notice'){return node('p','session-notice'+(row.error?' error':''),row.text);}
  if(row.kind==='changes'){
   const box=node('section','changes-card'),head=node('header'),added=row.files.reduce((n,f)=>n+f.added,0),removed=row.files.reduce((n,f)=>n+f.removed,0);
   head.append(icon('diff'),node('strong','',`변경된 파일 ${row.files.length}개`),node('span','diff-add',`+${added}`),node('span','diff-del',`−${removed}`));
   if(onGitReview){const git=node('button','changes-git','Git 전체 변경');git.type='button';git.title='터미널 명령으로 바뀐 파일까지 Git 기준으로 봅니다';git.onclick=onGitReview;head.append(git);}
   const list=node('ul');for(const f of row.files){const li=node('li'),b=node('button','changes-file'),path=rel(f.path,session?.metadata?.path),slash=path.lastIndexOf('/');b.type='button';b.title=`${path} 변경 내용 보기`;
    b.append(node('span','changes-name',path.slice(slash+1)),node('span','changes-dir',slash>0?path.slice(0,slash):''),node('span','changes-kind',f.kind==='add'?'새 파일':f.kind==='delete'?'삭제':f.kind==='write'?'새로 쓰기':''),node('span','diff-add',`+${f.added}`),node('span','diff-del',`−${f.removed}`));
    b.disabled=!onDiff;b.onclick=()=>onDiff?.({path,diff:f.diff,label:`${path} · 이번 턴의 변경`});li.append(b);list.append(li);}
   box.append(head,list,node('small','changes-note','AI가 편집 도구로 바꾼 파일입니다. 명령으로 바뀐 파일은 ‘Git 전체 변경’에서 보세요.'));return box;
  }
  if(row.kind==='reasoning'){const box=node('details','reasoning-block');box.dataset.key=row.key;box.open=opened.has(row.key);const s=node('summary');s.append(icon('lightbulb'),node('span','reasoning-title','생각'),node('span','reasoning-preview',row.text.split('\n').find(l=>l.trim())?.replace(/[*#`_]/g,'').trim()??''));box.append(s,renderMarkdown(row.text));return box;}
  if(row.kind==='activity'){
   const group=node('details','activity-group');group.dataset.key=row.key;
   const failed=row.tools.filter(t=>t.state==='error').length,waiting=row.tools.filter(t=>t.state==='waiting').length,running=row.tools.findLast(t=>t.state==='waiting');
   if(manual.has(row.key)){group.dataset.manual='';group.open=manual.get(row.key);}else group.open=waiting>0;
   const labels=[...new Set(row.tools.map(t=>describeTool(t).label))],now=running&&describeTool(running);
   const title=running?`${now.label} · ${rel(now.summary,session?.metadata?.path)} 진행 중…`:`${labels.join(' · ')} ${row.tools.length}건 완료`;
   const heading=node('summary');heading.onclick=()=>{group.dataset.manual='';};heading.append(node('span','activity-dot '+(waiting?'waiting':failed?'error':'result')),node('span','activity-title',`${row.parent?'하위 작업 · ':''}${title}`),node('span','activity-summary',waiting?`${row.tools.length-waiting}/${row.tools.length}단계`:failed?`${failed}건 실패`:''));group.append(heading);
   for(const tool of row.tools)group.append(renderTool(tool,opened.has(tool.id),session?.metadata?.path));return group;
  }
  const peer=peerOf(row);
  if(row.kind==='delegation'){
   const el=node('div','bubble peer-message sent'+(row.error?' error':'')+(row.parent?' child-message':'')),label=byline(peer,row.error?'에 맡기지 못했거나 전달을 확인하지 못했습니다':'에 맡김',row.at);
   el.append(label);if(row.error)el.append(node('p','peer-error',row.error));if(row.text)el.append(renderMarkdown(row.text),copyButton(row.text,'맡긴 내용 복사'));return el;
  }
  const body=peer?.text??row.view.text;
  const el=node('div',`bubble ${peer?'peer-message':row.view.role}${row.parent?' child-message':''}`),label=peer?byline(peer,peer.kind==='request'?'가 맡긴 작업':peer.kind==='reply'?'의 답변':'에 맡긴 작업',row.at):node('small','message-byline',row.view.role==='user'?'나':row.parent?'하위 에이전트':engine??'에이전트');
  if(!peer)stamp(label,row.at);
  if(peer||row.view.role==='agent')el.append(label,renderMarkdown(body));
  else{const own=node('span');own.append(...sessionParts(body).map(p=>typeof p==='string'?p:sessionLink(p.id,p.title)));el.append(label,own);}
  if(Array.isArray(row.attachments))for(const a of row.attachments){
   const label=`${a?.filename??'첨부파일'}${a?.size?` · ${formatSize(a.size)}`:''}`,preview=sentPreview(a);
   if(!preview){el.append(node('span','sent-attachment',`▧ ${label}`));continue;}
   const figure=node('figure','sent-attachment sent-image'),image=node('img');image.src=preview;image.alt=a.filename??'첨부 이미지';image.loading='lazy';image.decoding='async';
   figure.append(image,node('figcaption','',label));el.append(figure);
  }
  if(body)el.append(copyButton(body,row.view.role==='user'?'메시지 복사':'답변 복사'));
  if(onFork&&!peer&&row.view.role==='user'&&row.localId&&!row.parent&&!queued?.ids?.has(row.key))el.append(forkButton(row.localId,onFork));
  if(row.view.role==='user'&&queued?.ids?.has(row.key)){el.classList.add('queued');const bar=node('div','queue-bar'),busy=queued.busy?.has(row.key);bar.append(node('span','queue-label','대기 중 · 지금 작업이 끝나면 전달됩니다'));
   const cancel=node('button','','취소');cancel.type='button';cancel.disabled=busy;cancel.onclick=()=>queued.onCancel(row.key);bar.append(cancel);
   if(queued.steer){const steer=node('button','','지금 반영');steer.type='button';steer.title='진행 중인 작업에 바로 전달합니다. 실행 중인 도구가 있으면 끝난 뒤 반영됩니다.';steer.disabled=busy;steer.onclick=()=>queued.onSteer(row.key);bar.append(steer);}
   if(queued.onInterrupt){const now=node('button','','중지하고 바로 보내기');now.type='button';now.title='지금 작업을 멈추고 이 메시지를 바로 보냅니다. 이미 바뀐 파일은 되돌리지 않습니다.';now.disabled=busy||queued.stopping;now.onclick=queued.onInterrupt;bar.append(now);}el.append(bar);}
  return el;
 }
 const done=Object.values(session?.agentState?.completedRequests??{}).sort((a,b)=>(a.completedAt??0)-(b.completedAt??0)).slice(-3);
 if(done.length){const receipt=node('details','approval-receipts');receipt.append(node('summary','',`최근 확인 내역 ${done.length}건`));for(const r of done)receipt.append(node('p','',`${r.status==='denied'?'거절':r.status==='canceled'?'취소':r.status==='resolved'?'답변 처리':'허용'} · ${r.tool}${r.decision==='approved_for_session'||r.allowTools?.length?' · 세션 범위':''}`));nodes.push(receipt);}
 // Removing first keeps the remaining rows in place instead of moving each one past the removed ones.
 const keep=new Set(nodes);for(const e of [...container.childNodes])if(!keep.has(e))e.remove();
 let at=container.firstChild;for(const n of nodes)if(n===at)at=at.nextSibling;else container.insertBefore(n,at);
}
