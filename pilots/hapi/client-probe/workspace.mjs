import {engineName} from './engines.mjs';
import {worktreePresentation} from './git-status.mjs';
import {sessionWorking} from './turn-alerts.mjs';
// Titles come from the catalog as well as live detail, so an unavailable detail
// request cannot turn every row back into the same provider placeholder.
export function sessionTitle(config,snapshot){
 const m=snapshot?.metadata??{};
 const meaningful=v=>typeof v==='string'&&v.trim()&&!/^(Claude 작업|Codex 작업|작업 세션|새 대화 · .+)$/.test(v.trim());
 if(typeof config.displayName==='string'&&config.displayName.trim())return config.displayName;
 return [m.name,m.summary?.text,config.label,config.firstPrompt].find(meaningful)?.trim()??('새 대화 · '+config.id.slice(0,8));
}
export function sessionPresentation(config,snapshot,{stale=false}={}){
 const m=snapshot?.metadata??{},title=sessionTitle(config,snapshot);
 const worktree=worktreePresentation({...m,worktree:m.worktree??config.worktree});
 if(worktree&&config.worktree?.worktreePath===m.path&&config.workspaceLabel)worktree.name=config.workspaceLabel;
 const approval=Object.keys(snapshot?.agentState?.requests??{}).length>0,working=sessionWorking(snapshot);
 const state=stale?'상태 확인 필요':!snapshot?'확인 중':!snapshot.active?'실행 종료':approval?'승인 필요':working?'작업 중':'입력 대기';
 return {active:snapshot?.active,updatedAt:snapshot?.updatedAt??config.updatedAt??config.createdAt??0,priority:!snapshot?.active?0:approval?3:working?2:1,title,workspace:config.workspaceLabel??'기본 작업공간',workspaceId:config.workspaceId??null,worktree,machineId:typeof m.machineId==='string'?m.machineId:'',host:typeof m.host==='string'?m.host:'',projectPath:typeof m.path==='string'?m.path:'',engine:engineName(m.flavor??config.agent),shortId:config.id.slice(0,8),project:config.projectLabel??(typeof m.path==='string'?m.path.split('/').filter(Boolean).at(-1):'작업 폴더'),state};
}

export function groupSessions(cards){
 const servers=new Map();
 for(const card of cards){
  const key=card.machineId||'unresolved';
  if(!servers.has(key))servers.set(key,{key,name:card.host||'서버 확인 중',projects:[],running:0,approvals:0,count:0});
  const server=servers.get(key);server.count++;server.running+=Number(card.state==='작업 중');server.approvals+=Number(card.state==='승인 필요');
  const path=card.projectPath||'';let project=server.projects.find(p=>p.path===path);
  if(!project){project={path,name:path.split('/').filter(Boolean).at(-1)||'프로젝트 확인 중',cards:[]};server.projects.push(project);}
  project.cards.push(card);
 }
 return [...servers.values()];
}

// Match exact folders, never a display name; a machine owns its own sessions.
export function projectTree(projects,cards){
 const groups=[],remaining=new Set(cards);
 for(const project of projects){
  const matches=cards.filter(c=>(c.projectPath||c.config.project)===(project.path??project.label));
  const machines=new Map();
  for(const c of matches){const machine=c.machineId||'unresolved';if(!machines.has(machine))machines.set(machine,[]);machines.get(machine).push(c);remaining.delete(c);}
  if(!machines.size)machines.set('',[]);
  for(const [machine,items] of machines)groups.push({key:JSON.stringify(['registered',project.key,machine]),project,path:project.path??project.label,label:project.label,host:machines.size>1?items[0]?.host||machine:'',cards:items});
 }
 for(const server of groupSessions([...remaining]))for(const project of server.projects)groups.push({key:JSON.stringify(['observed',server.key,project.path]),project:null,path:project.path,label:project.name,host:server.name,cards:project.cards});
 return groups;
}
export function workspaceChrome({session,connected,history,loadingHistory=false,messageCount=0,pendingKind}){
 return {
  activity:!!session&&(!connected||!session.active||!!session.thinking||Object.keys(session.agentState?.requests??{}).length>0||['archive','resume'].includes(pendingKind)),
  older:loadingHistory||!!history?.hasMore&&!history.limited&&messageCount<1000
 };
}
// Project = source collection; workspace = an exact execution folder; session = an AI conversation.
// Legacy rows keep a default workspace and observed sessions remain separated by machine/path.
export function workspaceHierarchy(projects,cards){
 const result=new Map();
 for(const group of projectTree(projects,cards)){
  const row=group.project;if(row?.delegated)continue;
  const root=row?projects.find(p=>p.key===(row.projectId??row.parentKey??row.key)):null;
  const key=row?'project:'+(row.projectId??row.parentKey??row.key):'observed:'+group.key;
  if(!result.has(key))result.set(key,{key,label:row?.projectLabel??root?.label??group.label,path:root?.path??group.path,project:root??row,workspaces:[]});
  result.get(key).workspaces.push({...group,label:row?.workspaceLabel??(row?.parentKey?row.label:'기본 작업공간'),kind:row?.worktree?'worktree':'directory'});
 }
 // A worktree HAPI made for a delegated conversation is where that conversation runs, not a place the person set up:
 // its conversations are listed with the project's own ones.
 for(const group of projectTree(projects,cards).filter(g=>g.project?.delegated&&g.cards.length)){
  const base=group.project.projectId??group.project.parentKey,target=result.get('project:'+base)?.workspaces.find(w=>w.project.key===base);
  target?.cards.push(...group.cards);
 }
 return [...result.values()];
}
// Decide from the complete hierarchy, before search or ended-session filtering.
// A child worktree or multiple execution machines must keep its location row.
export function inlineDefaultWorkspace(project){
 const w=project.workspaces?.[0];
 return project.workspaces?.length===1&&!!w.project&&!w.project.parentKey&&w.kind!=='worktree'&&w.path===project.path;
}
// Sidebar rows: "3분 전" style recency. Re-rendered with the list, so it stays roughly current without a clock.
export function relativeTime(at,now=Date.now()){
 const t=typeof at==='string'?Date.parse(at):at;if(!Number.isFinite(t)||t<=0)return '';
 const s=Math.max(0,(now-t)/1000);
 if(s<60)return '방금';if(s<3600)return `${Math.floor(s/60)}분 전`;if(s<86400)return `${Math.floor(s/3600)}시간 전`;if(s<7*86400)return `${Math.floor(s/86400)}일 전`;
 const d=new Date(t);return (d.getFullYear()!==new Date(now).getFullYear()?d.getFullYear()+'년 ':'')+`${d.getMonth()+1}월 ${d.getDate()}일`;
}
// Sidebar row status, most urgent first (as t3code): approval, working, then a finished turn not yet opened.
// `peer` (delegations.mjs): working on another conversation's request, or idle until the one it asked answers.
export function rowStatus(state,unseenDone,peer){
 if(state==='승인 필요')return {label:state,dot:'amber'};
 if(state==='작업 중')return {label:peer?.task?'맡은 일 작업 중':state,dot:'working'};
 if(state==='입력 대기'&&peer?.waiting)return {label:'답변 기다리는 중',dot:'waiting'};
 if(state==='입력 대기'&&unseenDone)return {label:'작업 완료',dot:'done'};
 return {label:state,dot:state==='실행 종료'?'ended':''};
}
