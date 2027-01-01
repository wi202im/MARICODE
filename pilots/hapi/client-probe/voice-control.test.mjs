import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveCommand} from './voice-v3/voice-control.mjs';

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
test('choosing from ambiguous results retains the original task only for a plain selection',async()=>{
  const {chooseTarget}=await import('./voice-v3/voice-control.mjs');
  const draft={action:'draft',query:'배포',text:'진행 상황 정리'};
  assert.deepEqual(chooseTarget({action:'open',index:2},draft),{action:'draft',index:2,text:draft.text});
  assert.deepEqual(chooseTarget({action:'result',index:2},draft),{action:'result',index:2});
  assert.deepEqual(chooseTarget({action:'open',query:'회귀'},draft),{action:'open',query:'회귀'});
  assert.deepEqual(chooseTarget({action:'open',index:2},null),{action:'open',index:2});
});

test('only subscription engines support AI conversation and a dictation-only host stays inactive',async()=>{
 const {voiceMode}=await import('./voice-v3/voice-control.mjs');
 assert.equal(voiceMode({live:false}),null);
 for(const provider of [undefined,'google','openai','api'])assert.throws(()=>voiceMode({live:true,provider}));
 assert.equal(voiceMode({live:true,provider:'agy'}).label,'Gemini');
});

test('an older host reporting inactive voice cannot mount a command panel or start recognition',async()=>{
  const {showVoice}=await import('./voice-v3/voice-control.mjs');
  assert.throws(()=>showVoice({}, {live:false}, {}),/받아쓰기/);
});

test('subscription mode recognizes speech first and never uses an audio API key',async()=>{
  const {voiceMode}=await import('./voice-v3/voice-control.mjs');
  assert.deepEqual(voiceMode({live:true,provider:'codex'}),{label:'ChatGPT'});
});

test('dialog replies report only the actual outcome and leave approval and sending to the user',async()=>{
 const {voiceReply}=await import('./voice-v3/voice-control.mjs');
 assert.match(voiceReply({action:'list',rows:[]},{filter:'working'}),/작업 중.*없/);
 assert.match(voiceReply({action:'list',rows:rows.slice(0,2)},{action:'list',filter:'approval'}),/승인.*2개/);
 assert.match(voiceReply({action:'list',rows},{action:'draft'}),/어느 대화/);
 assert.match(voiceReply({action:'draft'},null,'회귀 검사'),/회귀 검사.*초안.*직접/);
 for(const action of ['open','files','changes','result']){
  assert.ok(voiceReply({action},null,'회귀 검사').includes('회귀 검사'));
 }
 assert.throws(()=>voiceReply({action:'approve'}));
});
test('approval and working replies count unchecked conversations separately within the search',async()=>{
 const {voiceReply}=await import('./voice-v3/voice-control.mjs');
 const unchecked=[
  {id:'D',title:'배포',state:'확인 중'},
  {id:'E',title:'검토',state:'상태 확인 필요'}
 ];
 const all=[rows[0],rows[2],...unchecked];
 for(const [filter,kind,match] of [['approval','승인이 필요한 대화',rows[0]],['working','작업 중인 대화',rows[2]]]){
  const intent={action:'list',filter};
  const none=resolveCommand(intent,unchecked,[],null);
  assert.equal(voiceReply(none,intent),kind+'가 없어요. 2개는 상태를 확인하지 못했어요.');
  const result=resolveCommand(intent,all,[],null);
  assert.deepEqual(result.rows,[match]);
  assert.equal(voiceReply(result,intent),kind+'가 1개 있어요. 2개는 상태를 확인하지 못했어요.');
  const search={...intent,query:'검토'};
  assert.equal(voiceReply(resolveCommand(search,all,[],null),search),'조건에 맞는 대화가 없어요. 1개는 상태를 확인하지 못했어요.');
  assert.equal(voiceReply(resolveCommand(intent,[match],[],null),intent),kind+'가 1개 있어요.');
 }
 assert.deepEqual(resolveCommand({action:'list',filter:'all'},all,[],null),{action:'list',rows:all});
});
test('a fresh conversation cannot infer an ordinal until a list has been shown',()=>{
 assert.throws(()=>resolveCommand({action:'open',index:1},rows,[],rows[1].id),/목록/);
});

test('a cancelled, unclear or unsuccessful follow-up cannot leave an earlier draft pending',async()=>{
 const {beginVoiceTurn}=await import('./voice-v3/voice-control.mjs');
 const draft={action:'draft',query:'배포',text:'진행 상황 정리'};
 const open={action:'open',index:1};
 for(const next of [null,{action:'clarify'},{action:'result',query:'없는 대상'},{action:'open',index:9}]){
  const memory={rows:[]};
  const first=beginVoiceTurn(memory)(draft,rows,'B');
  first.nextPage();
  const aborted=beginVoiceTurn(memory);
  if(next)assert.throws(()=>aborted(next,rows,'B'));
  assert.deepEqual(beginVoiceTurn(memory)(open,rows,'B').target,{action:'open',id:'A'});
 }
 const memory={rows:[]};
 beginVoiceTurn(memory)(draft,rows,'B').nextPage();
 assert.deepEqual(beginVoiceTurn(memory)(open,rows,'B').target,{action:'draft',id:'A',text:draft.text});
 assert.equal(beginVoiceTurn(memory)(open,rows,'B').target.action,'open');
});
test('ordinals only address pages that have been displayed, even after a refresh',async()=>{
 const {beginVoiceTurn}=await import('./voice-v3/voice-control.mjs');
 const all=Array.from({length:10},(_,i)=>({id:String(i+1),title:'대화 '+(i+1)})),memory={rows:[]};
 const list=beginVoiceTurn(memory)({action:'list'},all,'1');
 const draft={action:'draft',index:8,text:'실패 원인 검토'};
 assert.equal(list.nextPage().length,6);
 assert.throws(()=>beginVoiceTurn(memory)(draft,all,'1'),/더 보기/);
 assert.equal(list.nextPage().length,4);
 assert.equal(beginVoiceTurn(memory)(draft,[...all].reverse(),'1').target.id,'8');
 const replacement=beginVoiceTurn(memory)({action:'list'},all,'1');
 replacement.nextPage();
 assert.throws(()=>beginVoiceTurn(memory)(draft,all,'1'),/더 보기/);
});
test('if ordinary dictation starts while the module loads the dialog cannot mount',async()=>{
 const {showVoice}=await import('./voice-v3/voice-control.mjs');
 assert.throws(()=>showVoice({dictating:()=>true},{live:true,provider:'codex'}),/받아쓰기/);
});

test('delegation drafts pin an explicit peer, stay in the source and never target self',async()=>{
 const {beginVoiceTurn}=await import('./voice-v3/voice-control.mjs');
 const memory={rows:[]},command={action:'delegate',query:'배포',text:'회귀 검사해줘'};
 const list=beginVoiceTurn(memory)(command,rows,'B');
 assert.deepEqual(list.nextPage().map(r=>r.id),['A','C']);
 assert.deepEqual(beginVoiceTurn(memory)({action:'open',index:2},[...rows].reverse(),'B').target,
  {action:'delegate',id:'C',text:command.text});
 assert.throws(()=>resolveCommand({...command,query:undefined},rows,rows,'B'));
 assert.throws(()=>resolveCommand({...command,query:'회귀'},rows,rows,'B'));
 assert.throws(()=>resolveCommand({...command,query:undefined,index:2},rows,rows,'B'));
 assert.throws(()=>resolveCommand({...command,query:undefined,index:1},rows.slice(1),rows,'B'));
});
test('comparisons keep the two displayed ids and reject missing, current or repeated peers',()=>{
 const compare={action:'compare',index:1,otherIndex:3};
 assert.deepEqual(resolveCommand(compare,[...rows].reverse(),rows,'B'),{action:'compare',id:'A',otherId:'C'});
 for(const otherIndex of [1,2,4])assert.throws(()=>resolveCommand({...compare,otherIndex},rows,rows,'B'));
 assert.throws(()=>resolveCommand(compare,rows.slice(1),rows,'B'));
});
test('approval navigation selects a sole match, asks when ambiguous and never approves',()=>{
 const command={action:'open',filter:'approval'};
 assert.deepEqual(resolveCommand(command,rows.slice(1),[],'C'),{action:'open',id:'B'});
 assert.deepEqual(resolveCommand(command,rows,[],'C').rows,rows.slice(0,2));
 assert.throws(()=>resolveCommand(command,rows.slice(2),[],'C'));
});

test('reply cards preserve their displayed order and do not infer a pair from three sessions',async()=>{
 const {beginVoiceTurn,voiceReply}=await import('./voice-v3/voice-control.mjs');
 const memory={rows:[]},intent={action:'delegations',filter:'replied'};
 const report={rows:[rows[2],rows[0]],partial:true};
 const list=beginVoiceTurn(memory)(intent,rows,'B',report);
 assert.match(voiceReply(list.target,list.request),/답변이 온 대화.*2개.*200개/);
 list.nextPage();
 assert.deepEqual(beginVoiceTurn(memory)({action:'compare'},rows,'B').target,{action:'compare',id:'C',otherId:'A'});
 assert.deepEqual(beginVoiceTurn({rows:[]})({action:'compare'},rows,'B',report).target,{action:'compare',id:'C',otherId:'A'});
 assert.throws(()=>beginVoiceTurn({rows})({action:'compare'},rows,'B'));
 assert.match(voiceReply({action:'list',rows:[],unavailable:true},{action:'delegations',filter:'waiting'}),/확인하지 못/);
});
