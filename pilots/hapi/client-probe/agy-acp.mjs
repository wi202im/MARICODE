import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';
import {agyAccountSettings,agyEnvironment} from './agy.mjs';

// HAPI may try session/new after a failed session/resume. Allow a fresh session
// only when no resume was attempted in this connection.
export function agyAcpGuard(){
 let initId,canResume=false,resumeAttempted=false;
 let resumeId,sessionId;
 return {
  request(message){
   if(message.method==='initialize')initId=message.id;
   if(message.method==='session/resume'){
    resumeAttempted=true;resumeId=message.id;sessionId=message.params?.sessionId;
   }
   if(message.method==='session/new'&&(!canResume||resumeAttempted))return false;
   return true;
  },
  response(message){
   if(initId!==undefined&&message.id===initId&&!message.method){
    initId=undefined;
    canResume=Object.hasOwn(message.result?.agentCapabilities?.sessionCapabilities??{},'resume');
   }
   if(resumeId!==undefined&&message.id===resumeId&&!message.method){
    resumeId=undefined;
    if(message.result?.sessionId&&message.result.sessionId!==sessionId)return false;
   }
   return true;
  }
 };
}
async function run(binary){
 const env=agyEnvironment(process.env);
 if(!await agyAccountSettings(env))throw Error('Google account and review settings are required');
 const agent=spawn(binary,['acp','--sandbox'],{env,stdio:['pipe','pipe','inherit']});
 const guard=agyAcpGuard();
 const error=id=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32000,message:'Antigravity cannot safely start or resume this conversation'}})+'\n');
 const input=createInterface({input:process.stdin}),output=createInterface({input:agent.stdout});
 input.on('line',line=>{
  let message;try{message=JSON.parse(line);}catch{return;}
  if(!message||typeof message!=='object'||Array.isArray(message))return;
  if(guard.request(message))agent.stdin.write(line+'\n');else if(message.id!==undefined)error(message.id);
 });
 input.on('close',()=>agent.stdin.end());
 output.on('line',line=>{
  let message;try{message=JSON.parse(line);}catch{return;}
  if(!message||typeof message!=='object'||Array.isArray(message))return;
  if(guard.response(message))process.stdout.write(line+'\n');else error(message.id);
 });
 agent.stdin.on('error',()=>{});
 agent.once('error',()=>{input.close();process.stdin.pause();process.exitCode=1;});
 agent.once('close',code=>{input.close();process.stdin.pause();process.exitCode=code??1;});
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>agent.kill(signal));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run(process.argv[2]).catch(()=>{console.error('Maricode could not start Antigravity ACP');process.exitCode=1;});
