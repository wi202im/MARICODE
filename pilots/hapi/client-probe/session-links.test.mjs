import test from 'node:test';import assert from 'node:assert/strict';
import {sessionTarget,sessionReference,sessionParts,peerMessage,peerCall,sessionMentions} from './session-links.mjs';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
test('a session reference survives any title and is found again in plain text',()=>{
 const ref=sessionReference(id,'결제 [API]\n정리');assert.equal(ref,`[결제 API 정리](/sessions/${id})`);
 assert.equal(sessionReference(id,'  '),`[11111111](/sessions/${id})`);
 assert.deepEqual(sessionParts(`먼저 ${ref} 를 보고 답해`),['먼저 ',{id,title:'결제 API 정리'},' 를 보고 답해']);
 assert.deepEqual(sessionParts('링크 없음 [a](/sessions/nope)'),['링크 없음 [a](/sessions/nope)']);
 assert.equal(sessionTarget('/sessions/'+id),id);for(const bad of ['/sessions/x','/sessions/'+id+'/..','https://x.test/sessions/'+id])assert.equal(sessionTarget(bad),null);
});
test('only messages HAPI opens in its fixed form count as peer traffic',()=>{
 assert.deepEqual(peerMessage(`Reply from peer [검토 [A]](/sessions/${id}):\n\n**끝**\n둘째 줄`),{kind:'reply',title:'검토 [A]',id,text:'**끝**\n둘째 줄'});
 assert.equal(peerMessage(`Peer [검토](/sessions/${id}) stopped without replying.`).kind,'ended');
 assert.equal(peerMessage(`Peer [검토](/sessions/${id}) has not finished after 6h; check it with inspect_peer.`).kind,'ended');
 assert.equal(peerMessage(`The task sent to peer [검토](/sessions/${id}) was canceled before it ran.`).id,id);
 const stamp=`## Parent\n- Orchestrator chip (mandatory): [본체 \\[1\\]](/sessions/${other})\n  Title is decoration and may change mid-flight - address parent by UUID only; never invent nicknames.\n`;
 for(const extra of ['','- agentSessionId: `abc`\n'])assert.deepEqual(peerMessage(stamp+extra+'\n코드를 검토해 줘'),{kind:'request',title:'본체 [1]',id:other,text:'코드를 검토해 줘'});
 for(const own of ['Reply from peer 라고 답해 줘',`이전 답변: Reply from peer [a](/sessions/${id}):\n\nx`,'## Parent\n내 문서'])assert.equal(peerMessage(own),null);
});
test('# finds sessions by title regardless of spaces and inserts a reference',()=>{
 const list=[{id,title:'결제 API 리팩터링',detail:'Codex · 작업 중'},{id:other,title:'릴리스 노트',detail:''}];
 assert.deepEqual(sessionMentions(list,'결제api'),[{fileName:'결제 API 리팩터링',filePath:'Codex · 작업 중',location:undefined,dot:undefined,fullPath:id,insert:`[결제 API 리팩터링](/sessions/${id})`}]);
 assert.equal(sessionMentions(list,'').length,2);assert.equal(sessionMentions(list,'없음').length,0);assert.equal(sessionMentions(list,'',1).length,1);
});
test('# keeps the complete sidebar order, distinguishing projects and duplicate titles',()=>{
 const list=Array.from({length:21},(_,i)=>({id:String(i).padStart(8,'0')+'-0000-4000-8000-000000000000',
  title:i%2?'결제 점검':'검토 '+i,location:i>=19?'쇼핑몰 / 배송':'스토어',detail:'Codex · 작업 중'}));
 const rows=sessionMentions(list,'');
 assert.deepEqual(rows.map(x=>x.fullPath),list.map(s=>s.id));
 assert.equal(rows[19].location,'쇼핑몰 / 배송');
 assert.notEqual(rows[1].filePath,rows[3].filePath);
 assert.equal(sessionMentions(list,'결제점검').length,10);
 assert.deepEqual(sessionMentions(list,'배송').map(x=>x.fullPath),list.slice(-2).map(s=>s.id));
 assert.equal(rows[19].insert,sessionReference(list[19].id,list[19].title));
});
test('peer tool results name the exact target; anything else is not a delegation',()=>{
 const id='11111111-1111-4111-8111-111111111111',local='ping-peer-22222222-2222-4222-8222-222222222222';
 assert.deepEqual(peerCall('mcp__hapi__ping_peer',[{type:'text',text:`Accepted for ${id} (resumed) (사무실 (2층)) localId=${local} — delivery shows in the recipient chat; its reply will be posted here`}]),{to:id,name:'사무실 (2층)',localId:local,reply:true});
 assert.deepEqual(peerCall('mcp__hapi__spawn_peer',{content:[{type:'text',text:`Spawned ${id} (새 일)`}]}),{to:id,name:'새 일',localId:null,reply:false});
 assert.equal(peerCall('mcp__hapi__ping_peer','Failed to ping peer: offline'),null);
 assert.equal(peerCall('Bash',`Spawned ${id} (새 일)`),null);assert.equal(peerCall('mcp__hapi__ping_peer',undefined),null);
});

test('chip ranges point to the selected references even with equal titles, multiline text and emoji',async()=>{
 const {sessionCitations}=await import('./session-links.mjs');
 const a=sessionReference(id,'결제'),b=sessionReference(other,'결제');
 const text='🔎 '+a+'와\n'+b+' 비교';
 const matches=[...sessionCitations(text)];
 assert.deepEqual(matches.map(m=>[m.id,m.title,text.slice(m.from,m.to)]),[[id,'결제',a],[other,'결제',b]]);
 assert.deepEqual([...sessionCitations('#결제 [가짜](/sessions/nope)')],[]);
});

test('voice reports show the latest actual reply for each visible peer and keep concurrent waits distinct',async()=>{
 const {delegatedResults,peerDraft}=await import('./session-links.mjs');
 const rows=[{id,title:'결제 새 이름'},{id:other,title:'검토'}],third='33333333-3333-4333-8333-333333333333';
 const reply=(to,text)=>({localId:'ping-peer-1',content:{role:'user',content:{type:'text',text:'Reply from peer [옛 이름](/sessions/'+to+'):\n\n'+text}}});
 const messages=[reply(id,'old'),reply(third,'hidden'),reply(id,'new'),{...reply(other,'fake'),localId:'mine'},{...reply(other,'fake'),content:{...reply(other,'fake').content,role:'agent'}}];
 const all=delegatedResults(rows,messages,[other,id,third]);
 assert.deepEqual(all.map(r=>[r.id,r.reply,r.waiting]),[[id,'new',true],[other,undefined,true]]);
 assert.deepEqual(delegatedResults(rows,messages,[other],'replied').map(r=>r.title),['결제 새 이름']);
 assert.deepEqual(delegatedResults(rows,messages,[other],'waiting').map(r=>r.id),[other]);
 const ended=reply(other,'');
 ended.content.content.text='Peer [검토](/sessions/'+other+') stopped without replying.';
 assert.equal(delegatedResults(rows,[ended],[])[0].ended,true);
 assert.equal(delegatedResults(rows,[ended],[],'replied').length,0);
 const text=peerDraft({action:'compare',id,otherId:other},rows);
 assert.ok(text.includes(id)&&text.includes(other)&&text.includes('inspect_peer')&&!text.includes('new'));
 assert.throws(()=>peerDraft({action:'compare',id,otherId:other},rows.slice(1)));
 assert.throws(()=>peerDraft({action:'delegate',id,text:'[다른 대상](/sessions/'+other+')'},rows));
 assert.ok(peerDraft({action:'delegate',id,text:'검토해 줘'},rows).includes(sessionReference(id,rows[0].title)));
});
