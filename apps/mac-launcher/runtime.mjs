import {cleanStart110,appReset,requestAppReset,cancelAppReset,appResetRequested} from './clean-start.mjs';
import {resetLegacyCliProfiles,addCliUser} from './cli-profile-reset.mjs';
import {acquireRuntimeLock} from './runtime-lock.mjs';
import {resolveHapiBinary} from './bundled-hapi.mjs';
import {createHttpsForward,readTailscaleStatus,remoteForwardClear} from './https-forward.mjs';
import {createEnvironment} from '../../pilots/hapi/client-probe/environment.mjs';
import {readRemoteOrigin,registerStartupOrigin} from './remote-config.mjs';
import http from 'node:http';
import {mkdir,readFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createVoiceUpdates} from '../../pilots/hapi/client-probe/voice-updates.mjs';
import {createServer} from '../../pilots/hapi/client-probe/server.mjs';
import {createPairing} from '../../pilots/hapi/client-probe/pairing.mjs';
import {createDeviceLogins} from '../../pilots/hapi/client-probe/device-logins.mjs';
import {startBackend} from './backend.mjs';
import {createDesktopAccess} from './desktop-access.mjs';
import {checkDataFormat} from './data-format.mjs';
const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const close=server=>new Promise(resolve=>{server.closeAllConnections();server.close(()=>resolve());});
export async function startDesktopWeb({directory,port=61192,beforeClose=async()=>{},onForwardExit=()=>{},cleanInstall=false,tailscaleStatus=readTailscaleStatus},deps={}){
 if(!isAbsolute(directory)||!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid launcher configuration');
 await mkdir(directory,{recursive:true,mode:0o700});
 const ownership=deps.ownership??await acquireRuntimeLock(directory,{remoteClear:deps.remoteClear??remoteForwardClear});
 const forward=(deps.forward??createHttpsForward)({onExit:onForwardExit});let remoteBusy=false;
 let stage='format';
 let web,unconfiguredHub,backend,desktopAccess,connecting=false,closed=false,closing=null;
 try{
  await checkDataFormat(directory);
  stage=cleanInstall?'transition':'configuration';
  const cleanStart=cleanInstall?await cleanStart110(directory):{reset:false};
  const reset=await appReset(directory);
  stage='configuration';
  if(!cleanInstall)await resetLegacyCliProfiles(directory);
  await addCliUser(directory);
  const environment=await createEnvironment(join(directory,'environment.json')).read();
  let remote=await registerStartupOrigin({directory,server:environment.roles.server,query:tailscaleStatus});
  const origins=remote?[remote]:[];
  let config;
  try{config=JSON.parse(await readFile(join(directory,'backend.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(config){
   if(!config||config.version!==1||Object.keys(config).some(k=>!['version','binary','accountConfig','port'].includes(k)))throw Error('Unsupported backend configuration');
   stage='backend';
   backend=await (deps.backend??startBackend)({...config,binary:resolveHapiBinary(config.binary),directory,ownership});
  }
  // Unconfigured installations do not connect to or adopt an existing Hub.
  if(!backend){
  unconfiguredHub=http.createServer((req,res)=>res.writeHead(503,{'Content-Type':'application/json'}).end('{"error":"Hub is not configured in this development launcher"}'));
  await listen(unconfiguredHub);
  }
  if(backend)desktopAccess=createDesktopAccess({directory,authenticate:()=>backend.authenticate()});
  stage='web';
  const voiceUpdates=deps.voiceUpdates??createVoiceUpdates({cache:join(directory,'voice-v2.json')});
  web=createServer({voiceUpdates,cleanStart:cleanStart.reset,appReset:{reset:reset.reset,requested:()=>appResetRequested(directory),request:()=>requestAppReset(directory),cancel:()=>cancelAppReset(directory)},origins,desktopAccess,pairing:backend?createPairing({authenticate:()=>backend.authenticate()}):undefined,deviceLogins:backend?createDeviceLogins({path:join(directory,'device-logins.json'),authenticate:()=>backend.authenticate()}):undefined,...(backend?{upstream:backend.upstream,accountConfig:backend.accountConfig,runnerService:backend.runnerService}:{upstream:`http://127.0.0.1:${unconfiguredHub.address().port}`}),sessions:[],environmentPath:join(directory,'environment.json')});
  await new Promise((resolve,reject)=>{web.once('error',reject);web.listen(port,'127.0.0.1',resolve);});
  if(deps.features?.trial){
   await deps.health('http://127.0.0.1:'+web.address().port,deps.features.version,environment.roles.local);
   deps.features.confirm();
  }
  // The public asset check is separate from the optional subscription check. Neither blocks startup.
  if(backend&&environment.roles.server)void voiceUpdates.check().catch(()=>{});
  async function startRemote(expected,prepare=false){
   if(closed||closing||remoteBusy||!backend)throw Error('Remote start unavailable');
   remoteBusy=true;
   try{
    const state=await createEnvironment(join(directory,'environment.json')).read();
    if(!state.roles.server)throw Error('Server access disabled');
    if(prepare){
     if(!['stopped','running'].includes(forward.phase))throw Error('Forward state unconfirmed');
     const found=await registerStartupOrigin({directory,server:true,query:tailscaleStatus});
     if(!found||remote&&found!==remote)throw Error('Remote address unavailable or changed');
     remote=found;origins.splice(0,origins.length,remote);expected=remote;
    }
    if(!remote||expected!==remote||await readRemoteOrigin(directory)!==expected)throw Error('Server settings changed');
    if(!(await createEnvironment(join(directory,'environment.json')).read()).roles.server)throw Error('Server access disabled');
    if(prepare&&forward.phase==='running')return;
    ownership.remoteStarting();
    await forward.start({origin:remote,target:`http://127.0.0.1:${web.address().port}`});
   }finally{if(forward.phase==='stopped')ownership.remoteStopped();remoteBusy=false;}
  }
  // Restore access after app replacement/relaunch. Local UI becomes ready independently;
  // startRemote keeps the existing ownership, settings and duplicate-operation guards.
  const remoteStartup=backend&&environment.roles.server&&remote
   ?startRemote(remote).then(()=>true,()=>false):Promise.resolve(null);
  return {url:`http://127.0.0.1:${web.address().port}`,setupKey:web.setupKey,appReset:reset.reset,remoteStartup,get remoteStarting(){return remoteBusy;},get remotePhase(){return forward.phase;},
  startRemote,prepareRemote:()=>startRemote(undefined,true),
  async stopRemote(){
   if(closed||closing||remoteBusy)throw Error('Remote operation pending');
   remoteBusy=true;try{await forward.stop();ownership.remoteStopped();}finally{remoteBusy=false;}
  },
  async connect(){
   if(closed||closing||connecting||!desktopAccess)throw Error('Local backend unavailable');
   connecting=true;try{await desktopAccess.prepare(`http://127.0.0.1:${web.address().port}`);}finally{connecting=false;}
  },async close({apply=null}={}){
   if(closed)return;
   if(remoteBusy)throw Error('Remote operation pending');
   if(connecting)throw Error('Local connection preparation pending');
   if(closing)return closing;
   closing=(async()=>{
    if(apply){
     if(!deps.features||await appResetRequested(directory))throw Error('Update unavailable');
     deps.features.checkPending(apply);
     web.beginUpdate();
    }
    // A denied or unknown shutdown must leave the UI available for recovery.
    await beforeClose();
    await backend?.close({updating:!!apply});await forward.stop();ownership.remoteStopped();await desktopAccess?.close();
    await close(web);if(unconfiguredHub)await close(unconfiguredHub);
    try{deps.features?.shutdown();}catch{process.stdout.write('FEATURE_UNAVAILABLE\n');}
    await ownership.release();closed=true;
   })();
   try{await closing;}finally{if(apply&&!closed)web.cancelUpdate();closing=null;}
  }};
 }catch(error){error.startupKind=error.code==='EADDRINUSE'?'port':stage;if(web?.listening)await close(web);if(unconfiguredHub?.listening)await close(unconfiguredHub);try{await backend?.close();}catch{error.cleanupUnconfirmed=true;}if(!error.cleanupUnconfirmed)await ownership.release();else error.startupKind='cleanup';throw error;}
}
export async function runRuntime(deps={}){
  const runtime=await startDesktopWeb({directory:process.argv[2],port:Number(process.argv[3]??61192),cleanInstall:process.argv[4]==='--clean-start-1.1.0',onForwardExit:()=>process.stdout.write('REMOTE_UNKNOWN\n')},deps);
  const {features}=deps;
  if(features){
   process.stdout.write('FEATURE_CURRENT '+features.version+'\n');
   if(features.reverted||features.blocked)process.stdout.write('FEATURE_REVERTED '+(features.blocked??'')+'\n');
   if(features.pending)process.stdout.write('FEATURE_READY '+features.pending+'\n');
  }
  if(runtime.appReset)process.stdout.write('APP_RESET\n');
  // Only the Mac app reads this pipe; it opens the setup page with the key in the URL fragment.
  process.stdout.write('SETUP_KEY '+runtime.setupKey+'\n');
  process.stdout.write('READY '+runtime.url+'\n');
  if(runtime.remoteStarting)process.stdout.write('REMOTE_STARTING\n');
  void runtime.remoteStartup.then(result=>{if(result!==null)process.stdout.write(result?'REMOTE_ON\n':runtime.remotePhase==='unknown'?'REMOTE_UNKNOWN\n':'REMOTE_FAILED\n');});
  let stopping=false,input='';
  const emit=line=>process.stdout.write(line+'\n');
  const stop=async(apply=null)=>{
   if(stopping)return;
   stopping=true;
   try{await runtime.close({apply});process.exit(0);}
   catch{stopping=false;emit('STOP_BLOCKED');}
  };
  const remoteFailure=()=>runtime.remotePhase==='unknown'?'REMOTE_UNKNOWN':'REMOTE_FAILED';
  function handleCommand(command){
   if(stopping)return;
   if(command==='quit'){void stop();return;}
   if(features&&/^feature-prepare [0-9.]+$/.test(command)){
    const version=command.slice('feature-prepare '.length);
    const ready=()=>emit('FEATURE_READY '+version);
    if(features.pending===version)ready();
    else void features.prepare(version).then(ready,e=>emit(e.code==='HOST_UPDATE'?'FEATURE_HOST':'FEATURE_FAILED'));
   }else if(features&&/^feature-apply [0-9.]+$/.test(command)){
    void stop(command.slice('feature-apply '.length));
   }else if(/^remote-prepare [a-f0-9-]{36}$/.test(command)){
    const request=command.slice(15);
    void runtime.prepareRemote().then(
     ()=>emit('REMOTE_ON\nPAIRING_READY '+request),
     ()=>emit((runtime.remotePhase==='running'?'REMOTE_ON':remoteFailure())+'\nPAIRING_FAILED '+request)
    );
   }else if(command.startsWith('remote-start ')){
    void runtime.startRemote(command.slice(13)).then(()=>emit('REMOTE_ON'),()=>emit(remoteFailure()));
   }else if(command==='remote-stop'){
    void runtime.stopRemote().then(()=>emit('REMOTE_OFF'),()=>emit('REMOTE_UNKNOWN'));
   }else if(command==='connect'){
    void runtime.connect().then(()=>emit('CONNECT_READY'),()=>emit('CONNECT_FAILED'));
   }
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data',chunk=>{
   input+=chunk;let i;
   while((i=input.indexOf('\n'))!==-1){
    const command=input.slice(0,i);input=input.slice(i+1);handleCommand(command);
   }
   if(input.length>1024)input='';
  });
  process.stdin.on('end',()=>void stop());
  process.stdin.resume();
  process.on('SIGTERM',()=>void stop());process.on('SIGINT',()=>void stop());
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await runRuntime();}
 catch(error){process.stderr.write(error.startupKind==='transition'?'Clean start did not complete. Close previous work and resume the recorded transition.\n':'Launcher could not start. Existing data was preserved.\n');process.exitCode=({locked:21,port:22,format:23,configuration:24,cleanup:25,backend:26,storage:27,transition:28})[error.startupKind]??1;}
}
