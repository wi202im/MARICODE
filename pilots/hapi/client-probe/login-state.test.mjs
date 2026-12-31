import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink,utimes} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {loginPhase,loginPending} from './login-state.mjs';
import {createAccounts} from './accounts.mjs';
const day=24*3600*1000;
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'login-state-'));t.after(()=>rm(root,{recursive:true,force:true}));const lock=join(root,'codex.login');return {root,lock,put:async v=>{await mkdir(lock,{recursive:true});await writeFile(join(lock,'state.json'),JSON.stringify(v));}};}
test('a login window that was closed hard no longer counts as pending; a live or unproven one still does',async t=>{
 const {lock,put}=await fixture(t),at=Date.now();
 assert.equal(await loginPhase(lock),null);assert.equal(loginPending(null),false);
 await put({phase:'running',pid:4242});
 assert.equal(await loginPhase(lock,{alive:()=>true}),'running');assert.equal(await loginPhase(lock,{alive:()=>false}),'finished');
 assert.equal(await loginPhase(lock,{alive:()=>true,now:()=>Date.now()+day+60000}),'failed','after a day the number may belong to another program');
 await put({phase:'opening',at});
 assert.equal(await loginPhase(lock,{now:()=>at+59000}),'opening');assert.equal(await loginPhase(lock,{now:()=>at+61000}),'failed');
 // Records from older versions carry no process or time: only a day without change settles them.
 for(const phase of ['running','opening']){await put({phase});assert.equal(await loginPhase(lock),phase);assert.equal(await loginPhase(lock,{now:()=>at+day+60000}),'failed');}
 await put({phase:'finished'});assert.equal(await loginPhase(lock),'finished');assert.equal(loginPending('finished'),false);assert.equal(loginPending('failed'),false);assert.equal(loginPending('running'),true);
 await rm(lock,{recursive:true});await mkdir(lock);assert.equal(await loginPhase(lock),'opening');assert.equal(await loginPhase(lock,{now:()=>at+day+60000}),'failed');
 await writeFile(join(lock,'other'),'{"phase":"finished"}');await symlink(join(lock,'other'),join(lock,'state.json'));
 assert.ok(loginPending(await loginPhase(lock,{now:()=>at+2*day})),'a linked record is never trusted');
});
test('login can be started again after its terminal window was closed',async t=>{
 const {root,lock,put}=await fixture(t),config=join(root,'config.json');
 await writeFile(join(root,'env.json'),'{}');await writeFile(config,JSON.stringify({environment:join(root,'env.json'),directory:root,cwd:root,binaries:{codex:'/fake/codex'}}));
 let opens=0;const accounts=createAccounts(config,{run:async()=>({code:1,stderr:'Not logged in'}),open:async()=>{opens++;}});
 const {spawnSync}=await import('node:child_process');const dead=spawnSync(process.execPath,['-e','']).pid;
 await put({phase:'running',pid:dead});await writeFile(join(lock,'started'),'');
 assert.equal((await accounts.status('codex')).loginPending,false);
 assert.equal((await accounts.start('codex')).loginPending,true);assert.equal(opens,1);
 await accounts.start('codex');assert.equal(opens,1,'the new window is not opened twice');
 const old=new Date(Date.now()-2*day);await put({phase:'running'});await utimes(join(lock,'state.json'),old,old);
 await accounts.start('codex');assert.equal(opens,2,'a record stuck since an older version is replaced');
});
