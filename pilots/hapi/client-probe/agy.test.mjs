import test from 'node:test';
import assert from 'node:assert/strict';
import {agyVersion,agyLaunchScript} from './agy.mjs';
import {agyAcpGuard} from './agy-acp.mjs';
import {execFileSync} from 'node:child_process';

test('Antigravity requires ACP and refuses headless fallback and approval bypass',()=>{
 assert.equal(agyVersion('agy version: 1.5.0'),true);
 assert.equal(agyVersion('1.4.99'),false);
 assert.equal(agyVersion('1.5.0-beta'),false);
 assert.equal(agyVersion('2.0.0'),true);
 const run=(...args)=>execFileSync('/bin/sh',['-c',agyLaunchScript('/bin/echo'),'agy',...args],{stdio:'pipe',encoding:'utf8'}).trim();

 assert.equal(run('--output-format=json','models'),'--output-format=json models');
 assert.throws(()=>run('--print','prompt'));
 assert.throws(()=>run('acp','--dangerously-skip-permissions'));
});

test('an ACP connection never silently creates a replacement for a failed resume',()=>{
 const guard=agyAcpGuard();
 assert.equal(guard.request({method:'session/new',id:1}),false);
 assert.equal(guard.request({method:'initialize',id:2}),true);
 assert.equal(guard.response({id:2,result:{agentCapabilities:{sessionCapabilities:{resume:{}}}}}),true);
 assert.equal(guard.request({method:'session/new',id:3}),true);
 assert.equal(guard.request({method:'session/resume',id:4,params:{sessionId:'existing'}}),true);
 assert.equal(guard.response({id:4,result:{sessionId:'different'}}),false);
 assert.equal(guard.request({method:'session/new',id:5}),false);
});

test('the workspace surfaces Gemini replies and selects only Gemini IDs from the agent catalog',async()=>{
 const {messageView}=await import('./core.mjs');
 const {settingsView,settingChange}=await import('./settings.mjs');
 const session={active:true,metadata:{flavor:'agy'},agentState:{controlledByUser:false},permissionMode:'request-review',model:'gemini-flash'};
 const catalog={success:true,availableModels:[{modelId:'gemini-pro',name:'Gemini Pro'},{modelId:'claude-sonnet',name:'Claude'}]};
 const view=settingsView(session,catalog);
 assert.deepEqual(view.models,[{value:'gemini-pro',label:'Gemini Pro'}]);
 assert.deepEqual(settingChange(session,catalog,{field:'model',value:'gemini-pro',expected:view.current}),{route:'model',body:{model:'gemini-pro',effort:null}});
 assert.throws(()=>settingChange(session,catalog,{field:'model',value:'claude-sonnet',expected:view.current}));
 assert.deepEqual(messageView({content:{role:'agent',content:{type:'output',data:{type:'agy_message',content:'Gemini reply'}}}}),{role:'agent',text:'Gemini reply'});
});

test('Gemini settings group effort variants into one model and offer agy effort and access modes',async()=>{
 const {settingsView,settingChange,compactSettings,permissionLabel}=await import('./settings.mjs');
 // Shape of the real `agy models` catalog: effort is a suffix variant, some models are fixed.
 const catalog={success:true,availableModels:[
  {modelId:'gemini-4-neon-high',name:'Gemini 4 Neon (High)'},{modelId:'gemini-4-neon-xhigh',name:'Gemini 4 Neon (XHigh)'},{modelId:'gemini-4-neon-medium',name:'Gemini 4 Neon (Medium)'},{modelId:'gemini-4-neon-low',name:'Gemini 4 Neon (Low)'},
  {modelId:'gemini-4-carbon-medium',name:'Gemini 4 Carbon (Medium)'},{modelId:'gemini-4-carbon-high',name:'Gemini 4 Carbon (High)'},{modelId:'gemini-4-carbon-low',name:'Gemini 4 Carbon (Low)'},
  {modelId:'gemini-pro-orchestrator',name:'Orchestrator (Carbon)'},{modelId:'claude-opus-5-5-high',name:'Claude Opus 5.5 (High)'}]};
 // HAPI stores the split selection: base model + effort.
 const session={active:true,thinking:false,metadata:{flavor:'agy'},agentState:{controlledByUser:false,requests:{}},permissionMode:'request-review',model:'gemini-4-neon',effort:'xhigh'};
 const view=settingsView(session,catalog);
 assert.deepEqual(view.current,{model:'gemini-4-neon',effort:'xhigh',permissionMode:'request-review'});
 assert.deepEqual(view.models,[{value:'gemini-4-neon',label:'Gemini 4 Neon'},{value:'gemini-4-carbon',label:'Gemini 4 Carbon'},{value:'gemini-pro-orchestrator',label:'Orchestrator (Carbon)'}]);
 assert.deepEqual(view.efforts.map(o=>o.value),['low','medium','high','xhigh']);
 assert.deepEqual(view.permissionModes.map(o=>o.value),['request-review','acceptEdits','plan','always-proceed']);
 assert.equal(view.editable,true);
 // Effort travels with the current model on HAPI's model route.
 assert.deepEqual(settingChange(session,catalog,{field:'effort',value:'low',expected:view.current}),{route:'model',body:{model:'gemini-4-neon',effort:'low'}});
 assert.throws(()=>settingChange(session,catalog,{field:'effort',value:'max',expected:view.current}));
 // A model change keeps a supported effort, otherwise uses the model's first listed variant; a fixed model drops it.
 assert.deepEqual(settingChange(session,catalog,{field:'model',value:'gemini-4-carbon',expected:view.current}),{route:'model',body:{model:'gemini-4-carbon',effort:'medium'}});
 assert.deepEqual(settingChange({...session,effort:'low'},catalog,{field:'model',value:'gemini-4-carbon',expected:{...view.current,effort:'low'}}),{route:'model',body:{model:'gemini-4-carbon',effort:'low'}});
 assert.deepEqual(settingChange(session,catalog,{field:'model',value:'gemini-pro-orchestrator',expected:view.current}),{route:'model',body:{model:'gemini-pro-orchestrator',effort:null}});
 assert.deepEqual(settingChange(session,catalog,{field:'permissionMode',value:'acceptEdits',expected:{...view.current,flavor:'agy'}}),{route:'permission-mode',body:{mode:'acceptEdits'}});
 // A fixed model has no effort choices.
 assert.deepEqual(settingsView({...session,model:'gemini-pro-orchestrator',effort:null},catalog).efforts,[]);
 // Always proceed skips approvals and is shown as elevated access.
 assert.equal(compactSettings('agy',null,'always-proceed').elevated,true);
 assert.equal(compactSettings('agy',null,'acceptEdits').access,'편집 허용');
 assert.equal(permissionLabel('agy','plan'),'계획 모드');
});
