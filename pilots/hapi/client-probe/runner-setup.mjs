import {engines} from './engines.mjs';
import {sessionTitle} from './workspace.mjs';
// A new project folder needs a Runner restart, which is refused while sessions run; keep that reason visible.
export const runnerSetupReason=error=>['RUNNER_ACTIVE','RUNNER_UNCONFIRMED'].includes(error?.code)?error.code:'RUNNER_SETUP';
import {workspaceChoices,workspaceRequest,createWorkspacePlans} from './workspace-plans.mjs';
import {projectRegistry,legacyProjectId} from './project-registry.mjs';
import {randomUUID} from 'node:crypto';
import {createRunnerWorkspace} from './runner-workspace.mjs';
import {readFile,readdir,stat,lstat,realpath,mkdir,rm,writeFile,rename} from 'node:fs/promises';
import {join,isAbsolute,dirname,basename} from 'node:path';
import {prepareRunner,accountRevision} from './machine-setup.mjs';
import {launchRunner} from './runner-launch.mjs';
import {claudeImports} from './claude-import.mjs';
import {codexImports} from './codex-import.mjs';
import {loginPhase,loginPending} from './login-state.mjs';
import {accountProfiles} from './account-profiles.mjs';
import {createSessionTerminal,terminalPending} from './session-terminal.mjs';
import {discoverClaudeSource,discoverCliSource} from './claude-source.mjs';
import {homedir} from 'node:os';
import {repoStates,pinMismatches,pinFrom,validBranch,remoteState,pullFastForward} from './branch-pin.mjs';
export async function ownerAuthorization(config){
 const token=await readFile(config.tokenFile,'utf8');
 const auth=await fetch(config.hubUrl+'/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accessToken:token}),redirect:'error',signal:AbortSignal.timeout(3000)});
 if(!auth.ok)throw Error();const {token:bearer}=await auth.json();if(typeof bearer!=='string'||!bearer)throw Error();return 'Bearer '+bearer;
}
async function neverStarted(config,id){
 try{const r=await fetch(config.hubUrl+'/api/sessions/'+encodeURIComponent(id)+'/messages?limit=1',{headers:{authorization:await ownerAuthorization(config)},redirect:'error',signal:AbortSignal.timeout(5000)});
  const data=r.ok?await r.json():null;return Array.isArray(data?.messages)&&data.messages.length===0;}catch{return false;}
}
async function machineId(config){return JSON.parse(await readFile(join(config.directory,'runner-home/settings.json'),'utf8')).machineId;}
export async function runnerConnected(config){
 const id=await machineId(config);if(typeof id!=='string'||!id)return false;
 const authorization=await ownerAuthorization(config);
 const r=await fetch(config.hubUrl+'/api/machines',{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(3000)});
 if(!r.ok)throw Error();const data=await r.json();
 if(!Array.isArray(data.machines)||!data.machines.some(m=>m.id===id))return false;
 // A persisted machine may appear before its RPC handlers have re-registered.
 const ready=await fetch(config.hubUrl+'/api/machines/'+encodeURIComponent(id)+'/agent-availability',{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(3000)});
 if(!ready.ok)return false;const availability=await ready.json();
 return Array.isArray(availability.agents)&&availability.agents.some(a=>engines.includes(a.agent)&&typeof a.available==='boolean');
}
async function runnerHasActive(config){
 const id=await machineId(config);if(typeof id!=='string'||!id)throw Error('Runner identity unavailable');
 const r=await fetch(config.hubUrl+'/api/sessions',{headers:{authorization:await ownerAuthorization(config)},redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error();const data=await r.json();if(!Array.isArray(data.sessions))throw Error();
 return data.sessions.some(s=>s.active&&s.metadata?.machineId===id);
}
function processAlive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
// The session list carries only a count; the requests themselves are in the session detail.
const awaiting=s=>s.pendingRequestsCount>0||Object.keys(s.agentState?.requests??{}).length>0;
export function createRunnerSetup(config,{prepare=prepareRunner,launch=launchRunner,connection=runnerConnected,hasActive=runnerHasActive,sessionTerminal=null,now=Date.now,alive=processAlive}={}){
 const url=new URL(config.hubUrl);
 if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Local Hub required');
 if(['directory','accountConfig','binary','tokenFile'].some(k=>typeof config[k]!=='string'||!isAbsolute(config[k])))throw Error('Absolute launcher paths required');
 const c={...config,hubUrl:url.origin,taskDirectory:join(config.directory,'tasks')},slot=config.directory;let busy=false,phase=null,child=null,resumePending=null;
 // Data shared by every Runner of this Mac (plans, worktrees, general chat, imports, handoffs) lives beside the primary slot,
 // so a request moved to another Runner continues the same plan. Lifecycle files stay per Runner slot.
 const shared=config.shared??slot;
 // A name given in Maricode is what the person calls the conversation, so AI peer tools must find it under that name in the Hub too.
 // Tried once per name; the lock keeps the AI's own retitling from replacing it. The list never waits for it.
 const namesSent=new Map();
 function shareName(authorization,s,name){
  if(!name||s.metadata.name===name&&s.metadata.titleLocked||namesSent.get(s.id)===name)return;namesSent.set(s.id,name);
  fetch(c.hubUrl+'/api/sessions/'+s.id,{method:'PATCH',headers:{authorization,'content-type':'application/json'},body:JSON.stringify({name,titleLocked:true}),redirect:'error',signal:AbortSignal.timeout(10000)}).then(r=>r.body?.cancel()).catch(()=>{});
 }
 // Same session in the official terminal UI, with this Runner generation's environment and Hub.
 const terminal=sessionTerminal??createSessionTerminal({directory:()=>slot+'.terminal',runner:()=>({prepared:c.directory,binary:c.binary,hubUrl:c.hubUrl,tokenFile:c.tokenFile})});
 async function generalDirectory(){return join(await realpath(dirname(shared)),basename(shared)+'.general','general-chat');}
 async function prepareGeneralDirectory(){
  const path=await generalDirectory();
  for(const part of [dirname(path),path]){
   try{await mkdir(part,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
   if(!(await lstat(part)).isDirectory()||await realpath(part)!==part)throw Error('General chat folder changed');
  }
  return path;
 }
 async function current(){
  try{const saved=JSON.parse(await readFile(slot+'.current.json','utf8')).directory;
   if(typeof saved!=='string'||!saved.startsWith(slot+'.generation-')||!/^[a-f0-9-]{36}$/.test(saved.slice((slot+'.generation-').length)))throw Error('Invalid generation');
   if(saved!==c.directory){if(child?.running)throw Error('Running generation changed');c.directory=saved;phase=null;child=null;}
  }catch(e){if(e.code!=='ENOENT')throw e;}
 }
 async function exclusive(fn){
  if(busy)throw Error('Operation pending');busy=true;let locked=false;
  try{await mkdir(slot+'.lifecycle-lock',{mode:0o700});locked=true;await current();return await fn();}
  finally{if(locked)await rm(slot+'.lifecycle-lock',{recursive:true});busy=false;}
 }

 async function exists(p){try{await stat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
 async function handoffLinks(){try{return JSON.parse(await readFile(shared+'.handoffs.json','utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}}
 async function state(){
  await current();
  if(phase)return phase==='running'&&!child?.running?'exited':phase;
  if(await exists(join(c.directory,'session-operation.json')))return 'unknown';
  if(await exists(join(c.directory,'runner-stopped.json')))return 'exited';
  if(await exists(join(c.directory,'runner-home')))return 'unknown';
  if(await exists(join(c.directory,'prepared.json')))return 'prepared';
  return await exists(c.directory)?'unknown':'unprepared';
 }
 async function snapshot(){
  try{
   const plan=JSON.parse(await readFile(join(c.directory,'prepared.json'),'utf8'));
   const configuration=plan.sourceRevision&&plan.sourceRevision===await accountRevision(c.accountConfig)?'matched':plan.sourceRevision?'changed':'unknown';
   return {configuration,project:plan.cwd,agents:plan.agents,binaries:plan.binaries};
  }catch{return {configuration:'unknown'};}
 }
 async function status(){
  const currentPhase=await state();let hub='not-checked';
  // Observe a surviving Runner after a web restart; never adopt its process.
  // A failed action in this owner must remain unconfirmed, even if Hub is online.
  const observed=currentPhase==='unknown'&&phase===null&&!child&&await exists(join(c.directory,'runner-home'));
  if(currentPhase==='running'||observed){try{hub=await connection(c)?'connected':'disconnected';}catch{hub='unknown';}}
  return {phase:currentPhase,observed,hub,hubUrl:c.hubUrl,...await snapshot(),workspaceAvailable:(currentPhase==='running'||observed)&&hub==='connected'};
 }
 async function action(expected,next,fn){
  return exclusive(async()=>{
   if(await state()!==expected)throw Error('Operation not available');phase=next;
   try{await fn();}catch{phase='unknown';throw Error('Result unconfirmed');}
  });
 }
 async function unresolvedTasks(){
  let files;try{files=await readdir(c.taskDirectory);}catch(e){if(e.code==='ENOENT')return false;throw e;}
  for(const f of files.filter(f=>/^[a-f0-9-]{36}\.json$/.test(f)))if(JSON.parse(await readFile(join(c.taskDirectory,f),'utf8')).state!=='created')return true;
  return false;
 }
 async function authorize(authorization){
  if(typeof authorization!=='string'||!authorization.startsWith('Bearer '))throw Object.assign(Error('Authentication required'),{status:401});
  const r=await fetch(c.hubUrl+'/api/sessions',{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Object.assign(Error('Workspace unavailable'),{status:r.status});return r.json();
 }
 async function activeAuthorizedSessions(auth){const data=await authorize(auth);if(!Array.isArray(data.sessions))throw Error('Session state unavailable');return data.sessions.some(s=>s.active);}
 async function projects(authorization){
  await authorize(authorization);const generalPath=await generalDirectory();
  if(!c.projectsPath){const t=await createRunnerWorkspace(c).target(authorization);return [{key:'',label:t.project,path:t.project}];}
  return projectRows(generalPath,true);
 }
 // Reading conversation history needs registered paths, not probes of every project disk.
 // Launch/file operations still validate their selected folder separately.
 async function projectRows(generalPath,checkFolders){
  const registry=projectRegistry(c.projectsPath);const registered=await registry.list();const availability=new Map();if(checkFolders)for(const p of registered){try{await registry.get(p.id);availability.set(p.id,true);}catch{availability.set(p.id,false);}}
  const rows=registered.map(p=>({key:p.id,label:p.path===generalPath?'일반 대화':p.name,general:p.path===generalPath,path:p.path,available:availability.get(p.id),projectId:p.projectId,projectLabel:p.path===generalPath?'일반 대화':p.projectLabel,workspaceId:p.workspaceId,workspaceLabel:p.workspaceLabel,...(p.parentId?{parentKey:p.parentId,worktree:p.worktree===true,...(p.delegated?{delegated:true}:{})}:{})}));
  const cfg=JSON.parse(await readFile(c.accountConfig,'utf8'));
  if(!cfg.cwd.endsWith('/local-setup/working-directory')&&!(await registry.list({includeRemoved:true})).some(p=>p.path===cfg.cwd))rows.unshift({key:'',label:cfg.cwd.split('/').at(-1),path:cfg.cwd,projectId:legacyProjectId(cfg.cwd)});
  return rows;
 }
 // A conversation another one started in its own worktree runs in a folder nobody registered, so it would be invisible.
 // Only the folder HAPI itself creates beside a registered project is taken in, and never one the person removed.
 async function adoptWorktrees(sessions,allowed){
  const found=new Map();for(const {metadata:m} of sessions){const base=allowed.find(p=>p.key&&!p.parentKey&&p.path===m.worktree?.basePath);
   if(base&&m.path===m.worktree.worktreePath&&dirname(m.path)===base.path+'-worktrees'&&!allowed.some(p=>p.path===m.path))found.set(m.path,base);}
  if(!found.size)return false;
  const registry=projectRegistry(c.projectsPath),known=new Set((await registry.list({includeRemoved:true})).map(p=>p.path));let added=false;
  for(const [path,base] of found)if(!known.has(path))try{if(await realpath(path)===path){await registry.add(path,{parentId:base.projectId,worktree:true,delegated:true});added=true;}}catch{/* Deleted, or the list is being edited: the next read tries again. */}
  return added;
 }
 async function launchCurrent(project){
  const path=join(c.directory,'prepared.json'),plan=JSON.parse(await readFile(path,'utf8'));
  // Every Runner opens every registered project, so a conversation can start a new one in another project (HAPI spawns on
  // the asking conversation's own Runner). Which Runner Maricode itself uses for a folder is still decided by the pool.
  let roots=config.roots?await config.roots(project):c.projectsPath?[]:[plan.cwd];
  if(c.projectsPath){
   const registry=projectRegistry(c.projectsPath);
   for(const row of await registry.list()){try{roots.push((await registry.get(row.id)).path);}catch{/* Missing unrelated folders do not block healthy workspaces. */}}
  }
  if(c.projectsPath&&!config.roots){
   // A prepared path must not reintroduce a removed or replaced workspace. Only the legacy default can be unregistered.
   const legacy=await accountDirectory(),known=await projectRegistry(c.projectsPath).list({includeRemoved:true});
   if(!known.some(row=>row.path===legacy)&&!legacy.endsWith('/local-setup/working-directory')){
    try{if((await stat(legacy)).isDirectory())roots.push(legacy);}catch{/* A missing default folder does not block the selected workspace. */}
   }
   if(!roots.length&&legacy===plan.cwd&&legacy.endsWith('/local-setup/working-directory'))roots.push(legacy);
   roots.push(await prepareGeneralDirectory());
  }
  // Delegated worktrees are registered individually. Their parent can contain unrelated folders.
  if(!roots.length)throw Error('No registered Runner workspace');
  await writeFile(path,JSON.stringify({...plan,workspaceRoots:[...new Set(roots)]})+'\n',{mode:0o600});
  const token=await readFile(c.tokenFile,'utf8');child=await launch({prepared:c.directory,binary:c.binary,hubUrl:c.hubUrl,token});phase='running';
 }
 async function accountDirectory(){return JSON.parse(await readFile(c.accountConfig,'utf8')).cwd;}
 async function refreshRequired(project,agent){
  const plan=JSON.parse(await readFile(join(c.directory,'prepared.json'),'utf8'));
  // Without a registered key the request means the account's default folder, not whichever folder prepared this generation.
  const path=c.projectsPath?project?(await projectRegistry(c.projectsPath).get(project)).path:await accountDirectory():plan.cwd;
  const served=(plan.workspaceRoots??[plan.cwd]).includes(path);
  return !served||(agent!==undefined&&!plan.agents?.includes(agent));
 }
 async function stopOwned(){
  if(await state()!=='running'||!child)throw Error('Owned running process required');
  if(await unresolvedTasks())throw Object.assign(Error('Unconfirmed session requests remain'),{code:'RUNNER_UNCONFIRMED'});
  if(await hasActive(c))throw Object.assign(Error('Active sessions must finish before refresh'),{code:'RUNNER_ACTIVE'});
  phase='stopping';
  try{await child.stop();await writeFile(join(c.directory,'runner-stopped.json'),'{}',{mode:0o600,flag:'wx'});phase='exited';}
  catch{phase='unknown';throw Error('Stop unconfirmed');}
 }
 // A terminated app can leave its Runner generation without runner-stopped.json, which otherwise blocks the folder forever.
 // Only on an explicit start: never adopt or signal it, and mark it stopped only when its recorded process is gone, Hub
 // does not see it, and nothing it ran is active or unconfirmed. Any unreadable or positive signal keeps it for review.
 async function recoverAbandoned(){
  if(phase!==null||child||await exists(join(c.directory,'session-operation.json'))||await exists(join(c.directory,'runner-stopped.json')))return false;
  try{
   const pid=JSON.parse(await readFile(join(c.directory,'runner-home','runner.state.json'),'utf8')).pid;
   if(!Number.isSafeInteger(pid)||pid<2||alive(pid))return false;
   if(await connection(c)!==false||await unresolvedTasks()||await hasActive(c)!==false)return false;
  }catch{return false;}
  await writeFile(join(c.directory,'runner-stopped.json'),'{}',{mode:0o600,flag:'wx'});
  return true;
 }
 async function prepareNext(options){
  const prior=await state();if(!['prepared','exited'].includes(prior))throw Error('Cannot replace this generation');
  let id;
  if(await exists(join(c.directory,'runner-home'))){if(await unresolvedTasks()||await hasActive(c))throw Error('Active or unconfirmed sessions remain');id=await machineId(c);}
  else{id=JSON.parse(await readFile(join(c.directory,'prepared.json'),'utf8')).machineId;}
  const next=slot+'.generation-'+randomUUID();phase='preparing';
  try{
   await prepare(c.accountConfig,next,options);
   if(id){const path=join(next,'prepared.json'),plan=JSON.parse(await readFile(path,'utf8'));await writeFile(path,JSON.stringify({...plan,machineId:id})+'\n',{mode:0o600});}
   const temp=slot+'.current.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify({directory:next}),{mode:0o600,flag:'wx'});await rename(temp,slot+'.current.json');
   c.directory=next;child=null;phase='prepared';
  }catch{phase='unknown';throw Error('Preparation unconfirmed');}
 }
 async function ensureReady(authorization,project,agent){
    // Validate the registered folder before stopping or preparing anything.
    if(project!==undefined&&typeof project!=='string')throw Error('Invalid project');
    let preparation;
    if(project){if(!c.projectsPath)throw Error('Projects unavailable');preparation={cwd:(await projectRegistry(c.projectsPath).get(project)).path};}
    if(agent!==undefined&&!engines.includes(agent))throw Error('Invalid agent');
    const cfg=JSON.parse(await readFile(c.accountConfig,'utf8'));
    if(agent==='agy'&&!cfg.binaries?.agy)throw Object.assign(Error('Gemini 실행 파일을 먼저 연결하세요.'),{rejected:true,status:409});
    if(cfg.cliConnectionRequired&&agent!=='agy'){const links=await accountProfiles(c.accountConfig).list();if(agent?!links[agent]?.confirmed:!Object.values(links).some(p=>p.confirmed))throw Object.assign(Error('AI 연결에서 기존 CLI 설정 위치를 먼저 연결하세요.'),{rejected:true,status:409});}
    let before=await state();
    if(before==='unknown'&&await recoverAbandoned())before=await state();
    if(before==='running'){
     if(!await refreshRequired(project,agent))return;
     await stopOwned();await prepareNext(preparation);
    }else{
     if(!['unprepared','prepared','exited'].includes(before))throw Error('Runner state requires review');
     if(before==='exited')await prepareNext(preparation);
     if(before==='unprepared'){phase='preparing';try{await prepare(c.accountConfig,c.directory,preparation);phase='prepared';}catch{phase='unknown';throw Error('Preparation unconfirmed');}}
     if(before==='prepared'&&((await snapshot()).configuration!=='matched'||preparation&&(await snapshot()).project!==preparation.cwd))await prepareNext(preparation);
    }
    if((await snapshot()).configuration!=='matched')throw Error('Configuration changed');
    phase='starting';try{await launchCurrent(project);}catch{phase='unknown';throw Error('Start unconfirmed');}

 }
 async function selectedProject(authorization,key){
  const rows=await projects(authorization),row=rows.find(p=>p.key===key);if(!row)throw Object.assign(Error('등록된 프로젝트를 선택하세요.'),{rejected:true,status:400});
  if(row.available===false)throw Object.assign(Error('이 작업공간의 폴더가 없거나 접근할 수 없습니다. 폴더 위치·접근 권한을 확인하거나 목록에서 등록을 해제해 주세요.'),{rejected:true,status:400});
  return key?projectRegistry(c.projectsPath).get(key):{id:'',path:row.path};
 }
 async function commandScope(authorization,id){
  await current();const data=await authorize(authorization),s=data.sessions?.find(s=>s.id===id),m=s?.metadata;
  if(!m||!['claude','codex'].includes(m.flavor)||m.machineId!==await machineId(c))throw Object.assign(Error('이 컴퓨터의 세션을 선택하세요.'),{rejected:true,status:403});
  const rows=await projects(authorization),row=rows.find(p=>p.path===m.path&&p.available!==false);if(!row)throw Object.assign(Error('등록된 작업 폴더를 확인하세요.'),{rejected:true});
  const project=await selectedProject(authorization,row.key),profiles=accountProfiles(c.accountConfig),p=(await profiles.list())[m.flavor];
  const owner=await profiles.owner(m.flavor,m[m.flavor==='claude'?'claudeSessionId':'codexSessionId']??m.agentSessionId,m.path);
  if(!p?.active||!owner?.active||owner.removed)throw Object.assign(Error('이 세션의 원래 계정으로 전환하고 세션 기록을 확인하세요. 다른 계정의 설정은 변경하지 않습니다.'),{rejected:true});
  return {sessionId:id,agent:m.flavor,cwd:project.path,accountId:p.active,alias:owner.alias,revision:await accountRevision(c.accountConfig)};
 }
 const pulling=new Set();
 const plans=c.projectsPath?createWorkspacePlans({directory:shared+'.workspace-plans',worktreeDirectory:shared+'.worktrees',registry:projectRegistry(c.projectsPath)}):null;
 const api={status,projects,
  // Placement for the Runner pool: 'ready' needs no restart, 'refreshable' may restart now, 'busy' cannot restart (running work).
  async placement(project,agent){
   await current();const now=await state();
   if(['unprepared','prepared','exited'].includes(now))return 'refreshable';
   if(now!=='running')return 'busy';
   if(!await refreshRequired(project,agent))return 'ready';
   return await unresolvedTasks()||await hasActive(c)?'busy':'refreshable';
  },
  async machine(){await current();try{return await machineId(c);}catch{return null;}},
  async generalChat(authorization){
   await authorize(authorization);if(!c.projectsPath)throw Error('General chat unavailable');
   return exclusive(async()=>{
    const generalPath=await prepareGeneralDirectory();
    const row=await projectRegistry(c.projectsPath).add(generalPath);
    return {project:row.id};
   });
  },
  async claudeImportHistory(authorization,id,before){
   await current();
   const available=await api.workspace(authorization),session=available.find(s=>s.id===id);if(!session)throw Error('등록된 세션을 선택하세요.');
   return claudeImports({directory:shared+'.claude-imports',project:session.project,machineId:await machineId(c)}).history(id,before);
  },
  // A conversation Maricode lists for the same folder (on any runner of this Mac, archived or hidden)
  // is the import result: open it, never register or prepare a duplicate. Hub sessions of an earlier
  // runner's machine are not listed by Maricode and cannot be opened, so they do not count.
  async existingImport(authorization,agent,path,nativeId){
   return (await api.existingImports(authorization,agent,path,[{id:nativeId}]))[0].existingId??null;
  },
  // Import lists read the CLI history folder, which also holds conversations already in Maricode: mark them.
  async existingImports(authorization,agent,path,rows){
   const list=await authorize(authorization),key=agent==='codex'?'codexSessionId':'claudeSessionId';
   const listed=c.visibleSessions?new Set(await c.visibleSessions(authorization)):null;
   return rows.map(row=>{const id=list.sessions?.find(s=>s.metadata?.flavor===agent&&s.metadata?.path===path&&(s.metadata?.[key]??s.metadata?.agentSessionId)===row.id&&(!listed||listed.has(s.id)))?.id;return id?{...row,existingId:id}:row;});
  },
  async claudeImport(authorization,input,action){
   await authorize(authorization);
   if(!input||Object.keys(input).some(k=>!['project','source','id','fingerprint',...(action==='list'?['offset']:[])].includes(k))||typeof input.project!=='string'||!['list','import','check'].includes(action))throw Error('가져오기 요청을 확인하세요.');
   return exclusive(async()=>{
    const p=await selectedProject(authorization,input.project);
    // A selected list result supplies an absolute source for import/check, so
    // later shell changes cannot silently retarget an already chosen record.
    // Older pending records used an empty source for ~/.claude; preserve that
    // meaning instead of applying new discovery to an uncertain registration.
    const cfg=JSON.parse(await readFile(c.accountConfig,'utf8'));
    const link=(await accountProfiles(c.accountConfig).list()).claude,connected=link?.confirmed,destination=link?.accounts[0]?.path;
    const discovery=await discoverClaudeSource({source:input.source||(action==='list'&&connected?destination:action==='list'?'':join(homedir(),'.claude'))}),source=discovery.source;
    if(!source)return {sessions:[],skipped:0,status:'source-unresolved',sourceOrigin:discovery.origin};
    const makeImports=id=>claudeImports({directory:shared+'.claude-imports',project:p.path,destination,machineId:id});
    if(action==='list'){const r=await makeImports('not-started').list(source,input.offset??0);return {...r,sessions:await api.existingImports(authorization,'claude',p.path,r.sessions),sourceOrigin:discovery.origin};}
    const callbacks={
     register:async record=>{
      const token=await readFile(c.tokenFile,'utf8');
      const r=await fetch(c.hubUrl+'/cli/sessions',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({id:record.hubId,tag:'maricode-import-'+record.hubId,metadata:record.metadata,agentState:{controlledByUser:false}}),redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!r.ok)throw Error('세션 등록 결과를 확인하세요. 자동 재등록하지 않습니다.');
     },
     lookup:async id=>{
      const r=await fetch(c.hubUrl+'/api/sessions/'+encodeURIComponent(id),{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(5000)});
      if(r.status===404)return null;if(!r.ok)throw Error('등록 결과 조회 실패');return (await r.json()).session;
     }
    };
    // Recover an existing attempt before preparing/restarting anything. A check
    // needs only the durable import journal and Hub, not a healthy CLI/Runner.
    const priorMachine=await exists(join(c.directory,'runner-home/settings.json'))?await machineId(c):null;
    // A journal from an earlier runner generation (its ID changes) is refused; the Hub session still opens.
    let prior,refused;try{prior=await makeImports(priorMachine).import({...input,source},callbacks,true);}catch(error){if(!error.rejected)throw error;refused=error;}
    if(refused||prior.state==='none'){const existing=await api.existingImport(authorization,'claude',p.path,input.id);if(existing)return {state:'registered',id:existing,existing:true};if(refused)throw refused;}
    if(action==='check'||prior.state!=='none')return prior;
    // No import was admitted. Errors below must not masquerade as a lost
    // registration, but Runner's own lifecycle uncertainty remains protected.
    const reject=(reason,message)=>Object.assign(Error(message),{rejected:true,reason,userMessage:'가져오기를 시작하지 않았습니다. '+message});
    if(typeof destination!=='string'||!isAbsolute(destination)||cfg.cliConnectionRequired&&!connected)throw reject('IMPORT_CLI_CONNECTION','AI 연결에서 기존 Claude CLI 설정 위치를 먼저 연결하세요. 목록 조회만으로 AI가 연결되지는 않습니다.');
    if(!cfg.binaries?.claude)throw reject('IMPORT_CLI_BINARY','Claude 실행 파일이 연결되지 않았습니다. AI 연결에서 기존 CLI를 연결하세요.');
    try{await ensureReady(authorization,input.project,'claude');}
    catch{throw reject('IMPORT_RUNNER_PREPARE','실행 환경을 준비하지 못했습니다. AI 연결과 컴퓨터 설정의 실행 상태를 확인하세요. 실행 상태가 미확인이면 먼저 그 상태를 확인해야 합니다.');}
    let ready=false;for(let attempt=0;attempt<15;attempt++){try{ready=await connection(c);}catch{}if(ready)break;await new Promise(r=>setTimeout(r,300));}
    if(!ready)throw reject('IMPORT_RUNNER_CONNECT','실행기의 서버 연결을 확인하지 못했습니다. 컴퓨터 설정의 실행 상태를 확인하세요.');
    let target;
    try{target=await createRunnerWorkspace(c).target(authorization);}
    catch{throw reject('IMPORT_RUNNER_TARGET','연결된 실행 컴퓨터를 확인하지 못했습니다. 서버 연결과 실행 상태를 확인하세요.');}
    if(!target.agents.includes('claude'))throw reject('IMPORT_CLI_BINARY','실행기에 Claude가 준비되지 않았습니다. AI 연결에서 기존 CLI 실행 파일을 확인하세요.');
    const sessions=await authorize(authorization);
    if(sessions.sessions?.some(s=>s.metadata?.machineId===target.machineId&&s.metadata?.flavor==='claude'&&(s.metadata?.claudeSessionId??s.metadata?.agentSessionId)===input.id&&s.metadata?.path!==p.path))throw reject('IMPORT_PROJECT_CONFLICT','이 세션 ID가 다른 작업 폴더에 연결돼 있습니다.');
    return makeImports(target.machineId).import({...input,source},callbacks);
   });
  },
  // HAPI's session list summarizes the native engine ID as metadata.agentSessionId.
  async codexImport(authorization,input,action){
   await authorize(authorization);
   if(!input||Object.keys(input).some(k=>!['project','source','id','fingerprint',...(action==='list'?['offset']:[])].includes(k))||typeof input.project!=='string'||!['list','import','check'].includes(action))throw Error('가져오기 요청을 확인하세요.');
   return exclusive(async()=>{
    const p=await selectedProject(authorization,input.project);
    const cfg=JSON.parse(await readFile(c.accountConfig,'utf8')),env=JSON.parse(await readFile(cfg.environment,'utf8'));
    const link=(await accountProfiles(c.accountConfig).list()).codex,destination=link?.accounts[0]?.path;
    // Failures before the Hub registration request mean nothing was registered: report them as not started.
    const reject=(reason,message)=>Object.assign(Error(message),{rejected:true,reason,userMessage:'가져오기를 시작하지 않았습니다. '+message});
    if(typeof destination!=='string'||!isAbsolute(destination))throw reject('IMPORT_CLI_CONNECTION','AI 연결에서 기존 Codex CLI 설정 위치를 먼저 연결하세요.');
    const source=input.source||(link?.confirmed?destination:join(homedir(),'.codex')),imports=codexImports({project:p.path,destination});
    if(action==='list'){const r=await imports.list(source,input.offset??0);return {...r,sessions:await api.existingImports(authorization,'codex',p.path,r.sessions),sourceOrigin:input.source?'selected':'default'};}
    if(typeof input.id==='string'){const existing=await api.existingImport(authorization,'codex',p.path,input.id);if(existing)return {state:'registered',id:existing,existing:true};}
    const registered=async machineId=>(await authorize(authorization)).sessions?.find(s=>s.metadata?.machineId===machineId&&s.metadata?.flavor==='codex'&&(s.metadata?.codexSessionId??s.metadata?.agentSessionId)===input.id&&s.metadata?.path===p.path)?.id;
    if(action==='check'){
     if(!await exists(join(c.directory,'runner-home/settings.json')))return {state:'none'};
     const id=await registered(await machineId(c));return id?{state:'registered',id}:{state:'none'};
    }
    try{await ensureReady(authorization,input.project,'codex');}
    catch(error){if(error.rejected)throw error;throw reject('IMPORT_RUNNER_PREPARE','실행 환경을 준비하지 못했습니다. 같은 폴더에서 진행 중인 대화가 있으면 끝난 뒤 다시 시도하세요. 실행 상태가 미확인이면 컴퓨터 설정에서 먼저 확인하세요.');}
    let ready=false;for(let attempt=0;attempt<15;attempt++){try{ready=await connection(c);}catch{}if(ready)break;await new Promise(r=>setTimeout(r,300));}
    if(!ready)throw reject('IMPORT_RUNNER_CONNECT','실행기의 서버 연결을 확인하지 못했습니다. 컴퓨터 설정의 실행 상태를 확인하세요.');
    let target;try{target=await createRunnerWorkspace(c).target(authorization);}
    catch{throw reject('IMPORT_RUNNER_TARGET','연결된 실행 컴퓨터를 확인하지 못했습니다. 서버 연결과 실행 상태를 확인하세요.');}
    let title;try{({title}=await imports.copy(source,input.id,input.fingerprint));}
    catch(error){if(error.rejected)throw error;throw reject('IMPORT_SOURCE','선택한 Codex 기록을 읽거나 복사하지 못했습니다. 파일 접근 권한과 기록 상태를 확인하세요.');}
    const existing=await registered(target.machineId);
    if(existing)return {state:'registered',id:existing};
    // Register without messages: HAPI's Codex resume replays the thread with stable IDs, while
    // /api/codex/sync-session's appended copies would show every earlier turn twice. The tag is
    // deterministic, so getOrCreateSession returns the same session if this request is retried.
    const token=await readFile(c.tokenFile,'utf8');
    const r=await fetch(c.hubUrl+'/cli/sessions',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({tag:'maricode-codex-import-'+target.machineId+'-'+input.id,metadata:{path:p.path,machineId:target.machineId,flavor:'codex',codexSessionId:input.id,name:title,host:'이 컴퓨터'},agentState:{controlledByUser:false}}),redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('Codex 기록 등록 결과를 확인하지 못했습니다. 자동 재등록하지 않습니다.');
    const id=await registered(target.machineId);
    if(!id)throw Error('Codex 기록 등록 결과를 확인하지 못했습니다.');
    return {state:'registered',id};
   });
  },
  async sessionTerminalStatus(authorization){await authorize(authorization);return terminal.status();},
  // Opens the selected session of this Mac in the official CLI (all slash commands). Checks match the other session tools.
  async openSessionTerminal(authorization,input){
   if(!input||Object.keys(input).some(k=>k!=='id')||typeof input.id!=='string')throw Object.assign(Error('이어 갈 세션을 확인하세요.'),{rejected:true});
   return exclusive(async()=>{const scope=await commandScope(authorization,input.id);await current();if(!c.directory.startsWith(slot+'.generation-'))throw Object.assign(Error('실행 환경이 준비되지 않았습니다. 메시지를 한 번 보내 실행 환경을 켠 뒤 다시 여세요.'),{rejected:true});return terminal.start({sessionId:input.id,agent:scope.agent,cwd:scope.cwd});});
  },
  async accountProfiles(authorization){await authorize(authorization);return accountProfiles(c.accountConfig).list();},
  async accountProfile(authorization,input){
   await authorize(authorization);
   const fields={discover:['source'],connect:['source','confirm','create','mode']};
   if(!input||!fields[input.action]||Object.keys(input).some(k=>!['action','agent',...fields[input.action]].includes(k))||!['claude','codex'].includes(input.agent))throw Object.assign(Error('계정 요청을 확인하세요.'),{rejected:true,status:400});
   const profiles=accountProfiles(c.accountConfig);
   if(input.action==='discover'){
    const found=await discoverCliSource(input.agent,{source:input.source??''}),cfg=JSON.parse(await readFile(c.accountConfig,'utf8')),env=JSON.parse(await readFile(cfg.environment,'utf8'));
    return {...found,mode:found.origin==='default'?'default':'explicit',exists:!!found.source&&await stat(found.source).then(s=>s.isDirectory()).catch(()=>false),binary:cfg.binaries?.[input.agent]??null,current:(await profiles.list())[input.agent]?.accounts[0]?.path??null};
   }
   if(typeof input.source!=='string'||!input.source.trim()||input.confirm!==true||input.create!==undefined&&typeof input.create!=='boolean'||input.mode!==undefined&&!['default','explicit'].includes(input.mode))throw Object.assign(Error('기존 CLI 설정 공유를 확인하세요.'),{rejected:true});
   const found=await discoverCliSource(input.agent,{source:input.source});
   return exclusive(async()=>{
    const cfg=JSON.parse(await readFile(c.accountConfig,'utf8'));
    if(loginPending(await loginPhase(join(cfg.directory,input.agent+'.login'))))throw Object.assign(Error('공식 로그인을 마친 뒤 CLI 연결을 변경하세요.'),{rejected:true});
    if(terminalPending(await terminal.status()))throw Object.assign(Error('터미널에서 연 세션을 /exit로 마친 뒤 CLI 연결을 변경하세요. 결과가 미확인이면 터미널을 먼저 확인하세요.'),{rejected:true});
    const before=await state();
    if(!['unprepared','prepared','exited','running'].includes(before)||before==='running'&&!child)throw Object.assign(Error('실행기 상태를 확인한 뒤 전환하세요. CLI 연결을 변경하지 않았습니다.'),{rejected:true});
    if(await unresolvedTasks()||(before==='running'?await hasActive(c):await activeAuthorizedSessions(authorization)))throw Object.assign(Error('실행 중인 대화나 확인되지 않은 생성 요청이 있어 CLI 연결을 변경하지 않았습니다. 실행을 종료한 뒤 다시 시도하세요.'),{rejected:true});
    // Stop before rewriting the environment: if anything fails afterwards the Runner is not left on the old login.
    if(before==='running')await stopOwned();
    const result=await profiles.connect(input.agent,found.source,true,{create:input.create===true,mode:input.mode??'explicit'});
    // Prepare on the next chat request; linking does not start AI or require a running Hub machine.
    return result;
   });
  },
  // Branch pin: the allowed branches per repository of a registered local session's folder.
  async branches(authorization,id){
   const s=(await api.workspace(authorization)).find(x=>x.id===id);if(!s)throw Error('이 컴퓨터의 등록된 세션을 선택하세요.');
   const pin=(await projectRegistry(c.projectsPath).navigation()).sessions[id]?.branchPin??null,repos=await repoStates(s.project);
   return {pin,repos,mismatches:pinMismatches(pin,repos)};
  },
  // Pinned repositories on a branch, with how far each is from its upstream (fetching at most every 5 minutes).
  async branchRemote(authorization,id){
   const now=await api.branches(authorization,id),s=(await api.workspace(authorization)).find(x=>x.id===id);if(!now.pin)return [];
   return Promise.all(now.repos.filter(r=>r.current&&Array.isArray(now.pin.repos[r.repo])).map(async r=>({repo:r.repo,branch:r.current,...await remoteState(r.repo==='.'?s.project:join(s.project,r.repo))})));
  },
  // After the user confirms: fast-forward the named pinned repositories, once, while no session in the folder is working.
  async branchPull(authorization,input){
   if(!input||Object.keys(input).some(k=>!['id','repos'].includes(k))||!Array.isArray(input.repos)||!input.repos.length||input.repos.length>50)throw Error('당겨올 저장소를 확인하세요.');
   if(pulling.has(input.id))throw Error('이미 당겨오는 중입니다.');
   pulling.add(input.id);
   try{
    const now=await api.branches(authorization,input.id),s=(await api.workspace(authorization)).find(x=>x.id===input.id);
    const repos=input.repos.map(name=>now.repos.find(r=>r.repo===name&&r.current&&now.pin?.repos[name]));
    if(repos.some(r=>!r))throw Error('고정한 저장소만 당겨올 수 있습니다.');
    const data=await authorize(authorization);
    if(data.sessions.some(x=>x.metadata?.path===s.project&&(x.thinking||awaiting(x))))throw Error('이 폴더에서 AI가 작업 중입니다. 작업이 끝난 뒤 다시 시도하세요.');
    const out=[];for(const r of repos)out.push({repo:r.repo,...await pullFastForward(r.repo==='.'?s.project:join(s.project,r.repo))});
    return out;
   }finally{pulling.delete(input.id);}
  },
  async branchPin(authorization,input){
   if(!input||Object.keys(input).some(k=>!['id','action','repo','branch'].includes(k))||!['enable','disable','add','remove'].includes(input.action))throw Error('브랜치 고정 요청을 확인하세요.');
   const now=await api.branches(authorization,input.id),repos=now.repos;let pin=now.pin?structuredClone(now.pin):null;
   if(input.action==='enable'){if(!repos.some(r=>r.current))throw Error('세션 폴더와 바로 아래 폴더에서 브랜치에 있는 Git 저장소를 찾지 못했습니다.');pin=pinFrom(repos);}
   else if(input.action==='disable')pin=null;
   else{
    if(!pin)throw Error('먼저 브랜치 고정을 켜세요.');
    if(!validBranch(input.branch)||typeof input.repo!=='string')throw Error('브랜치를 확인하세요.');
    if(input.action==='add'){const r=repos.find(x=>x.repo===input.repo);if(!r?.branches.includes(input.branch))throw Error('저장소에 없는 브랜치입니다.');pin.repos[input.repo]=[...new Set([...(pin.repos[input.repo]??[]),input.branch])];}
    else pin.repos[input.repo]=(pin.repos[input.repo]??[]).filter(b=>b!==input.branch);
   }
   await projectRegistry(c.projectsPath).edit({kind:'session',id:input.id,action:'branch-pin',pin});
   return api.branches(authorization,input.id);
  },
  async navigation(authorization){
   const data=await authorize(authorization);if(!c.projectsPath)throw Error('목록 관리 미지원');
   const registry=projectRegistry(c.projectsPath),nav=await registry.navigation(),generalPath=await generalDirectory();
   const removed=nav.removed.map(r=>r.path===generalPath?{...r,name:'일반 대화'}:r);
   // Sessions inside a removed project/workspace are listed under it so they can be deleted without restoring it first.
   const settings=await readFile(join(c.directory,'runner-home/settings.json'),'utf8').then(JSON.parse).catch(()=>null);
   const parents=removed.filter(r=>r.kind!=='session');
   for(const s of Array.isArray(data.sessions)?data.sessions:[]){const parent=parents.find(r=>r.path===s.metadata?.path);
    if(parent&&settings?.machineId&&s.metadata?.machineId===settings.machineId)removed.splice(removed.indexOf(parent)+1,0,{kind:'session',id:s.id,name:nav.sessions[s.id]?.name??sessionTitle({id:s.id},s),parent:parent.name});}
   return {...nav,removed};
  },
  async manage(authorization,input){
   await authorize(authorization);
   return exclusive(async()=>{
    if(!c.projectsPath)throw Error('목록 관리 미지원');
    const registry=projectRegistry(c.projectsPath),rows=await registry.list({includeRemoved:true});
    const cfg=JSON.parse(await readFile(c.accountConfig,'utf8'));
    const legacyPath=typeof cfg.cwd==='string'&&!cfg.cwd.endsWith('/local-setup/working-directory')?cfg.cwd:undefined;
    if(legacyPath&&!rows.some(r=>r.path===legacyPath))rows.push({projectId:legacyProjectId(legacyPath),path:legacyPath});
    const data=await authorize(authorization);if(!Array.isArray(data.sessions))throw Error('세션 상태를 확인하지 못했습니다.');
    let affected;
    let insideRemoved=false;
    if(input?.kind==='session'){
     const allowed=await api.workspace(authorization);
     if(!allowed.some(s=>s.id===input.id)){
      // Deleting is also allowed for a session listed under a removed project on this machine.
      insideRemoved=input.action==='delete'&&(await api.navigation(authorization)).removed.some(r=>r.kind==='session'&&r.id===input.id);
      if(!insideRemoved)throw Error('이 컴퓨터의 등록된 세션을 선택하세요.');}
     affected=data.sessions.filter(s=>s.id===input.id);
    }else{
     const targets=rows.filter(r=>input?.kind==='project'?r.projectId===input.id:input?.kind==='workspace'&&r.workspaceId===input.id);
     if(!targets.length)throw Error('등록된 항목을 선택하세요.');
     affected=data.sessions.filter(s=>targets.some(r=>r.path===s.metadata?.path));
    }
    if(input.action==='remove'){
     if(affected.some(s=>s.active||s.thinking||awaiting(s)))throw Error('실행 중인 세션을 먼저 종료하세요. 대화 기록은 유지됩니다.');
     if(await unresolvedTasks())throw Error('미확인 세션 생성 결과를 먼저 확인하세요.');
     let records=[];try{records=await readdir(shared+'.workspace-plans');}catch(e){if(e.code!=='ENOENT')throw e;}
     for(const name of records.filter(f=>/^[a-f0-9-]{36}\.json$/.test(f)))if(JSON.parse(await readFile(join(shared+'.workspace-plans',name),'utf8')).state!=='ready')throw Error('미확인 작업공간 준비 결과를 먼저 확인하세요.');
    }
    if(input.action==='delete'){
     // App record only: the Hub session and its messages. The CLI's own transcript file is untouched.
     if(input.kind!=='session')throw Error('세션만 영구 삭제할 수 있습니다.');
     if(!insideRemoved&&!(await registry.navigation()).sessions[input.id]?.removed)throw Error('목록에서 제거한 세션만 기록을 삭제할 수 있습니다.');
     if(affected.some(s=>s.active||s.thinking||awaiting(s)))throw Error('실행 중인 세션은 삭제할 수 없습니다.');
     const r=await fetch(c.hubUrl+'/api/sessions/'+encodeURIComponent(input.id),{method:'DELETE',headers:{authorization},redirect:'error',signal:AbortSignal.timeout(15000)});
     if(!r.ok)throw Error('삭제 결과를 확인하지 못했습니다. 목록을 새로고침해 결과부터 확인하세요.');
    }
    await registry.edit(input,{legacyPath});return {ok:true};
   });
  },
  async workspaceChoices(authorization,key){const p=await selectedProject(authorization,key);return p.path===await generalDirectory()?{kind:'folder',path:p.path,branches:[],worktrees:[]}:workspaceChoices(p.path);},
  async ready(authorization,project,agent){await authorize(authorization);return exclusive(()=>ensureReady(authorization,project,agent));},
  async reconcileResume(id,authorization){
   // Runs on every session read: nothing to settle costs no Hub request.
   if(resumePending?.id!==id)return true;
   await authorize(authorization);
   if(busy)return false;
   return exclusive(async()=>{
    const pending=resumePending;if(!pending||pending.id!==id)return true;
    // Only this owner's unconfirmed resume or archive is recoverable here. A restart, failed
    // stop, or online machine alone never grants process ownership/readiness.
    if(phase!=='unknown'||child!==pending.child||c.directory!==pending.directory)return false;
    // Released only after a settle window, and never replayed: a resume that never became active, or an archive.
    // HAPI ends a session for up to 90 s plus a 30 s RPC, so one still active is only known not to have ended after that.
    const settled=now()-pending.failedAt>=15000,release=async next=>{if(next==='exited')await writeFile(join(c.directory,'runner-stopped.json'),'{}',{mode:0o600,flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});await rm(join(c.directory,'session-operation.json'),{force:true});resumePending=null;phase=next;return true;};
    if(!child?.running)return settled?release('exited'):false;
    try{
     if(await machineId(c)!==pending.machineId||!await connection(c))return false;
     const r=await fetch(c.hubUrl+'/api/sessions/'+encodeURIComponent(id),{headers:{authorization},redirect:'error',signal:AbortSignal.timeout(5000)});
     if(!r.ok)return false;const s=(await r.json()).session,m=s?.metadata;
     if(s?.id===id&&s.active===false&&m?.machineId===pending.machineId)return settled?release('running'):false;
     if(pending.archive&&s?.id===id&&s.active===true&&m?.machineId===pending.machineId)return now()-pending.failedAt>=120000?release('running'):false;
     if(!pending.nativeId)return false;
     if(s?.id!==id||s.active!==true||m?.machineId!==pending.machineId||m?.path!==pending.path||m?.flavor!==pending.flavor||m?.[pending.nativeKey]!==pending.nativeId||!child.running)return false;
     await rm(join(c.directory,'session-operation.json'));
     resumePending=null;phase='running';return true;
    }catch{return false;}
   });
  },
  async runSessionMutation(fn,{resume,session}={}){
   return exclusive(async()=>{if(await state()!=='running')throw Object.assign(Error('Runner not available'),{status:409});
    let pending=null;
    if(resume){
     const m=resume.metadata;
     if(!/^[a-f0-9-]{36}$/.test(resume.id??'')||resume.active!==false||!engines.includes(m?.flavor)||m.machineId!==await machineId(c))throw Error('Resume identity unavailable');
     const nativeKey={codex:'codexSessionId',claude:'claudeSessionId',agy:'agySessionId'}[m.flavor];
     // Resume only a native record in the connected CLI. Removed legacy profiles cannot silently create a fresh conversation.
     const nativeId=m[nativeKey]??m.agentSessionId;
     // Closed before its first message: there is no CLI record to protect, and HAPI starts it fresh in the same folder.
     const owner=!nativeId&&await neverStarted(c,resume.id)||(m.flavor==='agy'?m.agyProtocol==='acp'&&typeof m.agySessionId==='string'&&/^[a-f0-9-]{36}$/.test(m.agySessionId):await accountProfiles(c.accountConfig).owner(m.flavor,nativeId,m.path).catch(()=>null));
     if(!owner&&(JSON.parse(await readFile(c.accountConfig,'utf8'))).cliConnectionRequired)throw Object.assign(Error('현재 연결한 CLI에서 이 대화의 원본 기록을 찾지 못했습니다. 기존 대화 찾기로 다시 연결하세요.'),{rejected:true,status:409,reason:'ACCOUNT_MISMATCH'});
     pending={id:resume.id,machineId:m.machineId,path:m.path,flavor:m.flavor,nativeKey,nativeId:typeof m[nativeKey]==='string'?m[nativeKey]:null,child,directory:c.directory};
    }
    else if(session)pending={id:session,archive:true,machineId:await machineId(c),child,directory:c.directory};
    const marker=join(c.directory,'session-operation.json');let recorded=false;
    try{
     await writeFile(marker,JSON.stringify({version:1,kind:resume?'resume':'session'}),{flag:'wx',mode:0o600,flush:true});recorded=true;
     const result=await fn();await rm(marker);return result;
    }catch{resumePending=recorded&&pending?{...pending,failedAt:now()}:null;phase='unknown';throw Error('Session mutation unconfirmed');}
   });
  },
  async target(auth){await current();return createRunnerWorkspace(c).target(auth);},
  // This Mac's Runner identity from its own files; valid while the Runner is stopped.
  async localMachine(){await current();const id=await machineId(c);if(typeof id!=='string'||!id)throw Error('No local machine');return id;},
  async task(raw,authorization,check=false){
   if(!raw?.workspace&&!raw?.handoffFrom)return exclusive(()=>createRunnerWorkspace(c).task(raw,authorization,check));
   await authorize(authorization);const input=workspaceRequest(raw);
   return exclusive(async()=>{
    const project=await selectedProject(authorization,input.project);
    if(project.path===await generalDirectory()&&input.workspace.mode!=='current')throw Object.assign(Error('일반 대화에서는 브랜치·워크트리를 만들지 않습니다.'),{rejected:true,status:400});
    if(input.workspace.mode!=='current'&&!project.id)throw Object.assign(Error('먼저 이 폴더를 프로젝트로 등록하세요.'),{rejected:true,status:400});
    let prepared;
    if(input.workspace.mode!=='current'){
     let legacy;try{legacy=JSON.parse(await readFile(join(c.taskDirectory,input.requestId+'.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
     if(legacy){try{await readFile(join(shared+'.workspace-plans',input.requestId+'.json'));}catch{throw Object.assign(Error('기존 세션 요청의 작업 방식을 바꿀 수 없습니다.'),{rejected:true});}}
    }
    if(!plans)prepared={project:input.project,path:project.path};
    else prepared=await plans.prepare(input,project,async()=>{
     // A peer can use this checkout on any Runner. Check the folder before switching, even on a fresh Runner.
     if(input.workspace.mode==='branch'){
      const {sessions}=await authorize(authorization);
      if(!Array.isArray(sessions)||sessions.some(s=>s.metadata?.path===project.path&&(s.active||s.thinking||awaiting(s))))
       throw Object.assign(Error('이 폴더에서 실행 중이거나 승인을 기다리는 대화를 종료한 뒤 브랜치를 바꿔 주세요.'),{rejected:true});
     }
     const active=['unprepared','prepared'].includes(await state())?!config.roots&&await activeAuthorizedSessions(authorization):await hasActive(c);
     if(await unresolvedTasks()||active)throw Object.assign(Error('기존 실행 세션이나 미확인 생성 요청이 있어 작업 공간을 변경하지 않았습니다. 실행을 마친 뒤 다시 시도하세요.'),{rejected:true});
    },{check});
    if(!prepared)return {state:'none'};
    if(!check){
     try{await ensureReady(authorization,prepared.project,input.agent);
      for(let attempt=0;attempt<15;attempt++){
       // A spawned Runner may not have written its identity or registered RPC yet.
       // Retry only the readiness read; never replay launch or session creation.
       let connected=false;try{connected=await connection(c);}catch{}
       if(connected)break;if(attempt===14)throw Error('Runner connection unavailable');
       await new Promise(r=>setTimeout(r,300));
      }
     }catch(error){throw Object.assign(Error('작업 폴더 선택은 보존했습니다. 실행기 준비 상태를 확인한 뒤 같은 요청의 결과를 확인하세요.'),{rejected:false,reason:runnerSetupReason(error)});}
    }
    if(!check&&prepared.branch&&(await workspaceChoices(prepared.path)).branch!==prepared.branch)throw Error('선택 후 브랜치가 바뀌었습니다. 세션을 만들지 않았습니다.');
    // A handoff target records its source so the new session can link back; the source must be this project's other-AI session.
    if(input.handoffFrom){
     const sessions=await (c.workspaceSessions??api.workspace)(authorization);
     const source=sessions.find(s=>s.id===input.handoffFrom&&!s.hidden);
     if(!source||source.project!==prepared.path||!engines.includes(source.agent)||source.agent===input.agent)throw Object.assign(Error('인계 출처 세션을 확인하지 못해 만들지 않았습니다.'),{rejected:true,status:400});
    }
    const effective={requestId:input.requestId,agent:input.agent,project:prepared.project};
    const result=await createRunnerWorkspace(c).task(effective,authorization,check);
    if(input.handoffFrom&&result.state==='created'&&/^[a-f0-9-]{36}$/.test(result.session?.id??'')){const links=await handoffLinks();if(links[result.session.id]!==input.handoffFrom){links[result.session.id]=input.handoffFrom;const temp=slot+'.handoffs.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(links),{mode:0o600,flag:'wx'});await rename(temp,shared+'.handoffs.json');}}
    return result.state==='none'?{state:'prepared'}:result;
   });
  },
  async workspace(authorization){
   await current();
   if(typeof authorization!=='string'||!authorization.startsWith('Bearer '))throw Error('Authentication required');
   if(c.projectsPath&&['unprepared','prepared'].includes(await state())){await authorize(authorization);return [];}
   const data=await authorize(authorization);if(!Array.isArray(data.sessions))throw Error('Workspace unavailable');
   let allowed=c.projectsPath?await projectRows(await generalDirectory(),false):null;
   const views=c.projectsPath?(await projectRegistry(c.projectsPath).navigation()).sessions:{};
   const plan=JSON.parse(await readFile(join(c.directory,'prepared.json'),'utf8'));
   const settings=JSON.parse(await readFile(join(c.directory,'runner-home/settings.json'),'utf8'));
   if(typeof settings.machineId!=='string'||!settings.machineId||typeof plan.cwd!=='string')throw Error('Runner identity unavailable');
   const links=await handoffLinks().catch(()=>({}));
   if(allowed&&await adoptWorktrees(data.sessions.filter(s=>s.metadata?.machineId===settings.machineId),allowed))allowed=await projectRows(await generalDirectory(),false);
   const rows=data.sessions.filter(s=>/^[a-f0-9-]{36}$/.test(s.id)&&s.metadata?.machineId===settings.machineId&&(allowed?allowed.some(p=>p.path===s.metadata?.path):s.metadata?.path===plan.cwd));
   for(const s of rows)shareName(authorization,s,views[s.id]?.name);
   return rows.map(s=>({id:s.id,...(typeof links[s.id]==='string'&&data.sessions.some(x=>x.id===links[s.id])?{parentId:links[s.id]}:{}),...(views[s.id]?.name?{displayName:views[s.id].name}:{}),...(views[s.id]?.removed?{hidden:true}:{}),...(views[s.id]?.branchPin?{branchPin:views[s.id].branchPin}:{}),agent:s.metadata?.flavor,updatedAt:s.updatedAt,createdAt:s.createdAt,label:sessionTitle({id:s.id},s),project:s.metadata.path,projectLabel:allowed?.find(p=>p.path===s.metadata.path)?.projectLabel??allowed?.find(p=>p.path===s.metadata.path)?.label,workspaceId:allowed?.find(p=>p.path===s.metadata.path)?.workspaceId,workspaceLabel:allowed?.find(p=>p.path===s.metadata.path)?.workspaceLabel,...(()=>{const p=allowed?.find(p=>p.path===s.metadata.path),parent=allowed?.find(x=>x.key===p?.parentKey);return p?.worktree&&parent?{worktree:{name:p.label,basePath:parent.path,worktreePath:p.path}}:{};})()}));
  },
  prepare:()=>action('unprepared','preparing',async()=>{await prepare(c.accountConfig,c.directory);phase='prepared';}),
  start:()=>action('prepared','starting',async()=>{if((await snapshot()).configuration!=='matched')throw Error('Prepared configuration changed');await launchCurrent();}),
  stop:()=>exclusive(stopOwned),
  // Same checks as an explicit start, without preparing or launching anything.
  recoverAbandoned:()=>exclusive(async()=>await state()==='unknown'&&recoverAbandoned()),
  reprepare:()=>exclusive(prepareNext),
  async close(){if(child?.running)await api.stop();}
 };
 return api;
}
