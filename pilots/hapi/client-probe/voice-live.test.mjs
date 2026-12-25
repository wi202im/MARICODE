import test from 'node:test';
import assert from 'node:assert/strict';
import {interpretAudio,validCommand} from './voice-live.mjs';

test('one manual Gemini turn sends only the recorded PCM after setup and disconnects on a single intent', async()=>{
  const frames=[];
  let closed=false;
  const ws={send:s=>frames.push(JSON.parse(s)),close:()=>{closed=true;}};
  const audio=Buffer.alloc(12000).toString('base64');
  let connection;
  const result=interpretAudio({key:'test',audio,prompt:'test',connect:(url,options)=>{
    connection={url,options};
    return ws;
  }});
  ws.onopen();
  assert.equal(frames.length,1);
  assert.equal(frames[0].setup.realtimeInputConfig.automaticActivityDetection.disabled,true);
  ws.onmessage({data:'{"setupComplete":{}}'});
  assert.deepEqual(frames[1],{realtimeInput:{activityStart:{}}});
  assert.equal(frames.slice(2,-1).map(f=>f.realtimeInput.audio.data).join(''),audio);
  assert.deepEqual(frames.at(-1),{realtimeInput:{activityEnd:{}}});
  const args={action:'result',index:2};
  const data=Buffer.from(JSON.stringify({toolCall:{functionCalls:[{name:'maricode',args}]}}));
  ws.onmessage({data});
  assert.deepEqual(await result,args);
  assert.equal(new URL(connection.url).search,'');
  assert.equal(connection.options.headers['x-goog-api-key'],'test');
  assert.ok(validCommand({action:'changes'}));
  assert.ok(closed);
});

test('cancel closes the connection, rejects broad or ambiguous tool calls',async()=>{
  const abort=new AbortController();
  let closed=false;
  const result=interpretAudio({key:'test',audio:'AA==',prompt:'test',signal:abort.signal,connect:()=>({close(){closed=true;}})});
  abort.abort();
  await assert.rejects(result);
  assert.ok(closed);
  for(const args of [{action:'approve'},{action:'draft'},{action:'open',index:0},{action:'open',index:2,query:'other'},{action:'open',url:'x'}])assert.equal(validCommand(args),false);
});

test('Live connection check closes at setupComplete without an audio turn or any user content',async()=>{
  const {checkLive}=await import('./voice-live.mjs');
  const frames=[];
  let closed=0;
  const ws={send:s=>frames.push(JSON.parse(s)),close:()=>closed++};
  const verified=checkLive({key:'synthetic',connect:()=>ws});
  ws.onopen();
  assert.deepEqual(Object.keys(frames[0]),['setup']);
  assert.equal(frames[0].setup.model,'models/gemini-live-1');
  assert.equal(frames[0].setup.systemInstruction,undefined);
  ws.onmessage({data:'{"setupComplete":{}}'});
  await verified;
  assert.equal(frames.length,1);
  assert.equal(closed,1);
});

test('Live check sanitizes provider failures, times out and never retries',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {checkLive}=await import('./voice-live.mjs');
  for(const [status,reason] of [[403,'access'],[429,'quota'],[503,'network'],[0,'timeout']]){
    let count=0;
    const ws={send(){},close(){}};
    const result=checkLive({key:'synthetic',connect:()=>{count++;return ws;}});
    ws.onopen();
    if(status)ws.onmessage({data:JSON.stringify({error:{code:status,message:'sensitive'}})});
    else t.mock.timers.tick(11000);
    await assert.rejects(result,e=>e.reason===reason&&!e.message.includes('sensitive'));
    assert.equal(count,1);
  }
});

test('Gemini interprets typed commands as a single user turn, without audio frames',async()=>{
  const frames=[],ws={send:s=>frames.push(JSON.parse(s)),close(){}};
  const result=interpretAudio({key:'mock',text:'일 끝난 내용 알려줘',prompt:'test',connect:()=>ws});
  ws.onopen();
  ws.onmessage({data:'{"setupComplete":{}}'});
  ws.onmessage({data:JSON.stringify({toolCall:{functionCalls:[{name:'maricode',args:{action:'result'}}]}})});
  assert.deepEqual(await result,{action:'result'});
  assert.deepEqual(frames[1],{clientContent:{turns:[{role:'user',parts:[{text:'일 끝난 내용 알려줘'}]}],turnComplete:true}});
  assert.equal(frames.length,2);
});
