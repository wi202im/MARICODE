import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {agyAccountSettings,agyLimitRecord} from './agy.mjs';
import {openRpc} from './voice-rpc.mjs';
import {schema,parseCommand,failure} from './voice-command.mjs';

export async function agyArgs(env){
 if(!await agyAccountSettings(env))throw failure('access');
 const file=join(env.HOME,'.gemini','antigravity-cli','settings.json');
 const settings=await readFile(file,'utf8').then(JSON.parse).catch(e=>{if(e.code!=='ENOENT')throw e;return {};});
 if(settings.useG1Credits===true||Object.keys(settings.hooks??{}).length)throw failure('access');
 const restrictions={toolPermission:'strict',useG1Credits:false,
  permissions:{deny:['command(*)','read_file(*)','write_file(*)','read_url(*)','mcp(*)']}};
 return ['--settings',JSON.stringify(restrictions),'acp','--sandbox','--include-default-customizations=false'];
}

export function googleIdentity(status){
 const text=status.replace(/\x1b\[[0-9;]*m/g,'');
 const account=text.match(/^[ \t]*Signed in as (\S+)/m)?.[1];
 if(!account||!/^[\w.+%-]+@[\w.-]+\.[a-z]{2,}$/i.test(account)||text.split('@').length!==2)throw failure('access');
 return account;
}

export async function startGemini(connection,prompt,expected){
 const check=async()=>{
  const identity=googleIdentity(await connection.probe(['login','--status']));
  if(expected&&identity!==expected)throw failure('access');
  return identity;
 };
 const identity=await check();
 const raw=await connection.probe(['usage','--json']);
 const limits=agyLimitRecord(JSON.parse(raw));
 if(limits.state!=='ok')throw failure('access');
 if(limits.windows.some(w=>w.remainingPercent<=0))throw failure('quota');
 if(!prompt)return {identity};
 const rpc=openRpc(connection,connection.args);
 let response;
 rpc.notify.add(packet=>{
  if(packet?.method!=='session/update')return;
  const {sessionId,update}=packet.params;
  if(update.sessionUpdate==='tool_call'||update.sessionUpdate==='tool_call_update')return rpc.close();
  if(response&&sessionId===response.id&&update.sessionUpdate==='agent_message_chunk'&&update.content.type==='text'){
   response.text+=update.content.text;
  }
 });
 const init=await rpc.call('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'maricode-voice',version:'1.0.0'}});
 if(!init.authMethods?.some(a=>a.id==='oauth-personal'))throw failure('access');
 const session=await rpc.call('session/new',{cwd:connection.cwd,mcpServers:[]});
 const sessionId=session.sessionId;
 const model=session.configOptions?.find(o=>o.category==='model'||o.id==='model');
 const gemini=id=>typeof id==='string'&&/^gemini-[a-z0-9._-]+$/i.test(id);
 if(!sessionId)throw failure('access');
 if(!gemini(model?.currentValue??session.models?.currentModelId)){
  const value=model?.options?.find(o=>gemini(o.value))?.value;
  if(!value)throw failure('access');
  const r=await rpc.call('session/set_config_option',{sessionId,configId:model.id,value});
  if(r.configOptions?.find(o=>o.id===model.id)?.currentValue!==value)throw failure('access');
 }
 return {async interpret(text){
  await check();
  response={id:sessionId,text:''};
  try{
   const done=await rpc.call('session/prompt',{sessionId,prompt:[
    {type:'text',text:prompt+'\nReturn only JSON matching this schema.\n'+JSON.stringify(schema)},
    {type:'text',text:JSON.stringify({utterance:text})}
   ]},35000);
   if(done.stopReason!=='end_turn')throw failure('network');
   return parseCommand(response.text);
  }finally{response=null;}
 }};
}
