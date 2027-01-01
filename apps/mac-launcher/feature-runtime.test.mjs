import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('verified runtime serves a single version, never mixes missing source, and preserves the bundled HAPI path',()=>{
 const code=String.raw`
 import assert from 'node:assert/strict';
 import {registerFeatures,featureAsset} from './apps/mac-launcher/feature-loader.mjs';
 const root=new URL('./pilots/hapi/client-probe/',import.meta.url);
 registerFeatures(new Map([['added.mjs','export default 22'],['workspace/index.html','fixture']]),'1.4.12');
 assert.equal((await import(new URL('added.mjs',root))).default,22);
 await assert.rejects(import(new URL('server.mjs',root)));
 assert.equal((await featureAsset(new URL('workspace/index.html',root))).toString(),'fixture');
 await assert.rejects(featureAsset(new URL('app.mjs',root)));
 assert.equal((await import('./apps/mac-launcher/bundled-hapi.mjs')).resolveHapiBinary('bundled:hapi'),new URL('../hapi/hapi',import.meta.url).pathname);
 `;
 const result=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});
test('feature trial must serve the expected version before acceptance',async t=>{
 const {checkFeatureHealth}=await import('./feature-entry.mjs');
 const {startDesktopWeb}=await import('./runtime.mjs');
 const {PRODUCT_VERSION}=await import('./version.mjs');
 const directory=await mkdtemp(join(tmpdir(),'maricode-upgrade-'));
 const app=await startDesktopWeb({directory,port:0});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 await checkFeatureHealth(app.url,PRODUCT_VERSION);
 await assert.rejects(checkFeatureHealth(app.url,PRODUCT_VERSION,true),'workspace must be reachable when configured');
 await assert.rejects(checkFeatureHealth(app.url,'9.8.7'));
 const before=await fetch(app.url+'/api/environment',{headers:{'x-setup-nonce':app.setupKey}});
 const old=await fetch(app.url+'/api/environment',{method:'POST',headers:{'x-setup-nonce':app.setupKey,'content-type':'application/json','x-maricode-version':'9.9.9',origin:app.url},body:'{}'});
 assert.equal(old.status,426);
 assert.equal(before.headers.get('x-maricode-version'),PRODUCT_VERSION);
});

test('release bootstrap swaps the server and UI together and reverts a broken trial in a fresh process',{timeout:25000},async t=>{
 const {mkdir,cp,writeFile,readFile}=await import('node:fs/promises');
 const {generateKeyPairSync}=await import('node:crypto');
 const {spawn}=await import('node:child_process');
 const {once}=await import('node:events');
 const {featureInputs,packFeatures}=await import('./package-features.mjs');
 const {openFeatures}=await import('./feature-updates.mjs');
 const {PRODUCT_VERSION:base}=await import('./version.mjs');
 const root=await mkdtemp(join(tmpdir(),'maricode-feature-e2e-'));
 const data=join(root,'data'),src=join(root,'source'),native=join(src,'apps/mac-launcher'),client=join(src,'pilots/hapi/client-probe');
 const children=new Set();
 t.after(async()=>{for(const child of children)if(child.exitCode===null){child.kill('SIGKILL');await once(child,'exit');}await rm(root,{recursive:true,force:true});});
 await mkdir(data);
 const filter=f=>!f.endsWith('.test.mjs')&&!f.includes('/vendor')&&!f.split('/').pop().startsWith('.');
 await cp('apps/mac-launcher',native,{recursive:true,filter});
 await cp('pilots/hapi/client-probe',client,{recursive:true,filter});
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 await writeFile(join(native,'release-public.pem.txt'),publicKey.export({format:'pem',type:'spki'}));
 await writeFile(join(root,'node'),'node-a');
 const {host,files}=await featureInputs(src);
 await writeFile(join(root,'node'),'node-b');
 assert.notEqual((await featureInputs(src)).host,host);
 await writeFile(join(root,'node'),'node-a');
 await writeFile(join(client,'app.mjs'),files.get('app.mjs')+'\n');
 assert.equal((await featureInputs(src)).host,host);
 const pairingPath=join(client,'pairing.mjs'),pairing=await readFile(pairingPath,'utf8');
 await writeFile(pairingPath,pairing+'\n');
 assert.notEqual((await featureInputs(src)).host,host);
 await writeFile(pairingPath,pairing);
 await writeFile(join(root,'feature-host.txt'),host);
 const prepare=async(version,sources)=>{
  const update=packFeatures({files:sources,version,host,privateKey});
  const session=await openFeatures({directory:data,base,publicKey,host});
  await session.prepare(version,async name=>name.endsWith('.gz')?update.archive:update.manifest);
  session.shutdown();
 };
 const run=async(mode=[],expected=0,command='quit')=>{
  const p=spawn(process.execPath,[join(native,'feature-entry.mjs'),data,'0',...mode],{stdio:['pipe','pipe','pipe'],env:{HOME:root,PATH:'/usr/bin:/bin'}});
  children.add(p);const done=once(p,'exit');
  let output='';
  const address=await new Promise((ok,fail)=>{
   p.stdout.on('data',chunk=>{
    output+=chunk;
    const ready=output.match(/READY (http:\/\/127.0.0.1:\d+)\n/);
    if(ready)ok(ready[1]);
    if(output.includes('STOP_BLOCKED'))p.stdin.write('quit\n');
   });
   p.once('error',fail);p.once('exit',()=>ok(null));
  });
  let page;
  if(address){
   const res=await fetch(address+'/setup');
   page=await res.text();
   assert.equal(res.status,200);
   p.stdin.write(command+'\n');
  }
  const [code]=await done;
  assert.equal(code,expected);
  return {page,blocked:output.includes('STOP_BLOCKED'),reverted:output.includes('FEATURE_REVERTED')};
 };
 const modified=new Map(files);
 modified.set('setup/index.html',files.get('setup/index.html')+'<!-- new screen -->');
 modified.set('server.mjs',files.get('server.mjs').replace("replaceAll('{{PRODUCT_VERSION}}',PRODUCT_VERSION)","replaceAll('{{PRODUCT_VERSION}}',PRODUCT_VERSION+' trial')"));
 await prepare('4.0.1',modified);
 const first=await run([],0,'feature-apply 4.0.1');
 assert(!first.blocked);assert(first.page.includes(base));assert(!first.page.includes('new screen'));
 const second=await run(['--feature-apply','4.0.1']);
 assert(second.page.includes('4.0.1 trial'));assert(second.page.includes('new screen'));
 const bad=new Map(modified);bad.set('setup/index.html','broken');
 await prepare('4.0.2',bad);
 await run(['--feature-auto'],29);
 const restored=await run(['--feature-auto']);
 assert(restored.reverted);assert.equal(restored.page,second.page);
 assert.equal((await run(['--feature-auto'])).page,second.page);
 assert.equal(JSON.parse(await readFile(join(data,'feature-updates/state.json'))).active,'4.0.1');
});

test('switch waits for active work, blocks concurrent writes, and unblocks after denial',async t=>{
 const {startDesktopWeb}=await import('./runtime.mjs');
 const directory=await mkdtemp(join(tmpdir(),'maricode-feature-gate-'));
 let release,entered,commits=0;
 const waiting=new Promise(done=>entered=done);
 const gate=new Promise(done=>release=done);
 let deny=true;
 const features={checkPending(v){assert.equal(v,'1.4.11');},shutdown(){commits++;}};
 const app=await startDesktopWeb({directory,port:0,beforeClose:async()=>{if(deny){entered();await gate;throw Error('Active session');}}},{features});
 t.after(async()=>{deny=false;release();await app.close();await rm(directory,{recursive:true,force:true});});
 const stop=app.close({apply:'1.4.11'});
 await waiting;
 const response=await fetch(app.url+'/api/environment',{method:'POST',headers:{origin:app.url,'content-type':'application/json','x-setup-nonce':app.setupKey},body:'{}'});
 assert.equal(response.status,503);
 release();await assert.rejects(stop,/Active session/);
 assert.equal((await fetch(app.url+'/setup')).status,200);
 assert.equal(commits,0);
 deny=false;await app.close({apply:'1.4.11'});
 assert.equal(commits,1);
});
test('the remote PWA can delay a local switch but cannot request one',async t=>{
 const {createServer}=await import('../../pilots/hapi/client-probe/server.mjs');
 const {createEnvironment}=await import('../../pilots/hapi/client-probe/environment.mjs');
 const directory=await mkdtemp(join(tmpdir(),'maricode-feature-remote-'));
 const environmentPath=join(directory,'environment.json');
 await createEnvironment(environmentPath).save({revision:0,roles:{local:true,server:true,remote:false}});
 const origins=[];
 const app=createServer({environmentPath,origins,upstream:'http://127.0.0.1:1'});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{app.closeAllConnections();await new Promise(done=>app.close(done));await rm(directory,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+app.address().port;
 origins.push(url);
 const headers={'x-forwarded-for':'127.0.0.1',origin:url};
 const page=await fetch(url+'/workspace',{headers});
 assert.equal(page.status,200);
 assert.throws(()=>app.beginUpdate(),/Workspace in use/);
 const res=await fetch(url+'/api/feature-apply',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'});
 assert(!res.ok);
});

test('feature restarts reject missing session state and unresolved approvals',async()=>{
 const {idleForUpdate}=await import('./backend.mjs');
 assert(idleForUpdate([{active:false,thinking:false}]));
 for(const row of [{},{active:true},{active:false,thinking:true},{active:false,resumeUnconfirmed:true},{active:false,pendingRequestsCount:1},{active:false,agentState:{requests:{abc:{}}}}]){
  assert.equal(idleForUpdate([row]),false);
 }
});
