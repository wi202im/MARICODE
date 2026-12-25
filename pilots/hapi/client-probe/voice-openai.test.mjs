import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRealtime,interpretRealtime} from './voice-openai.mjs';

function socket(){
  const frames=[];
  const ws={send:s=>frames.push(JSON.parse(s)),close:()=>ws.closed=true};
  const connect=(url,options)=>{
    assert.equal(new URL(url).origin,'wss://api.openai.com');
    assert.equal(new URL(url).search,'?model=gpt-realtime-2.1');
    assert.equal(options.headers.Authorization,'Bearer mock');
    return ws;
  };
  const message=packet=>ws.onmessage({data:JSON.stringify(packet)});
  return {ws,frames,connect,message};
}
const created={type:'session.created'},updated={type:'session.updated'};
const call={type:'function_call',name:'maricode',arguments:'{"action":"result","index":2}'};
const done=(...output)=>({type:'response.done',response:{status:'completed',output}});

test('OpenAI verification ends after configuring the session, without audio or generation',async()=>{
  const {ws,frames,connect,message}=socket();
  const result=checkRealtime({key:'mock',connect});
  message(created);
  assert.equal(frames[0].type,'session.update');
  const session=frames[0].session;
  assert.equal(session.instructions,undefined);
  assert.equal(session.audio.input.turn_detection,null);
  assert.equal(session.audio.input.format.rate,24000);
  assert.deepEqual(session.output_modalities,['text']);
  assert.equal(session.tools[0].parameters.properties.index.type,'integer');
  assert.equal(session.tool_choice,'required');
  message(updated);
  await result;
  assert.equal(frames.length,1);
  assert.equal(ws.closed,true);
});

test('one explicit OpenAI turn sends 24 kHz audio once and only accepts a completed single tool call',async()=>{
  const {ws,frames,connect,message}=socket();
  const audio=Buffer.alloc(24000,9).toString('base64');
  const result=interpretRealtime({key:'mock',prompt:'command',audio,connect});
  message(created);
  assert.equal(frames.length,1);
  message(updated);
  assert.equal(frames[0].session.instructions,'command');
  assert.equal(frames.filter(f=>f.type==='input_audio_buffer.append').map(f=>f.audio).join(''),audio);
  assert.equal(frames.at(-1).type,'input_audio_buffer.commit');
  message({type:'input_audio_buffer.committed'});
  assert.equal(frames.at(-1).type,'response.create');
  message({type:'response.function_call_arguments.done',arguments:call.arguments});
  assert.ok(!ws.closed);
  message(done(call));
  assert.deepEqual(await result,{action:'result',index:2});
  assert.equal(ws.closed,true);
});

test('OpenAI rejects ambiguous, incomplete and unauthorized actions and redacts upstream errors',async()=>{
  for(const [event,reason] of [
    [done(call,call),'unclear'],[done({...call,name:'other'}),'unclear'],
    [done({...call,arguments:'{"action":"approve"}'}),'unclear'],
    [{type:'response.done',response:{status:'incomplete',output:[call]}},'unclear'],
    [{type:'error',error:{code:'invalid_api_key',message:'private'}},'access'],
    [{type:'error',error:{code:'insufficient_quota',message:'private'}},'quota']
  ]){
    const {ws,connect,message}=socket();
    const result=interpretRealtime({key:'mock',prompt:'test',audio:'AA==',connect});
    message(created);message(updated);message({type:'input_audio_buffer.committed'});message(event);
    await assert.rejects(result,e=>e.reason===reason&&!e.message.includes('private'));
    assert.equal(ws.closed,true);
  }
});

test('OpenAI cancellation before setup and timeout close sockets without sending audio',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const cancel of [true,false]){
    const {ws,connect,frames,message}=socket();
    const controller=new AbortController();
    const result=interpretRealtime({key:'mock',audio:'AA==',signal:controller.signal,connect});
    if(cancel)controller.abort();
    else t.mock.timers.tick(21000);
    message(created);message(updated);
    await assert.rejects(result);
    assert.equal(ws.closed,true);
    assert.equal(frames.length,0);
  }
});

test('typed commands reach the same OpenAI model in a single text item without audio frames',async()=>{
  const {frames,connect,message}=socket();
  const result=interpretRealtime({key:'mock',text:'뭐라고 했대?',prompt:'test',connect});
  message(created);message(updated);message(done(call));
  assert.deepEqual(await result,{action:'result',index:2});
  assert.deepEqual(frames.slice(1).map(f=>f.type),['conversation.item.create','response.create']);
  assert.deepEqual(frames[1].item.content,[{type:'input_text',text:'뭐라고 했대?'}]);
});
