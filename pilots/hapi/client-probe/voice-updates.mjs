import {createPublicKey, randomUUID, verify} from 'node:crypto';
import {readFile, rename, rm, writeFile} from 'node:fs/promises';

const channel='https://raw.githubusercontent.com/wi202im/MARICODE/main/pilots/hapi/client-probe/voice-v3/';
const file=name=>readFile(new URL('voice-v3/'+name,import.meta.url),'utf8');
const pinnedKey=createPublicKey(await readFile(new URL('voice-public.pem.txt',import.meta.url)));
const maxBytes=256*1024;

export function signedContent({api,version,js,css,prompt}){
  return Buffer.from(JSON.stringify(['maricode-voice',api,version,js,css,prompt]));
}

export function verifyModule(pkg,key=pinnedKey){
  if(pkg.api!==3||!Number.isSafeInteger(pkg.version)||pkg.version<1||
     ![pkg.js,pkg.css,pkg.prompt,pkg.signature].every(v=>typeof v==='string'&&v.length>0)||
     !verify(null,signedContent(pkg),key,Buffer.from(pkg.signature,'base64'))){
    throw Error('음성 모듈 서명 또는 호환 버전을 확인하지 못했습니다.');
  }
  return pkg;
}

export async function readModule(read=file){
  const manifest=JSON.parse(await read('voice-channel.txt'));
  const [js,css]=await Promise.all([read('voice-control.mjs'),read('voice-control.css')]);
  return {...manifest,js,css};
}

async function download(current){
  const signal=AbortSignal.timeout(4000);
  async function get(name){
    const res=await fetch(channel+name,{signal,redirect:'error'});
    if(!res.ok)throw Error('업데이트 조회 실패');
    const chunks=[];
    let size=0;
    for await(const chunk of res.body){
      size+=chunk.length;
      if(size>maxBytes)throw Error('음성 모듈 크기 초과');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString();
  }
  const manifest=await get('voice-channel.txt');
  if(JSON.parse(manifest).version===current.version)return current;
  return readModule(name=>name==='voice-channel.txt'?manifest:get(name));
}

// Downloaded code is served as a browser asset. The Mac never imports or evaluates it.
export function createVoiceUpdates({cache,publicKey=pinnedKey,load=download}={}){
  let active, checking, lastCheck=0, failed=false;
  async function current(){
    if(active)return active;
    const bundled=verifyModule(await readModule());
    let best=bundled;
    if(cache){
      try{
        const saved=verifyModule(JSON.parse(await readFile(cache,'utf8')),publicKey);
        if(saved.version>best.version)best=saved;
      }catch{/* First start or invalid cache: use the signed bundle. */}
    }
    return active??=best;
  }
  async function update(){
    const previous=await current();
    if(!cache||Date.now()-lastCheck<300000)return previous;
    lastCheck=Date.now();
    try{
      const next=verifyModule(await load(previous),publicKey);
      if(next.version>previous.version){
        const temp=cache+'.'+randomUUID();
        try{
          await writeFile(temp,JSON.stringify(next),{flag:'wx',mode:0o600});
          await rename(temp,cache);
          active=next;
        }finally{await rm(temp,{force:true});}
      }
      failed=false;
    }catch{failed=true;}
    return active;
  }
  return {
    current,
    get failed(){return failed;},
    check(){return checking??=update().finally(()=>{checking=null;});}
  };
}
