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
 assert.deepEqual(settingChange(session,catalog,{field:'model',value:'gemini-pro',expected:view.current}),{route:'model',body:{model:'gemini-pro'}});
 assert.throws(()=>settingChange(session,catalog,{field:'model',value:'claude-sonnet',expected:view.current}));
 assert.deepEqual(messageView({content:{role:'agent',content:{type:'output',data:{type:'agy_message',content:'Gemini reply'}}}}),{role:'agent',text:'Gemini reply'});
});
