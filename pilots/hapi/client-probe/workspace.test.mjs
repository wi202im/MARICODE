import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sessionPresentation} from './workspace.mjs';
test('only a sole default workspace is flattened, without merging folders or machines',async()=>{
 const {workspaceHierarchy,inlineDefaultWorkspace}=await import('./workspace.mjs');
 const base={key:'p',projectId:'p',label:'shop',path:'/shop',workspaceId:'default',workspaceLabel:'renamed default'};
 const child={key:'wt',projectId:'p',parentKey:'p',label:'feature',path:'/wt',worktree:true};
 const card=(id,machineId)=>({config:{id,project:'/shop'},projectPath:'/shop',machineId,host:machineId});
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([base],[])[0]),true);
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([base],[card('one','mac'),card('two','mac')])[0]),true);
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([base,child],[])[0]),false);
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([child],[])[0]),false);
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([base],[card('one','mac'),card('two','linux')])[0]),false);
 assert.equal(inlineDefaultWorkspace(workspaceHierarchy([], [card('unknown','mac')])[0]),false);
 assert.equal(inlineDefaultWorkspace({path:'/elsewhere',workspaces:[{project:base,path:'/shop',kind:'directory'}]}),false);
});
test('compact chrome keeps actionable state and hides exhausted history controls',async()=>{
 const {workspaceChrome}=await import('./workspace.mjs');
 const base={session:{active:true},connected:true,history:{hasMore:false},messageCount:4};
 assert.deepEqual(workspaceChrome(base),{activity:false,older:false});
 for(const change of [{connected:false},{session:{active:false}},{session:{active:true,thinking:true}},{session:{active:true,agentState:{requests:{one:{}}}}},{pendingKind:'archive'},{pendingKind:'resume'}])assert.equal(workspaceChrome({...base,...change}).activity,true);
 assert.equal(workspaceChrome({...base,session:null}).activity,false);
 assert.equal(workspaceChrome({...base,history:{hasMore:true}}).older,true);
 assert.equal(workspaceChrome({...base,loadingHistory:true}).older,true);
 assert.equal(workspaceChrome({...base,history:{hasMore:true,limited:true}}).older,false);
 assert.equal(workspaceChrome({...base,history:{hasMore:true},messageCount:1000}).older,false);
});
test('session state distinguishes waiting, running, ended and unknown without inventing completion',()=>{
 const c={id:'12345678-1234-1234-1234-123456789012',label:'Claude 인계'};
 assert.equal(sessionPresentation(c,null).state,'확인 중');
 assert.equal(sessionPresentation(c,{active:true,thinking:false}).state,'입력 대기');
 assert.equal(sessionPresentation(c,{active:true,thinking:true}).state,'작업 중');
 assert.equal(sessionPresentation(c,{active:true,agentState:{requests:{r:{}}}}).state,'승인 필요');
 assert.equal(sessionPresentation(c,{active:false}).state,'실행 종료');
 assert.equal(sessionPresentation(c,{active:true},{stale:true}).state,'상태 확인 필요');
});
test('session cards use current title and engine but retain identity when labels collide',()=>{
 const c={id:'12345678-1234-1234-1234-123456789012',label:'Claude 인계'};
 const p=sessionPresentation(c,{active:true,metadata:{name:'용량 개선',flavor:'claude',path:'/trial/daily-demo'}});
 assert.equal(p.title,'용량 개선');assert.equal(p.engine,'Claude');assert.equal(p.shortId,'12345678');assert.equal(p.project,'daily-demo');
 assert.equal(sessionPresentation(c,{metadata:{name:{unexpected:true}}}).title,c.label);
});

test('server and project grouping never merges equal host names or equal project basenames',async()=>{
 const {groupSessions}=await import('./workspace.mjs');
 const cards=[
  {config:{id:'a'},machineId:'m1',host:'Mac',projectPath:'/one/app',state:'작업 중'},
  {config:{id:'b'},machineId:'m1',host:'Mac',projectPath:'/two/app',state:'승인 필요'},
  {config:{id:'c'},machineId:'m2',host:'Mac',projectPath:'/one/app',state:'상태 확인 필요'},
  {config:{id:'d'},machineId:'',host:'',projectPath:'',state:'확인 중'}
 ];
 const groups=groupSessions(cards);assert.equal(groups.length,3);
 assert.equal(groups[0].projects.length,2);assert.equal(groups[0].running,1);assert.equal(groups[0].approvals,1);
 assert.equal(groups[1].key,'m2');assert.equal(groups[2].name,'서버 확인 중');
});

test('project tree includes empty projects and keeps equal names and execution machines separate',async()=>{
 const {projectTree}=await import('./workspace.mjs');
 const projects=[{key:'a',label:'work',path:'/a/work'},{key:'b',label:'work',path:'/b/work'},{key:'empty',label:'empty',path:'/empty'}];
 const card=(id,path,machineId)=>({config:{id,project:path},projectPath:path,machineId,host:machineId,title:id,engine:'Codex'});
 const groups=projectTree(projects,[card('one','/a/work','mac'),card('two','/b/work','mac'),card('three','/a/work','linux'),card('old','/legacy','mac')]);
 assert.deepEqual(groups.filter(g=>g.project?.key==='a').map(g=>g.cards.map(c=>c.config.id)),[['one'],['three']]);
 assert.deepEqual(groups.find(g=>g.project?.key==='b').cards.map(c=>c.config.id),['two']);
 assert.equal(groups.find(g=>g.project?.key==='empty').cards.length,0);
 assert.equal(groups.find(g=>g.path==='/legacy').project,null);
 assert.equal(new Set(groups.map(g=>g.key)).size,groups.length);
 assert.equal(projectTree(projects,[card('wrong','/unknown/work','mac')]).find(g=>g.project?.key==='a').cards.length,0);
});
test('project workspace session hierarchy retains empty workspaces and shares a workspace across AI sessions',async()=>{
 const {workspaceHierarchy}=await import('./workspace.mjs');
 const rows=[{key:'p',projectId:'p',label:'shop',projectLabel:'shop',workspaceId:'w1',workspaceLabel:'기본 작업공간',path:'/shop'},
 {key:'wt',projectId:'p',parentKey:'p',label:'feature',projectLabel:'shop',workspaceId:'w2',workspaceLabel:'feature',worktree:true,path:'/wt'},
 {key:'other',projectId:'other',label:'shop',projectLabel:'shop',workspaceId:'w3',workspaceLabel:'기본 작업공간',path:'/other'}];
 const card=(id,path,machineId)=>({config:{id,project:path},projectPath:path,machineId,host:machineId,title:id});
 const result=workspaceHierarchy(rows,[card('codex','/wt','mac'),card('claude','/wt','mac')]);
 assert.equal(result.length,2);assert.equal(result[0].workspaces.length,2);assert.equal(result[0].workspaces[0].cards.length,0);
 assert.deepEqual(result[0].workspaces[1].cards.map(c=>c.config.id),['codex','claude']);
 assert.equal(result[1].workspaces.length,1);assert.notEqual(result[0].key,result[1].key);
 assert.equal(workspaceHierarchy(rows,[card('a','/wt','one'),card('b','/wt','two')])[0].workspaces.length,3);
});
test('registered workspace name replaces opaque HAPI folder name without changing Git placement',()=>{
 const config={id:'session',label:'Codex',workspaceLabel:'feature/payment',workspaceId:'workspace',worktree:{name:'feature/payment',basePath:'/base',worktreePath:'/wt'}};
 const p=sessionPresentation(config,{metadata:{path:'/wt',worktree:{name:'opaque-directory',basePath:'/base',worktreePath:'/wt',branch:'feature/payment'}}});
 assert.equal(p.worktree.name,'feature/payment');assert.equal(p.worktree.branch,'feature/payment');assert.equal(p.workspaceId,'workspace');
});

test('sidebar retains lifecycle facts when stale and puts approvals before idle sessions',()=>{
 const pending=sessionPresentation({id:'one',label:'Approval'},{active:true,agentState:{requests:{r:{}}}},{stale:true});
 const ended=sessionPresentation({id:'two',label:'Ended'},{active:false},{stale:true});
 const idle=sessionPresentation({id:'three',label:'Idle'},{active:true});
 assert.equal(ended.active,false);assert.equal(pending.active,true);assert.ok(pending.priority>idle.priority);assert.ok(idle.priority>ended.priority);
});

test('catalog titles survive missing detail reads and placeholders never hide meaningful titles',()=>{
 const c={id:'12345678-rest',label:'목록에 담긴 원래 제목'};
 assert.equal(sessionPresentation(c,null).title,c.label);
 assert.equal(sessionPresentation(c,{metadata:{name:'Claude 작업',summary:{text:'결제 오류 수정'}}}).title,'결제 오류 수정');
 assert.equal(sessionPresentation({...c,displayName:'직접 지정한 이름'},{metadata:{summary:{text:'다른 제목'}}}).title,'직접 지정한 이름');
 assert.equal(sessionPresentation({id:'aaaa1111-rest',label:'Claude 작업'},null).title,'새 대화 · aaaa1111');
 assert.notEqual(sessionPresentation({id:'aaaa1111-rest',label:'Claude 작업'},null).title,sessionPresentation({id:'bbbb2222-rest',label:'Claude 작업'},null).title);
});
test('session rows say how long ago they changed, in words a person reads at a glance',async()=>{
 const {relativeTime}=await import('./workspace.mjs');const now=Date.UTC(2026,10,17,12,0,0);
 assert.equal(relativeTime(now-20*1000,now),'방금');
 assert.equal(relativeTime(now-5*60*1000,now),'5분 전');
 assert.equal(relativeTime(now-3*3600*1000,now),'3시간 전');
 assert.equal(relativeTime(now-2*86400*1000,now),'2일 전');
 assert.equal(relativeTime(now-40*86400*1000,now),'10월 8일');
 assert.equal(relativeTime(0,now),'');assert.equal(relativeTime(now+60*1000,now),'방금');
});
test('a session card carries when it last changed, for recency sorting and the row time',async()=>{
 assert.equal(sessionPresentation({id:'a'},{updatedAt:123,active:true,metadata:{}}).updatedAt,123);
 assert.equal(sessionPresentation({id:'a',updatedAt:'2026-11-01T00:00:00Z'},null).updatedAt,'2026-11-01T00:00:00Z');
});
test('a finished conversation not yet opened reads as done until it is opened; approval and work come first',async()=>{
 const {rowStatus}=await import('./workspace.mjs');
 assert.deepEqual(rowStatus('입력 대기',true),{label:'작업 완료',dot:'done'});
 assert.deepEqual(rowStatus('입력 대기',false),{label:'입력 대기',dot:''});
 assert.deepEqual(rowStatus('승인 필요',true),{label:'승인 필요',dot:'amber'});
 assert.deepEqual(rowStatus('작업 중',true),{label:'작업 중',dot:'working'});
 assert.deepEqual(rowStatus('실행 종료',false),{label:'실행 종료',dot:'ended'});
});
test('waiting for another conversation and working for one read differently, below approval',async()=>{
 const {rowStatus}=await import('./workspace.mjs'),waiting={waiting:['b']},task={task:true,from:'a'};
 assert.deepEqual(rowStatus('입력 대기',true,waiting),{label:'답변 기다리는 중',dot:'waiting'});
 assert.deepEqual(rowStatus('작업 중',false,task),{label:'맡은 일 작업 중',dot:'working'});
 assert.equal(rowStatus('작업 중',false,waiting).label,'작업 중');assert.equal(rowStatus('입력 대기',true,task).label,'작업 완료');
 assert.equal(rowStatus('승인 필요',false,task).label,'승인 필요');assert.equal(rowStatus('실행 종료',false,waiting).label,'실행 종료');
});
test('conversations in a worktree made for delegated work join the project list without a new level',async()=>{
 const {workspaceHierarchy,inlineDefaultWorkspace}=await import('./workspace.mjs');
 const base={key:'p',projectId:'p',label:'shop',path:'/shop'},made={key:'wt',projectId:'p',parentKey:'p',label:'fix',path:'/shop-worktrees/fix',worktree:true,delegated:true};
 const card=(id,path)=>({config:{id,project:path},projectPath:path,machineId:'mac',host:'mac'});
 const [only,...rest]=workspaceHierarchy([base,made],[card('one','/shop'),card('two','/shop-worktrees/fix')]);
 assert.equal(rest.length,0);assert.equal(only.workspaces.length,1);assert.equal(inlineDefaultWorkspace(only),true);assert.deepEqual(only.workspaces[0].cards.map(c=>c.config.id),['one','two']);
 assert.equal(workspaceHierarchy([base,made],[])[0].workspaces.length,1);
});

test('sidebar pulses for background tasks after the answer ends and preserves approval priority',async()=>{
 const {rowStatus}=await import('./workspace.mjs');
 const config={id:'example',label:'Background work'};
 const running={active:true,thinking:false,backgroundTaskCount:2};
 const status=(snapshot,options)=>sessionPresentation(config,snapshot,options);
 assert.equal(rowStatus(status(running).state,true).dot,'working');
 assert.equal(status(running).priority,2);
 assert.equal(rowStatus(status({...running,agentState:{requests:{one:{}}}}).state,false).dot,'amber');
 assert.equal(rowStatus(status({...running,backgroundTaskCount:0}).state,false).dot,'');
 assert.equal(rowStatus(status({...running,active:false}).state,false).dot,'ended');
 assert.equal(rowStatus(status(running,{stale:true}).state,false).dot,'');
});
