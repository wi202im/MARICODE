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
  let calls=0;
  const origins=[];
  const app=createServer({environmentPath,origins,upstream:'http://127.0.0.1:'+hub.address().port,
    voiceUpdates:createVoiceUpdates(),voiceInterpret:async()=>{calls++;return {action:'list'};}});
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
  const key={key:'synthetic-only-for-mock-gemini'};
  assert.equal((await post(remote+setup,key,mac)).status,403);
  assert.equal((await post(local+setup,key)).status,403);
  const forwarded={'x-forwarded-for':'192.0.2.2'};
  const workspace=await (await fetch(local+'/workspace',{headers:forwarded})).text();
  assert.ok(workspace.includes('data-remote-voice="true"'));
  assert.doesNotMatch(await (await fetch(local+'/workspace')).text(),/data-remote-voice="true"/);
  assert.equal((await post(local+setup,key,{...mac,...forwarded})).status,403);
  const forwardInfo=await post(local+'/api/voice/module',{},{...auth,...forwarded,Origin:remote});
  assert.equal(forwardInfo.status,200);
  const {version}=await forwardInfo.json();
  const turn={requestId:crypto.randomUUID(),version,audio:Buffer.alloc(12000).toString('base64')};
  const route=remote+'/api/voice/turn';
  assert.equal((await post(route,turn,auth)).status,409);
  assert.deepEqual(await (await post(local+setup,key,mac)).json(),{live:true});
  assert.equal((await post(route,turn)).status,401);
  assert.equal((await post(route,turn,{Authorization:'Bearer invalid'})).status,401);
  assert.equal((await post(route,{...turn,audio:'x'},auth)).status,400);
  const info=await (await post(remote+'/api/voice/module',{},auth)).json();
  assert.deepEqual(info,{live:true,version,failed:false});
  assert.equal((await fetch(remote+'/voice-control.mjs?v='+version)).status,200);
  assert.equal((await fetch(remote+'/voice-control.mjs?v='+(version+1))).status,409);
  const attempts=await Promise.all([post(route,turn,auth),post(route,turn,auth)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  assert.equal(calls,1);
  assert.deepEqual(await (await post(local+setup,{key:''},mac)).json(),{live:false});
  assert.equal((await post(route,{...turn,requestId:crypto.randomUUID()},auth)).status,409);
  assert.equal(calls,1);
});
