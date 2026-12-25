import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {createServer} from './server.mjs';
import {createEnvironment} from './environment.mjs';
import {createVoiceUpdates} from './voice-updates.mjs';

test('voice setup is Mac-only, remote turns need authorization and payment opt-in and cannot replay',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'voice-server-'));
  const environmentPath=join(dir,'env.json');
  await createEnvironment(environmentPath).save({revision:0,roles:{local:true,server:true,remote:false}});
  const hub=http.createServer((req,res)=>res.writeHead(req.headers.authorization==='Bearer synthetic'?200:401).end('{}'));
  await new Promise(done=>hub.listen(0,'127.0.0.1',done));
  let calls=0,checks=0,checkGate,failTurn=false;
  const voiceCheck=async({key})=>{
    checks++;
    if(checkGate)await checkGate();
    if(key.includes('denied'))throw Object.assign(Error('sensitive'),{reason:'access'});
  };
  const origins=[];
  const app=createServer({environmentPath,origins,upstream:'http://127.0.0.1:'+hub.address().port,
    voiceUpdates:createVoiceUpdates(),voiceCheck,voiceInterpret:async()=>{calls++;if(failTurn)throw Error('sensitive');return {action:'list'};}});
  t.after(async()=>{
    for(const server of [app,hub]){server.closeAllConnections();server.close();}
    await rm(dir,{recursive:true,force:true});
  });
  await new Promise(done=>app.listen(0,'127.0.0.1',done));
  const local='http://127.0.0.1:'+app.address().port;
  const remote='http://localhost:'+app.address().port;
  origins.push(remote);
  const post=(url,body,headers={})=>fetch(url,{method:'POST',body:JSON.stringify(body),
    headers:{'Content-Type':'application/json',Origin:new URL(url).origin,...headers}});
  const mac={'X-Setup-Nonce':app.setupKey};
  const auth={Authorization:'Bearer synthetic'};
  const setup='/api/environment/voice';
  const key={provider:'google',key:'synthetic-only-for-mock-gemini',limit:1};
  assert.equal((await post(remote+setup,key,mac)).status,403);
  assert.equal((await post(local+setup,key)).status,403);
  const forwarded={'x-forwarded-for':'192.0.2.2'};
  const workspace=await (await fetch(local+'/workspace',{headers:forwarded})).text();
  assert.ok(workspace.includes('data-remote-voice="true"'));
  assert.doesNotMatch(await (await fetch(local+'/workspace')).text(),/data-remote-voice="true"/);
  assert.equal((await post(local+setup,key,{...mac,...forwarded})).status,403);
  const config=async()=>await (await fetch(remote+'/config',{headers:auth})).json();
  const moduleInfo=()=>post(local+'/api/voice/module',{},{...auth,...forwarded,Origin:remote});
  assert.equal((await config()).voiceActivation,undefined);
  assert.equal((await moduleInfo()).status,409);
  const {version}=await createVoiceUpdates().current();
  assert.equal((await fetch(remote+'/voice-control.mjs?v='+version)).status,409);
  const turn={requestId:crypto.randomUUID(),version,audio:Buffer.alloc(12000).toString('base64')};
  const route=remote+'/api/voice/turn';
  assert.equal((await post(route,turn,auth)).status,409);
  assert.equal((await post(local+setup,{...key,limit:0},mac)).status,400);
  assert.equal(checks,0);
  const denied={provider:'google',key:'synthetic-denied-request'};
  const rejected=await post(local+setup,denied,mac);
  assert.equal(rejected.status,502);
  assert.deepEqual(await rejected.json(),{reason:'access',live:false,used:0,limit:50,configured:[],provider:null});
  assert.deepEqual(await (await post(local+setup,key,mac)).json(),{live:true,used:0,limit:1,configured:['google'],provider:'google'});
  assert.equal((await (await post(local+setup,denied,mac)).json()).live,false);
  assert.equal((await moduleInfo()).status,409);
  assert.equal((await post(local+setup,key,mac)).status,200);
  assert.equal(checks,4);
  assert.equal((await post(route,turn)).status,401);
  assert.equal((await post(route,turn,{Authorization:'Bearer invalid'})).status,401);
  assert.equal((await post(route,{...turn,audio:'x'},auth)).status,400);
  const info=await (await post(remote+'/api/voice/module',{},auth)).json();
  assert.equal(typeof info.activation,'string');
  assert.equal((await config()).voiceActivation,info.activation);
  assert.equal((await (await fetch(local+'/config',{headers:auth})).json()).voiceActivation,undefined);
  assert.equal((await moduleInfo()).status,200);
  assert.deepEqual(info,{live:true,version,failed:false,remaining:1,activation:info.activation,provider:'google'});
  assert.equal((await post(route,turn,auth)).status,409);
  turn.activation=info.activation;
  turn.provider=info.provider;
  const watch=post(remote+'/api/voice/watch',{activation:info.activation},auth);
  assert.equal((await post(local+setup,key,mac)).status,200);
  assert.deepEqual(await (await watch).json(),{active:false});
  assert.equal((await post(route,turn,auth)).status,409);
  assert.equal(calls,0);
  turn.activation=(await (await post(remote+'/api/voice/module',{},auth)).json()).activation;
  assert.equal((await fetch(remote+'/voice-control.mjs?v='+version)).status,200);
  assert.equal((await fetch(remote+'/voice-control.mjs?v='+(version+1))).status,409);
  const attempts=await Promise.all([post(route,turn,auth),post(route,turn,auth)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  assert.equal(calls,1);
  const another={...turn,requestId:crypto.randomUUID()};
  assert.equal((await post(route,another,auth)).status,429);
  const state=await (await fetch(local+'/api/environment',{headers:mac})).json();
  assert.deepEqual(state.voice,{live:true,limit:1,used:1,configured:['google'],provider:'google'});
  assert.equal(JSON.stringify(state).includes(key.key),false);
  assert.deepEqual(await (await post(local+setup,{key:''},mac)).json(),{live:false,used:1,limit:1,configured:[],provider:null});
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  checkGate=async()=>{started.resolve();await release.promise;};
  const delayed=post(local+setup,key,mac);
  await started.promise;
  assert.equal((await post(local+setup,key,mac)).status,409);
  assert.equal((await post(local+setup,{key:''},mac)).status,200);
  release.resolve();
  assert.equal((await delayed).status,409);
  assert.equal((await post(route,{...turn,requestId:crypto.randomUUID()},auth)).status,409);
  assert.equal(calls,1);
  failTurn=true;
  assert.equal((await post(local+setup,{...key,limit:2},mac)).status,200);
  another.activation=(await (await post(remote+'/api/voice/module',{},auth)).json()).activation;
  const failed=await post(route,another,auth);
  assert.equal(failed.status,502);
  assert.deepEqual(await failed.json(),{reason:'network',remaining:0});
  assert.equal((await post(route,another,auth)).status,409);
  assert.equal((await post(route,{...another,requestId:crypto.randomUUID()},auth)).status,429);
  assert.equal(calls,2);
});

test('only the Mac selects a verified provider, old panels are invalidated and errors never switch keys',async t=>{
  const {createVoiceService}=await import('./voice-server.mjs');
  const checks=[],turns=[];
  const service=createVoiceService(createVoiceUpdates(),async({provider,key})=>{
    turns.push([provider,key]);
    if(provider==='openai')throw Object.assign(Error('sensitive'),{reason:'quota'});
    return {action:'list'};
  },async({provider,key})=>{
    checks.push([provider,key]);
    if(key.endsWith('denied'))throw Error('denied');
  });
  const server=http.createServer((req,res)=>{
    if(req.url==='/setup')return service.setup(req,res,async()=>true);
    return service.serve(req,res,new URL(req.url,'http://localhost'),async()=>true);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>{server.closeAllConnections();server.close();});
  const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',body:JSON.stringify(body)});
  const setup=body=>post('/setup',body);
  const info=async()=>await (await post('/api/voice/module',{})).json();
  const google='synthetic-only-for-google',openai='sk-synthetic-only-for-openai';
  const turn=(panel,provider=panel.provider)=>post('/api/voice/turn',{provider,activation:panel.activation,
    version:panel.version,requestId:crypto.randomUUID(),audio:Buffer.alloc(24000).toString('base64')});
  for(const body of [{provider:'other',key:google},{provider:'google',key:openai},
    {provider:'openai',key:google},{provider:'openai',key:'sk-short'},{provider:'openai'}]){
    assert.equal((await setup(body)).status,400);
  }
  assert.equal(checks.length,0);
  await setup({provider:'google',key:google});
  const first=await info();
  assert.equal(first.provider,'google');
  assert.equal((await setup({provider:'openai',key:openai+'-denied'})).status,502);
  assert.equal((await post('/api/voice/module',{})).status,409);
  assert.equal(service.status().live,false);
  const enabled=await (await setup({provider:'openai',key:openai})).json();
  assert.deepEqual(enabled.configured,['google','openai']);
  assert.equal(JSON.stringify(enabled).includes(openai),false);
  const second=await info();
  assert.equal(second.provider,'openai');
  assert.equal(second.configured,undefined);
  assert.equal((await turn(first)).status,409);
  assert.equal((await turn(second,'google')).status,409);
  assert.equal((await turn(second)).status,502);
  assert.deepEqual(turns,[['openai',openai]]);
  assert.equal(service.status().live,false);
  assert.equal((await post('/api/voice/module',{})).status,409);
  await setup({provider:'google'});
  assert.deepEqual(checks.at(-1),['google',google]);
  const third=await info();
  assert.equal(third.remaining,49);
  assert.equal((await turn(third)).status,200);
  assert.deepEqual(turns.at(-1),['google',google]);
  const cleared=await (await setup({key:''})).json();
  assert.deepEqual(cleared.configured,[]);
  for(const provider of ['google','openai'])assert.equal((await setup({provider})).status,400);
  assert.equal((await post('/api/voice/module',{})).status,409);
});

test('revoked keys immediately close active panels, block module delivery and keep the usage count',async t=>{
  const {createVoiceService}=await import('./voice-server.mjs');
  const updates=createVoiceUpdates();
  let downloads=0,reason='unclear';
  const service=createVoiceService({...updates,check:()=>{downloads++;return updates.check();}},
    async()=>{throw Object.assign(Error('synthetic'),{reason});},async()=>{});
  const server=http.createServer((req,res)=>{
    if(req.url==='/setup')return service.setup(req,res,async()=>true);
    return service.serve(req,res,new URL(req.url,'http://localhost'),async()=>true);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>{service.disable();server.closeAllConnections();server.close();});
  const post=(path,body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(2500)});
  assert.equal((await post('/api/voice/module',{})).status,409);
  assert.equal(downloads,0);
  await post('/setup',{provider:'google',key:'synthetic-key-for-mock'});
  const {activation,provider,version}=await (await post('/api/voice/module',{})).json();
  const turn=()=>post('/api/voice/turn',{activation,provider,version,requestId:crypto.randomUUID(),audio:Buffer.alloc(16000).toString('base64')});
  assert.equal((await turn()).status,502);
  assert.equal(service.status().live,true);
  const watch=post('/api/voice/watch',{activation});
  reason='access';
  assert.equal((await turn()).status,502);
  assert.deepEqual(await (await watch).json(),{active:false});
  assert.deepEqual(service.status(),{live:false,configured:[],used:2,limit:50,provider:null});
  assert.equal((await turn()).status,409);
  assert.equal((await post('/api/voice/module',{})).status,409);
  assert.equal(downloads,1);
});
