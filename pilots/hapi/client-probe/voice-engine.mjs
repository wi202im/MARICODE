import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {accountStatus,loadAccountConfig} from './accounts.mjs';
import {accountProfiles} from './account-profiles.mjs';
import {failure} from './voice-command.mjs';
import {codexArgs,startCodex} from './voice-codex.mjs';
import {agyArgs,startGemini} from './voice-agy.mjs';

// Only the installed CLI reads its credentials. Every panel owns its child and an
// empty working directory. Neither coding threads nor project paths are reused.
export function createVoiceEngine(config,provider){
 const codex=provider==='codex';
 if(!codex&&provider!=='agy')throw failure('access');
 let selection;
 async function connection(cwd,signal){
  signal.throwIfAborted();
  const c=await loadAccountConfig(config,provider);
  const binary=c.binaries[provider];
  const env=Object.fromEntries(Object.entries(c.env).filter(([k])=>
   ['HOME','USER','LANG','PATH'].includes(k)||codex&&k==='CODEX_HOME'));
  if(!env.HOME||!isAbsolute(env.HOME))throw failure('access');
  const probe=(argv,login=false)=>new Promise((resolve,reject)=>{
   execFile(binary,argv,{env,cwd,signal,timeout:12000,maxBuffer:1024*1024},(error,stdout,stderr)=>{
    if(error)return reject(failure(error.killed?'timeout':'access'));
    if(login&&accountStatus('codex',{code:0,stdout,stderr}).method!=='subscription')return reject(failure('access'));
    resolve(stdout);
   });
  });
  let args,home=env.HOME;
  if(codex){
   const profile=(await accountProfiles(config).list()).codex;
   if(!profile||c.cliConnectionRequired&&!profile.confirmed)throw failure('access');
   home=profile.accounts[0].path;
   const [features]=await Promise.all([probe(['features','list']),probe(['login','status'],true)]);
   args=await codexArgs(home,features);
  }else args=await agyArgs(env);
  signal.throwIfAborted();
  return {binary,env,cwd,signal,args,probe,binding:JSON.stringify([binary,home,env.HOME,env.CODEX_HOME,args])};
 }
 async function start(signal,prompt){
  const cwd=await mkdtemp(join(tmpdir(),'maricode-voice-'));
  const lifetime=new AbortController();
  const close=()=>{
   signal.removeEventListener('abort',close);
   lifetime.abort();
   void rm(cwd,{recursive:true,force:true,maxRetries:2}).catch(()=>{});
  };
  signal.addEventListener('abort',close,{once:true});
  try{
   signal.throwIfAborted();
   const c=await connection(cwd,lifetime.signal);
   if(prompt&&c.binding!==selection?.binding)throw failure('access');
   const startSession=codex?startCodex:startGemini;
   const session=await startSession(c,prompt,prompt?selection?.identity:undefined);
   lifetime.signal.throwIfAborted();
   if(!prompt){
    selection={binding:c.binding,identity:session.identity};
    close();
    // Keep the CLI paths and account identifiers inside the engine.
    return createHash('sha256').update(JSON.stringify([provider,c.binding,session.identity])).digest('hex');
   }
   return async text=>{
    try{
     const fresh=await connection(cwd,lifetime.signal);
     if(fresh.binding!==selection.binding)throw failure('access');
     return await session.interpret(text);
    }catch(e){throw failure(e.reason??'access');}
   };
  }catch(e){
   close();throw failure(e.reason??'access');
  }
 }
 return {check:signal=>start(signal),open:({signal,prompt})=>start(signal,prompt)};
}
