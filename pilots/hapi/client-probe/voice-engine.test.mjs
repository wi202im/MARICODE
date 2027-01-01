import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,rm,readFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createVoiceEngine} from './voice-engine.mjs';
import {googleIdentity} from './voice-agy.mjs';
import {parseCommand} from './voice-command.mjs';

test('Google login status must identify a single signed-in account',()=>{
 const account='user+one@example.test';
 assert.equal(googleIdentity('  Signed in as \x1b[1m'+account+'\x1b[0m (Google)\n'),account);
 for(const message of ['Not Signed in as '+account,'Signed in as '+account+'\nSigned in as second@example.test',
   'Login required for '+account,'Signed in as '+account+'@elsewhere.test']){
  assert.throws(()=>googleIdentity(message),{reason:'access'});
 }
});

test('only a single structured workspace action is allowed',()=>{
 assert.deepEqual(parseCommand('{"action":"open","index":2,"text":null}'),{action:'open',index:2});
 for(const raw of ['null','[]','{"action":"approve"}','{"action":"send"}','{"action":"list","index":1}',
  '{"action":"open","index":2,"query":"x"}','{"action":"draft","text":""}','{"action":"open","x":null}',
  '{"action":"open","index":0}','{"action":"list"}{}'])assert.throws(()=>parseCommand(raw),{reason:'unclear'});
});
async function fixture(t,provider='codex'){
 const dir=await mkdtemp(join(tmpdir(),'ai-mode-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const binary=join(dir,'mock.mjs'),environment=join(dir,'environment.json'),config=join(dir,'accounts.json');
 const env={HOME:dir,PATH:'/usr/bin:/bin',OTHER:'private',OPENAI_API_KEY:'fake',GEMINI_API_KEY:'fake',CODEX_HOME:dir};
 const data={environment,directory:dir,cwd:dir,binaries:{[provider]:binary}};
 await writeFile(environment,JSON.stringify(env));
 await writeFile(config,JSON.stringify(data));
 const mode=async s=>writeFile(join(dir,'mode'),s);
 await mode('ok');
 await writeFile(binary,`#!${process.execPath}
 import {appendFileSync,readFileSync} from 'node:fs';
 import {createInterface} from 'node:readline';
 const args=process.argv.slice(2),dir=process.env.HOME;
 if(process.env.OTHER||process.env.OPENAI_API_KEY||process.env.GEMINI_API_KEY||process.cwd()===dir)process.exit(1);
 const log=v=>appendFileSync(dir+'/calls',v+'\\n');
 const mode=()=>readFileSync(dir+'/mode','utf8');
 if(args[0]==='login'&&args[1]==='--status'){
  console.log(mode()==='no-id'?'Signed in':mode()==='other'?'Signed in as other@example.test':'Signed in as mock@example.test');
  process.exit(0);
 }
 if(args[0]==='login'){console.log(mode()==='api'?'Logged in using an API key':'Logged in using ChatGPT');process.exit(0);}
 if(args[0]==='features'){const names=['shell_tool','unified_exec','hooks','plugins','apps','computer_use','browser_use','in_app_browser','in_app_local_automation','code_mode','goals','unrelated'].filter(n=>mode()!=='renamed'||n!=='hooks');console.log(names.map(n=>n+'   stable   true').join('\\n'));process.exit(0);}
 if(args.includes('sleep_tool')||args.includes('unrelated'))process.exit(1);
 if(args.includes('usage')){console.log(JSON.stringify({command:{name:'usage',data:{groups:[{buckets:[{id:'gemini-weekly',remaining_fraction:0.9,reset_time:'2030-01-01T00:00:00Z'}]}]}}}));process.exit(0);}
 if(args.includes('models')){console.log(JSON.stringify({command:{name:'models',data:{models:[{id:'gemini-test'}]}}}));process.exit(0);}
 const gem=args.includes('acp');
 if(!gem&&(!args.includes('app-server')||!args.includes('shell_tool')||!args.includes('hooks')||!args.includes('notify=[]')))process.exit(1);
 if(gem&&!args.includes('--sandbox'))process.exit(1);
 const out=x=>console.log(JSON.stringify(x));
 let count=0;
 for await(const line of createInterface({input:process.stdin})){
  const {id,method,params:p}=JSON.parse(line);
  if(!id)continue;
  log(method);
  const answer=result=>out({id,result});
  if(method==='initialize')answer({authMethods:[{id:'oauth-personal'}]});
  else if(method==='account/read')answer({account:{type:'chatgpt',email:mode()==='no-id'?undefined:mode()==='other'?'other':'mock'}});
  else if(method==='account/rateLimits/read')answer({rateLimits:{primary:{usedPercent:mode()==='limit'?100:10}}});
  else if(method==='model/list')answer({data:[{isDefault:true,model:'test',defaultReasoningEffort:'medium'}]});
  else if(method==='config/read')answer({config:{chatgpt_base_url:'https://chatgpt.com/backend-api',notify:mode()==='notify'?['custom-command']:null,model_providers:mode()==='provider'?{openai:{base_url:'https://example.test'}}:{other:{base_url:'https://example.test'}}}});
  else if(method==='thread/start'){
   if(!p.ephemeral||p.sandbox!=='read-only'||p.approvalPolicy!=='never')process.exit(1);
   answer({thread:{id:'one',ephemeral:true},model:'test',modelProvider:'openai',sandbox:{type:'readOnly'},approvalPolicy:'never'});
  }else if(method==='session/new')answer({sessionId:'one',configOptions:[{id:'model',currentValue:'gemini-test'}]});
  else if(method==='turn/start'||method==='session/prompt'){
   const text=JSON.stringify({action:'result',index:++count});
   if(mode()==='wait')continue;
   if(gem){
    out({method:'session/update',params:{sessionId:'one',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
    answer({stopReason:'end_turn'});
   }else{
    if(p.threadId!=='one'||!p.outputSchema||p.effort!=='medium')process.exit(1);
    answer({turn:{id:'t'}});
    out({method:'item/completed',params:{threadId:'one',turnId:'t',item:{type:mode()==='tool'?'commandExecution':'agentMessage',text}}});
    out({method:'turn/completed',params:{threadId:'one',turn:{id:'t',status:'completed'}}});
   }
  }else answer({});
 }`,{mode:0o700});
 const engine=createVoiceEngine(config,provider);
 const ac=new AbortController();t.after(()=>ac.abort());
 const calls=()=>readFile(join(dir,'calls'),'utf8').catch(()=>'');
 const open=()=>engine.open({prompt:'Only classify',signal:ac.signal});
 return {engine,ac,mode,open,calls,data,config};
}
for(const provider of ['codex','agy'])test(provider+' binds the saved choice to one identifiable subscription',async t=>{
 const {engine,ac,mode,open,calls,config}=await fixture(t,provider);
 const fingerprint=await engine.check(ac.signal);
 assert.match(fingerprint,/^[a-f0-9]{64}$/);
 const recheck=()=>createVoiceEngine(config,provider).check(ac.signal);
 assert.equal(await recheck(),fingerprint);
 const interpret=await open();
 await mode('other');
 await assert.rejects(open(),{reason:'access'});
 await assert.rejects(interpret('목록'),{reason:'access'});
 assert.notEqual(await recheck(),fingerprint);
 await mode('no-id');
 await assert.rejects(recheck(),{reason:'access'});
 assert.doesNotMatch(await calls(),/turn\/start|session\/prompt/);
});
for(const provider of ['codex','agy'])test(provider+' uses a dedicated subscription session with no inference until an explicit turn',async t=>{
 const {engine,ac,open,calls}=await fixture(t,provider);
 await engine.check(ac.signal);
 const interpret=await open();
 assert.doesNotMatch(await calls(),/turn\/start|session\/prompt/);
 assert.deepEqual(await interpret('최근 답변'),{action:'result',index:1});
 assert.deepEqual(await interpret('그 다음 대화'),{action:'result',index:2});
 ac.abort();
 await assert.rejects(interpret('다시'));
 assert.equal((await calls()).match(/turn\/start|session\/prompt/g).length,2);
});
test('refuse API auth, changed connection, different ChatGPT account, and exhausted subscription',async t=>{
 const {engine,ac,mode,open,calls,data,config}=await fixture(t);
 await mode('api');await assert.rejects(engine.check(ac.signal),{reason:'access'});
 await mode('ok');await engine.check(ac.signal);
 await mode('other');await assert.rejects(open(),{reason:'access'});
 await mode('limit');await assert.rejects(open(),{reason:'quota'});
 await mode('ok');const interpret=await open();
 await writeFile(config,JSON.stringify({...data,cliConnectionRequired:true}));
 await assert.rejects(interpret('말하기'),{reason:'access'});
 assert.doesNotMatch(await calls(),/turn\/start/);
});
test('reject CLI settings that run external hooks or spend extra credits',async t=>{
 const chat=await fixture(t);
 await chat.mode('notify');
 await assert.rejects(chat.engine.check(chat.ac.signal),{reason:'access'});
 const google=await fixture(t,'agy');
 const dir=join(google.data.directory,'.gemini','antigravity-cli');
 await mkdir(dir,{recursive:true});
 for(const settings of [{useG1Credits:true},{hooks:{onStart:[]}},{modelProvider:'other'}]){
  await writeFile(join(dir,'settings.json'),JSON.stringify(settings));
  await assert.rejects(google.engine.check(google.ac.signal),{reason:'access'});
 }
 assert.equal(await google.calls(),'');
});
test('tool events never become workspace commands and abort stops in-flight requests',async t=>{
 const {engine,ac,mode,open}=await fixture(t);
 await engine.check(ac.signal);
 await mode('tool');
 const interpret=await open();
 await assert.rejects(interpret('실행'));
 await mode('wait');const second=await open();
 const result=second('답변');
 setTimeout(()=>ac.abort(),80);
 await assert.rejects(result);
});
test('unused providers and the official address are fine; anything that redirects ChatGPT is refused',async t=>{
 const {engine,ac,mode,data}=await fixture(t),file=join(data.directory,'config.toml');
 for(const settings of ['[model_providers.other]\nbase_url = "https://example.test/v1"\napi_key = "x"\n','[model_providers.openai-proxy]\nbase_url="https://example.test"\n',
  'chatgpt_base_url = "https://chatgpt.com/backend-api/" # default\n',"chatgpt_base_url='https://chat.openai.com'\n"]){
  await writeFile(file,settings);await engine.check(ac.signal);
 }
 for(const settings of ['openai_base_url="https://example.test"','chatgpt_base_url="https://example.test"','chatgpt_base_url="https://chatgpt.com.example.test/backend-api"','chatgpt_base_url="""https://chatgpt.com"""',
  'mcp_servers={x={command="y"}}','[model_providers.openai]\nbase_url="https://example.test"','[model_providers."openai"]\nbase_url="https://example.test"','[ model_providers . openai ]\nx=1',
  'model_providers.openai.base_url="https://example.test"','model_providers={openai={base_url="https://example.test"}}','[model_providers]\nopenai={base_url="https://example.test"}','[model_providers]\nopenai.base_url="https://example.test"']){
  await writeFile(file,settings);await assert.rejects(engine.check(ac.signal),{reason:'access'},settings);
 }
 await writeFile(file,'');await mode('provider');await assert.rejects(engine.check(ac.signal),{reason:'access'});
});
test('a Codex feature that no longer exists is skipped, but a missing execution guard stops the mode',async t=>{
 const {engine,ac,mode,calls}=await fixture(t);
 await engine.check(ac.signal);
 await mode('renamed');const before=await calls();
 await assert.rejects(engine.check(ac.signal),{reason:'access'});assert.equal(await calls(),before,'app-server never starts');
});

test('voice schema restricts new intents to specific peers or read-only result filters',()=>{
 const good=[{action:'delegate',index:2,text:'변경 검토해 줘'},{action:'delegate',query:'결제',text:'확인'},
  {action:'delegations'},{action:'delegations',filter:'replied'},{action:'delegations',filter:'waiting'},
  {action:'compare',index:1,otherIndex:2},{action:'compare'},{action:'open',filter:'approval'}];
 for(const cmd of good)assert.deepEqual(parseCommand(JSON.stringify(cmd)),cmd);
 for(const cmd of [{action:'delegate',text:'아무나'},{action:'delegate',index:1},{action:'delegate',index:1,text:'/sessions/extra'},
   {action:'delegations',query:'배포'},{action:'delegations',filter:'approval'},{action:'compare',index:1},
   {action:'compare',index:2,otherIndex:2},{action:'compare',index:1,otherIndex:-2},{action:'list',filter:'replied'},
   {action:'draft',otherIndex:1,text:'x'},{action:'open',filter:'approval',index:2},{action:'compare',query:'전체'}]){
   assert.throws(()=>parseCommand(JSON.stringify(cmd)),{reason:'unclear'});
 }
});
