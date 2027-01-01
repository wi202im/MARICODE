import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {mkdtemp,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {trackPeers,createDelegations} from './delegations.mjs';
const id=n=>`${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111`,A=id('a'),B=id('b'),C=id('c'),key='ping-peer-'+id('d');
let seq=0;
const call=(callId,name,input={})=>({seq:++seq,createdAt:seq,content:{role:'agent',content:{type:'output',data:{type:'assistant',message:{content:[{type:'tool_use',id:callId,name,input}]}}}}});
const result=(callId,text)=>({seq:++seq,createdAt:seq,content:{role:'agent',content:{type:'output',data:{type:'user',message:{content:[{type:'tool_result',tool_use_id:callId,content:[{type:'text',text}]}]}}}}});
const user=(text,localId=null,invoked=true)=>({seq:++seq,createdAt:seq,invokedAt:invoked?seq:null,localId,content:{role:'user',content:{type:'text',text}}});
const ready=()=>({seq:++seq,createdAt:seq,content:{role:'agent',content:{type:'event',data:{type:'ready'}}}});
const sent=(to=B,localId=key)=>`queued to ${to} (사무실 청소) localId=${localId}; its reply will be posted here`;
const reply=to=>`Reply from peer [사무실 청소](/sessions/${to}):\n\n끝냈습니다.`;

test('the sender waits from an accepted request until its reply, across separate reads',()=>{
 let s=trackPeers(undefined,[call('t1','mcp__hapi__ping_peer',{sessionId:B,message:'정리해 줘'})]);assert.deepEqual(s.sent,[]);
 s=trackPeers(s,[result('t1',sent())]);assert.equal(s.sent.length,1);assert.equal(s.sent[0].to,B);assert.deepEqual(s.links,[{localId:key,to:B}]);
 s=trackPeers(s,[user(reply(C),'ping-peer-x')]);assert.equal(s.sent.length,1,'another conversation answering changes nothing');
 s=trackPeers(s,[user(reply(B),'ping-peer-y')]);assert.deepEqual(s.sent,[]);assert.equal(s.task,null,'a reply is not a new task');
});
test('failed calls, calls without a reply and look-alike output of other tools start no waiting',()=>{
 const s=trackPeers(undefined,[call('a','mcp__hapi__ping_peer'),result('a','Failed to ping peer: offline'),call('b','mcp__hapi__ping_peer'),result('b',`steered to ${B} (x) localId=${key}`),call('c','Bash'),result('c',sent())]);
 assert.deepEqual(s.sent,[]);assert.deepEqual(s.links,[{localId:key,to:B}]);
});
test('a delegated task lasts from delivery to the end of its turn; a queued one has not started',()=>{
 let s=trackPeers(undefined,[user('재고 정리해 줘',key,false)]);assert.equal(s.task,null);
 s=trackPeers(s,[user('재고 정리해 줘',key)]);assert.deepEqual(s.task,{localId:key,from:null});
 s=trackPeers(s,[ready()]);assert.equal(s.task,null);
 s=trackPeers(s,[user(`## Parent\n- Orchestrator chip (mandatory): [상시 관리](/sessions/${A})\n  Title is a label only.\n\n시작해 줘`,key)]);assert.equal(s.task.from,A);
 assert.equal(trackPeers(undefined,[user('내가 직접 보낸 말')]).task,null);
});

test('states come from incremental reads of running sessions, only between visible ones, and the sender is remembered',async t=>{
 const root=await mkdtemp(join(tmpdir(),'maricode-peers-')),file=join(root,'links.json');
 const messages={[A]:[call('t1','mcp__hapi__ping_peer'),result('t1',sent())],[B]:[user('정리해 줘',key)],[C]:[]},reads=[];let sessions=[{id:A,active:true},{id:B,active:true,thinking:true},{id:C,active:false}];
 const hub=createServer((req,res)=>{const u=new URL(req.url,'http://x');if(req.headers.authorization!=='Bearer ok')return res.writeHead(401).end();
  if(u.pathname==='/api/sessions')return res.end(JSON.stringify({sessions}));
  const sid=u.pathname.split('/')[3],after=Number(u.searchParams.get('afterSeq')??0),rows=messages[sid].filter(m=>m.seq>after),head=messages[sid].at(-1);reads.push([sid,after]);
  res.end(JSON.stringify({messages:rows,page:{epoch:0,snapshotHeadAt:head?.createdAt??null,snapshotHeadSeq:head?.seq??null,nextAfterAt:after?rows.at(-1)?.createdAt??after:null,nextAfterSeq:after?rows.at(-1)?.seq??after:null,hasMore:false}}));});
 await new Promise(r=>hub.listen(0,'127.0.0.1',r));t.after(()=>{hub.closeAllConnections();hub.close();return rm(root,{recursive:true,force:true});});
 const url=`http://127.0.0.1:${hub.address().port}`;let time=1000;const make=()=>createDelegations({hubUrl:url,file,now:()=>time});let d=make();
 await assert.rejects(d.read('Bearer no',[A,B]),e=>e.status===401);
 assert.deepEqual(await d.read('Bearer ok',[A,B,C],B),{states:{[A]:{waiting:[B]},[B]:{task:true,from:A}},senders:{[key]:A}});
 assert.deepEqual(reads.map(r=>r[0]).sort(),[A,B],'an ended conversation is not read');
 // Concurrent readers share one scan and only new messages are fetched.
 reads.length=0;await Promise.all([d.read('Bearer ok',[A,B]),d.read('Bearer ok',[A,B])]);assert.ok(reads.length<=4&&reads.every(r=>r[1]>0));
 // Nothing about a conversation this list does not show.
 assert.deepEqual(await d.read('Bearer ok',[A],A),{states:{},senders:{}});
 // The receiver went idle long ago without an answer: HAPI has stopped forwarding, so stop claiming to wait.
 messages[B].push(ready());sessions=[{id:A,active:true},{id:B,active:true,thinking:false,updatedAt:1000}];time=1000+5*60000;
 assert.deepEqual((await d.read('Bearer ok',[A,B])).states,{[A]:{waiting:[B]}});time=1000+12*60000;assert.deepEqual((await d.read('Bearer ok',[A,B])).states,{});
 sessions[1].thinking=true;sessions[1].updatedAt=time;
 assert.deepEqual((await d.read('Bearer ok',[A,B])).states,{},'unrelated work cannot revive an expired wait');
 sessions[0].active=false;await d.read('Bearer ok',[A,B]);
 sessions[0].active=true;
 assert.deepEqual((await d.read('Bearer ok',[A,B])).states,{},'reopening the sender does not revive a wait that expired');
 messages[A].push(call('next','ping_peer'),result('next',sent(B,'ping-peer-next')));
 for(const m of messages[A].slice(-2))m.createdAt=time;
 assert.deepEqual((await d.read('Bearer ok',[A,B])).states[A],{waiting:[B]},'a new request can wait for the same receiver');
 // After a restart the receiver's card still names the sender.
 assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{[key]:{from:A,to:B},'ping-peer-next':{from:A,to:B}});sessions=[{id:A,active:false},{id:B,active:true}];d=make();assert.deepEqual((await d.read('Bearer ok',[A,B],B)).senders,{[key]:A,'ping-peer-next':A});
});

for(const active of [false,true])test('recover an uncached sender across history pages, sender active='+active,async t=>{
 const logs={[A]:[call('c','ping_peer'),result('c',sent()),...Array.from({length:199},ready)],[B]:[user('작업 요청',key),ready(),...Array.from({length:active?201:0},ready)],[C]:[]};
 const reads=[],sessions=[{id:A,active},{id:B,active:false},{id:C,active:false}];
 const hub=createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  if(u.pathname==='/api/sessions')return res.end(JSON.stringify({sessions}));
  // HAPI 0.37.2 only accepts epoch on forward reads.
  if(u.searchParams.has('epoch')&&!u.searchParams.has('afterAt'))return res.writeHead(400).end();
  const sid=u.pathname.split('/')[3],before=Number(u.searchParams.get('beforeSeq')??Infinity),after=Number(u.searchParams.get('afterSeq')??0);
  reads.push(sid);
  const all=logs[sid],rows=all.filter(m=>m.seq<before&&m.seq>after),head=all.at(-1);
  const messages=rows.slice(-200),first=messages[0];
  res.end(JSON.stringify({messages,page:{epoch:0,snapshotHeadAt:head?.createdAt,snapshotHeadSeq:head?.seq,
   nextBeforeAt:first?.createdAt,nextBeforeSeq:first?.seq,nextAfterAt:head?.createdAt,nextAfterSeq:head?.seq,hasMore:rows.length>200}}));
 });
 await new Promise(r=>hub.listen(0,'127.0.0.1',r));t.after(()=>{hub.closeAllConnections();hub.close();});
 const d=createDelegations({hubUrl:'http://127.0.0.1:'+hub.address().port,now:()=>1000});
 assert.deepEqual((await d.read('Bearer ok',[B],B)).senders,{});
 assert.ok(!reads.includes(A));
 const restored=await d.read('Bearer ok',[A,B],B,logs[B].length);
 assert.deepEqual(restored.senders,{[key]:A});assert.deepEqual(restored.states,{});
 reads.length=0;
 assert.deepEqual((await d.read('Bearer ok',[A,B],B)).senders,{[key]:A});
 assert.ok(reads.filter(x=>x===A).length<=(active?1:0),'do not walk the same history twice');
 assert.deepEqual((await d.read('Bearer ok',[B],B)).senders,{});
});
