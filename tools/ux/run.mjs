// Usability run: synthetic Hub + the real app server + isolated headless Chrome, driving user tasks like a person.
// Writes .runtime/ux/<time>/report.md (+ JSON, screenshots). No real conversations, accounts or AI calls.
// Usage: npm run ux [-- <scenario name filter> | <part>/<parts>]; parts run side by side, each with its own server, Hub and profile.
import {mkdtemp,mkdir,rm,writeFile,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createVoiceUpdates} from '../../pilots/hapi/client-probe/voice-updates.mjs';
import {createServer} from '../../pilots/hapi/client-probe/server.mjs';
import {startFakeHub,createProject,ids,sessionList} from './fake-hub.mjs';
import {launchChrome,openPage} from './browser.mjs';
import {auditScript} from './audit.mjs';
import {scenarios} from './scenarios.mjs';
import {createPairing} from '../../pilots/hapi/client-probe/pairing.mjs';
import {createDeviceLogins} from '../../pilots/hapi/client-probe/device-logins.mjs';
import {createEnvironment} from '../../pilots/hapi/client-probe/environment.mjs';

const root=dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const [,part,parts]=/^([1-9])\/([1-9])$/.exec(process.argv[2]??'')??[],filter=part?'':process.argv[2]??'';
const stamp=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
const outDir=join(root,'.runtime','ux',stamp+(part?`-${part}of${parts}`:''));await mkdir(outDir,{recursive:true});
const temp=await realpath(await mkdtemp(join(tmpdir(),'maricode-ux-')));
const project=globalThis.uxProject=await createProject(join(temp,'project'));
const hub=globalThis.uxHub=await startFakeHub({project});
// A device login needs a JWT-shaped token with an expiry; the fake Hub never checks it.
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),fakeJwt=`${b64({alg:'none'})}.${b64({exp:Math.floor(Date.now()/1000)+3600})}.x`;
const pairing=globalThis.uxPairing=createPairing({authenticate:async()=>fakeJwt});
const environmentPath=join(temp,'environment.json');await createEnvironment(environmentPath).save({revision:0,roles:{local:true,server:true,remote:false}});
const deviceLogins=globalThis.uxDeviceLogins=createDeviceLogins({path:join(temp,'device-logins.json'),authenticate:async()=>`${b64({alg:'none'})}.${b64({exp:Math.floor(Date.now()/1000)+3600,n:Math.random()})}.x`});
const origins=[];
const voiceMock=globalThis.uxVoice={turns:0};
const voiceFactory=provider=>({
 async check(){
   await voiceMock.pending;
   if(voiceMock.reject)throw Object.assign(Error('mock rejection'),{reason:'access'});
   return (provider==='agy'?'b':'a').repeat(64);
 },
 async open({signal}){
   voiceMock.opened=(voiceMock.opened??0)+1;
   signal.addEventListener('abort',()=>voiceMock.closed=(voiceMock.closed??0)+1,{once:true});
   return async text=>{
     voiceMock.turns++;
     voiceMock.provider=provider;
     voiceMock.transcript=text;
     if(!text||!voiceMock.intent)throw Error('missing synthetic intent');
     const result=voiceMock.intent;
     voiceMock.intent=null;
     return result;
   };
 }
});
const makeApp=()=>createServer({origins,voiceFactory,voiceUpdates:createVoiceUpdates(),upstream:hub.url,sessionId:ids.claude,sessions:sessionList,pairing,deviceLogins,environmentPath});
let app=makeApp();await new Promise(r=>app.listen(0,'127.0.0.1',r));
voiceMock.restart=async()=>{
 const {port}=app.address();
 await new Promise(done=>{app.close(done);app.closeAllConnections();});
 app=makeApp();await new Promise(done=>app.listen(port,'127.0.0.1',done));
 globalThis.uxSetupKey=app.setupKey;
};
const base=`http://127.0.0.1:${app.address().port}`;
// The Mac app opens the setup page with this key in the fragment (see setup/setup-key.mjs).
globalThis.uxSetupKey=app.setupKey;
const remoteBase='http://localhost:'+app.address().port;
origins.push(remoteBase);
globalThis.uxVoice.remote=remoteBase;
globalThis.uxVoice.local=base;
globalThis.uxVoice.configure=async provider=>{
 const response=await fetch(base+'/api/environment/voice',{method:'POST',
   headers:{Origin:base,'Content-Type':'application/json','X-Setup-Nonce':app.setupKey,Connection:'close'},
   body:JSON.stringify(provider?{provider,limit:50}:{enabled:false})});
 return response.status;
};
// Scenarios marked localFiles get a server whose sessions run on this Mac in the fixture project,
// so file reads/saves go through the local checks. Kept separate: it also changes the project list.
let localBase=null;
async function localFilesBase(){if(localBase)return localBase;const local=createServer({upstream:hub.url,sessionId:ids.claude,sessions:sessionList,environmentPath,handoffTarget:{directory:join(temp,'records'),machineId:'ux-mac',project}});await new Promise(r=>local.listen(0,'127.0.0.1',r));globalThis.uxLocalServer=local;return localBase=`http://127.0.0.1:${local.address().port}`;}
// Scenarios marked runner get a server with a Runner service, so list management (rename, remove, restore) is available.
let runnerBase=null;
async function runnerServiceBase(){if(runnerBase)return runnerBase;const removed=new Set(),managed=globalThis.uxManaged=[];
 const runnerService={workspace:async()=>sessionList.filter(s=>!removed.has(s.id)).map(s=>({...s,project})),navigation:async()=>({sessions:{},removed:[]}),
  manage:async(auth,input)=>{managed.push(input);if(input.action==='remove')removed.add(input.id);return {ok:true};},runSessionMutation:async fn=>fn()};
 globalThis.uxRunner=runnerService;
 const server=createServer({upstream:hub.url,runnerService,environmentPath});await new Promise(r=>server.listen(0,'127.0.0.1',r));globalThis.uxRunnerServer=server;return runnerBase=`http://127.0.0.1:${server.address().port}`;}
const chrome=await launchChrome({profile:join(temp,'chrome'),port:9400+Number(part??0)*40+Math.floor(Math.random()*40)});
const results=[];
try{
 for(const [index,sc] of scenarios.entries()){
  if(filter&&!sc.name.includes(filter)||part&&index%Number(parts)!==Number(part)-1)continue;
  if(sc.needs){results.push({name:sc.name,goal:sc.goal,skipped:sc.needs,steps:[],findings:[],logs:[]});process.stdout.write(`- ${sc.name} (건너뜀: ${sc.needs})\n`);continue;}
  const page=await openPage(chrome),record={name:sc.name,goal:sc.goal,steps:[],findings:[],logs:[]};
  try{
   const start=(sc.remote?remoteBase:sc.runner?await runnerServiceBase():sc.localFiles?await localFilesBase():base)+'/workspace';
   // Each task starts signed out: a device login kept by an earlier task must not leak into the next.
   await page.goto(start);await page.evaluate('localStorage.clear();sessionStorage.clear();true');await page.goto(start);
   if(sc.session!==undefined){
    await page.evaluate(`sessionStorage.setItem('hapi-trial-selected-session',${JSON.stringify(sc.session)});true`);await page.login();await page.wait(1200);
   }
   for(const [si,[title,act]] of sc.steps.entries()){
    const step={title,ok:true};
    try{const r=await act(page);step.reacted=r?.changes===undefined?null:r.changes>0;step.feedbackMs=r?.first==null?null:Math.round(r.first);step.target=r?.label;}
    catch(e){step.ok=false;step.error=e.message;}
    step.shot=`${index+1}-${si+1}.png`;await page.screenshot(join(outDir,step.shot));record.steps.push(step);
    if(!step.ok)break;
   }
   record.findings=JSON.parse(await page.evaluate(auditScript));
  }catch(e){record.error=e.message;}
  record.logs=[...page.logs];await page.close();results.push(record);
  process.stdout.write(`${record.steps.every(s=>s.ok)&&!record.error?'✔':'✖'} ${sc.name}\n`);
 }
}finally{await chrome.close();app.closeAllConnections();app.close();for(const s of [globalThis.uxLocalServer,globalThis.uxRunnerServer]){s?.closeAllConnections();s?.close();}hub.close();await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300});}

const lines=[`# 사용성 점검 ${stamp}`,'',`합성 Hub(예시 데이터) + 앱 서버 + 헤드리스 Chrome. 클릭 = 실제 마우스 입력, 반응 = 1.5초 안의 화면 변화.`,'',
 '| 과업 | 단계 | 실패 | 반응 없음 | 화면 문제 | 오류 |','|---|---|---|---|---|---|',
 ...results.map(r=>r.skipped?`| ${r.name} | 건너뜀: ${r.skipped} | | | | |`:`| ${r.name} | ${r.steps.length} | ${r.steps.filter(s=>!s.ok).length+(r.error?1:0)} | ${r.steps.filter(s=>s.reacted===false).length} | ${r.findings.length} | ${r.logs.length} |`),''];
for(const r of results){
 lines.push(`## ${r.name}`,`목표: ${r.goal}`,'');
 for(const s of r.steps)lines.push(`- ${s.ok?(s.reacted===false?'⚠ 반응 없음':'✔'):'✖'} ${s.title}${s.feedbackMs!=null?` · ${s.feedbackMs}ms`:''}${s.error?` — ${s.error}`:''} ([화면](${s.shot}))`);
 if(r.error)lines.push(`- ✖ 진행 실패: ${r.error}`);
 if(r.findings.length){lines.push('','화면 문제:');for(const f of r.findings)lines.push(`- ${f.kind}: ${f.where}${f.detail?` (${f.detail})`:''}`);}
 if(r.logs.length){lines.push('','오류:');for(const l of r.logs)lines.push(`- ${l.level}: ${l.text}`);}
 lines.push('');
}
await writeFile(join(outDir,'report.md'),lines.join('\n'));await writeFile(join(outDir,'report.json'),JSON.stringify({stamp,results,hubCalls:hub.hits},null,1));
console.log(`\n보고서: ${join(outDir,'report.md')}`);
