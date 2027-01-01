import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {openRpc} from './voice-rpc.mjs';
import {schema,parseCommand,failure} from './voice-command.mjs';

// These can run something or reach outside the conversation, so the mode stays off unless Codex can turn off each one.
const guards=['shell_tool','unified_exec','hooks','plugins','apps','computer_use','in_app_browser','browser_use',
 'in_app_local_automation','code_mode'];
// Codex refuses to start on an unknown feature name; these are skipped once a version drops them.
const extras=['multi_agent','multi_agent_v2','memories','view_image','image_generation','goals','sleep_tool'];
const officialUrl=String.raw`https:\/\/(?:chatgpt\.com|chat\.openai\.com)(?:\/backend-api)?\/?`;
const official=RegExp(`^${officialUrl}$`);
const officialSetting=RegExp(`^\\s*chatgpt_base_url\\s*=\\s*(["'])${officialUrl}\\1\\s*(?:#.*)?$`);
// Other providers are never used here (model_provider is fixed), so only what redirects ChatGPT itself matters.
// Forms this cannot read, such as an inline provider table, are refused.
const redirected=settings=>/^\s*(?:openai_base_url|mcp_servers|model_providers)\s*=|^\s*\[?\s*['"]?model_providers['"]?\s*\.\s*['"]?openai(?![\w-])|^\s*['"]?openai['"]?\s*[.=]/m.test(settings)||
 settings.split(/\r?\n/).some(line=>/^\s*chatgpt_base_url\s*=/.test(line)&&!officialSetting.test(line));

export async function codexArgs(home,features){
 const settings=await readFile(join(home,'config.toml'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '';});
 // app-server doesn't support exec's --ignore-user-config. Disable user servers for
 // this process only and check the effective configuration before creating a thread.
 if(redirected(settings))throw failure('access');
 const known=new Set(features.split('\n').map(line=>line.trim().split(/\s+/)[0]));
 if(!guards.every(k=>known.has(k)))throw failure('access');
 const disabled=[...guards,...extras.filter(k=>known.has(k))];
 const servers=[...settings.matchAll(/^\s*\[mcp_servers\.['"]?([a-zA-Z0-9_-]+)['"]?[.\]]/gm)].map(m=>'mcp_servers.'+m[1]+'.enabled=false');
 const overrides=['approval_policy="never"','sandbox_mode="read-only"','web_search="disabled"',
  'forced_login_method="chatgpt"','model_provider="openai"','project_doc_max_bytes=0',
  'notify=[]','agents.max_threads=1','history.persistence="none"','analytics.enabled=false','service_tier="default"',...new Set(servers)];
 return ['app-server','--stdio',...disabled.flatMap(k=>['--disable',k]),...overrides.flatMap(x=>['-c',x])];
}

function exhausted(limits){
 return limits?.spendControlReached||[limits?.primary,limits?.secondary].some(w=>w?.usedPercent>=100);
}

export async function startCodex(connection,prompt,expected){
 const rpc=openRpc(connection,connection.args);
 let active;
 const check=async()=>{
  const {account,userId}=await rpc.call('account/read',{refreshToken:false});
  if(account?.type!=='chatgpt')throw failure('access');
  if(![userId,account.email].some(id=>typeof id==='string'&&id.trim()))throw failure('access');
  const identity=JSON.stringify([userId,account]);
  if(expected&&identity!==expected)throw failure('access');
  return identity;
 };
 rpc.notify.add((packet,error)=>{
  if(error){active?.reject(error);return;}
  const {method,params:p}=packet;
  if(method==='account/updated'&&p.authMode!=='chatgpt')return rpc.close('access');
  if(method==='account/rateLimits/updated'&&exhausted(p.rateLimits)&&!active)return rpc.close('quota');
  if(!active||p?.threadId!==active.id)return;
  if(p.turnId)active.ids.add(p.turnId);
  if(method==='item/started'||method==='item/completed'){
   if(!['userMessage','agentMessage','reasoning'].includes(p.item.type))return rpc.close();
   if(method==='item/completed'&&p.item.type==='agentMessage')active.answers.push(p.item.text);
  }
  if(method==='turn/completed')active.resolve(p.turn);
 });
 await rpc.call('initialize',{clientInfo:{name:'maricode_voice',version:'1.0.0'},capabilities:{experimentalApi:false}});
 rpc.send('initialized');
 const identity=await check();
 const {config}=await rpc.call('config/read',{includeLayers:false,cwd:connection.cwd});
 if(config.notify?.length||Object.values(config.mcp_servers??{}).some(v=>v.enabled!==false)||config.openai_base_url||
    config.model_providers?.openai||config.chatgpt_base_url&&!official.test(config.chatgpt_base_url))throw failure('access');
 const budget=await rpc.call('account/rateLimits/read');
 if(budget.ordinaryUsageAllowed===false||exhausted(budget.rateLimits))throw failure('quota');
 const pick=(await rpc.call('model/list',{limit:100,includeHidden:false})).data.find(m=>m.isDefault);
 if(!pick?.model)throw failure('access');
 const model=pick.model,effort=pick.defaultReasoningEffort;
 if(!prompt)return {identity};
 const result=await rpc.call('thread/start',{ephemeral:true,cwd:connection.cwd,model,modelProvider:'openai',
  approvalPolicy:'never',sandbox:'read-only',baseInstructions:prompt,
  config:{model_reasoning_effort:effort,project_doc_max_bytes:0,web_search:'disabled'}});
 if(!result.thread?.id||!result.thread.ephemeral||result.model!==model||result.modelProvider!=='openai'||
    result.approvalPolicy!=='never'||result.sandbox?.type!=='readOnly'||result.sandbox.networkAccess===true)throw failure('access');
 const id=result.thread.id;
 return {identity,async interpret(text){
  await check();
  const {promise,resolve,reject}=Promise.withResolvers();
  active={id,resolve,reject,ids:new Set(),answers:[]};
  const timer=setTimeout(()=>rpc.close('timeout'),30000);
  try{
   const [ack,turn]=await Promise.all([
    rpc.call('turn/start',{threadId:id,model,effort,input:[{type:'text',text:JSON.stringify({utterance:text})}],outputSchema:schema}),promise
   ]);
   if(!turn?.id||turn.id!==ack.turn.id||[...active.ids].some(v=>v!==turn.id))throw failure('network');
   if(turn.status!=='completed'||turn.error){
    const info=JSON.stringify(turn.error);
    throw failure(/usageLimit|quota|rateLimit/i.test(info)?'quota':/unauthorized|authentication/i.test(info)?'access':'network');
   }
   if(active.answers.length!==1)throw failure('unclear');
   return parseCommand(active.answers[0]);
  }finally{clearTimeout(timer);active=null;}
 }};
}
