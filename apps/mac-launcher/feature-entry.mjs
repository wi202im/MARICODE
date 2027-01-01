import {createPublicKey} from 'node:crypto';
import {mkdir,readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {acquireRuntimeLock} from './runtime-lock.mjs';
import {remoteForwardClear} from './https-forward.mjs';
import {checkDataFormat} from './data-format.mjs';
import {openFeatures} from './feature-updates.mjs';
import {registerFeatures} from './feature-loader.mjs';
import {PRODUCT_VERSION} from './version.mjs';

export async function checkFeatureHealth(url,version,workspace=false){
 const signal=AbortSignal.timeout(5000);
 const routes=['/setup','/setup/app.mjs','/theme.css'];
 if(workspace)routes.push('/workspace','/app.mjs','/workspace/style.css');
 for(const route of routes){
  const response=await fetch(url+route,{signal,redirect:'error'});
  const body=await response.text();
  if(response.status!==200||response.headers.get('x-maricode-version')!==version||!body||
    (['/setup','/workspace'].includes(route)&&!body.includes('Maricode '+version)))throw Error('Feature startup check failed');
 }
}

async function main(){
 const [, ,directory,,mode,target]=process.argv;
 if(!isAbsolute(directory))return 24;
 let owner,features,released=false,delegated=false;
 try{
  await mkdir(directory,{recursive:true,mode:0o700});
  owner=await acquireRuntimeLock(directory,{remoteClear:remoteForwardClear});
  const ownership={...owner,async release(){await owner.release();released=true;}};
  try{await checkDataFormat(directory);}catch{await ownership.release();return 23;}
  try{
   const publicKey=createPublicKey(await readFile(new URL('./release-public.pem.txt',import.meta.url)));
   const host=(await readFile(new URL('../../../feature-host.txt',import.meta.url),'utf8')).trim();
   features=await openFeatures({directory,host,base:PRODUCT_VERSION,publicKey,
    auto:!owner.recovered&&mode==='--feature-auto',apply:!owner.recovered&&mode==='--feature-apply'?target:null});
  }catch{
   // A corrupt cache must neither execute nor prevent the bundled app from starting.
   process.stdout.write('FEATURE_UNAVAILABLE\n');
  }
  if(features?.files)registerFeatures(features.files,features.version);
  const {runRuntime}=await import('./runtime.mjs');
  delegated=true;
  await runRuntime({ownership,features,health:checkFeatureHealth});
  return 0;
 }catch(error){
  if(owner&&!delegated)await owner.release().then(()=>{released=true;},()=>{});
  if(features?.trial&&released&&!error.cleanupUnconfirmed&&(!delegated||error.startupKind==='web')){
   // A fresh process is required to discard ESM's module cache. The trial
   // marker is consumed under the next runtime lock, even after a crash.
   return 29;
  }
  return ({locked:21,port:22,format:23,configuration:24,cleanup:25,backend:26,storage:27,transition:28})[error.startupKind]??1;
 }
}
if(import.meta.main)process.exitCode=await main();
