import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createVoiceCodex,readIntent} from './voice-codex.mjs';

const utterance='손이 필요한 것들만 추려서 보여 줄래';
const intent={action:'list',filter:'approval',text:null,index:null,query:null};
const completion=value=>[
  {type:'thread.started'},{type:'turn.started'},
  {type:'item.completed',item:{type:'agent_message',text:JSON.stringify(value)}},
  {type:'turn.completed'}
].map(e=>JSON.stringify(e)).join('\n');

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'voice-cli-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'accounts.json'),environment=join(dir,'env.json');
  const env={HOME:dir,PATH:'/usr/bin:/bin',CODEX_HOME:dir,OPENAI_API_KEY:'synthetic',CODEX_API_KEY:'synthetic',OTHER:'synthetic'};
  const config={directory:dir,cwd:dir,environment,binaries:{codex:join(dir,'mock')}};
  await writeFile(file,JSON.stringify(config));
  await writeFile(environment,JSON.stringify(env));
  return {file,config,dir};
}

test('confirmed ChatGPT profile interprets only the supplied text on stdin without workspace tools or API environment',async t=>{
  const {file,dir}=await fixture(t);
  const calls=[];
  const service=createVoiceCodex(file,async(binary,args,options)=>{
    calls.push(args[0]);
    assert.notEqual(options.cwd,dir);
    assert.deepEqual(Object.keys(options.env).sort(),['CODEX_HOME','HOME','PATH']);
    if(args[0]==='login')return {code:0,stderr:'Logged in using ChatGPT'};
    assert.ok(!args.join(' ').includes(utterance));
    for(const arg of ['--ignore-user-config','--ephemeral','read-only','shell_tool','hooks','view_image','browser_use','agents.max_threads=1','--output-schema','--json','-'])assert.ok(args.includes(arg));
    assert.match(options.input,/손이 필요한/);
    const schema=JSON.parse(await readFile(args[args.indexOf('--output-schema')+1],'utf8'));
    assert.equal(schema.additionalProperties,false);
    assert.ok(!schema.properties.action.enum.includes('approve'));
    return {code:0,stdout:completion(intent)};
  });
  await service.check({});
  assert.deepEqual(calls,['login']);
  assert.deepEqual(await service.interpret({text:utterance}),{action:'list',filter:'approval'});
  assert.deepEqual(calls,['login','login','exec']);
});

test('unconfirmed, signed-out, API-key and changed profiles do not run inference',async t=>{
  const {file,config}=await fixture(t);
  let auth='Logged in using an API key',calls=0;
  const service=createVoiceCodex(file,async(_,args)=>{
    calls++;
    assert.equal(args[0],'login');
    return {code:0,stderr:auth};
  });
  for(const status of ['Logged in using an API key','Not logged in']){
    auth=status;
    await assert.rejects(service.check({}),{reason:'access'});
  }
  auth='Logged in using ChatGPT';
  await service.check({});
  await writeFile(file,JSON.stringify({...config,cliConnectionRequired:true}));
  await assert.rejects(service.interpret({text:utterance}),{reason:'access'});
  await writeFile(file,JSON.stringify({...config,binaries:{codex:config.binaries.codex+'-other'}}));
  await assert.rejects(service.interpret({text:utterance}),{reason:'access'});
  assert.equal(calls,3);
});

test('Codex result requires one complete, narrow command without any tool calls',()=>{
  assert.deepEqual(readIntent(completion({...intent,action:'open',filter:null,index:2})),{action:'open',index:2});
  for(const raw of [completion({...intent,action:'approve'}),completion({...intent,url:'bad'}),
    completion(intent)+'\n'+completion(intent),completion(intent).split('\n').slice(0,3).join('\n'),
    '{"type":"item.started","item":{"type":"command_execution"}}\n'+completion(intent),'non-json']){
    assert.throws(()=>readIntent(raw));
  }
});

test('one isolated synthetic CLI turn uses the correct stdin, cleans up and honors cancellation',async t=>{
  const {file,config}=await fixture(t);
  const script='#!'+process.execPath+'\n'+
    "if(process.argv[2]==='login')console.log('Logged in using ChatGPT');else {"+
    "let text='';process.stdin.on('data',x=>text+=x);process.stdin.on('end',()=>{"+
    "if(!text.includes("+JSON.stringify(utterance)+"))process.exit(3);console.log("+JSON.stringify(completion(intent))+");});}";
  await writeFile(config.binaries.codex,script,{mode:0o700});
  const service=createVoiceCodex(file);
  await service.check({});
  assert.deepEqual(await service.interpret({text:utterance}),{action:'list',filter:'approval'});
  await assert.rejects(service.interpret({text:utterance,signal:AbortSignal.abort()}));
});
