import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveCommand,pcm16} from './voice-control.mjs';

const rows=[
  {id:'A',title:'배포',project:'가',state:'승인 필요'},
  {id:'B',title:'회귀 검사',project:'나',state:'승인 필요'},
  {id:'C',title:'배포',project:'나',state:'작업 중'}
];
test('voice commands use the displayed result order even when refreshed, and reject vanished targets',()=>{
  const list=resolveCommand({action:'list',filter:'approval'},rows,[],null);
  assert.deepEqual(list.rows.map(r=>r.id),['A','B']);
  const next={action:'result',index:2};
  assert.deepEqual(resolveCommand(next,[rows[1],rows[0]],list.rows,'C'),{action:'result',id:'B'});
  assert.throws(()=>resolveCommand(next,[rows[0],rows[2]],list.rows,'C'));
  assert.throws(()=>resolveCommand(next,rows,[],null));
  assert.deepEqual(resolveCommand({action:'list',filter:'working'},rows,[],null).rows,[rows[2]]);
});
test('ambiguous names show choices, arbitrary actions fail closed and drafting requires content',()=>{
  assert.equal(resolveCommand({action:'open',query:'배포'},rows,[],null).rows.length,2);
  assert.deepEqual(resolveCommand({action:'open',query:'회귀 검사'},rows,[],null),{action:'open',id:'B'});
  assert.deepEqual(resolveCommand({action:'draft',text:'로그인 오류 확인해 줘'},rows,[],'A'),
    {action:'draft',id:'A',text:'로그인 오류 확인해 줘'});
  for(const action of ['send','approve','delete','stop','clarify']){
    assert.throws(()=>resolveCommand({action},rows,rows,'A'));
  }
});
test('review changes against the selected list item, not a different current chat',()=>{
  assert.deepEqual(resolveCommand({action:'changes',index:2},rows,rows,'A'),{action:'changes',id:'B'});
  assert.deepEqual(resolveCommand({action:'files'},rows,rows,'B'),{action:'files',id:'B'});
  assert.throws(()=>resolveCommand({action:'result',index:99},rows,rows,'B'));
  assert.throws(()=>resolveCommand({action:'result',index:23},rows,rows,'B'));
});
test('voice clips are little-endian PCM16 at bounded amplitude',()=>{
  const clip=pcm16(new Float32Array([-2,0,1]));
  assert.deepEqual([...Buffer.from(clip,'base64')],[0,128,0,0,255,127]);
});

test('empty and near-silent samples are rejected before a paid command',async()=>{
  const {hasAudio}=await import('./voice-control.mjs');
  const samples=new Float32Array(16000);
  assert.equal(hasAudio(samples),false);
  samples.fill(0.00001);
  samples[0]=1;
  assert.equal(hasAudio(samples),false);
  samples.fill(0.03,4000,7000);
  assert.equal(hasAudio(samples),true);
});
test('choosing from ambiguous results retains the original task only for a plain selection',async()=>{
  const {chooseTarget}=await import('./voice-control.mjs');
  const draft={action:'draft',query:'배포',text:'진행 상황 정리'};
  assert.deepEqual(chooseTarget({action:'open',index:2},draft),{action:'draft',index:2,text:draft.text});
  assert.deepEqual(chooseTarget({action:'result',index:2},draft),{action:'result',index:2});
  assert.deepEqual(chooseTarget({action:'open',query:'회귀'},draft),{action:'open',query:'회귀'});
  assert.deepEqual(chooseTarget({action:'open',index:2},null),{action:'open',index:2});
});

test('recording format and disclosure match the Mac provider including older Gemini-only hosts',async()=>{
  const {voiceMode}=await import('./voice-control.mjs');
  assert.deepEqual(voiceMode({live:true}),{rate:16000,label:'Google Gemini Live'});
  assert.deepEqual(voiceMode({live:true,provider:'google'}),voiceMode({live:true}));
  assert.deepEqual(voiceMode({live:true,provider:'openai'}),{rate:24000,label:'OpenAI GPT Realtime'});
  assert.equal(voiceMode({live:false}),null);
  assert.throws(()=>voiceMode({live:true,provider:'unknown'}));
});

test('an older host reporting inactive voice cannot mount a command panel or start recognition',async()=>{
  const {showVoice}=await import('./voice-control.mjs');
  assert.throws(()=>showVoice({}, {live:false}, {}),/받아쓰기/);
});

test('subscription mode recognizes speech first and never uses an audio API key',async()=>{
  const {voiceMode}=await import('./voice-control.mjs');
  assert.deepEqual(voiceMode({live:true,provider:'codex'}),{subscription:true,label:'Codex'});
});
