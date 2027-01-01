import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,stat,writeFile,symlink,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {createServer} from './server.mjs';
import {createEnvironment} from './environment.mjs';
import {createVoiceUpdates} from './voice-updates.mjs';

async function fixture(t,{remoteEnabled=true,idleMs,voiceUpdates=createVoiceUpdates(),deviceLogins}={}){
 const dir=await mkdtemp(join(tmpdir(),'voice-server-'));
 const environmentPath=join(dir,'env.json');
 await createEnvironment(environmentPath).save({revision:0,roles:{local:true,server:remoteEnabled,remote:false}});
 const hub=http.createServer((req,res)=>res.writeHead(['Bearer one','Bearer two'].includes(req.headers.authorization)?200:401).end('{}'));
 await new Promise(done=>hub.listen(0,'127.0.0.1',done));
 const state={opened:0,closed:0,calls:[],checks:0,providers:[],fingerprint:'a'.repeat(64)};
 const origins=[];
 const voiceFactory=provider=>({
  async check(signal){state.checks++;state.providers.push(provider);await state.check?.(signal);return state.fingerprint;},
  async open({signal,prompt}){
   assert.ok(prompt);const session=++state.opened;
   (state.prompts??=[]).push(prompt);
   signal.addEventListener('abort',()=>state.closed++,{once:true});
   await state.prepare?.();
   return async text=>{
    state.calls.push({text,session,provider});
    await state.turn?.(signal);
    return {action:'list',filter:'approval'};
   };
  }
 });
 const make=()=>createServer({environmentPath,origins,upstream:'http://127.0.0.1:'+hub.address().port,
   voiceUpdates,voiceFactory,voiceIdleMs:idleMs,deviceLogins});
 let app=make();
 t.after(async()=>{
  for(const server of [app,hub]){server.closeAllConnections();server.close();}
  await rm(dir,{recursive:true,force:true});
 });
 await new Promise(done=>app.listen(0,'127.0.0.1',done));
 const local='http://127.0.0.1:'+app.address().port,remote='http://localhost:'+app.address().port;
 origins.push(remote);
 const auth={Authorization:'Bearer one',Connection:'close'},mac={'X-Setup-Nonce':app.setupKey,Connection:'close'};
 const post=(origin,path,body,headers=auth)=>fetch(origin+path,{method:'POST',body:JSON.stringify(body),
   headers:{'Content-Type':'application/json',Origin:origin,...headers}});
 const setup=(body={provider:'codex',limit:5},headers=mac,origin=local)=>post(origin,'/api/environment/voice',body,headers);
 const send=(path,body,origin=local,headers=auth)=>post(origin,'/api/voice/'+path,body,headers);
 const config=async(origin=local)=>await (await fetch(origin+'/config',{headers:auth})).json();
 const open=async(origin=local)=>{
  const activation=(await config(origin)).voiceActivation;
  const r=await send('module',{activation},origin);assert.equal(r.status,200);
  const {panel,version,provider}=await r.json();assert.ok(panel);
  return {activation,panel,version,provider};
 };
 const cmd=(p,extra={})=>({...p,text:'진행 대기 중인 대화들',requestId:crypto.randomUUID(),...extra});
 const status=async()=> (await (await fetch(local+'/api/environment',{headers:mac})).json()).voice;
 async function restart(wait=true){
  const {port}=app.address();
  await new Promise(done=>{app.close(done);app.closeAllConnections();});
  app=make();
  await new Promise(done=>app.listen(port,'127.0.0.1',done));
  mac['X-Setup-Nonce']=app.setupKey;
  if(!wait)return;
  for(let i=0;i<100;i++){
   const result=await status();if(!result.checking)return result;
   await new Promise(done=>setTimeout(done,10));
  }
  throw Error('Subscription check did not settle');
 }
 return {state,config,open,setup,send,cmd,local,remote,mac,auth,post,restart,status,file:environmentPath+'.voice.json'};
}
for(const provider of ['codex','agy'])test(provider+' restores only after checking the same subscription, never a panel or turn',async t=>{
 const {setup,state,restart,open,remote,config,send,cmd,file}=await fixture(t);
 assert.equal((await restart()).live,false);
 assert.equal(state.checks,0);
 assert.equal((await setup({provider,limit:9,idleMinutes:7})).status,200);
 const p=await open(remote);
 assert.equal((await send('turn',cmd(p),remote)).status,200);
 const restored=await restart();
 assert.equal(restored.live,true);
 assert.equal(restored.used,0);
 assert.equal(restored.provider,provider);assert.equal(restored.limit,9);assert.equal(restored.idleMinutes,7);
 assert.deepEqual(state.providers,[provider,provider]);assert.equal(state.opened,1);assert.equal(state.closed,1);assert.equal(state.calls.length,1);
 const activation=(await config(remote)).voiceActivation;
 assert.ok(activation);assert.notEqual(activation,p.activation);
 assert.equal((await send('turn',cmd(p),remote)).status,409);
 assert.equal((await open()).provider,provider);
 assert.equal((await stat(file)).mode&0o777,0o600);
 const data=await readFile(file,'utf8');
 assert.deepEqual(Object.keys(JSON.parse(data)).sort(),['enabled','fingerprint','idleMinutes','limit','provider','version']);
 assert(!JSON.stringify(restored).includes(state.fingerprint));
 await setup({enabled:false});
 const off=await restart();assert.equal(off.live,false);assert.equal(off.enabled,false);assert.equal(off.limit,9);
 assert.equal(state.checks,2);
});
test('failed startup keeps dictation only and allows disabling a saved preference',async t=>{
 const {state,setup,restart,config,remote}=await fixture(t);
 await setup({provider:'agy'});
 state.check=async()=>{throw Object.assign(Error('private'),{reason:'quota'});};
 const failed=await restart();
 assert.equal(failed.live,false);assert.equal(failed.enabled,true);assert.equal(failed.reason,'quota');
 assert.equal((await config(remote)).voiceActivation,undefined);
 state.check=null;state.fingerprint='b'.repeat(64);
 const changed=await restart();assert.equal(changed.live,false);assert.equal(changed.reason,'account');
 assert.deepEqual(state.providers,['agy','agy','agy']);
 await setup({enabled:false});assert.equal((await restart()).enabled,false);assert.equal(state.checks,3);
});
test('a local disable wins over an unfinished background check while the workspace stays usable',async t=>{
 const {state,setup,restart,config,remote,status}=await fixture(t);
 await setup();
 const gate=Promise.withResolvers();
 state.check=signal=>{state.signal=signal;return gate.promise;};
 try{
  await restart(false);
  assert.equal((await status()).checking,true);
  assert.equal((await config(remote)).voiceChecking,true);
  assert.equal((await config(remote)).voiceActivation,undefined);
  assert.equal((await setup({enabled:false})).status,200);
  assert.equal(state.signal.aborted,true);
 }finally{gate.resolve();}
 assert.equal((await config()).voiceActivation,undefined);
 assert.equal((await restart()).live,false);
 assert.equal(state.checks,2);
});
test('failed changes cannot re-enable the previous provider after restart',async t=>{
 const {setup,restart,state}=await fixture(t);
 await setup();
 state.check=async()=>{throw Error();};
 assert.equal((await setup({provider:'agy'})).status,502);
 assert.equal((await restart()).enabled,false);
 assert.deepEqual(state.providers,['codex','agy']);
});
test('failure to save an opt-in never exposes the mode',async t=>{
 const {file,setup,config}=await fixture(t);
 await mkdir(file);
 const res=await setup();
 assert.equal(res.status,500);
 assert.equal((await res.json()).reason,'storage');
 assert.equal((await config()).voiceActivation,undefined);
});
test('untrusted or damaged settings never start an engine or follow links',async t=>{
 const {file,setup,restart,state}=await fixture(t);
 await setup();
 const saved=await readFile(file,'utf8');
 await writeFile(file,'{"enabled":true}');
 assert.equal((await restart()).reason,'storage');
 await rm(file);await writeFile(file+'.other',saved,{mode:0o600});await symlink(file+'.other',file);
 assert.equal((await restart()).reason,'storage');assert.equal(state.checks,1);
 assert.equal(await readFile(file+'.other','utf8'),saved);
});
test('only the local setup nonce enables a subscription, with no retired credentials or audio protocol',async t=>{
 const {state,config,setup,open,send,cmd,remote,auth,mac,local}=await fixture(t);
 assert.equal((await config()).voiceActivation,undefined);
 assert.equal((await send('module',{})).status,409);
 for(const h of [{},{...mac,'X-Forwarded-For':'192.0.2.2'},{...mac,Origin:remote}]){
  assert.equal((await setup(undefined,h)).status,403);
 }
 assert.equal((await setup(undefined,mac,remote)).status,403);
 for(const body of [{provider:'openai'},{provider:'google'},{key:'old'},{provider:'codex',key:''},{provider:'codex',idleMinutes:0},{provider:'codex',limit:1001}]){
  assert.equal((await setup(body)).status,400);
 }
 assert.equal(state.checks,0);
 assert.equal((await setup()).status,200);
 const p=await open();
 assert.equal((await send('module',{activation:p.activation},local,{})).status,401);
 assert.equal((await send('module',{activation:p.activation},local,{...auth,Origin:remote})).status,403);
 assert.equal((await fetch(remote+'/voice-control.mjs?v='+p.version)).status,200);
 assert.equal((await fetch(remote+'/voice-control.mjs?v='+(p.version+1))).status,409);
 for(const bad of [{text:' '},{text:'x'.repeat(4001)},{text:null},{audio:'AAAA'},{extra:'unknown'}]){
  assert.equal((await send('turn',cmd(p,bad))).status,400);
 }
 assert.equal(state.calls.length,0);
});
test('separate per-panel contexts, one dispatch per request, no sharing across devices or logins',async t=>{
 const {state,setup,open,send,cmd,remote,local}=await fixture(t);
 await setup({provider:'codex',limit:3});
 const a=await open(),b=await open(remote);
 assert.notEqual(a.panel,b.panel);
 const request=cmd(a);
 for(const r of [await send('turn',request,remote),await send('turn',request,local,{Authorization:'Bearer two'}),
  await send('turn',{...request,version:0}),await send('turn',{...request,provider:'agy'})])assert.equal(r.status,409);
 assert.equal((await send('turn',request)).status,200);
 assert.equal((await send('turn',request)).status,409);
 assert.equal((await send('turn',cmd(a))).status,200);
 assert.equal((await send('turn',cmd(b),remote)).status,200);
 assert.deepEqual(state.calls.map(c=>c.session),[1,1,2]);
 assert.equal((await send('turn',cmd(b),remote)).status,429);
 assert.equal((await send('close',a,remote)).status,409);
 assert.equal((await send('close',a)).status,200);
 assert.equal((await send('close',a)).status,200);
 assert.equal((await send('turn',cmd(a))).status,409);
 assert.equal(state.closed,1);
 const watcher=send('watch',b,remote);
 await setup({provider:'agy',limit:3});
 assert.equal((await (await watcher).json()).active,false);
 assert.equal(state.closed,2);
 assert.equal((await send('close',b,remote)).status,200);
 const c=await open();assert.equal(c.provider,'agy');
 assert.equal((await send('turn',cmd(c))).status,429);
 await setup({enabled:false});assert.equal(state.closed,3);
});
test('remote updates pin the prompt, script and stylesheet until each open panel closes',async t=>{
 const first={version:901,prompt:'first',js:'original JS',css:'original CSS'};
 const second={version:902,prompt:'second',js:'new JS',css:'new CSS'};
 let current=first;
 const voiceUpdates={check:async()=>current,current:async()=>current};
 const {setup,open,send,cmd,local,remote,state}=await fixture(t,{voiceUpdates});
 await setup();
 const a=await open(remote);
 assert.equal((await send('turn',cmd(a),remote)).status,200);
 current=second;
 const b=await open(remote);
 assert.equal(b.version,second.version);
 assert.equal((await send('turn',cmd(b),remote)).status,200);
 assert.equal((await send('turn',cmd(a),remote)).status,200);
 assert.equal((await send('turn',cmd({...a,version:b.version}),remote)).status,409);
 assert.deepEqual(state.prompts,['first','second']);
 assert.deepEqual(state.calls.map(c=>c.session),[1,2,1]);
 const asset=(site,version,ext)=>fetch(site+'/voice-control.'+ext+'?v='+version);
 for(const [ext,key] of [['mjs','js'],['css','css']]){
  assert.equal(await (await asset(remote,a.version,ext)).text(),first[key]);
  assert.equal(await (await asset(remote,b.version,ext)).text(),second[key]);
  assert.equal((await asset(local,a.version,ext)).status,409);
 }
 assert.equal((await send('close',a,remote)).status,200);
 assert.equal((await asset(remote,a.version,'mjs')).status,409);
 assert.equal((await send('turn',cmd(a),remote)).status,409);
 assert.equal((await send('turn',cmd(b),remote)).status,200);
});
test('inactivity discards the conversation without disabling dictation or keeping it alive on watches',async t=>{
 const {state,open,config,setup,send,cmd}=await fixture(t,{idleMs:80});
 await setup();
 const p=await open();
 const result=await (await send('watch',p)).json();
 assert.equal(result.active,false);assert.equal(result.reason,'expired');
 assert.equal((await config()).voiceActivation,p.activation);
 assert.equal(state.closed,1);assert.equal(state.calls.length,0);
 assert.equal((await send('turn',cmd(p))).status,409);
 const next=await open();assert.notEqual(p.panel,next.panel);
});
test('using buttons keeps the conversation open; watching alone does not',async t=>{
 const {open,setup,send,state,remote}=await fixture(t,{idleMs:400});
 await setup();const p=await open();
 for(let i=0;i<5;i++){await new Promise(r=>setTimeout(r,150));assert.equal((await send('touch',p)).status,200);}
 assert.equal(state.closed,0);assert.equal(state.calls.length,0,'no command is spent');
 assert.equal((await send('touch',p,remote)).status,409);assert.equal((await send('touch',{...p,extra:1})).status,400);
 assert.equal((await (await send('watch',p)).json()).reason,'expired');assert.equal(state.closed,1);
});
test('a device that refreshed its login keeps its open conversation; another device never gets it',async t=>{
 const owners={one:'phone',two:'phone'};
 const {open,setup,send,cmd,remote,local}=await fixture(t,{deviceLogins:{device:async token=>owners[token]??null,revoked:async()=>false}});
 await setup();const p=await open(remote),refreshed={Authorization:'Bearer two'};
 assert.equal((await send('turn',cmd(p),remote,refreshed)).status,200);
 assert.equal((await send('turn',cmd(p),local,refreshed)).status,409);
 owners.two='tablet';assert.equal((await send('turn',cmd(p),remote,refreshed)).status,409);
 assert.equal((await send('turn',cmd(p),remote)).status,200);
});
test('switch or disable cancels work and preparation, stale completion never executes',async t=>{
 const {state,open,setup,send,cmd,config}=await fixture(t);
 const gate=Promise.withResolvers(),started=Promise.withResolvers();
 state.turn=async()=>{started.resolve();await gate.promise;};
 await setup();const p=await open();const request=cmd(p);
 const running=send('turn',request);await started.promise;
 assert.equal((await send('turn',cmd(p))).status,409);
 await setup({enabled:false});gate.resolve();
 assert.equal((await running).status,409);
 assert.equal(state.closed,1);
 const check=Promise.withResolvers(),checking=Promise.withResolvers();
 state.check=()=>{checking.resolve();return check.promise;};
 const change=setup();await checking.promise;
 await setup({enabled:false});check.resolve();
 assert.equal((await change).status,409);
 assert.equal((await config()).voiceActivation,undefined);
});
test('rejected subscriptions and provider quotas fail closed with no fallback',async t=>{
 const {state,setup,open,send,cmd,config}=await fixture(t);
 state.check=async()=>{throw Object.assign(Error('private'),{reason:'access'});};
 assert.equal((await setup()).status,502);
 assert.equal((await config()).voiceActivation,undefined);
 state.check=null;await setup({provider:'agy'});
 state.turn=()=>{throw Object.assign(Error('private'),{reason:'quota'});};
 const p=await open();const r=await send('turn',cmd(p));
 assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/private/);
 assert.equal((await config()).voiceActivation,undefined);
 assert.deepEqual(state.calls.map(c=>c.provider),['agy']);
});
test('local use needs no remote role, revoking remote access clears the session',async t=>{
 const {setup,open,send,cmd,mac,post,remote,local,restart}=await fixture(t,{remoteEnabled:false});
 const save=(revision,server)=>post(local,'/api/environment',{revision,roles:{local:true,server,remote:false}},mac);
 await setup();const p=await open();
 assert.equal((await send('module',{activation:p.activation},remote)).status,403);
 await save(1,false);assert.equal((await send('turn',cmd(p))).status,200);
 await save(2,true);await open(remote);await save(3,false);
 assert.equal((await send('turn',cmd(p))).status,409);
 assert.equal((await restart()).enabled,false);
});
test('voice request size is counted in bytes, and the longest Korean command still fits',async t=>{
 const {open,setup,send,cmd,state}=await fixture(t);
 assert.equal((await setup({provider:'가'.repeat(200)})).status,413);
 await setup();const p=await open(),long='가'.repeat(4000);
 assert.equal((await send('turn',cmd(p,{text:'가'.repeat(9000)}))).status,413);assert.equal(state.calls.length,0);
 assert.equal((await send('turn',cmd(p,{text:long}))).status,200);assert.equal(state.calls[0].text,long);
});
