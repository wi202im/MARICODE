// This module and its trust anchor always come from the installed Mac bundle.
import {createHash,randomUUID,verify} from 'node:crypto';
import {constants,closeSync,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';

const limit=8*1024*1024,metadataLimit=4096;
const hostFiles=new Set(['voice-updates.mjs','voice-control.mjs','voice-control.css','agy.mjs','agy-acp.mjs',
 'device-logins.mjs','pairing.mjs','environment.mjs','server-identity.mjs','account-registration.mjs',
 'voice-server.mjs','voice-preferences.mjs','voice-engine.mjs','voice-agy.mjs','voice-codex.mjs','voice-rpc.mjs',
 'accounts.mjs','account-profiles.mjs','session-terminal.mjs','login-state.mjs','hapi-process.mjs','engines.mjs','machine-setup.mjs']);
export const featurePath=name=>typeof name==='string'&&/^(?:(?:setup|workspace|connections)\/)?[a-z0-9][a-z0-9-]{0,100}\.(?:mjs|js|css|html)$/.test(name)&&!hostFiles.has(name);
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const validVersion=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(v);
function newer(a,b){
 if(!validVersion(a)||!validVersion(b))return false;
 const y=b.split('.').map(Number),x=a.split('.').map(Number);
 return (x[0]-y[0]||x[1]-y[1]||x[2]-y[2])>0;
}
function check(ok){if(!ok)throw Error('Invalid feature update');}
export function assetName(version,ext){
 check(validVersion(version)&&['json','gz'].includes(ext));
 return 'MARICODE-'+version+'-arm64.features.'+ext;
}
export function verifyManifest(bytes,version,{publicKey,host,base}){
 check(bytes.length<=metadataLimit&&newer(version,base)&&publicKey.asymmetricKeyType==='ed25519');
 const {signed,signature}=JSON.parse(bytes);
 const raw=Buffer.from(signed,'base64'),sig=Buffer.from(signature,'base64');
 check(raw.toString('base64')===signed&&sig.length===64&&sig.toString('base64')===signature&&verify(null,raw,publicKey,sig));
 const info=JSON.parse(raw);
 check(info.type==='dev.maricode.desktop.features.v1'&&info.version===version&&info.name===assetName(version,'gz')&&
  Number.isSafeInteger(info.size)&&info.size>0&&info.size<=limit&&/^[0-9a-f]{64}$/.test(info.sha256)&&/^[0-9a-f]{64}$/.test(info.host));
 if(info.host!==host)throw Object.assign(Error('Host update required'),{code:'HOST_UPDATE'});
 return info;
}
export function verifyFiles(bytes,info){
 check(bytes.length===info.size&&bytes.length<=limit&&digest(bytes)===info.sha256);
 const rows=JSON.parse(gunzipSync(bytes,{maxOutputLength:24*1024*1024}));
 check(Array.isArray(rows)&&rows.length<=1024);
 const result=new Map();
 for(const row of rows){
  check(Array.isArray(row)&&row.length===2&&featurePath(row[0])&&typeof row[1]==='string'&&!result.has(row[0]));
  result.set(row[0],row[1]);
 }
 for(const required of ['server.mjs','app.mjs','workspace/index.html','setup/index.html'])check(result.get(required));
 return result;
}
export async function downloadAsset(name,maxBytes,request=fetch){
 const match=/^MARICODE-([0-9.]+)-arm64\.features\.(json|gz)$/.exec(name);
 check(match&&assetName(match[1],match[2])===name&&maxBytes<=limit);
 let url=new URL('https://github.com/wi202im/MARICODE/releases/download/v'+match[1]+'/'+name);
 const signal=AbortSignal.timeout(60000);
 for(let i=0;i<4;i++){
  const res=await request(url,{redirect:'manual',credentials:'omit',signal});
  if([301,302,303,307,308].includes(res.status)){
   await res.body?.cancel();
   const to=res.headers.get('location');check(to);
   url=new URL(to,url);
   check(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
     ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(url.hostname));
   continue;
  }
  if(res.status!==200||Number(res.headers.get('content-length'))>maxBytes){await res.body?.cancel();throw Error('Download unavailable');}
  const chunks=[];let size=0;
  for await(const chunk of res.body){size+=chunk.length;check(size<=maxBytes);chunks.push(chunk);}
  return Buffer.concat(chunks);
 }
 throw Error('Too many redirects');
}

// Only the owner of the desktop runtime lock may commit state. Files are data,
// never extracted or imported from a writable directory.
function store(directory){
 const root=join(directory,'feature-updates');
 try{mkdirSync(root,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
 function path(name){
  const s=lstatSync(root);check(s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077));
  return join(root,name);
 }
 return {
  read(name,max){
   const fd=openSync(path(name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const s=fstatSync(fd);check(s.isFile()&&s.nlink===1&&s.size<=max);
    const b=readFileSync(fd);check(b.length===s.size);return b;
   }finally{closeSync(fd);}
  },
  save(name,data){
   const temp=path(randomUUID()+'.tmp');
   writeFileSync(temp,data,{mode:0o600,flag:'wx',flush:true});renameSync(temp,path(name));
  },
  discard(version){
   if(!validVersion(version))return;
   for(const ext of ['json','gz'])try{unlinkSync(path(assetName(version,ext)));}catch{/* Unreferenced data only. */}
  }
 };
}
export async function openFeatures({directory,auto=false,apply=null,...trust}){
 const {base,host}=trust, disk=store(directory);
 check(validVersion(base)&&/^[0-9a-f]{64}$/.test(host));
 let state;
 try{state=JSON.parse(disk.read('state.json',metadataLimit));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(!state||state.host!==host||state.base!==base){
  state={host,base,active:base,previous:null,high:base,pending:null,trial:null,clean:false};
 }
 const {active,previous,high,pending,trial,clean}=state;
 check(validVersion(active)&&validVersion(high)&&!newer(base,active)&&!newer(active,high)&&typeof clean==='boolean');
 check(previous===null||(newer(active,previous)&&!newer(base,previous)));
 check(pending===null||(pending===high&&newer(pending,active)));
 check(trial===null||(trial===high&&newer(trial,active)&&pending===null));
 function save(changes){
  const next={...state,...changes};disk.save('state.json',JSON.stringify(next));state=next;
 }
 function load(v){
  if(v===base)return null;
  const m=verifyManifest(disk.read(assetName(v,'json'),metadataLimit),v,trust);
  return verifyFiles(disk.read(m.name,m.size),m);
 }
 let reverted=!!trial,files,version=active;
 const attempt=pending&&clean&&(apply?apply===pending:auto);
 save({clean:false,trial:null});
 if(attempt){
  try{
   files=load(pending);save({trial:pending,pending:null});version=pending;
  }catch{save({pending:null});reverted=true;}
 }
 if(!state.trial){
  try{files=load(active);}
  catch{
   version=previous??base;files=load(version);reverted=true;
   save({active:version,previous:null});
  }
 }
 let closed=false,inflight=null;
 return {files,version,reverted,get trial(){return !!state.trial;},get pending(){return state.pending;},
  get blocked(){return !state.pending&&!state.trial&&newer(state.high,version)?state.high:null;},
  prepare(target,fetchAsset=downloadAsset){
   if(inflight)return inflight.target===target?inflight.task:Promise.reject(Error('Update in progress'));
   const run=async()=>{
    check(!closed&&!state.trial&&newer(target,state.high));
    const meta=await fetchAsset(assetName(target,'json'),metadataLimit);
    const m=verifyManifest(meta,target,trust);
    check(!closed);
    const bytes=await fetchAsset(m.name,m.size);
    check(!closed);verifyFiles(bytes,m);
    const old=state.pending;
    disk.save(m.name,bytes);disk.save(assetName(target,'json'),meta);
    save({pending:target,high:target});
    disk.discard(old);
    return target;
   };
   const task=run().finally(()=>{inflight=null;});
   inflight={task,target};return task;
  },
  checkPending(target){check(!closed&&!inflight&&!!target&&target===state.pending);load(target);},
  confirm(){
   check(!closed);
   if(!state.trial)return;
   const old=state.previous;
   save({previous:state.active,active:version,trial:null});
   disk.discard(old);
  },
  shutdown(){
   closed=true;
   if(!state.trial)save({clean:true});
  }
 };
}
