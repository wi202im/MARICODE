import {randomUUID} from 'node:crypto';
import {constants,openSync,closeSync,fstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';

const bounded=(n,max)=>Number.isInteger(n)&&n>=1&&n<=max;
export const validChoice=({limit,idleMinutes})=>bounded(limit,1000)&&bounded(idleMinutes,30);
function validate(value){
 if(!value||Object.keys(value).sort().join(',')!=='enabled,fingerprint,idleMinutes,limit,provider,version'||
    value.version!==1||!['codex','agy'].includes(value.provider)||!validChoice(value)||
    typeof value.enabled!=='boolean'||(value.enabled?
     typeof value.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(value.fingerprint):value.fingerprint!==null)){
  throw Error('Invalid voice preferences');
 }
 return value;
}

export function readVoicePreferences(path){
 let fd;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
 try{
  const file=fstatSync(fd);
  if(!file.isFile()||file.uid!==process.getuid()||file.nlink!==1||(file.mode&0o077)||file.size>1024){
   throw Error('Unsafe voice preferences');
  }
  return validate(JSON.parse(readFileSync(fd,'utf8')));
 }finally{closeSync(fd);}
}

// Keep the small atomic write and the in-memory activation in the same event-loop turn.
export function saveVoicePreferences(path,value){
 const data=JSON.stringify(validate(value))+'\n';
 const temp=path+'.'+randomUUID()+'.tmp';
 const fd=openSync(temp,'wx',0o600);
 try{
  try{writeFileSync(fd,data,{flush:true});}finally{closeSync(fd);}
  renameSync(temp,path);
 }catch(error){
  try{unlinkSync(temp);}catch{}
  throw error;
 }
 return value;
}
