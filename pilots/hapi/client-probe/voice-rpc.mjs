import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {failure} from './voice-command.mjs';

// One private stdio connection per panel. The only requests accepted from a CLI are
// responses to our own calls. No delegated tools, approvals or client file operations.
export function openRpc({binary,env,cwd,signal},args){
 signal.throwIfAborted();
 const child=spawn(binary,args,{cwd,env,stdio:['pipe','pipe','ignore']});
 const lines=createInterface({input:child.stdout});
 const waiting=new Map();
 let next=0,ended,killTimer;
 const notify=new Set();
 const send=body=>child.stdin.write(JSON.stringify(body)+'\n');
 function close(reason='network'){
  if(ended)return;
  ended=failure(reason);
  signal.removeEventListener('abort',abort);
  for(const settle of waiting.values())settle(ended);
  waiting.clear();
  for(const listener of notify)listener(null,ended);
  lines.close();
  child.stdin.end();
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGTERM');
   killTimer=setTimeout(()=>child.kill('SIGKILL'),1500);
   killTimer.unref();
  }
 }
 const abort=()=>close();
 signal.addEventListener('abort',abort,{once:true});
 child.once('error',abort);
 child.stdin.on('error',abort);
 child.once('close',()=>{close();clearTimeout(killTimer);});
 lines.on('line',line=>{
  if(ended)return;
  try{
   const packet=JSON.parse(line);
   if(packet.method){
    if(packet.id!=null)return close('network');
    for(const listener of notify)listener(packet);
    return;
   }
   const settle=waiting.get(packet.id);
   if(!settle)return;
   if(packet.error){
    const s=String(packet.error.message);
    const why=/quota|rate limit|usage limit|credits exhausted/i.test(s)?'quota':
      packet.error.code===-32000||/unauthorized|authenticate|log in|login required/i.test(s)?'access':'network';
    close(why);return;
   }
   settle(null,packet.result);
  }catch{close();}
 });
 function call(method,params={},timeout=15000){
  if(ended)return Promise.reject(ended);
  return new Promise((resolve,reject)=>{
   const id=++next;
   const timer=setTimeout(()=>close('timeout'),timeout);
   waiting.set(id,(err,value)=>{
    clearTimeout(timer);waiting.delete(id);
    if(err)reject(err);else resolve(value);
   });
   send({id,method,params});
  });
 }
 return {call,close,notify,send:method=>{if(!ended)send({method});}};
}
