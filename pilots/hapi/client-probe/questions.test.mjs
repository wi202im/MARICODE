import test from 'node:test';import assert from 'node:assert/strict';import {requestQuestions,questionDecision} from './questions.mjs';
test('questions retain provider keys and never broaden answers to tool/session grants',()=>{
 const c={tool:'AskUserQuestion',arguments:{questions:[{question:'Which?',options:[{label:'A'}]}]}};
 assert.deepEqual(questionDecision('claude',c,{'0':['A']}),{decision:'approved',answers:{'0':['A']}});
 const x={tool:'request_user_input',arguments:{questions:[{id:'choice',question:'Which?',options:[{label:'A'}]}]}};
 assert.deepEqual(questionDecision('codex',x,{choice:['custom']}),{decision:'approved',answers:{choice:{answers:['user_note: custom']}}});
 assert.throws(()=>questionDecision('codex',x,{other:['A']}));assert.throws(()=>questionDecision('codex',x,{choice:['A','B']}));assert.equal(requestQuestions('codex',c),null);
 x.arguments.questions[0].isSecret=true;assert.equal(requestQuestions('codex',x),null);assert.throws(()=>questionDecision('codex',x,{choice:['secret']}));
});

test('Codex async questions replayed from old history are grouped apart from current requests',async()=>{
 const {replayedQuestionIds}=await import('./questions.mjs');
 const now=Date.parse('2026-12-05T13:30:00Z'),hour=3600000;
 const q=(createdAt,extra={})=>({tool:'request_user_input',toolCallId:'x',arguments:{isBlocking:false,questions:[]},createdAt,...extra});
 const requests={
  'codex-async-question:["t","[\\"request_user_input_async\\",\\"a\\",0]"]':q(now-3*24*hour),
  'codex-async-question:["t","[\\"request_user_input_async\\",\\"b\\",0]"]':q(now-2*hour),
  'codex-async-question:["t","[\\"request_user_input_async\\",\\"c\\",0]"]':q(now-5*60000), // asked in this run
  'call_live':q(now-30*24*hour), // a blocking native question is never grouped
  'codex-async-question:["t","x"]':{tool:'CodexBash',createdAt:now-30*24*hour}, // not a question
  'codex-async-question:["t","y"]':q(undefined)
 };
 assert.deepEqual(replayedQuestionIds('codex',requests,now),[
  'codex-async-question:["t","[\\"request_user_input_async\\",\\"a\\",0]"]',
  'codex-async-question:["t","[\\"request_user_input_async\\",\\"b\\",0]"]']);
 assert.deepEqual(replayedQuestionIds('claude',requests,now),[]);
});
