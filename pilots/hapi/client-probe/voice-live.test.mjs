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
