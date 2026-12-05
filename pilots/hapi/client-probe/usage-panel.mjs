import {formatReset,formatMoment,windowLabel,latestClaudeLimit} from './usage-limits.mjs';
import {engines,engineName} from './engines.mjs';

export function usageLines({claude=null,codex=null,agy=null,now=Date.now(),timeZone}={}){
 const o={timeZone},when=at=>formatMoment(at,now,o);
 const c=claude?{lines:[{text:claude.state==='reached'?`${claude.label}에 도달했습니다 · 초기화 ${formatReset(claude.resetsAt,now,o)}`:`${claude.label} ${claude.percent}% 사용 · 초기화 ${formatReset(claude.resetsAt,now,o)}`,tone:claude.resetsAt<=now?'stale':claude.state==='reached'?'reached':claude.percent>=80?'high':''}],note:`이 대화의 마지막 Claude 한도 알림${Number.isFinite(claude.at)?` · 받은 시각 ${when(claude.at)}`:''}`}
  :{lines:[],note:'Claude는 한도에 가까워지거나 도달했을 때만 알려 줍니다. 이 대화에서 받은 한도 알림이 없습니다.'};
 let x;
 if(codex?.state==='ok')x={lines:codex.windows.map(w=>w.resetsAt<=now?{text:`${windowLabel(w.windowMinutes)} · 기록 이후 초기화 시각이 지나 지금 사용량은 확인 안 됨`,tone:'stale'}:{text:`${windowLabel(w.windowMinutes)} ${Math.round(w.usedPercent)}% 사용 · 초기화 ${formatReset(w.resetsAt,now,o)}`,tone:w.usedPercent>=100?'reached':w.usedPercent>=80?'high':''}),
  note:`이 Mac의 최근 Codex 기록 기준${codex.plan?` · 요금제 ${codex.plan}`:''}${Number.isFinite(codex.observedAt)?` · 기록 시각 ${when(codex.observedAt)}`:''}`};
 else x={lines:[],note:{'no-records':'Codex 기록에서 한도 정보를 찾지 못했습니다. Codex로 대화하면 기록됩니다.','connection-required':'Codex CLI 연결을 확인한 뒤 표시합니다.'}[codex?.state]??'Codex 한도를 불러오지 못했습니다.'};
 const g=agy?.state==='ok'?{lines:agy.windows.map(w=>Number.isFinite(w.resetsAt)&&w.resetsAt<=now
  ?{text:`${windowLabel(w.windowMinutes)} · 초기화 시각이 지나 지금 잔여량은 확인 안 됨`,tone:'stale'}
  :{text:`${windowLabel(w.windowMinutes)} ${Number(w.remainingPercent.toFixed(1))}% 남음 · 초기화 ${formatReset(w.resetsAt,now,o)}`,tone:w.remainingPercent===0?'reached':w.remainingPercent<=20?'high':''}),
  note:`Antigravity 조회 시각 ${when(agy.observedAt)}`}
  :{lines:[],note:{'no-records':'Gemini 한도 정보가 없습니다.','connection-required':'Antigravity CLI 연결을 확인해 주세요.'}[agy?.state]??'Gemini 한도를 불러오지 못했습니다.'};
 return {claude:c,codex:x,agy:g};
}
export function createUsagePanel({root,api,messages}){
 if(!root)return null;
 const list=document.createElement('div'),refresh=document.createElement('button');
 let id,agent,visible=false,limits=null,loadedAt=0,loading=null;
 refresh.type='button';refresh.textContent='한도 다시 확인';refresh.className='usage-refresh';root.append(list,refresh);
 function paint(){
  root.hidden=!agent;
  if(!agent||!visible)return;
  const part=usageLines(agent==='claude'?{claude:latestClaudeLimit(messages())}:{[agent]:limits})[agent];
  const box=document.createElement('div');box.className='usage-agent';
  const title=document.createElement('strong');title.textContent=engineName(agent);box.append(title);
  for(const line of part.lines){const p=document.createElement('p');p.className='usage-line'+(line.tone?' '+line.tone:'');p.textContent=line.text;box.append(p);}
  const note=document.createElement('small');note.textContent=loading?'구독 사용량 확인 중…':part.note;box.append(note);list.replaceChildren(box);
  refresh.hidden=agent==='claude';refresh.disabled=!!loading;
 }
 function load(force=false){
  if(!id||agent==='claude'||loading||!force&&Date.now()-loadedAt<60000)return;
  const requestAgent=agent;
  const request=loading=api(`/api/sessions/${encodeURIComponent(id)}/usage-limits`).then(r=>{
   if(loading===request)limits=r?.agent===requestAgent?r.limits:null;
  },()=>{if(loading===request)limits=null;}).finally(()=>{
   if(loading===request){loading=null;loadedAt=Date.now();paint();}
  });
 }
 refresh.onclick=()=>{load(true);paint();};
 function render(session,show=false){
  const next=engines.includes(session?.metadata?.flavor)?session.metadata.flavor:null;
  const changed=id!==session?.id||agent!==next;
  if(changed){id=session?.id;agent=next;limits=null;loadedAt=0;loading=null;list.replaceChildren();}
  if(show&&(changed||!visible)&&agent)load();
  visible=show;paint();
 }
 return {render,clear:()=>render(null)};
}
